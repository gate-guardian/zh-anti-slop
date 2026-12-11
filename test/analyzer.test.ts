import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { scanText } from "../src/index.ts";

test("custom rules, bannedPhrases literal/regex/file, and clean Diagnostic structure", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-analyzer-"));
  try {
    const customOvPath = path.join(tmpDir, "custom.json");
    fs.writeFileSync(
      customOvPath,
      JSON.stringify({
        id: "wuxia",
        hardPatterns: [{ id: "wuxia-cliche", category: "武侠套话", pattern: "丹田一热", hint: "改写具体发力感" }],
      }),
    );
    const bannedFile = path.join(tmpDir, "banned.txt");
    fs.writeFileSync(bannedFile, "# comment\n魔幻现实\n");

    const res = scanText(
      "他丹田一热，想起魔幻现实中的 C++ 项目和暗号123，以及青衣剑客。",
      {
        customPresetPath: customOvPath,
        bannedPhrases: ["C++", "/暗号\\d+/", "青衣剑客"],
        bannedPhrasesFile: bannedFile,
      },
    );
    assert.ok(res.analysis.diagnostics.some((h) => h.pass === "hardPattern" && h.id === "wuxia-cliche"));
    assert.ok(res.analysis.diagnostics.some((h) => h.pass === "hardPattern" && h.match === "C++"));
    assert.ok(res.analysis.diagnostics.some((h) => h.pass === "hardPattern" && h.match === "暗号123"));
    assert.ok(res.analysis.diagnostics.some((h) => h.pass === "hardPattern" && h.match === "魔幻现实"));
    assert.ok(res.analysis.diagnostics.some((h) => h.pass === "hardPattern" && h.match === "青衣剑客"));
    assert.equal("diagnostics" in res, false);
    assert.equal("id" in res.analysis, false);
    assert.ok(
      res.analysis.diagnostics.every((d) => !("endLine" in d)),
    );
    assert.ok(
      res.analysis.diagnostics.every((d) => d.severity === "suggestion" || d.severity === "warning"),
    );
    assert.ok(
      res.analysis.diagnostics
        .filter((d) => d.pass === "hardPattern")
        .every((d) => d.severity === "warning"),
    );

    // Density severity differentiates suggestion (<1.5x maxPer1k) vs warning (>=1.5x maxPer1k)
    const mildOv = path.join(tmpDir, "mild-density.json");
    fs.writeFileSync(
      mildOv,
      JSON.stringify({
        densityBudgets: [
          {
            id: "test-mild",
            category: "词族",
            label: "测试词",
            scope: "narration",
            pattern: "甲乙",
            maxPer1k: 50,
            minCount: 2,
          },
        ],
      }),
    );
    const padChars = "春风吹过山坡上的老树与青草，小路弯向河岸和石桥边。"; // 24 Hanzi -> total ~28 Hanzi, per1k ≈ 71.4 (>50, <75)
    const mildRes = scanText(`甲乙和甲乙。${padChars}`, { customPresetPath: mildOv });
    const mildDiag = mildRes.analysis.diagnostics.find((d) => d.id === "test-mild");
    assert.equal(mildDiag?.severity, "suggestion");

    const highRes = scanText("甲乙，甲乙，甲乙，甲乙，今天天气很好。", { customPresetPath: mildOv });
    const highDiag = highRes.analysis.diagnostics.find((d) => d.id === "test-mild");
    assert.equal(highDiag?.severity, "warning");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("density budgets, narration scope denominator, and nonfiction budget overrides", () => {
  const highDialogueDoc = [
    "“先别说话。”“你确定吗？”“当然确定。”“那就走吧。”“好，现在出门。”“动作快点，别拖延。”“知道了，马上跟上。”",
    "他微微一怔，轻轻叹气，缓缓起身，淡淡扫了一眼，微微点头，轻轻关门。",
  ].join("\n");
  const denomRes = scanText(highDialogueDoc, { presets: ["fiction"] });
  const weakAdv = denomRes.analysis.densities.find((d) => d.id === "weak-adverb");
  assert.ok(weakAdv);
  assert.ok(denomRes.analysis.metrics.narrationHanzi < denomRes.analysis.metrics.totalHanzi);
  assert.ok(weakAdv.per1k > weakAdv.count / (denomRes.analysis.metrics.totalHanzi / 1000));

  // dash, exclamation, ellipsis, emoji-bullet, tech-jargon-family, calque-mannered-family
  const nfRes = scanText(
    [
      "✅ 第一条要点！",
      "🚀 第二条要点……",
      "💡 第三条要点！……",
      "该方案——不仅降低了心智负担，而且把状态透传给消费面并形成闭环。",
      "若出现异常——则在接管层做兜底让数据落盘。",
      "这是团队的铁律与基石，按照蓝图解锁新能力并拥抱变化，紧盯指标按下加速键。",
    ].join("\n"),
    { presets: ["nonfiction"] },
  );
  for (const id of [
    "dash",
    "exclamation",
    "ellipsis",
    "emoji-bullet",
    "tech-jargon-family",
    "calque-mannered-family",
  ]) {
    const entry = nfRes.analysis.densities.find((d) => d.id === id);
    assert.ok(entry && entry.exceeded, `expected ${id} to exceed`);
  }
  for (const id of [
    "wen-family",
    "reflex-opener",
    "daizhe-mood",
    "while-glue",
    "lingren-feeling",
    "body-tic-family",
    "nominalized-verb",
  ]) {
    assert.ok(!nfRes.analysis.densities.some((d) => d.id === id), `nonfiction 不应包含 ${id}`);
  }
});

test("rhythm streaks, proximity repeats, and antithesis false-positive guard", () => {
  const rhythmDoc = [
    "既然她已经出发，又何必再去催促。",
    "几分钟后他又看表，又过几分钟门开了，再等几分钟才散场。",
    "他推开木门，走进院子。",
    "<!-- 隔开一条注释 -->",
    "他拿起水壶，倒了半杯茶。",
    "他坐回椅子，翻看账本。",
    "他合上账本，吹灭油灯。",
    "滚烫的铜锁贴着虎口，滚烫的门环又一次烫到指尖，最后那枚滚烫的钥匙掉在青砖上。",
    "他停下脚步。他抬头看门。他伸手敲门。门忽然开了。走廊吹出风。",
    "- 一号。",
    "- 二号。",
    "- 三号。",
    "- 四号。",
  ].join("\n");
  const res = scanText(rhythmDoc, { presets: ["fiction"] });
  assert.equal(res.analysis.densities.find((d) => d.id === "antithesis-skeleton")?.count, 0);
  const shortRepeats = res.analysis.diagnostics.filter((d) => d.id === "proximity-repeat");
  assert.ok(!shortRepeats.some((r) => r.match === "几分"));
  assert.ok(shortRepeats.some((r) => r.match === "滚烫" && r.detail.includes("3 次")));

  const baseRepeatDoc = [
    "这套结构仿佛随时要散，窗框仿佛也在抖动，连门栓仿佛都松了半寸。",
    "滚烫的铜锁贴着虎口，滚烫的门环又一次烫到指尖，滚烫的钥匙掉在地上。",
    "他立刻起身，立刻开门，立刻走出去，随后顺手关门，顺手落锁，顺手放回钥匙。",
  ].join("\n");
  const baseRepeatRes = scanText(baseRepeatDoc, { presets: ["fiction"] });
  const baseShort = baseRepeatRes.analysis.diagnostics.filter((d) => d.id === "proximity-repeat");
  assert.ok(baseShort.some((r) => r.match === "仿佛" && r.detail.includes("3 次")));
  assert.ok(!baseShort.some((r) => r.match === "立刻" || r.match === "顺手"));

  const bareRepeatRes = scanText(baseRepeatDoc);
  const bareShort = bareRepeatRes.analysis.diagnostics.filter((d) => d.id === "proximity-repeat");
  assert.ok(bareShort.some((r) => r.match === "仿佛" && r.detail.includes("3 次")));
  assert.ok(!bareShort.some((r) => r.match === "滚烫"));

  // Short-range repeat resets across headings and fenced code blocks, and counts newline length
  const crossSectionDoc = [
    "滚烫的铜锁贴在门上。",
    "## 第二节",
    "滚烫的铁锅放在灶台。",
    "```md",
    "代码块",
    "```",
    "滚烫的茶壶端上桌。",
  ].join("\n");
  const crossSectionRes = scanText(crossSectionDoc, { presets: ["fiction"] });
  assert.equal(crossSectionRes.analysis.diagnostics.filter((d) => d.id === "proximity-repeat").length, 0);

  const exactNewlineGapDoc = ["滚烫的茶。", "a".repeat(230), "滚烫的杯。", "滚烫的碗。"].join("\n");
  const gapRes = scanText(exactNewlineGapDoc, { presets: ["fiction"] });
  assert.equal(gapRes.analysis.diagnostics.filter((d) => d.id === "proximity-repeat").length, 0);

  // Dedupe: when weak-adverb already exceeds density budget, proximity-repeat for "缓缓" is suppressed and all lines merge
  const dedupeDoc = [
    "她缓缓抬头。",
    "她缓缓开口。",
    "她缓缓放下茶杯，又轻轻叹气，微微点头，默默转身。",
    "清晨风吹过院墙下的老槐树，木门吱呀半掩，桌上摆着粗瓷茶碗与铜钥匙。",
  ].join("\n");
  const dedupeRes = scanText(dedupeDoc);
  const weakAdvDiag = dedupeRes.analysis.diagnostics.find((d) => d.id === "weak-adverb");
  assert.ok(weakAdvDiag);
  assert.deepEqual(weakAdvDiag.lines, [1, 2, 3]);
  assert.equal("endLine" in weakAdvDiag, false);
  assert.equal(
    dedupeRes.analysis.diagnostics.some((d) => d.id === "proximity-repeat" && d.match === "缓缓"),
    false,
  );

  // Overlapping proximity windows merge into a single hotspot with all hit line numbers
  const pad95 = "a".repeat(95);
  const slidingDoc = [
    `滚烫的茶。${pad95}`,
    `滚烫的杯。${pad95}`,
    `滚烫的碗。${pad95}`,
    `滚烫的壶。${pad95}`,
    "滚烫的锅。",
  ].join("\n");
  const slidingRes = scanText(slidingDoc, { presets: ["fiction"] });
  const slidingShort = slidingRes.analysis.diagnostics.filter(
    (d) => d.id === "proximity-repeat" && d.match === "滚烫",
  );
  assert.equal(slidingShort.length, 1);
  assert.equal(slidingShort[0]?.severity, "warning");
  assert.equal(slidingShort[0]?.line, 1);
  assert.deepEqual(slidingShort[0]?.lines, [1, 2, 3, 4, 5]);
  assert.equal("endLine" in (slidingShort[0] ?? {}), false);
  assert.ok(slidingShort[0]?.detail.includes("5 次"));

  // long-paragraph-streak emits lines[] without endLine and uses warningRatio severity
  const longPara = "清晨风吹过院墙下的老槐树，木门吱呀半掩，桌上摆着粗瓷茶碗与铜钥匙。".repeat(9);
  const longParaRes = scanText([longPara, longPara, longPara, longPara].join("\n"));
  const longParaDiag = longParaRes.analysis.diagnostics.find((d) => d.id === "long-paragraph-streak");
  assert.ok(longParaDiag);
  assert.equal(longParaDiag.line, 1);
  assert.deepEqual(longParaDiag.lines, [1, 2, 3, 4]);
  assert.equal("endLine" in longParaDiag, false);
});

test("dialogue-isolated narration sentence metrics and removed rhythm/cluster detectors", () => {
  const shortNarrationDoc = [
    ...Array.from({ length: 15 }, () => "他推开木门走进屋里。"),
    "「走！」",
  ].join("\n");
  const shortRes = scanText(shortNarrationDoc, { presets: ["fiction"] });
  assert.equal(shortRes.analysis.metrics.sentenceCount, 15);
  assert.equal("sentenceLenCV" in shortRes.analysis.metrics, false);
  assert.equal("lowBurstiness" in shortRes.analysis.metrics, false);
  assert.equal(shortRes.analysis.diagnostics.some((d) => d.id === "low-burstiness"), false);

  const flatNarrationWithDialogue = [
    ...Array.from({ length: 25 }, () => "他推开木门走进屋里。"),
    "「走！」",
    "「去哪儿呢，这么急急忙忙连外套都不穿？」",
  ].join("\n");
  const flatRes = scanText(flatNarrationWithDialogue, { presets: ["fiction"] });
  assert.equal(flatRes.analysis.metrics.sentenceCount, 25);
  assert.equal(flatRes.analysis.metrics.avgSentenceLen, 9);
  assert.equal(flatRes.analysis.diagnostics.some((d) => d.id === "low-burstiness"), false);
  assert.equal(flatRes.analysis.diagnostics.some((d) => d.id === "local-burstiness"), false);

  const clusterLikeDoc = [
    "清晨风吹过长街，院墙外早点摊支起热锅，行人踩着晨雾走过石桥。",
    "那是一条仿佛没有尽头的长廊，他忍不住下意识放轻呼吸，喉结滚动间似乎听见微弱响动。",
  ].join("\n");
  const clusterLikeRes = scanText(clusterLikeDoc, { presets: ["fiction"] });
  assert.equal(clusterLikeRes.analysis.diagnostics.some((d) => d.id === "paragraph-cluster"), false);
});

test("expanded syntax patterns, structural rhythm breaks, rule severity, and zero-width continue", () => {
  // 1. Single-pronoun de-modifier-chain, comma while-glue, extended antithesis, and removed 恰恰
  const syntaxRes = scanText(
    [
      "他的冰冷的眼神落在门框上。",
      "她一边收拾碗筷，一边低声嘀咕。",
      "他既不慌张，也不退缩。",
      "这套方案不仅提速，更省内存。",
      "此举既有速度，又有安全。",
      "即便她已经出发，又何必再去催促。",
      "这恰恰说明问题不在这里。",
    ].join("\n"),
    { presets: ["fiction"] },
  );
  assert.equal(syntaxRes.analysis.densities.find((d) => d.id === "de-modifier-chain")?.count, 1);
  assert.equal(syntaxRes.analysis.densities.find((d) => d.id === "while-glue")?.count, 1);
  assert.equal(syntaxRes.analysis.densities.find((d) => d.id === "antithesis-skeleton")?.count, 3);
  assert.equal(syntaxRes.analysis.densities.some((d) => d.id === "action-glue-family"), false);

  // 2. Headings/code fences break longParagraphStreaks
  const longPara = "清晨风吹过院墙下的老槐树，木门吱呀半掩，桌上摆着粗瓷茶碗与铜钥匙。".repeat(9);
  const breakDoc = [
    longPara,
    longPara,
    "## 小节标题",
    longPara,
    longPara,
  ].join("\n");
  const breakRes = scanText(breakDoc);
  assert.equal(breakRes.analysis.diagnostics.filter((d) => d.id === "long-paragraph-streak").length, 0);

  // 3. Custom rule severity ("suggestion" vs default "warning") and zero-width match continuation
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-rule-sev-"));
  try {
    const ovPath = path.join(tmpDir, "rules.json");
    fs.writeFileSync(
      ovPath,
      JSON.stringify({
        hardPatterns: [
          { id: "mild-rule", scope: "narration", severity: "suggestion", pattern: "抱拳朗声道", hint: "suggestion" },
          { id: "lookbehind-or", scope: "all", pattern: "(?<=甲)|乙", hint: "zero-width safe" },
        ],
      }),
      "utf8",
    );
    const ruleRes = scanText("他抱拳朗声道，随后写下甲和乙。", { customPresetPath: ovPath });
    const mildHit = ruleRes.analysis.diagnostics.find((d) => d.id === "mild-rule");
    const lookHit = ruleRes.analysis.diagnostics.find((d) => d.id === "lookbehind-or");
    assert.equal(mildHit?.severity, "suggestion");
    assert.equal(lookHit?.severity, "warning");
    assert.equal(lookHit?.match, "乙");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("european-passive and nominalized-verb rules", () => {
  const filler =
    "清晨风吹过长街，石板路上留着昨夜水渍，屋檐水滴顺着木槽慢慢滑落，院墙外早点摊已经支起热锅，几名行人踩着晨雾走过石桥。";
  const cleanPassiveFiller =
    "屋里的人先盖好被子，再躲在植被后面听脚步声，最后虽然被迫接受调令，衣角却仍被雨水浸湿。";
  const passiveText = [
    "这套方案很快被大家所熟知，后续流程也被团队进行了排查，关键参数则被系统予以调整。",
    cleanPassiveFiller,
    filler,
    filler,
    filler,
    filler,
    filler,
  ].join("\n");
  const passiveRes = scanText(passiveText);
  const passiveBudget = passiveRes.analysis.densities.find((d) => d.id === "european-passive");
  assert.equal(passiveBudget?.count, 3);
  assert.ok(passiveRes.analysis.diagnostics.some((d) => d.id === "european-passive"));

  const nominalText = [
    "会议上他们先进行了仔细观察，再做出了明确决定，随后作出了全面部署，并对方案予以了充分肯定。",
    filler,
    filler,
    filler,
    filler,
    filler,
  ].join("\n");
  const nominalRes = scanText(nominalText, { presets: ["fiction"] });
  const nominalBudget = nominalRes.analysis.densities.find((d) => d.id === "nominalized-verb");
  assert.equal(nominalBudget?.count, 4);
  assert.ok(nominalRes.analysis.diagnostics.some((d) => d.id === "nominalized-verb"));

  // nominalized-verb lives in fiction preset; omitted in bare base and nonfiction
  const nominalBaseRes = scanText(nominalText);
  assert.equal(nominalBaseRes.analysis.densities.some((d) => d.id === "nominalized-verb"), false);
  const nominalNfRes = scanText(nominalText, { presets: ["nonfiction"] });
  assert.equal(nominalNfRes.analysis.densities.some((d) => d.id === "nominalized-verb"), false);
  assert.equal(nominalNfRes.analysis.diagnostics.some((d) => d.id === "nominalized-verb"), false);
});

test("frontier AI budget expansions and thresholds", () => {
  const filler =
    "清晨风吹过长街，石板路上留着昨夜水渍，屋檐水滴顺着木槽慢慢滑落，院墙外早点摊已经支起热锅，几名行人踩着晨雾走过石桥。";

  const antiText = [
    "这不再是单纯的失误，而是整条产线的结构性隐患。",
    "真正的差距不在于速度快慢，而在于收尾是否扎实。",
    "桌上的账册不是原件，也不是抄本。",
    filler,
    filler,
    filler,
    filler,
    filler,
  ].join("\n");
  const antiRes = scanText(antiText);
  assert.equal(antiRes.analysis.densities.find((d) => d.id === "antithesis-skeleton")?.count, 3);
  assert.ok(antiRes.analysis.diagnostics.some((d) => d.id === "antithesis-skeleton"));

  const simileText = [
    "水面像薄玻璃一样裂开几道细纹，远处路灯似乎退后半步，雾气如同棉絮压在屋顶，风声仿佛隔着水波传来。",
    filler,
    filler,
    filler,
    filler,
    filler,
  ].join("\n");
  const simileRes = scanText(simileText);
  assert.equal(simileRes.analysis.densities.find((d) => d.id === "simile-hedge")?.count, 4);
  assert.ok(simileRes.analysis.diagnostics.some((d) => d.id === "simile-hedge"));

  const weakAdvText = [
    "夜色悄然落定，院子静静敞着木门，守夜人默默核对名单，远处隐约传来钟声，她轻轻合上抽屉，脚步缓缓停在台阶前。",
    "机房报错提示参数异常，但日志里没有异常波动，团队复核了全部异常记录与异常状态码。",
    filler,
    filler,
    filler,
    filler,
  ].join("\n");
  const weakAdvRes = scanText(weakAdvText);
  assert.equal(weakAdvRes.analysis.densities.find((d) => d.id === "weak-adverb")?.count, 6);
  assert.ok(weakAdvRes.analysis.diagnostics.some((d) => d.id === "weak-adverb"));

  const bodyTicText = [
    "他瞳孔微微一缩，握紧的指节发出轻响，转眼又垂下眼底，只是发红的眼眶藏不住情绪。",
    filler,
    filler,
    filler,
    filler,
    filler,
  ].join("\n");
  const bodyTicRes = scanText(bodyTicText, { presets: ["fiction"] });
  assert.equal(bodyTicRes.analysis.densities.find((d) => d.id === "body-tic-family")?.count, 4);
  assert.ok(bodyTicRes.analysis.diagnostics.some((d) => d.id === "body-tic-family"));
});

test("ending-elevation and fiction/nonfiction preset budgets", () => {
  // 1. ending-elevation fires in fiction for trailing lines >= 400 Hanzi, inactive in bare base & nonfiction
  const filler =
    "清晨风吹过长街，石板路上留着昨夜水渍，屋檐水滴顺着木槽慢慢滑落，院墙外早点摊已经支起热锅，几名行人踩着晨雾走过石桥。";
  const endingDoc = [
    ...Array.from({ length: 8 }, () => filler),
    "他知道，从这一刻起，一切都将彻底改变。",
  ].join("\n");
  const baseEndRes = scanText(endingDoc);
  assert.equal(baseEndRes.analysis.diagnostics.some((d) => d.id === "ending-elevation"), false);
  const ficEndRes = scanText(endingDoc, { presets: ["fiction"] });
  assert.ok(ficEndRes.analysis.diagnostics.some((d) => d.id === "ending-elevation" && d.line === 9));
  const nfEndRes = scanText(endingDoc, { presets: ["nonfiction"] });
  assert.equal(nfEndRes.analysis.diagnostics.some((d) => d.id === "ending-elevation"), false);

  // endings.endingMinHanzi can be overridden to 0 for short documents
  const tmpMinDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-end-min-"));
  try {
    const shortEndOv = path.join(tmpMinDir, "end-min.json");
    fs.writeFileSync(shortEndOv, JSON.stringify({ endings: { endingMinHanzi: 0 } }), "utf8");
    const shortEndRes = scanText("他知道，从这一刻起，一切都将彻底改变。", {
      presets: ["fiction"],
      customPresetPath: shortEndOv,
    });
    assert.ok(shortEndRes.analysis.diagnostics.some((d) => d.id === "ending-elevation"));
  } finally {
    fs.rmSync(tmpMinDir, { recursive: true, force: true });
  }

  // 2. Fiction preset budgets: fiction-micro-cliche, dialogue-tag-cliche, dialogue-bookish, fiction-telling-cliche
  const ficDoc = [
    "她嘴角勾起一抹浅笑，另一人眼底闪过一丝疑虑，两人沉默了三秒后，令人震惊的是桌上钥匙不见了。",
    "他淡淡地说道，随后老掌柜平静开口回应。",
    "「然而事实并非如此简单，因此必须换句话说。」",
    "「与此同时，总而言之这笔账归根结底归你管。」",
    ...Array.from({ length: 5 }, () => filler),
  ].join("\n");
  const ficRes = scanText(ficDoc, { presets: ["fiction"] });
  for (const id of [
    "fiction-micro-cliche",
    "dialogue-tag-cliche",
    "dialogue-bookish",
    "fiction-telling-cliche",
  ]) {
    assert.ok(
      ficRes.analysis.diagnostics.some((d) => d.id === id),
      `expected fiction preset diagnostic ${id}`,
    );
  }

  // 6. Skill-absorbed rules across base / fiction / nonfiction
  const absorbedBaseAnti = scanText("屋里的人没有喊冤，取而代之的是长久沉默。");
  assert.equal(absorbedBaseAnti.analysis.densities.find((d) => d.id === "antithesis-skeleton")?.count, 1);

  const absorbedNfDoc = [
    "在当今时代，值得一提的是这套底座已经打通链路并实现商业闭环，不仅对齐了颗粒度，而且形成了降维打击，上游也保持无感知。",
    "换句话说，问题背后的底层逻辑清晰可见，总而言之这确实是一个里程碑。",
    ...Array.from({ length: 7 }, () => filler),
    "综上所述，这套改造已经稳定运行，希望对你有帮助。",
  ].join("\n");
  const absorbedNfRes = scanText(absorbedNfDoc, { presets: ["nonfiction"] });
  assert.ok((absorbedNfRes.analysis.densities.find((d) => d.id === "tech-jargon-family")?.count ?? 0) >= 5);
  assert.ok(absorbedNfRes.analysis.diagnostics.some((d) => d.id === "tech-jargon-family"));
  assert.equal(absorbedNfRes.analysis.densities.find((d) => d.id === "calque-mannered-family")?.count, 1);
  assert.ok((absorbedNfRes.analysis.densities.find((d) => d.id === "nonfiction-filler-cliche")?.count ?? 0) >= 4);
  assert.ok(absorbedNfRes.analysis.diagnostics.some((d) => d.id === "nonfiction-filler-cliche"));
  assert.ok(absorbedNfRes.analysis.diagnostics.some((d) => d.id === "ending-elevation"));
  assert.equal(absorbedNfRes.analysis.densities.some((d) => d.id === "translationese-frame"), false);

  const absorbedFicDoc = [
    "她唇角一抿，眉宇微沉，指腹扣住门沿，眼眸闪过一丝犹疑，似笑非笑地盯着他瞳孔骤缩。",
    "他三分薄凉七分漫不经心地推开名为旧档案室的木门，而账本上只写了三分之一和七分之二的份额。",
    "面对盘问她倒没见半点慌张，神色没有丝毫动摇，反倒如此紧张以至于磕翻了青瓷杯。",
    ...Array.from({ length: 5 }, () => filler),
  ].join("\n");
  const absorbedFicRes = scanText(absorbedFicDoc, { presets: ["fiction"] });
  assert.equal(absorbedFicRes.analysis.densities.find((d) => d.id === "body-tic-family")?.count, 5);
  assert.equal(absorbedFicRes.analysis.densities.find((d) => d.id === "fiction-micro-cliche")?.count, 4);
  assert.equal(absorbedFicRes.analysis.densities.find((d) => d.id === "fiction-telling-cliche")?.count, 2);
  assert.equal(absorbedFicRes.analysis.densities.find((d) => d.id === "translationese-frame")?.count, 2);
  assert.ok(absorbedFicRes.analysis.diagnostics.some((d) => d.id === "translationese-frame"));

  const absorbedBodyDoc = [
    "她缩在墙角缩成小小一团，像一只受惊的小兽，眼泪像珍珠般一颗颗往下掉，指甲掐进掌心。",
    "他单薄的衣衫下锁骨与肋骨轮廓分明，迎面骨上还留着一道旧疤。",
    ...Array.from({ length: 5 }, () => filler),
  ].join("\n");
  const absorbedBodyRes = scanText(absorbedBodyDoc, { presets: ["fiction"] });
  assert.equal(absorbedBodyRes.analysis.densities.find((d) => d.id === "body-tic-family")?.count, 4);
  assert.equal(absorbedBodyRes.analysis.densities.find((d) => d.id === "fiction-micro-cliche")?.count, 2);
  assert.ok(absorbedBodyRes.analysis.diagnostics.some((d) => d.id === "body-tic-family"));

  const absorbedNyDoc = [
    "他身上一股雪松混着苦橙的味道，目光像不见底的寒潭，指尖搔过她的心尖。",
    "空气安静得落针可闻，她呼吸一滞，心脏漏了一拍。",
    "他体内的多巴胺与肾上腺素一起升高，条件反射般地建起心理防线，领地意识让磁场都变了。",
    ...Array.from({ length: 5 }, () => filler),
  ].join("\n");
  const absorbedNyRes = scanText(absorbedNyDoc, { presets: ["fiction"] });
  assert.equal(absorbedNyRes.analysis.densities.find((d) => d.id === "fiction-micro-cliche")?.count, 7);
  assert.equal(absorbedNyRes.analysis.densities.find((d) => d.id === "jargon-science")?.count, 6);
  assert.ok(absorbedNyRes.analysis.diagnostics.some((d) => d.id === "jargon-science"));

  const absorbedSkipDoc = [
    "她转身把信纸压平。",
    "<details>",
    "<summary>前情</summary>",
    "眼底闪过一丝情绪，空气仿佛凝固，他喉结滚动。",
    "</details>",
    "",
    "她眼底闪过一丝犹疑，喉结滚动。",
    ...Array.from({ length: 4 }, () => filler),
  ].join("\n");
  const absorbedSkipRes = scanText(absorbedSkipDoc, { presets: ["fiction"] });
  assert.equal(absorbedSkipRes.analysis.densities.find((d) => d.id === "fiction-micro-cliche")?.count, 2);

  const absorbedEndQDoc = [
    ...Array.from({ length: 8 }, () => filler),
    "他把信纸折好塞回抽屉，吹灭了灯。你打算怎么办？",
  ].join("\n");
  const absorbedEndQRes = scanText(absorbedEndQDoc, { presets: ["fiction"] });
  assert.ok(absorbedEndQRes.analysis.diagnostics.some((d) => d.id === "ending-elevation"));

  const absorbedNyOffRes = scanText(absorbedNyDoc, {
    presets: ["fiction"],
    disabledChecks: ["jargon-science"],
  });
  assert.equal(
    absorbedNyOffRes.analysis.densities.find((d) => d.id === "jargon-science"),
    undefined,
  );
  assert.ok(!absorbedNyOffRes.analysis.diagnostics.some((d) => d.id === "jargon-science"));
  const absorbedEndQOffRes = scanText(absorbedEndQDoc, {
    presets: ["fiction"],
    disabledChecks: ["ending-elevation"],
  });
  assert.ok(!absorbedEndQOffRes.analysis.diagnostics.some((d) => d.id === "ending-elevation"));

  const absorbedFmtDoc = [
    "上午先对齐参数口径。",
    "---",
    "下午联调接口。",
    "---",
    "- **要点**：先写清调用条件。",
    "- **注意**：返回值要做判空。",
    "- **边界**：异常走默认分支。",
    ...Array.from({ length: 6 }, () => filler),
  ].join("\n");
  const absorbedFmtRes = scanText(absorbedFmtDoc, { presets: ["nonfiction"] });
  assert.equal(absorbedFmtRes.analysis.densities.find((d) => d.id === "list-bold-label")?.count, 3);
  const hruleDiag = absorbedFmtRes.analysis.diagnostics.find((d) => d.id === "hrule-streak");
  assert.ok(hruleDiag);
  assert.deepEqual(hruleDiag.lines, [2, 4]);
  assert.ok(absorbedFmtRes.analysis.diagnostics.some((d) => d.id === "list-bold-label"));
  const baseFmtRes = scanText(absorbedFmtDoc);
  assert.equal(baseFmtRes.analysis.diagnostics.some((d) => d.id === "hrule-streak"), false);

  const absorbedGenericRes = scanText("这段逻辑严禁绕过校验，配置项严禁缺省，上线前严禁跳过回归。", {
    presets: ["nonfiction"],
  });
  assert.ok(
    absorbedGenericRes.analysis.diagnostics.some(
      (d) => d.id === "proximity-repeat" && d.match === "严禁",
    ),
  );

  const absorbedHedgeRes = scanText("这项调整也许可能会减少读取时间，目前尚未验证。");
  const hedgeDiag = absorbedHedgeRes.analysis.diagnostics.find((d) => d.id === "hedge-stack");
  assert.ok(hedgeDiag);
  assert.equal(hedgeDiag.severity, "suggestion");
  assert.equal(hedgeDiag.pass, "hardPattern");
  const absorbedHedgeCleanRes = scanText("这项调整可能减少读取时间，目前尚未验证。他也可能离开。");
  assert.equal(
    absorbedHedgeCleanRes.analysis.diagnostics.some((d) => d.id === "hedge-stack"),
    false,
  );
  const absorbedFillerRes = scanText(
    "这次更新彰显了团队的追求，标志着协作新时代的到来。好问题！希望对你有帮助。\n试想一下，本文将说明这件事意义重大。",
    { presets: ["nonfiction"] },
  );
  assert.equal(
    absorbedFillerRes.analysis.densities.find((d) => d.id === "nonfiction-filler-cliche")?.count,
    7,
  );

  // lieflat-less-ai-tone 吸收项（CC BY-NC 4.0，仅参考统计结论，词面自写）
  const absorbedLieflatCalqueRes = scanText(
    "当连接池耗尽时，新请求会排队等待。对于这种场景来说，扩容最直接。然而，预算并不允许。\n这是一个能够帮助团队在不增加人力的情况下显著提升审核速度的自动化工具。",
  );
  assert.ok(absorbedLieflatCalqueRes.analysis.diagnostics.some((d) => d.id === "dang-shi-clause"));
  assert.ok(absorbedLieflatCalqueRes.analysis.diagnostics.some((d) => d.id === "topic-shell"));
  assert.ok(absorbedLieflatCalqueRes.analysis.diagnostics.some((d) => d.id === "long-attributive"));
  const absorbedLieflatCalqueClean = scanText("连接池耗尽时，请求会排队。这种场景下扩容最直接。但是预算不允许。");
  assert.equal(
    absorbedLieflatCalqueClean.analysis.diagnostics.some((d) => d.id === "dang-shi-clause"),
    false,
  );

  const absorbedAnnouncerRes = scanText(
    "先说结论：方案可行。结论是：成本压不下来。原因如下：存量接口没有鉴权。",
    { presets: ["nonfiction"] },
  );
  assert.equal(
    absorbedAnnouncerRes.analysis.densities.find((d) => d.id === "announcer-colon")?.count,
    3,
  );
  assert.ok(absorbedAnnouncerRes.analysis.diagnostics.some((d) => d.id === "announcer-colon"));

  const absorbedSemicolonRes = scanText("方案可行；成本可控；周期可接受；团队支持；风险可控。");
  assert.equal(
    absorbedSemicolonRes.analysis.densities.find((d) => d.id === "semicolon")?.count,
    4,
  );
  assert.ok(absorbedSemicolonRes.analysis.diagnostics.some((d) => d.id === "semicolon"));

  const absorbedFlipRes = scanText(
    [
      "这套方案看似简单实则牵连很深。",
      "表面平静实际暗流涌动。",
      "你以为事情结束了其实只是开始。",
    ].join("\n"),
  );
  assert.ok(absorbedFlipRes.analysis.densities.find((d) => d.id === "antithesis-skeleton")?.count ?? 0 >= 3);

  const isoLine = (a: string, b: string, c: string) => `${a}。${b}。${c}。`;
  const absorbedIsoDoc = [
    isoLine("写入完成以后，状态更新了", "读取完成以后，缓存刷新了", "提交完成以后，索引重建了"),
    isoLine("配置加载以后，服务启动了", "依赖解析以后，模块挂载了", "连接建立以后，通道就绪了"),
    isoLine("校验通过以后，请求转发了", "鉴权通过以后，会话创建了", "审计通过以后，日志归档了"),
    isoLine("启动完成以后，端口监听了", "注册完成以后，路由生效了", "同步完成以后，副本对齐了"),
    isoLine("解析完成以后，模板渲染了", "压缩完成以后，资源下发了", "校验完成以后，缓存预热了"),
    isoLine("扫描完成以后，报告生成了", "比对完成以后，差异输出了", "归档完成以后，任务退出了"),
  ].join("\n");
  const absorbedIsoRes = scanText(absorbedIsoDoc);
  const isoDiag = absorbedIsoRes.analysis.diagnostics.find((d) => d.id === "isomorphic-triple");
  assert.ok(isoDiag);
  assert.deepEqual(isoDiag.lines, [1, 2, 3, 4, 5, 6]);
  assert.equal(isoDiag.severity, "warning");
  const absorbedIsoClean = scanText("写入完成以后，状态更新了。这一步通常很快。");
  assert.equal(
    absorbedIsoClean.analysis.diagnostics.some((d) => d.id === "isomorphic-triple"),
    false,
  );

  const pairLine = (a: string, b: string) => `${a}。${b}。`;
  const absorbedPairDoc = [
    pairLine("他推开了那扇木门，走进了走廊", "她合上了那本书，望向了雨幕"),
    pairLine("他推开了那扇木门，走进了走廊", "她合上了那本书，望向了雨幕"),
    pairLine("他推开了那扇木门，走进了走廊", "她合上了那本书，望向了雨幕"),
    pairLine("他推开了那扇木门，走进了走廊", "她合上了那本书，望向了雨幕"),
    pairLine("他推开了那扇木门，走进了走廊", "她合上了那本书，望向了雨幕"),
    "正常的段落在这里，内容各不相同。写法和节奏都在变化。",
    "另一个正常段落继续推进。句子长短交替出现。",
    "收尾段落平实交代背景。没有特殊结构。",
  ].join("\n");
  const absorbedPairRes = scanText(absorbedPairDoc);
  const pairDiag = absorbedPairRes.analysis.diagnostics.find((d) => d.id === "isomorphic-pair");
  assert.ok(pairDiag);
  assert.ok(pairDiag.lines?.length ?? 0 >= 5);
  const absorbedPairClean = scanText("他推开了那扇木门。她合上了那本书。完全不同的句子结构交替出现。");
  assert.equal(
    absorbedPairClean.analysis.diagnostics.some((d) => d.id === "isomorphic-pair"),
    false,
  );

  const absorbedHeadDoc = [
    "# 标题一",
    "正文第一段展开具体内容，字数足够撑起一小节。",
    "## 标题二",
    "正文第二段展开具体内容，字数足够撑起一小节。",
    "## 标题三",
    "正文第三段展开具体内容，字数足够撑起一小节。",
    "## 标题四",
    "正文第四段展开具体内容，字数足够撑起一小节。",
  ].join("\n");
  const headDiag = scanText(absorbedHeadDoc).analysis.diagnostics.find(
    (d) => d.id === "heading-density",
  );
  assert.ok(headDiag);
  assert.deepEqual(headDiag.lines?.length, 4);
  const absorbedHeadClean = scanText("整篇连写的正文段落，没有小标题切分。");
  assert.equal(
    absorbedHeadClean.analysis.diagnostics.some((d) => d.id === "heading-density"),
    false,
  );

  const absorbedTropesDoc = [
    "有专家指出这种模式行不通，业内人士认为应该观望。",
    "把它想象成一个漏斗就行，打个比方，数据从上面进下面出。",
    "尽管面临诸多挑战，团队依然推进了计划。",
    "他拒绝回答，仅此而已。",
    "数据从采集到清洗到建模整条链路。",
  ].join("\n");
  const tropeRes = scanText(absorbedTropesDoc, { presets: ["nonfiction"] });
  for (const id of [
    "vague-attribution",
    "patronizing-analogy",
    "acknowledge-dismiss",
    "comma-tail",
    "false-range",
  ]) {
    assert.ok(
      tropeRes.analysis.diagnostics.some((d) => d.id === id),
      `nonfiction 应命中 ${id}`,
    );
  }
  const absorbedTropesClean = scanText("张三教授指出该模式有局限，团队如实记录了具体困难。");
  for (const id of ["vague-attribution", "patronizing-analogy", "acknowledge-dismiss"]) {
    assert.equal(
      absorbedTropesClean.analysis.diagnostics.some((d) => d.id === id),
      false,
      `正常写法不应命中 ${id}`,
    );
  }

  const absorbedArrowDoc = "输入 → 处理 → 输出 → 存储 → 展示 → 归档。";
  const arrowRes = scanText(absorbedArrowDoc, { presets: ["nonfiction"] });
  assert.ok(arrowRes.analysis.diagnostics.some((d) => d.id === "unicode-arrow"));

  const absorbedWhDoc = [
    "## 为什么要重构",
    "",
    "正文段落展开足够字数撑起小节内容。",
    "",
    "## 如何落地实施",
    "",
    "正文段落继续展开足够字数撑起小节。",
  ].join("\n");
  const whDiag = scanText(absorbedWhDoc, { presets: ["nonfiction"] }).analysis.diagnostics.find(
    (d) => d.id === "wh-heading",
  );
  assert.ok(whDiag);
  assert.equal(whDiag.lines?.length, 2);
  assert.equal(
    scanText(absorbedWhDoc).analysis.diagnostics.some((d) => d.id === "wh-heading"),
    false,
  );

  const absorbedFragDoc = "他没说话。\n\n直接挂断。\n\n没回头。";
  const fragDiag = scanText(absorbedFragDoc, { presets: ["nonfiction"] }).analysis.diagnostics.find(
    (d) => d.id === "fragment-run",
  );
  assert.ok(fragDiag);
  assert.equal(fragDiag.severity, "suggestion");
  assert.equal(
    scanText(absorbedFragDoc).analysis.diagnostics.some((d) => d.id === "fragment-run"),
    false,
  );

  const absorbedDupDoc = [
    "这段足够长的重复句子会再出现一次，用来验证逐字重复。",
    "",
    "中间隔着一段正常内容，写法完全不同。",
    "",
    "这段足够长的重复句子会再出现一次，用来验证逐字重复。",
  ].join("\n");
  const dupDiag = scanText(absorbedDupDoc).analysis.diagnostics.find(
    (d) => d.id === "duplicate-block",
  );
  assert.ok(dupDiag);
  assert.deepEqual(dupDiag.lines, [1, 5]);
  const absorbedDupClean = scanText("每段内容各不相同。后面的写法持续推进，没有重复行文。");
  assert.equal(
    absorbedDupClean.analysis.diagnostics.some((d) => d.id === "duplicate-block"),
    false,
  );

  // cn-antislop 实测词面（fiction 预设）：DeepSeek 小说指纹
  const ficSlopDoc = [
    "夕阳把他的影子拉得很长，像一条融进暮色里的河。",
    "她话音未落，门就开了。掌心渗出细密的汗珠，他还是纹丝不动。",
    "陈默靠在椅背上，能听见自己的心跳声。陆沉没有回头。",
  ].join("\n");
  const ficSlopDiags = scanText(ficSlopDoc, { presets: ["fiction"] }).analysis.diagnostics;
  for (const id of ["de-hen-shell", "huayin-tag", "fiction-verb-tic", "model-default-name", "hear-self"]) {
    assert.ok(ficSlopDiags.some((d) => d.id === id), `fiction 词面 ${id} 应命中`);
    assert.equal(
      ficSlopDiags.find((d) => d.id === id)?.severity,
      "suggestion",
    );
  }
  const ficClean = scanText("他把灯吹灭，摸黑走出了院子。", { presets: ["fiction"] });
  assert.equal(
    ficClean.analysis.diagnostics.filter((d) =>
      ["de-hen-shell", "huayin-tag", "model-default-name"].includes(d.id),
    ).length,
    0,
  );
  const ficSingleName = scanText("陈默推开门走了出去，院子里的雪已经停了。", {
    presets: ["fiction"],
  });
  assert.equal(
    ficSingleName.analysis.diagnostics.some((d) => d.id === "model-default-name"),
    false,
    "单个池内名字不应命中（minCount=2 共现才报）",
  );

  // OUBIGFA 清单词面（nonfiction 预设）：评论腔句式壳
  const nfSlopDoc = [
    "我们先把这个话题拆开来看，再聊一聊背后的逻辑。",
    "真正可怕的是，没有人意识到问题的严重性。",
    "这套说辞不过是给利益输送披了一层遮羞布。",
    "舆论场的话语权争夺，本质上是一场宏大叙事。",
    "中药注射剂正卡在这条裂缝里，进退两难。",
  ].join("\n");
  const nfSlopDiags = scanText(nfSlopDoc, { presets: ["nonfiction"] }).analysis.diagnostics;
  for (const id of ["analyst-voice", "extreme-judgment", "dramatic-reveal", "pseudo-academic", "position-pinning"]) {
    assert.ok(nfSlopDiags.some((d) => d.id === id), `nonfiction 词面 ${id} 应命中`);
    assert.equal(
      nfSlopDiags.find((d) => d.id === id)?.severity,
      "suggestion",
    );
  }
  const nfClean = scanText("这个问题在文件里写了三年，执行权至今没有定。", {
    presets: ["nonfiction"],
  });
  assert.equal(
    nfClean.analysis.diagnostics.filter((d) =>
      ["extreme-judgment", "dramatic-reveal", "pseudo-academic", "position-pinning"].includes(d.id),
    ).length,
    0,
  );

  // 借自别行的暗喻词面（nonfiction 预设）
  const metaphorDoc = [
    "这场价格战是一场持久战，也是行业洗牌的攻坚战。",
    "补贴退坡暴露了商业模式的病灶，公司必须学会自我造血。",
    "新功能是他们的王牌，可惜对手先拿到了入场券。",
  ].join("\n");
  const metaphorDiags = scanText(metaphorDoc, { presets: ["nonfiction"] }).analysis.diagnostics;
  assert.ok(metaphorDiags.some((d) => d.id === "borrowed-metaphor"));
  assert.equal(
    metaphorDiags.find((d) => d.id === "borrowed-metaphor")?.severity,
    "suggestion",
  );
  const metaphorClean = scanText("补贴退坡后公司收入下滑，必须靠主营业务挣钱。", {
    presets: ["nonfiction"],
  });
  assert.equal(
    metaphorClean.analysis.diagnostics.some((d) => d.id === "borrowed-metaphor"),
    false,
  );

  // 此前零断言覆盖的检查项
  const announcerRes = scanText("说白了，这件事没人管。第二句接着往下说。");
  assert.ok(announcerRes.analysis.diagnostics.some((d) => d.id === "opener-announcer"));
  assert.equal(
    scanText("他把结论放在第一句，后面补证据。").analysis.diagnostics.some(
      (d) => d.id === "opener-announcer",
    ),
    false,
  );

  const vehicleRes = scanText("这套系统就像一位随时待命的私人秘书，替你盯着每一个指标。", {
    presets: ["nonfiction"],
  });
  assert.ok(vehicleRes.analysis.diagnostics.some((d) => d.id === "personified-vehicle"));
  assert.equal(
    scanText("系统每天汇总一次指标并推送结果。", { presets: ["nonfiction"] })
      .analysis.diagnostics.some((d) => d.id === "personified-vehicle"),
    false,
  );

  const ficNarrowDoc = [
    "他的手臂不受控制地抖了起来。",
    "她猛地一缩，退到了墙角。",
    "每一次呼吸都像在吞刀子。",
    "他的双腿像灌了铅一样沉。",
    "门后传来一阵沉闷的响声。",
    "「放手。」他沉声道。",
  ].join("\n");
  const ficNarrowDiags = scanText(ficNarrowDoc, { presets: ["fiction"] }).analysis.diagnostics;
  for (const id of [
    "uncontrolled-verb",
    "mengdi-jerk",
    "quantified-parallel",
    "guan-simile",
    "muffled-sound",
    "dao-tag-fancy",
  ]) {
    assert.ok(ficNarrowDiags.some((d) => d.id === id), `fiction 词面 ${id} 应命中`);
    assert.equal(
      ficNarrowDiags.find((d) => d.id === id)?.severity,
      "suggestion",
    );
  }
  const ficNarrowClean = scanText("他压低声音说完，转身出了门。", { presets: ["fiction"] });
  assert.equal(
    ficNarrowClean.analysis.diagnostics.filter((d) =>
      ["uncontrolled-verb", "mengdi-jerk", "muffled-sound", "dao-tag-fancy"].includes(d.id),
    ).length,
    0,
  );

});
