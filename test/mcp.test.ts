import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");

function createMcpClient(cwd = ROOT_DIR) {
  const proc = spawn(process.execPath, [path.join(ROOT_DIR, "src", "bin-mcp.ts")], {
    cwd,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const rl = readline.createInterface({ input: proc.stdout });
  const pending = new Map<
    string | number,
    { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }
  >();
  let stderr = "";
  let exited = false;
  let exitError: Error | null = null;

  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (chunk: string) => {
    stderr += chunk;
  });
  proc.stdin.on("error", () => {});

  const failPending = (err: Error): void => {
    if (!exitError) exitError = err;
    for (const waiter of pending.values()) {
      waiter.reject(err);
    }
    pending.clear();
  };

  proc.once("error", (err) => {
    exited = true;
    failPending(
      new Error(
        `MCP 子进程启动或运行出错: ${err.message}${stderr.trim() ? `\nstderr: ${stderr.trim()}` : ""}`,
      ),
    );
  });

  proc.once("exit", (code, signal) => {
    exited = true;
    const msg = `MCP 子进程提前退出 (code=${String(code)}, signal=${String(signal)})${
      stderr.trim() ? `\nstderr: ${stderr.trim()}` : ""
    }`;
    failPending(new Error(msg));
  });

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    const msg = JSON.parse(trimmed) as { id?: string | number | null } & Record<string, unknown>;
    if (msg.id !== undefined && msg.id !== null) {
      const waiter = pending.get(msg.id);
      if (waiter) {
        pending.delete(msg.id);
        waiter.resolve(msg);
      }
    }
  });

  const rpc = (
    id: number,
    method: string,
    params?: Record<string, unknown>,
  ): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      if (exitError) {
        reject(exitError);
        return;
      }
      pending.set(id, { resolve, reject });
      proc.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, ...(params ? { params } : {}) })}\n`,
      );
    });

  const notify = (method: string): void => {
    if (!exited) {
      proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`);
    }
  };

  const close = async (): Promise<void> => {
    rl.close();
    if (!exited) {
      proc.kill();
      await new Promise<void>((resolve) => proc.once("exit", () => resolve()));
    }
  };

  return { rpc, notify, close };
}

