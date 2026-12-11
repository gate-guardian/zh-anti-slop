#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import fsSync, { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs as nodeParseArgs } from "node:util";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const PLUGIN_NAME = "zh-anti-slop";

function readRuntimeEntries() {
  const pkgPath = path.join(REPO_ROOT, "package.json");
  const pkg = JSON.parse(fsSync.readFileSync(pkgPath, "utf8"));
  const entries = Array.isArray(pkg.files) ? pkg.files : [];
  return Array.from(
    new Set(["package.json", ...entries.map((p) => path.normalize(String(p)))]),
  );
}

const RUNTIME_ENTRIES = readRuntimeEntries();

const REQUIRED_PATHS = [
  "plugin.json",
  "mcp_config.json",
  path.join("dist", "cli.mjs"),
  path.join("dist", "mcp.mjs"),
  path.join("data", "base.json"),
  path.join("data", "zh-freq.json"),
  path.join("data", "NOTICE.md"),
  path.join("rules", "AGENTS.md"),
  path.join("skills", "zh-style-guide", "SKILL.md"),
  path.join("skills", "zh-anti-slop", "SKILL.md"),
  path.join("agents", "zh-slop-reviewer.md"),
];

function getDefaultTargetDir() {
  const geminiHome = process.env.GEMINI_HOME?.trim();
  if (geminiHome) {
    return path.join(path.resolve(geminiHome), "config", "plugins", PLUGIN_NAME);
  }
  return path.join(os.homedir(), ".gemini", "config", "plugins", PLUGIN_NAME);
}

function toComparePath(p) {
  let resolved;
  try {
    resolved = fsSync.realpathSync(p);
  } catch {
    resolved = path.resolve(p);
  }
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isParentOrSamePath(parentDir, childDir) {
  const parentComp = toComparePath(parentDir);
  const childComp = toComparePath(childDir);
  const rel = path.relative(parentComp, childComp);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function printHelp() {
  process.stdout.write(
    [
      "zh-anti-slop 插件安装与自检工具 (Node >= 22.18.0)",
      "",
      "用法:",
      "  node scripts/install.mjs install [options]    安装插件到 Antigravity 插件目录",
      "  node scripts/install.mjs doctor [options]     校验插件文件、CLI 与 MCP Stdio 握手",
      "  node scripts/install.mjs uninstall [options]  卸载已安装的插件目录或软链",
      "",
      "选项:",
      "  --target <dir>    指定插件安装目录（默认 ~/.gemini/config/plugins/zh-anti-slop）",
      "  --project <repo>  安装/卸载到指定项目的 .agents/plugins/zh-anti-slop",
      "  --link            使用目录软链代替文件拷贝（适合本地开发调试，仅用于 install）",
      "  -h, --help        显示帮助",
      "",
    ].join("\n"),
  );
}

function parseArgs(argv) {
  const { values, positionals } = nodeParseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      help: { type: "boolean", short: "h" },
      target: { type: "string" },
      project: { type: "string" },
      link: { type: "boolean" },
    },
  });

  if (values.help) {
    return { command: "", targetDir: "", link: false, help: true };
  }

  if (positionals.length > 1) {
    throw new Error(`多余位置参数: ${positionals.slice(1).join(" ")}`);
  }

  const command = positionals[0] || "install";
  if (values.target && values.project) {
    throw new Error("不能同时指定 --target 和 --project");
  }
  if (values.link && command !== "install") {
    throw new Error(`--link 仅用于 install 子命令（当前为 ${command}）`);
  }

  const targetDir = values.target
    ? path.resolve(values.target)
    : values.project
      ? path.join(path.resolve(values.project), ".agents", "plugins", PLUGIN_NAME)
      : getDefaultTargetDir();

  return { command, targetDir, link: Boolean(values.link), help: false };
}

