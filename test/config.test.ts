import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { listBuiltInPresets, loadConfig, parsePresetFile } from "../src/config.ts";
import { scanFile, scanText } from "../src/index.ts";

test("built-in presets metadata and strict schema validation", () => {
  const presets = listBuiltInPresets();
  assert.deepEqual(
    presets.map((o) => o.id),
    ["fiction", "nonfiction"],
  );
  assert.ok(presets.every((o) => !("ruleCount" in o)));

  const baseCfg = loadConfig({ noProjectConfig: true });
  assert.equal(baseCfg.densityBudgets.length, 9);
  assert.equal(baseCfg.parsing.splitDialogue, false);
  assert.equal(baseCfg.endings.endingCheckLines, 0);
  assert.equal(baseCfg.compiled.endingPatterns.length, 0);
  for (const id of ["wen-family", "body-tic-family", "nominalized-verb", "triple-enum"]) {
    assert.ok(!baseCfg.densityBudgets.some((b) => b.id === id), `base 不应包含 ${id}`);
  }

  const fictionCfg = loadConfig({ presets: ["fiction"], noProjectConfig: true });
  assert.equal(fictionCfg.densityBudgets.length, 22);
  assert.equal(fictionCfg.parsing.splitDialogue, true);
  assert.equal(fictionCfg.endings.endingCheckLines, 2);
  assert.equal(fictionCfg.compiled.endingPatterns.length, 6);
  for (const id of [
    "wen-family",
    "reflex-opener",
    "daizhe-mood",
    "while-glue",
    "lingren-feeling",
    "body-tic-family",
    "nominalized-verb",
    "fiction-micro-cliche",
    "dialogue-tag-cliche",
    "dialogue-bookish",
    "fiction-telling-cliche",
    "translationese-frame",
    "jargon-science",
  ]) {
    assert.ok(fictionCfg.densityBudgets.some((b) => b.id === id), `fiction 应包含 ${id}`);
  }

  const nfCfg = loadConfig({ presets: ["nonfiction"], noProjectConfig: true });
  assert.equal(nfCfg.densityBudgets.length, 16);
  assert.equal(nfCfg.parsing.splitDialogue, false);
  assert.equal(nfCfg.endings.endingCheckLines, 2);
  assert.equal(nfCfg.compiled.endingPatterns.length, 3);
  assert.ok(nfCfg.densityBudgets.some((b) => b.id === "nonfiction-filler-cliche"));
  assert.ok(baseCfg.hardPatterns.some((r) => r.id === "hedge-stack"));
  const baseDash = baseCfg.densityBudgets.find((b) => b.id === "dash");
  const nfDash = nfCfg.densityBudgets.find((b) => b.id === "dash");
  assert.equal(nfDash?.maxPer1k, 1.2);
  assert.equal(nfDash?.minCount, 2);
  assert.equal(nfDash?.regex.source, baseDash?.regex.source);

  assert.throws(() => parsePresetFile({ unknownTopKey: 1 }, "unknown"), /未知字段/);
  assert.throws(() => parsePresetFile({ rhythm: { maxParagrahChars: 400 } }, "typo"), /未知配置键/);
  assert.throws(() => parsePresetFile({ rhythm: { minLongParagraphStreak: -1 } }, "neg"), /不小于 0/);
  assert.throws(() => parsePresetFile({ rhythm: { minLongParagraphStreak: "4" } }, "str"), /有限数字/);
  assert.throws(
    () => parsePresetFile({ crossDoc: { minG2: -1 } }, "g2"),
    /不小于 0/,
  );
  assert.throws(
    () => parsePresetFile({ endings: { endingMinHanzi: -10 } }, "ending-min-hanzi"),
    /不小于 0/,
  );
  assert.throws(
    () => parsePresetFile({ parsing: { skipBlockStartPatterns: [123] } }, "str-arr"),
    /非空字符串/,
  );

  // base.json acts as single source of truth for group keys
  const rawBase = JSON.parse(fs.readFileSync(path.resolve("data/base.json"), "utf8")) as Record<
    string,
    Record<string, unknown>
  >;
  assert.deepEqual(Object.keys(rawBase.parsing ?? {}).sort(), ["skipBlockStartPatterns", "splitDialogue"]);
  assert.deepEqual(Object.keys(rawBase.rhythm ?? {}).sort(), [
    "hrMinCount",
    "longParagraphChars",
    "minLongParagraphStreak",
  ]);
  assert.deepEqual(Object.keys(rawBase.endings ?? {}).sort(), [
    "endingCheckLines",
    "endingMinHanzi",
    "endingPatterns",
  ]);
  assert.deepEqual(Object.keys(rawBase.proximity ?? {}).sort(), [
    "minCount",
    "watchTerms",
    "windowChars",
  ]);
  assert.deepEqual(Object.keys(rawBase.severity ?? {}).sort(), ["warningRatio"]);
  assert.deepEqual(Object.keys(rawBase.crossDoc ?? {}).sort(), [
    "boardMaxItems",
    "budgetMinCoverage",
    "budgetWindowRatio",
    "focusMinCount",
    "lintMaxItems",
    "lintMinPer1k",
    "maxDP",
    "minCoverage",
    "minDocs",
    "minG2",
    "minLogRatio",
    "minPer1k",
    "minTotalCount",
    "phraseLintMinPer1k",
    "phraseMaxChars",
    "phraseMinChars",
    "phraseMinG2",
    "phraseMinPer1k",
    "phraseMinTotalCount",
    "stopWords",
    "window",
  ]);
  assert.throws(
    () =>
      parsePresetFile(
        {
          hardPatterns: [{ id: "bad-sev", scope: "all", severity: "critical", pattern: "测试" }],
        },
        "rule-sev",
      ),
    /severity 非法/,
  );
  const validRules = parsePresetFile(
    {
      hardPatterns: [
        { id: "r1", scope: "all", severity: "suggestion", pattern: "甲" },
        { id: "r2", scope: "narration", pattern: "乙" },
      ],
    },
    "rule-sev-ok",
  );
  assert.equal(validRules.hardPatterns?.[0]?.severity, "suggestion");
  assert.equal(validRules.hardPatterns?.[1]?.severity, "warning");
  assert.throws(
    () => parsePresetFile({ parsing: { splitDialogue: "false" } }, "bool"),
    /布尔值/,
  );
  assert.throws(
    () =>
      parsePresetFile(
        {
          densityBudgets: [
            { id: "bad", scope: "wrong", pattern: "测试", maxPer1k: 1, minCount: 1 },
          ],
        },
        "budget-scope",
      ),
    /scope 非法/,
  );
  assert.throws(
    () =>
      parsePresetFile(
        {
          densityBudgets: [
            { id: "bad", pattern: "测试", maxPer1k: 0, minCount: 1 },
          ],
        },
        "budget-max",
      ),
    /maxPer1k/,
  );
});