test("MCP server e2e: fixed protocolVersion, tools only, unified JSON, strict array args", async () => {
  const client = createMcpClient();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-mcp-"));
  try {
    const init = await client.rpc(1, "initialize", { protocolVersion: "2024-11-05" });
    const initResult = init.result as {
      protocolVersion: string;
      capabilities: Record<string, unknown>;
      serverInfo: { name: string };
      instructions: string;
    };
    assert.equal(initResult.protocolVersion, "2025-06-18");
    assert.deepEqual(Object.keys(initResult.capabilities), ["tools"]);
    assert.equal(initResult.serverInfo.name, "zh-anti-slop");
    assert.ok(initResult.instructions.includes("never during initial drafting"));
    client.notify("notifications/initialized");

    const toolsList = await client.rpc(2, "tools/list");
    const tools = (
      toolsList.result as {
        tools: Array<{ name: string; annotations: { readOnlyHint: boolean; destructiveHint: boolean } }>;
      }
    ).tools;
    assert.deepEqual(
      tools.map((t) => t.name),
      ["scan", "forensics"],
    );
    assert.ok(tools.every((t) => t.annotations.readOnlyHint && !t.annotations.destructiveHint));

    // Resources capability is removed
    const resList = await client.rpc(3, "resources/list");
    assert.equal((resList.error as { code: number } | undefined)?.code, -32601);

    // Report mode omits structuredContent
    const scanReportCall = await client.rpc(4, "tools/call", {
      name: "scan",
      arguments: {
        text: "温热的风吹过掌心，温润的茶杯在温暖的指尖发烫，温软的光落进眼里，空气仿佛凝固。",
        presets: ["fiction"],
        bannedPhrases: ["空气仿佛凝固"],
      },
    });
    const scanReportResult = scanReportCall.result as {
      content: Array<{ type: string; text: string }>;
      structuredContent?: unknown;
    };
    assert.ok(!("structuredContent" in scanReportResult));
    assert.ok(scanReportResult.content[0]?.text.includes("空气仿佛凝固"));

    // String passed to array parameter is strictly rejected
    const badPresetCall = await client.rpc(5, "tools/call", {
      name: "scan",
      arguments: {
        text: "测试文本。",
        presets: "fiction",
      },
    });
    assert.equal((badPresetCall.result as { isError?: boolean }).isError, true);

    // Unified JSON payload
    const scanCall = await client.rpc(6, "tools/call", {
      name: "scan",
      arguments: {
        text: "温热的风吹过掌心，温润的茶杯在温暖的指尖发烫，温软的光落进眼里，空气仿佛凝固。",
        presets: ["fiction"],
        bannedPhrases: ["空气仿佛凝固"],
        format: "json",
      },
    });
    const scanStructured = (
      scanCall.result as {
        structuredContent: {
          activePresets: string[];
          runtime: { node: string; icu: string };
          metrics: { totalHanzi: number };
          diagnosticCount: number;
          diagnostics: Array<{ id: string; pass: string; match?: string }>;
        } & Record<string, unknown>;
      }
    ).structuredContent;
    assert.deepEqual(scanStructured.activePresets, ["fiction"]);
    assert.ok(typeof scanStructured.runtime.node === "string" && scanStructured.runtime.node.length > 0);
    assert.ok(typeof scanStructured.runtime.icu === "string" && scanStructured.runtime.icu.length > 0);
    assert.ok(scanStructured.metrics.totalHanzi > 0);
    assert.equal(scanStructured.diagnosticCount, scanStructured.diagnostics.length);
    assert.ok(
      scanStructured.diagnostics.some((d) => d.pass === "hardPattern" && d.match === "空气仿佛凝固"),
    );
    assert.ok(scanStructured.diagnostics.some((d) => d.pass === "densityBudget" && d.id === "wen-family"));
    assert.ok(!("rhythm" in scanStructured));
    assert.ok(!("endings" in scanStructured));
    assert.ok(!("exceededDensities" in scanStructured));
    assert.ok(!("reportText" in scanStructured));

    fs.writeFileSync(path.join(tmpDir, "proj-banned.txt"), "项目文件禁词\n", "utf8");
    fs.writeFileSync(
      path.join(tmpDir, ".zh-anti-slop.json"),
      JSON.stringify({ bannedPhrasesFile: "./proj-banned.txt" }),
      "utf8",
    );
    for (let i = 1; i <= 3; i += 1) {
      fs.writeFileSync(
        path.join(tmpDir, `p${i}.md`),
        "青铜门后是一条长廊，长廊尽头摆着煤油灯。主角推开青铜门，又把煤油灯拎在手里，盯着青铜门缝。参数禁词甲和项目文件禁词。\n",
        "utf8",
      );
    }
    const forensicsCall = await client.rpc(7, "tools/call", {
      name: "forensics",
      arguments: {
        directory: tmpDir,
        focusFile: path.join(tmpDir, "p3.md"),
        bannedPhrases: ["参数禁词甲"],
        bannedPhrasesFile: "",
        ignoreTerms: ["主角"],
        format: "json",
      },
    });
    const forensicsStructured = (
      forensicsCall.result as {
        structuredContent: {
          runtime: { node: string; icu: string };
          files: string[];
          crossReport: {
            active: boolean;
            windowSize: number;
            crutches: Array<{ keynessG2: number }>;
          };
          focus: { title: string; diagnostics: Array<{ pass: string; match?: string }> };
        } & Record<string, unknown>;
      }
    ).structuredContent;
    assert.equal(forensicsStructured.crossReport.active, true);
    assert.equal(forensicsStructured.files.length, forensicsStructured.crossReport.windowSize);
    assert.ok(typeof forensicsStructured.crossReport.crutches[0]?.keynessG2 === "number");
    assert.ok(typeof forensicsStructured.runtime.node === "string" && forensicsStructured.runtime.node.length > 0);
    assert.ok(typeof forensicsStructured.runtime.icu === "string" && forensicsStructured.runtime.icu.length > 0);
    assert.equal(forensicsStructured.focus.title, "p3.md");
    assert.ok(
      forensicsStructured.focus.diagnostics.some(
        (d) => d.pass === "cross-doc" && d.match === "青铜",
      ),
    );
    assert.ok(
      forensicsStructured.focus.diagnostics.some(
        (d) => d.pass === "hardPattern" && d.match === "参数禁词甲",
      ),
    );
    assert.ok(
      !forensicsStructured.focus.diagnostics.some(
        (d) => d.pass === "hardPattern" && d.match === "项目文件禁词",
      ),
    );
    assert.ok(!("reportText" in forensicsStructured));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    await client.close();
  }
});

test("MCP inline text skips server cwd .zh-anti-slop.json unless explicitly configured", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-mcp-cwd-"));
  const mcpCwd = path.join(tmpDir, "mcp-cwd");
  fs.mkdirSync(mcpCwd, { recursive: true });
  const cwdConfigPath = path.join(mcpCwd, ".zh-anti-slop.json");
  fs.writeFileSync(cwdConfigPath, JSON.stringify({ bannedPhrases: ["隐式禁忌词"] }), "utf8");

  const client = createMcpClient(mcpCwd);
  try {
    await client.rpc(1, "initialize", { protocolVersion: "2025-06-18" });
    client.notify("notifications/initialized");

    const implicitRes = await client.rpc(2, "tools/call", {
      name: "scan",
      arguments: { text: "这段测试包含隐式禁忌词。", format: "json" },
    });
    const implicitPayload = (
      implicitRes.result as {
        structuredContent: {
          projectConfigPath: string | null;
          diagnostics: Array<{ match?: string }>;
        };
      }
    ).structuredContent;
    assert.equal(implicitPayload.projectConfigPath, null);
    assert.ok(!implicitPayload.diagnostics.some((d) => d.match === "隐式禁忌词"));

    const explicitRes = await client.rpc(3, "tools/call", {
      name: "scan",
      arguments: {
        text: "这段测试包含隐式禁忌词。",
        configPath: cwdConfigPath,
        format: "json",
      },
    });
    const explicitPayload = (
      explicitRes.result as {
        structuredContent: {
          projectConfigPath: string | null;
          diagnostics: Array<{ match?: string }>;
        };
      }
    ).structuredContent;
    assert.equal(explicitPayload.projectConfigPath, cwdConfigPath);
    assert.ok(explicitPayload.diagnostics.some((d) => d.match === "隐式禁忌词"));
  } finally {
    await client.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