function ensureValidSource() {
  for (const rel of REQUIRED_PATHS) {
    const abs = path.join(REPO_ROOT, rel);
    if (!fsSync.existsSync(abs)) {
      throw new Error(`源码缺少运行文件 ${rel}，请先执行 pnpm run build`);
    }
  }
}

async function assertSafeTargetToRemove(targetDir) {
  let lstat;
  try {
    lstat = await fs.lstat(targetDir);
  } catch {
    return false;
  }

  if (!lstat.isSymbolicLink() && isParentOrSamePath(targetDir, REPO_ROOT)) {
    throw new Error(`拒绝删除源码仓库或其上级目录: ${targetDir}`);
  }

  if (lstat.isSymbolicLink()) {
    return true;
  }

  if (!lstat.isDirectory()) {
    throw new Error(`目标不是可移除的插件目录或软链: ${targetDir}`);
  }

  const pluginJsonPath = path.join(targetDir, "plugin.json");
  if (!fsSync.existsSync(pluginJsonPath)) {
    throw new Error(`拒绝删除非本插件目录（缺少 plugin.json）: ${targetDir}`);
  }

  let meta;
  try {
    meta = JSON.parse(fsSync.readFileSync(pluginJsonPath, "utf8"));
  } catch {
    throw new Error(`拒绝删除 plugin.json 无法解析的目录: ${targetDir}`);
  }

  if (meta?.name !== PLUGIN_NAME) {
    throw new Error(
      `拒绝删除非 ${PLUGIN_NAME} 插件目录 (name=${String(meta?.name)}): ${targetDir}`,
    );
  }

  return true;
}

async function installPlugin(targetDir, useLink) {
  ensureValidSource();

  if (toComparePath(targetDir) === toComparePath(REPO_ROOT)) {
    throw new Error(`目标路径不能与源码目录相同: ${targetDir}`);
  }

  if (await assertSafeTargetToRemove(targetDir)) {
    await fs.rm(targetDir, { recursive: true, force: true });
  }

  await fs.mkdir(path.dirname(targetDir), { recursive: true });

  if (useLink) {
    await fs.symlink(REPO_ROOT, targetDir, process.platform === "win32" ? "junction" : "dir");
    process.stdout.write(`已创建软链: ${targetDir} -> ${REPO_ROOT}\n`);
  } else {
    await fs.mkdir(targetDir, { recursive: true });
    for (const rel of RUNTIME_ENTRIES) {
      const src = path.join(REPO_ROOT, rel);
      const dst = path.join(targetDir, rel);
      if (!fsSync.existsSync(src)) continue;
      await fs.mkdir(path.dirname(dst), { recursive: true });
      await fs.cp(src, dst, { recursive: true });
    }
    process.stdout.write(`已安装插件文件到: ${targetDir}\n`);
  }

  const agyRes = spawnSync("agy", ["plugin", "enable", PLUGIN_NAME], {
    encoding: "utf8",
    stdio: "pipe",
  });
  if (agyRes.status === 0) {
    process.stdout.write(`已通过 agy CLI 启用插件: ${PLUGIN_NAME}\n`);
  } else {
    process.stdout.write(
      `提示: 未检测到可用 agy CLI 自动启用，请在 Antigravity Customizations 中确认已开启 ${PLUGIN_NAME}。\n`,
    );
  }

  await runDoctor(targetDir);
}

async function uninstallPlugin(targetDir) {
  if (!(await assertSafeTargetToRemove(targetDir))) {
    process.stdout.write(`未找到插件安装目录: ${targetDir}\n`);
    return;
  }

  await fs.rm(targetDir, { recursive: true, force: true });
  process.stdout.write(`已移除插件: ${targetDir}\n`);
}