test("preset lookup security and regex empty-match rejection", () => {
  assert.throws(() => loadConfig({ presets: ["../base"] }), /非法内置预设名称/);
  assert.throws(() => loadConfig({ presets: ["none"] }), /未知内置预设/);
  assert.throws(() => loadConfig({ presets: ["base"] }), /未知内置预设/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-cfg-"));
  try {
    const badRegexOv = path.join(tmpDir, "bad-regex.json");
    fs.writeFileSync(
      badRegexOv,
      JSON.stringify({ hardPatterns: [{ id: "bad", pattern: "[unclosed" }] }),
      "utf8",
    );
    assert.throws(() => scanText("测试文本。", { customPresetPath: badRegexOv }), /正则表达式语法无效/);

    const emptyMatchOv = path.join(tmpDir, "empty-match.json");
    fs.writeFileSync(
      emptyMatchOv,
      JSON.stringify({ hardPatterns: [{ id: "empty", pattern: "(?:你好)?" }] }),
      "utf8",
    );
    assert.throws(
      () => scanText("测试文本。", { customPresetPath: emptyMatchOv }),
      /不能匹配空字符串/,
    );

    const partialOv = path.join(tmpDir, "partial-budget.json");
    fs.writeFileSync(
      partialOv,
      JSON.stringify({ densityBudgets: [{ id: "dash", maxPer1k: 1.0 }] }),
      "utf8",
    );
    const partialCfg = loadConfig({ customPresetPath: partialOv, noProjectConfig: true });
    const baseDashOv = loadConfig({ noProjectConfig: true }).densityBudgets.find(
      (b) => b.id === "dash",
    );
    const partialDash = partialCfg.densityBudgets.find((b) => b.id === "dash");
    assert.ok(baseDashOv && partialDash);
    assert.equal(partialDash.maxPer1k, 1.0);
    assert.equal(partialDash.minCount, baseDashOv.minCount);
    assert.equal(partialDash.label, baseDashOv.label);
    assert.equal(partialDash.category, baseDashOv.category);
    assert.equal(partialDash.scope, baseDashOv.scope);
    assert.equal(partialDash.hint, baseDashOv.hint);
    assert.equal(partialDash.regex.source, baseDashOv.regex.source);

    const newMissingPatternOv = path.join(tmpDir, "new-missing-pattern.json");
    fs.writeFileSync(
      newMissingPatternOv,
      JSON.stringify({ densityBudgets: [{ id: "brand-new", maxPer1k: 1.0, minCount: 2 }] }),
      "utf8",
    );
    assert.throws(
      () => loadConfig({ customPresetPath: newMissingPatternOv, noProjectConfig: true }),
      /新增密度预算必须提供非空 pattern/,
    );

    const newMissingMaxOv = path.join(tmpDir, "new-missing-max.json");
    fs.writeFileSync(
      newMissingMaxOv,
      JSON.stringify({ densityBudgets: [{ id: "brand-new", pattern: "甲乙", minCount: 2 }] }),
      "utf8",
    );
    assert.throws(
      () => loadConfig({ customPresetPath: newMissingMaxOv, noProjectConfig: true }),
      /新增密度预算必须提供 maxPer1k/,
    );

    const newMissingMinOv = path.join(tmpDir, "new-missing-min.json");
    fs.writeFileSync(
      newMissingMinOv,
      JSON.stringify({ densityBudgets: [{ id: "brand-new", pattern: "甲乙", maxPer1k: 1.0 }] }),
      "utf8",
    );
    assert.throws(
      () => loadConfig({ customPresetPath: newMissingMinOv, noProjectConfig: true }),
      /新增密度预算必须提供 minCount/,
    );

    const exampleCfg = loadConfig({
      presets: ["fiction"],
      customPresetPath: path.resolve("examples/custom-preset.json"),
      noProjectConfig: true,
    });
    assert.ok(!exampleCfg.densityBudgets.some((b) => b.id === "wen-family"));
    const exSimile = exampleCfg.densityBudgets.find((b) => b.id === "simile-hedge");
    assert.equal(exSimile?.maxPer1k, 1.8);
    assert.equal(exSimile?.minCount, 3);

    // disabledBudgets rejects unknown or unenabled budget ids
    assert.throws(
      () =>
        loadConfig({
          customPresetPath: path.resolve("examples/custom-preset.json"),
          noProjectConfig: true,
        }),
      /未知或未启用的密度预算/,
    );
    const typoDisabledOv = path.join(tmpDir, "typo-disabled.json");
    fs.writeFileSync(
      typoDisabledOv,
      JSON.stringify({ disabledBudgets: ["warm-famly"] }),
      "utf8",
    );
    assert.throws(
      () =>
        loadConfig({
          presets: ["fiction"],
          customPresetPath: typoDisabledOv,
          noProjectConfig: true,
        }),
      /未知或未启用的密度预算/,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("project config validation, configDir decoupling, and zero-disables semantics", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-projcfg-"));
  try {
    const badUnknownCfg = path.join(tmpDir, "bad-unknown.json");
    fs.writeFileSync(badUnknownCfg, JSON.stringify({ referencePaths: ["./gold.md"] }), "utf8");
    assert.throws(() => scanText("测试文本。", { configPath: badUnknownCfg }), /未知字段/);

    const badTypeCfg = path.join(tmpDir, "bad-type.json");
    fs.writeFileSync(badTypeCfg, JSON.stringify({ presets: "fiction" }), "utf8");
    assert.throws(() => scanText("测试文本。", { configPath: badTypeCfg }), /字符串数组/);

    const subDir = path.join(tmpDir, "book", "chapters");
    fs.mkdirSync(subDir, { recursive: true });
    fs.writeFileSync(
      path.join(tmpDir, "book", "custom.json"),
      JSON.stringify({
        id: "book-style",
        hardPatterns: [{ id: "book-ban", pattern: "量子波动", hint: "换词" }],
      }),
    );
    fs.writeFileSync(
      path.join(tmpDir, "book", ".zh-anti-slop.json"),
      JSON.stringify({
        presets: ["fiction"],
        customPresetPath: "./custom.json",
        ignoreTerms: ["艾丝翠德"],
        bannedPhrases: ["禁忌词甲"],
        disabledChecks: ["book-ban"],
      }),
      "utf8",
    );
    const chapterPath = path.join(subDir, "01.md");
    fs.writeFileSync(chapterPath, "艾丝翠德看着量子波动和禁忌词甲。\n", "utf8");

    const autoCfgRes = scanFile(chapterPath);
    assert.ok(autoCfgRes.projectConfigPath?.endsWith(".zh-anti-slop.json"));
    assert.deepEqual(autoCfgRes.analysis.activePresets, ["fiction", "book-style"]);
    assert.ok(!autoCfgRes.analysis.diagnostics.some((h) => h.id === "book-ban"));
    assert.ok(autoCfgRes.analysis.diagnostics.some((h) => h.pass === "hardPattern" && h.match === "禁忌词甲"));

    // Custom relPath on scanText does not hijack config discovery directory
    const decoupledRes = scanText("艾丝翠德看着量子波动。\n", {
      relPath: chapterPath,
    });
    assert.equal(decoupledRes.projectConfigPath, null);
    assert.deepEqual(decoupledRes.analysis.activePresets, []);

    const noCfgRes = scanFile(chapterPath, { noProjectConfig: true });
    assert.equal(noCfgRes.projectConfigPath, null);
    assert.deepEqual(noCfgRes.analysis.activePresets, []);

    // Explicit empty bannedPhrasesFile disables project-level bannedPhrasesFile while keeping other project config
    const projBannedFile = path.join(tmpDir, "book", "proj-banned.txt");
    fs.writeFileSync(projBannedFile, "项目文件禁词\n", "utf8");
    fs.writeFileSync(
      path.join(tmpDir, "book", ".zh-anti-slop.json"),
      JSON.stringify({
        presets: ["fiction"],
        bannedPhrases: ["禁忌词甲"],
        bannedPhrasesFile: "./proj-banned.txt",
      }),
      "utf8",
    );
    const fileBannedChapter = path.join(subDir, "02.md");
    fs.writeFileSync(fileBannedChapter, "这里有项目文件禁词，也有禁忌词甲。\n", "utf8");
    const withProjFileRes = scanFile(fileBannedChapter);
    assert.ok(withProjFileRes.analysis.diagnostics.some((d) => d.match === "项目文件禁词"));
    assert.ok(withProjFileRes.analysis.diagnostics.some((d) => d.match === "禁忌词甲"));
    const disabledProjFileRes = scanFile(fileBannedChapter, { bannedPhrasesFile: "" });
    assert.deepEqual(disabledProjFileRes.analysis.activePresets, ["fiction"]);
    assert.ok(!disabledProjFileRes.analysis.diagnostics.some((d) => d.match === "项目文件禁词"));
    assert.ok(disabledProjFileRes.analysis.diagnostics.some((d) => d.match === "禁忌词甲"));

    // Zero consistently disables threshold checks
    const zeroOv = path.join(tmpDir, "zero.json");
    fs.writeFileSync(
      zeroOv,
      JSON.stringify({
        rhythm: {
          minLongParagraphStreak: 0,
        },
        endings: {
          endingCheckLines: 0,
        },
        proximity: {
          minCount: 0,
        },
        crossDoc: {
          minG2: 0,
          minLogRatio: 0,
          minTotalCount: 0,
          phraseMinTotalCount: 0,
          budgetMinCoverage: 0,
          budgetWindowRatio: 0,
        },
      }),
      "utf8",
    );
    const flatText = [
      "他推开木门。",
      "他走进院子。",
      "他拿起水壶。",
      "他坐回木椅。",
      "他合上账本。",
    ].join("\n");
    for (const removed of [
      { endings: { minMattr100: 0.7 } },
      { endings: { maxDePer1k: 60 } },
      { endings: { maxDiPer1k: 12 } },
      { endings: { clusterMinCategories: 3 } },
      { endings: { clusterMinHits: 4 } },
      { rhythm: { minUniformSentenceStreak: 4 } },
      { rhythm: { minSentenceSameStartStreak: 4 } },
      { rhythm: { minSentenceSameEndStreak: 5 } },
      { rhythm: { maxParagraphChars: 480 } },
      { rhythm: { maxSentenceChars: 95 } },
      { rhythm: { minSameStartStreak: 4 } },
      { rhythm: { minStaccatoStreak: 4 } },
      { rhythm: { staccatoMaxChars: 10 } },
      { rhythm: { minSentenceLengthCV: 0.35 } },
      { rhythm: { minSentencesForCV: 25 } },
      { rhythm: { minLocalSentenceCV: 0.25 } },
      { rhythm: { localCVWindow: 12 } },
    ]) {
      assert.throws(() => parsePresetFile(removed, "removed-key"), /未知配置键/);
    }
    const zeroRes = scanText(flatText, { customPresetPath: zeroOv });
    assert.equal(zeroRes.analysis.diagnostics.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("built-in crossDoc stopWords are unique single Intl.Segmenter tokens", () => {
  const seg = new Intl.Segmenter("zh-CN", { granularity: "word" });
  for (const relPath of [
    "data/base.json",
    "data/presets/fiction.json",
    "data/presets/nonfiction.json",
  ]) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(relPath), "utf8")) as {
      crossDoc?: { stopWords?: string[] };
    };
    const list = raw.crossDoc?.stopWords ?? [];
    const seen = new Set<string>();
    for (const term of list) {
      assert.ok(!seen.has(term), `${relPath} crossDoc.stopWords 包含重复项「${term}」`);
      seen.add(term);
      const tokens = Array.from(seg.segment(term))
        .filter((item) => item.isWordLike)
        .map((item) => item.segment);
      assert.deepEqual(
        tokens,
        [term],
        `${relPath} crossDoc.stopWords「${term}」在当前分词器下被拆分为 ${JSON.stringify(tokens)}，不会生效`,
      );
    }
  }
});
