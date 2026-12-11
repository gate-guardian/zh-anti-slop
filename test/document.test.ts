import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { loadConfig } from "../src/config.ts";
import { parseDocument } from "../src/document.ts";
import { scanText } from "../src/index.ts";
import { countHanzi, maskLineByScope, segmentHanziWordRuns } from "../src/text.ts";

test("BOM frontmatter, fences, inline code, and line offsets", () => {
  const mdSample = [
    "\uFEFF---",
    "title: 第一幕测试",
    "---",
    "",
    "<!-- 注释里的 空气仿佛凝固 不应该命中 -->",
    "~~~md",
    "波浪线代码块里的 空气仿佛凝固 不应命中",
    "~~~",
    "````md",
    "四反引号代码块里的 命运的齿轮 不应命中",
    "````",
    "正文里提到行内代码 `空气仿佛凝固` 不应误报，但后面这句真写了空气仿佛凝固。",
  ].join("\n");

  const res = scanText(mdSample, { bannedPhrases: ["空气仿佛凝固", "命运的齿轮"] });
  assert.equal(res.analysis.title, "第一幕测试");
  const hardPatternDiags = res.analysis.diagnostics.filter((d) => d.pass === "hardPattern");
  assert.equal(hardPatternDiags.length, 1);
  assert.equal(hardPatternDiags[0]?.line, 12);
  assert.ok((hardPatternDiags[0]?.column ?? 0) > 20);
});

test("dialogue/narration scope isolation, single-quote openers, and skipBlockStartPatterns", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-doc-"));
  try {
    const customOv = path.join(tmpDir, "scope.json");
    fs.writeFileSync(
      customOv,
      JSON.stringify({
        id: "scope-test",
        hardPatterns: [{ id: "nar-only", scope: "narration", pattern: "淡淡地说道", hint: "narration" }],
      }),
      "utf8",
    );
    const res = scanText(
      [
        "「她淡淡地说道。」",
        "『他说的是真的？』",
        "\"这事没那么简单。\"",
        "门外的石阶冷冰冰的，风卷着落叶拍在木门上。",
      ].join("\n"),
      { presets: ["fiction"], customPresetPath: customOv },
    );
    assert.equal(res.analysis.diagnostics.filter((d) => d.pass === "hardPattern").length, 0);
    assert.ok(res.analysis.metrics.dialogueHanzi >= 12);
    assert.ok(res.analysis.metrics.narrationHanzi > 0);
    assert.ok(res.analysis.metrics.dialogueRatio > 20);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  // Single-quote opener stays narration (even with fiction dialogue splitting enabled)
  const sqRes = scanText(
    [
      "'她推开门走进院子。",
      "‘她拿起桌上的瓷杯。",
      "她轻轻叹了口气。",
      "她转身望向窗外。",
    ].join("\n"),
    { presets: ["fiction"] },
  );
  assert.equal(sqRes.analysis.metrics.dialogueHanzi, 0);
  assert.equal(sqRes.analysis.metrics.narrationHanzi, sqRes.analysis.metrics.totalHanzi);

  // bare base and nonfiction keep dialogue splitting off and allocate empty dialogue scope
  assert.equal(maskLineByScope("正文内容", false).dialogue, "");
  const baseQuoteRes = scanText("本文重点拆解“底层逻辑”与“闭环”概念，探讨系统边界。");
  assert.equal(baseQuoteRes.analysis.metrics.dialogueRatio, 0);
  assert.equal(baseQuoteRes.analysis.metrics.dialogueHanzi, 0);
  const nfQuoteRes = scanText("本文重点拆解“底层逻辑”与“闭环”概念，探讨系统边界。", {
    presets: ["nonfiction"],
  });
  assert.equal(nfQuoteRes.analysis.metrics.dialogueRatio, 0);
  assert.equal(nfQuoteRes.analysis.metrics.dialogueHanzi, 0);

  // Ignore comment fences skip panels/poems while preserving line numbers, and custom preset skipBlockStartPatterns still works
  const fenceRes = scanText(
    [
      "她推开房门。",
      "<!-- zh-anti-slop:ignore-start -->",
      "等级：12 蓝条：100",
      "<!-- zh-anti-slop:ignore-end -->",
      "面板结束后回到正常叙述。",
    ].join("\n"),
    { presets: ["fiction"], bannedPhrases: ["蓝条"] },
  );
  assert.equal(fenceRes.analysis.diagnostics.filter((d) => d.pass === "hardPattern").length, 0);
  assert.deepEqual(fenceRes.analysis.activePresets, ["fiction"]);

  // Unclosed ignore fence skips through EOF; fence inside code block does not prematurely close/open prose
  const unclosedFenceRes = scanText(
    [
      "正文开篇正常。",
      "```md",
      "<!-- zh-anti-slop:ignore-start -->",
      "```",
      "蓝条在代码块之后依然受检。",
      "<!-- zh-anti-slop:ignore-start -->",
      "后面的蓝条被忽略至文件末尾。",
    ].join("\n"),
    { bannedPhrases: ["蓝条"] },
  );
  const unclosedHardPatterns = unclosedFenceRes.analysis.diagnostics.filter((d) => d.pass === "hardPattern");
  assert.equal(unclosedHardPatterns.length, 1);
  assert.equal(unclosedHardPatterns[0]?.line, 5);

  const tmpSkipDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-skip-"));
  try {
    const skipOv = path.join(tmpSkipDir, "rpg.json");
    fs.writeFileSync(
      skipOv,
      JSON.stringify({
        id: "rpg",
        parsing: { skipBlockStartPatterns: ["^【状态面板】"] },
      }),
      "utf8",
    );
    const customSkipRes = scanText(
      [
        "他随口应付了两句。",
        "【状态面板】",
        "等级：12 蓝条：100",
        "",
        "面板结束后回到正常叙述。",
      ].join("\n"),
      { customPresetPath: skipOv, bannedPhrases: ["蓝条"] },
    );
    assert.equal(customSkipRes.analysis.diagnostics.filter((d) => d.pass === "hardPattern").length, 0);
  } finally {
    fs.rmSync(tmpSkipDir, { recursive: true, force: true });
  }
});

