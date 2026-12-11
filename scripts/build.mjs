#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DIST_DIR = path.join(ROOT, "dist");
const checkOnly = process.argv.includes("--check");

const pkgMeta = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const pluginPath = path.join(ROOT, "plugin.json");
const pluginMeta = JSON.parse(fs.readFileSync(pluginPath, "utf8"));

const shared = {
  bundle: true,
  format: "esm",
  platform: "node",
  target: "node22",
  minify: false,
  write: !checkOnly,
  logLevel: checkOnly ? "silent" : "info",
};

const targets = [
  {
    ...shared,
    entryPoints: [path.join(ROOT, "src", "bin-cli.ts")],
    outfile: path.join(DIST_DIR, "cli.mjs"),
    banner: {
      js: "#!/usr/bin/env node\n// zh-anti-slop CLI (bundled ESM)",
    },
  },
  {
    ...shared,
    entryPoints: [path.join(ROOT, "src", "bin-mcp.ts")],
    outfile: path.join(DIST_DIR, "mcp.mjs"),
    banner: {
      js: "#!/usr/bin/env node\n// zh-anti-slop MCP Stdio Server (bundled ESM)",
    },
  },
];

if (!checkOnly) {
  fs.mkdirSync(DIST_DIR, { recursive: true });
}

const results = await Promise.all(targets.map((cfg) => build(cfg)));

if (checkOnly) {
  const issues = [];
  for (let i = 0; i < targets.length; i += 1) {
    const outFile = targets[i].outfile;
    const rel = path.relative(ROOT, outFile);
    const builtBytes = Buffer.from(results[i].outputFiles[0].contents);
    if (!fs.existsSync(outFile)) {
      issues.push(`${rel}（磁盘文件缺失）`);
      continue;
    }
    const diskBytes = fs.readFileSync(outFile);
    if (!builtBytes.equals(diskBytes)) {
      issues.push(`${rel}（与当前源码构建产物不一致）`);
    }
  }
  if (pluginMeta.version !== pkgMeta.version) {
    issues.push(`plugin.json version=${pluginMeta.version} !== package.json version=${pkgMeta.version}`);
  }
  if (issues.length > 0) {
    process.stderr.write(
      `构建产物校验失败，请先执行 pnpm run build:\n  - ${issues.join("\n  - ")}\n`,
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(`dist 与 plugin.json (${pkgMeta.version}) 校验通过\n`);
  }
} else {
  if (process.platform !== "win32") {
    fs.chmodSync(path.join(DIST_DIR, "cli.mjs"), 0o755);
    fs.chmodSync(path.join(DIST_DIR, "mcp.mjs"), 0o755);
  }
  if (pluginMeta.version !== pkgMeta.version) {
    pluginMeta.version = pkgMeta.version;
    fs.writeFileSync(pluginPath, `${JSON.stringify(pluginMeta, null, 2)}\n`, "utf8");
    process.stdout.write(`已同步 plugin.json 版本号为 ${pkgMeta.version}\n`);
  }
}