async function smokeTestMcp(mcpScriptPath) {
  const proc = spawn(process.execPath, [mcpScriptPath], {
    stdio: ["pipe", "pipe", "pipe"],
  });

  const rl = readline.createInterface({ input: proc.stdout });
  let stderrText = "";
  proc.stderr.on("data", (chunk) => {
    stderrText += String(chunk);
  });

  const pending = new Map();
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed);
      if (msg && msg.id !== undefined && msg.id !== null) {
        const w = pending.get(msg.id);
        if (w) {
          pending.delete(msg.id);
          w.resolve(msg);
        }
      }
    } catch {
      // ignore non-json noise
    }
  });

  const rpc = (id, method, params) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`MCP ${method} 超时${stderrText ? `: ${stderrText}` : ""}`));
      }, 5000);
      pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
      });
      proc.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) })}\n`,
      );
    });

  try {
    const init = await rpc(1, "initialize", { protocolVersion: "2025-06-18" });
    if (init?.result?.protocolVersion !== "2025-06-18" || !init?.result?.serverInfo?.name) {
      throw new Error("MCP initialize 响应无效");
    }
    proc.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
    );

    const list = await rpc(2, "tools/list");
    const tools = Array.isArray(list?.result?.tools) ? list.result.tools.map((t) => t.name) : [];
    if (!tools.includes("scan") || !tools.includes("forensics")) {
      throw new Error(`MCP tools/list 缺少工具: ${tools.join(", ")}`);
    }

    const scan = await rpc(3, "tools/call", {
      name: "scan",
      arguments: {
        text: "温热的气息拂过桌面，空气仿佛凝固了。",
        bannedPhrases: ["空气仿佛凝固"],
        format: "json",
      },
    });
    const sc = scan?.result?.structuredContent;
    const diags = sc?.diagnostics;
    const hasCustomHit =
      Array.isArray(diags) &&
      diags.some((d) => d?.pass === "hardPattern" && d?.match === "空气仿佛凝固");
    if (!sc || !(sc.metrics?.totalHanzi > 0) || !hasCustomHit) {
      throw new Error("MCP scan 冒烟检测返回结构或自定义禁词命中异常");
    }
  } finally {
    rl.close();
    proc.kill();
    await new Promise((resolve) => proc.once("exit", () => resolve()));
  }
}

async function runDoctor(targetDir) {
  const [majorStr, minorStr] = process.versions.node.split(".");
  const major = Number.parseInt(majorStr || "0", 10);
  const minor = Number.parseInt(minorStr || "0", 10);
  if (major < 22 || (major === 22 && minor < 18)) {
    throw new Error(`需要 Node.js >= 22.18.0，当前为 ${process.version}`);
  }

  for (const rel of REQUIRED_PATHS) {
    const abs = path.join(targetDir, rel);
    if (!fsSync.existsSync(abs)) {
      throw new Error(`缺少插件文件: ${abs}`);
    }
  }

  const cliPath = path.join(targetDir, "dist", "cli.mjs");
  const cliRes = spawnSync(process.execPath, [cliPath, "presets", "--json"], {
    encoding: "utf8",
  });
  if (cliRes.status !== 0) {
    throw new Error(`CLI 冒烟失败: ${cliRes.stderr || cliRes.stdout}`);
  }
  const presets = JSON.parse(cliRes.stdout);
  if (!Array.isArray(presets) || presets.length < 2) {
    throw new Error("CLI presets --json 返回异常");
  }

  await smokeTestMcp(path.join(targetDir, "dist", "mcp.mjs"));
  process.stdout.write(`doctor 通过: ${targetDir} (Node ${process.version}, CLI + MCP 握手正常)\n`);
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.help) {
    printHelp();
    return;
  }

  if (parsed.command === "install") {
    await installPlugin(parsed.targetDir, parsed.link);
    return;
  }
  if (parsed.command === "uninstall") {
    await uninstallPlugin(parsed.targetDir);
    return;
  }
  if (parsed.command === "doctor") {
    await runDoctor(parsed.targetDir);
    return;
  }

  throw new Error(`未知子命令: ${parsed.command}（支持 install | doctor | uninstall）`);
}

main().catch((err) => {
  process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
});
