import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { scanFile } from "../src/index.ts";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");

test("metadata version parity and rules/AGENTS.md positive-only hygiene", () => {
  const pkgMeta = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "package.json"), "utf8")) as {
    version: string;
  };
  const pluginMeta = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, "plugin.json"), "utf8")) as {
    version: string;
  };
  assert.equal(pluginMeta.version, pkgMeta.version);

  const agentsRule = fs.readFileSync(path.join(ROOT_DIR, "rules", "AGENTS.md"), "utf8");
  assert.ok(!agentsRule.trimStart().startsWith("---"));
  for (const forbidden of ["——", "铁律", "基石", "蓝图", "征程", "护航"]) {
    assert.ok(!agentsRule.includes(forbidden), `rules/AGENTS.md 不应包含 ${forbidden}`);
  }
});

function collectTsFiles(dirPath: string, relPrefix: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    const abs = path.join(dirPath, entry.name);
    const rel = path.join(relPrefix, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTsFiles(abs, rel));
    } else if (entry.isFile() && entry.name.endsWith(".ts")) {
      out.push(rel);
    }
  }
  return out;
}

test("dogfood: docs, skills, plugin.json, and source text pass nonfiction scan and metaphor checks", () => {
  const coreDocs = [
    "AGENTS.md",
    "README.md",
    "data/NOTICE.md",
    "docs/calibration.md",
    "docs/usage.md",
    "rules/AGENTS.md",
    "agents/zh-slop-reviewer.md",
    "skills/zh-style-guide/SKILL.md",
    "skills/zh-style-guide/references/fiction.md",
    "skills/zh-style-guide/references/nonfiction.md",
    "skills/zh-style-guide/references/technical.md",
    "skills/zh-anti-slop/SKILL.md",
    "skills/zh-anti-slop/references/common-de-translation.md",
    "skills/zh-anti-slop/references/fiction.md",
    "skills/zh-anti-slop/references/jrpg.md",
    "skills/zh-anti-slop/references/nonfiction.md",
    "skills/zh-anti-slop/references/technical.md",
  ];
  const bannedMetaphors: Array<string | RegExp> = [
    "surgical",
    "Pink Elephant",
    "6D",
    "crutch radar",
    "六维",
    /(?<!文)体检/,
    "口癖雷达",
    "闷砖块",
    "一句话病因",
    "声纹",
    "外科手术",
    "量化化验单",
    "粉红大象",
    "结尾留锋",
    "排版呼吸感",
    "口语呼吸",
    "鸡血",
    "接龙",
    "替身词",
    "终审试金石",
    "开箱即用",
    "即装即用",
    "病灶",
    "可落地",
    "黑盒重写",
    "阅读体面",
  ];

  const bannedCoinedWords: Array<string | RegExp> = [
    "硬禁词",
    "避规",
    "避复",
    /(?<!阅)读感/,
    "动作收手",
    "事实实数",
    "放开句幅",
    "即收段",
    "便收笔",
    "主语起手",
    "句尾收束",
    "报秒停顿",
    "强造",
    "语姿",
    "道病",
    "超频词",
    "内观",
    "池内",
    "承接腔",
    "镜头壳",
    "感官壳",
    "收束壳",
    "开题壳",
    "文气字",
  ];
  const specDocs = new Set([
    "AGENTS.md",
    "README.md",
    "data/NOTICE.md",
    "docs/calibration.md",
    "docs/usage.md",
    "agents/zh-slop-reviewer.md",
    "skills/zh-style-guide/SKILL.md",
    "skills/zh-style-guide/references/fiction.md",
    "skills/zh-style-guide/references/nonfiction.md",
    "skills/zh-style-guide/references/technical.md",
    "skills/zh-anti-slop/SKILL.md",
    "skills/zh-anti-slop/references/common-de-translation.md",
    "skills/zh-anti-slop/references/fiction.md",
    "skills/zh-anti-slop/references/jrpg.md",
    "skills/zh-anti-slop/references/nonfiction.md",
    "skills/zh-anti-slop/references/technical.md",
  ]);
  const auditExampleDocs = new Set([
    "agents/zh-slop-reviewer.md",
    "skills/zh-anti-slop/SKILL.md",
    "skills/zh-anti-slop/references/common-de-translation.md",
    "skills/zh-anti-slop/references/fiction.md",
    "skills/zh-anti-slop/references/jrpg.md",
    "skills/zh-anti-slop/references/nonfiction.md",
    "skills/zh-anti-slop/references/technical.md",
  ]);
  const stripInlineCode = (raw: string): string => raw.replace(/`[^`\n]*`/g, "");
  const matchesTerm = (text: string, term: string | RegExp): boolean =>
    typeof term === "string" ? text.includes(term) : term.test(text);

  const assertNoBanned = (relPath: string, raw: string): void => {
    const checkText = auditExampleDocs.has(relPath) ? stripInlineCode(raw) : raw;
    for (const term of bannedMetaphors) {
      assert.ok(
        !matchesTerm(checkText, term),
        `${relPath} 不应包含禁用暗喻或旧词「${String(term)}」`,
      );
    }
    for (const word of bannedCoinedWords) {
      assert.ok(
        !matchesTerm(checkText, word),
        `${relPath} 不应包含生造压缩词「${String(word)}」`,
      );
    }
  };

  for (const relPath of coreDocs) {
    const absPath = path.join(ROOT_DIR, relPath);
    const res = scanFile(absPath, {
      presets: ["nonfiction"],
      noProjectConfig: true,
      disabledChecks: specDocs.has(relPath)
        ? ["semicolon", "heading-density", "isomorphic-pair", "wh-heading"]
        : [],
    });
    assert.equal(
      res.analysis.diagnostics.length,
      0,
      `${relPath} 应通过 nonfiction 扫描且为 0 项关注，实际：\n${res.reportText}`,
    );
    assertNoBanned(relPath, fs.readFileSync(absPath, "utf8"));
  }

  const srcFiles = collectTsFiles(path.join(ROOT_DIR, "src"), "src");

  for (const relPath of ["plugin.json", ...srcFiles]) {
    assertNoBanned(relPath, fs.readFileSync(path.join(ROOT_DIR, relPath), "utf8"));
  }

  // 配置 JSON 只查 hint/label 文案：pattern 正则里放的是被检测词，豁免。
  const hintText = (node: unknown, out: string[] = []): string[] => {
    if (Array.isArray(node)) {
      for (const item of node) hintText(item, out);
    } else if (node && typeof node === "object") {
      for (const [k, v] of Object.entries(node)) {
        if ((k === "hint" || k === "label") && typeof v === "string") out.push(v);
        else hintText(v, out);
      }
    }
    return out;
  };
  for (const relPath of [
    "data/base.json",
    "data/presets/fiction.json",
    "data/presets/nonfiction.json",
    "examples/custom-preset.json",
    "examples/custom-overlay.json",
  ]) {
    const absPath = path.join(ROOT_DIR, relPath);
    if (!fs.existsSync(absPath)) continue;
    const text = hintText(JSON.parse(fs.readFileSync(absPath, "utf8"))).join("\n");
    assertNoBanned(relPath, text);
  }
});
