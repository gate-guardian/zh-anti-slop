import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const SRC_CLI = path.join(ROOT_DIR, "src", "bin-cli.ts");
const DIST_CLI = path.join(ROOT_DIR, "dist", "cli.mjs");

test("CLI e2e: presets, scan (--stdin / --json), forensics, and symlink execution", () => {
  const presetsOut = execFileSync(process.execPath, [SRC_CLI, "presets", "--json"], {
    encoding: "utf8",
  });
  const parsedPresets = JSON.parse(presetsOut) as Array<{ id: string } & Record<string, unknown>>;
  assert.equal(parsedPresets.length, 2);
  assert.ok(parsedPresets.every((o) => !("ruleCount" in o)));

  // Scan hitting banned phrases still exits 0 and emits unified JSON payload
  const scanRes = spawnSync(
    process.execPath,
    [
      SRC_CLI,
      "scan",
      "--stdin",
      "--preset",
      "nonfiction",
      "--banned",
      "底层逻辑,颗粒度",
      "--title",
      "公号文章",
      "--json",
    ],
    {
      input: "在当今时代，我们必须对齐颗粒度，拆解底层逻辑。\n正文第一句很简洁。",
      encoding: "utf8",
    },
  );
  assert.equal(scanRes.status, 0);
  const parsedScan = JSON.parse(scanRes.stdout) as {
    title: string;
    activePresets: string[];
    runtime: { node: string; icu: string };
    metrics: { totalHanzi: number };
    diagnosticCount: number;
    diagnostics: Array<{ match?: string }>;
  } & Record<string, unknown>;
  assert.equal(parsedScan.title, "公号文章");
  assert.deepEqual(parsedScan.activePresets, ["nonfiction"]);
  assert.ok(typeof parsedScan.runtime.node === "string" && parsedScan.runtime.node.length > 0);
  assert.ok(typeof parsedScan.runtime.icu === "string" && parsedScan.runtime.icu.length > 0);
  assert.ok(parsedScan.metrics.totalHanzi > 0);
  assert.equal(parsedScan.diagnosticCount, parsedScan.diagnostics.length);
  assert.ok(parsedScan.diagnostics.some((d) => d.match === "颗粒度"));
  assert.ok(parsedScan.diagnostics.some((d) => d.match === "底层逻辑"));
  assert.ok(!("reportText" in parsedScan));
  assert.ok(!("analysis" in parsedScan));

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-cli-"));
  try {
    for (let i = 1; i <= 3; i += 1) {
      fs.writeFileSync(
        path.join(tmpDir, `p${i}.md`),
        "青铜门后是一条长廊，长廊尽头摆着煤油灯。他推开青铜门，又盯着青铜门缝。这里写了禁词一与文件禁词。\n",
        "utf8",
      );
    }
    const projBanned = path.join(tmpDir, "proj-banned.txt");
    fs.writeFileSync(projBanned, "文件禁词\n", "utf8");
    fs.writeFileSync(
      path.join(tmpDir, ".zh-anti-slop.json"),
      JSON.stringify({ bannedPhrasesFile: "./proj-banned.txt" }),
      "utf8",
    );
    const fOut = execFileSync(
      process.execPath,
      [
        SRC_CLI,
        "forensics",
        tmpDir,
        "--focus",
        path.join(tmpDir, "p3.md"),
        "--banned",
        "禁词一",
        "--banned-file",
        "",
        "--json",
      ],
      { encoding: "utf8" },
    );
    const fPayload = JSON.parse(fOut) as {
      runtime: { node: string; icu: string };
      files: string[];
      crossReport: { active: boolean; windowSize: number; crutches: Array<{ keynessG2: number }> };
      focus?: { title: string; diagnostics: Array<{ pass: string; match?: string }> };
    } & Record<string, unknown>;
    assert.equal(fPayload.crossReport.active, true);
    assert.equal(fPayload.files.length, fPayload.crossReport.windowSize);
    assert.ok(typeof fPayload.crossReport.crutches[0]?.keynessG2 === "number");
    assert.ok(typeof fPayload.runtime.node === "string" && fPayload.runtime.node.length > 0);
    assert.ok(typeof fPayload.runtime.icu === "string" && fPayload.runtime.icu.length > 0);
    assert.equal(fPayload.focus?.title, "p3.md");
    assert.ok(fPayload.focus?.diagnostics.some((d) => d.pass === "cross-doc" && d.match === "青铜"));
    assert.ok(fPayload.focus?.diagnostics.some((d) => d.pass === "hardPattern" && d.match === "禁词一"));
    assert.ok(!fPayload.focus?.diagnostics.some((d) => d.pass === "hardPattern" && d.match === "文件禁词"));
    assert.ok(!("reportText" in fPayload));

    // Symlink execution of dist/cli.mjs
    const symDist = path.join(tmpDir, "sym-dist-cli.mjs");
    try {
      fs.symlinkSync(DIST_CLI, symDist);
      const outDist = execFileSync(process.execPath, [symDist, "presets", "--json"], {
        encoding: "utf8",
      });
      assert.equal((JSON.parse(outDist) as unknown[]).length, 2);
    } catch (err) {
      if (
        !(
          process.platform === "win32" &&
          err &&
          typeof err === "object" &&
          "code" in err &&
          (err as { code?: string }).code === "EPERM"
        )
      ) {
        throw err;
      }
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("CLI rejects unknown options, removed --ref, and invalid subcommand args", () => {
  const cases: string[][] = [
    ["scan", "--stdin", "--overaly", "fiction"],
    ["scan", "--stdin", "--ref", "gold.md"],
    ["scan", "--stdin", "extra-file.md"],
    ["scan", "--stdin", "--focus", "a.md"],
    ["presets", "extra"],
    ["forensics", "--stdin", "dir"],
  ];

  for (const args of cases) {
    const res = spawnSync(process.execPath, [SRC_CLI, ...args], {
      input: "测试文本。\n",
      encoding: "utf8",
    });
    assert.notEqual(res.status, 0, `expected failure for args: ${args.join(" ")}`);
  }
});