test("unified Han script count, unified sentence splitting without colon, and ignoreTerms masking", () => {
  // Unified \p{Script=Han} counts CJK Extension B characters consistently
  assert.equal(countHanzi("𠮷野家"), 3);

  // Colons do not split sentences; sentence count matches narration sentences
  const cfg = loadConfig({ presets: ["nonfiction"] });
  const ir = parseDocument({ body: "配置包含三项：端口、超时与重试。第二句继续运行。" }, cfg);
  assert.equal(ir.narrationSentences.length, 2);

  // ignoreTerms masks words in maskedText before segmentation and splits wordRuns
  const entityProse = "「你别管我！」艾丝翠德推开石门，查看地上脚印。";
  const unmaskedIr = parseDocument({ body: entityProse }, loadConfig({}));
  const maskedIr = parseDocument({ body: entityProse }, loadConfig({ ignoreTerms: ["艾丝翠德"] }));
  const unmaskedLine = unmaskedIr.lines[0];
  const maskedLine = maskedIr.lines[0];
  assert.ok(unmaskedLine && maskedLine);
  assert.equal("words" in maskedLine, false);
  assert.equal("wordRuns" in maskedLine, false);
  const unmaskedRuns = segmentHanziWordRuns(unmaskedLine.maskedText);
  const maskedRuns = segmentHanziWordRuns(maskedLine.maskedText);
  const unmaskedWords = unmaskedRuns.flat();
  const maskedWords = maskedRuns.flat();
  assert.ok(unmaskedWords.includes("艾") && unmaskedWords.includes("德"));
  assert.ok(!maskedWords.includes("艾") && !maskedWords.includes("德"));
  assert.ok(maskedWords.length < unmaskedWords.length);
  assert.ok(maskedRuns.length >= 3);

  // Markdown image syntax does not trigger exclamation density budget
  const imgDoc = [
    "![架构示意图！](https://example.com/a.png)",
    "![状态流转！](https://example.com/b.png)",
    "正文按照实际顺序说明流程，不使用感叹号。",
  ].join("\n");
  const imgRes = scanText(imgDoc, { presets: ["nonfiction"] });
  assert.equal(imgRes.analysis.densities.find((d) => d.id === "exclamation")?.count, 0);

  // De compounds (目的 / 的确 / 的士 / 的话) are excluded from de-modifier-chain
  const mudiRes = scanText(
    Array.from({ length: 8 }, () => "这个方案的目的是为了解决问题，我们的目的很明确。").join("\n"),
  );
  assert.equal(mudiRes.analysis.densities.find((d) => d.id === "de-modifier-chain")?.count, 0);
});
