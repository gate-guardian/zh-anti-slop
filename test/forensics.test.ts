import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { scanForensics } from "../src/index.ts";

test("cross-document rolling window, ignoreTerms exclusion, and underscore inclusion", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-forensics-"));
  try {
    const body = (idx: number) =>
      [
        `第${idx}节清晨，雾气还未散尽。`,
        "老板蹲在炉灶边生火，柴禾潮湿，冒出刺鼻青烟。老板用铁钳拨开灰烬。",
        "姑娘端着陶盆走进院子，鞋子踩在湿泥上留下两串脚印。",
        "老板点点头，拍干净袖口上的木灰，姑娘拿出干布擦拭长刀。",
      ].join("\n");

    for (let i = 2; i <= 4; i += 1) {
      fs.writeFileSync(path.join(tmpDir, `0${i}-doc.md`), body(i), "utf8");
    }
    // Underscore-prefixed files are included; dot-prefixed hidden files are skipped
    fs.writeFileSync(path.join(tmpDir, "_01-doc.md"), body(1), "utf8");
    fs.writeFileSync(path.join(tmpDir, ".hidden.md"), body(99), "utf8");

    const f1 = scanForensics({
      directory: tmpDir,
      focusFile: "04-doc.md",
    });
    assert.equal(f1.files.length, 4);
    assert.ok(f1.files.some((f) => path.basename(f) === "_01-doc.md"));
    assert.ok(!f1.files.some((f) => path.basename(f) === ".hidden.md"));
    assert.equal(f1.crossReport.active, true);
    const boss = f1.crossReport.crutches.find((c) => c.term === "老板");
    assert.ok(boss);
    assert.ok(boss.dp >= 0 && boss.dp <= 1);
    assert.ok(boss.keynessG2 > 6.63);
    assert.ok(boss.logRatio >= 1.0);
    assert.ok(boss.score > 0);
    assert.ok(f1.focusAnalysis !== null);

    const f2 = scanForensics({
      directory: tmpDir,
      ignoreTerms: ["老板", "姑娘"],
    });
    assert.ok(!f2.crossReport.crutches.some((c) => c.term === "老板" || c.term === "姑娘"));

    // Window slicing keeps last 10 docs by default, or ends at focusFile
    const chaptersDir = path.join(tmpDir, "chapters");
    fs.mkdirSync(chaptersDir, { recursive: true });
    for (let i = 1; i <= 12; i += 1) {
      const num = String(i).padStart(2, "0");
      const term = i <= 2 ? "早章专属词" : "后章复现词";
      fs.writeFileSync(
        path.join(chaptersDir, `${num}.md`),
        `第${i}章正文。这里反复出现${term}，${term}又出现一次，${term}第三次出现。\n`,
        "utf8",
      );
    }
    const fWindow = scanForensics({ directory: chaptersDir });
    assert.equal(fWindow.files.length, 10);
    assert.equal(path.basename(fWindow.files[0] ?? ""), "03.md");
    assert.equal(fWindow.crossReport.windowSize, 10);
    assert.equal(fWindow.crossReport.windowLabels[0], "03.md");
    assert.ok(!fWindow.crossReport.crutches.some((c) => c.term === "早章专属词"));

    // focusFile with bannedPhrases/bannedPhrasesFile and unified warningRatio severity (focusCount 3 >= 2 * 1.5)
    const bannedFile = path.join(tmpDir, "banned.txt");
    fs.writeFileSync(bannedFile, "文件禁词甲\n", "utf8");
    fs.writeFileSync(
      path.join(chaptersDir, "12.md"),
      "第12章正文。这里反复出现后章复现词，后章复现词又出现一次，后章复现词第三次出现。这里有参数禁词乙和文件禁词甲。\n",
      "utf8",
    );
    const fFocusBanned = scanForensics({
      directory: chaptersDir,
      focusFile: "12.md",
      bannedPhrases: ["参数禁词乙"],
      bannedPhrasesFile: bannedFile,
    });
    assert.ok(fFocusBanned.focusDiagnostics.some((d) => d.pass === "hardPattern" && d.match === "参数禁词乙"));
    assert.ok(fFocusBanned.focusDiagnostics.some((d) => d.pass === "hardPattern" && d.match === "文件禁词甲"));
    const crutchFocusDiag = fFocusBanned.focusDiagnostics.find(
      (d) => d.pass === "cross-doc" && d.match === "复现",
    );
    assert.equal(crutchFocusDiag?.severity, "warning");
    assert.equal(crutchFocusDiag?.detail.includes("LogRatio"), false);
    assert.equal(crutchFocusDiag?.detail.includes("DP="), false);
    const phraseFocusDiag = fFocusBanned.focusDiagnostics.find(
      (d) => d.id === "cross-doc-phrase:后章复现",
    );
    assert.equal(phraseFocusDiag?.severity, "warning");
    assert.equal(phraseFocusDiag?.detail.includes("DP="), false);

    const fFirstFocus = scanForensics({ directory: chaptersDir, focusFile: "01.md" });
    assert.equal(fFirstFocus.crossReport.windowSize, 1);
    assert.equal(fFirstFocus.crossReport.active, false);
    assert.equal(fFirstFocus.focusAnalysis?.title, "01.md");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("focusFile requires explicit path without basename fuzzy matching", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-focus-"));
  try {
    const v1 = path.join(tmpDir, "vol1");
    const v2 = path.join(tmpDir, "vol2");
    fs.mkdirSync(v1, { recursive: true });
    fs.mkdirSync(v2, { recursive: true });
    fs.writeFileSync(path.join(v1, "01.md"), "卷一正文第一段，风吹过院子里的老槐树。\n", "utf8");
    fs.writeFileSync(path.join(v2, "01.md"), "卷二正文第二段，雨点敲在青瓦与铜铃上。\n", "utf8");
    fs.writeFileSync(path.join(v2, "02.md"), "卷二正文第三段，炉火把屋檐照得发亮。\n", "utf8");

    assert.throws(
      () => scanForensics({ directory: tmpDir, recursive: true, focusFile: "01.md" }),
      /不在本次文档列表中/,
    );

    const relFocus = scanForensics({
      directory: tmpDir,
      recursive: true,
      focusFile: path.join("vol2", "01.md"),
    });
    assert.equal(relFocus.crossReport.focusLabel, "01.md");
    assert.ok(relFocus.focusAnalysis?.relPath.endsWith(path.join("vol2", "01.md")));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("cross-document dispersion filtering and 2-3 gram phrase detection with overlap suppression", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-ngram-"));
  try {
    const filler = [
      "清晨风吹过院墙下的老槐树，木门吱呀半掩，桌上摆着粗瓷茶碗与铜钥匙。",
      "院角水缸盛满清水，屋檐滴答落下水珠，石阶缝里长出几簇青苔，远巷传来卖豆腐的梆子声。",
      "他放下木勺擦干手掌，推开窗棂往外看了一眼，青石板路上刚走过挑担子的货郎。",
    ].join("");
    const docs = [
      `${filler}他走上前时空气仿佛凝固，随后空气仿佛凝固。`,
      `${filler}对方停下脚步，空气仿佛凝固，很快又空气仿佛凝固。`,
      `${filler}灯火晃动间，屋里空气仿佛凝固，转身时空气仿佛凝固。`,
      `${filler}众人各自散去，唯独门外还留着半串脚印。`,
    ];
    // Concentrated burst term only in doc 0 should fail maxDP; uniform phrase should pass
    docs[0] = `${docs[0]} ${"翡翠，".repeat(15)}`;
    docs[1] = `${docs[1]} 翡翠`;
    docs[2] = `${docs[2]} 翡翠`;

    for (let i = 0; i < docs.length; i += 1) {
      fs.writeFileSync(path.join(tmpDir, `0${i + 1}.md`), `${docs[i]}\n`, "utf8");
    }

    const res = scanForensics({ directory: tmpDir, focusFile: "03.md" });
    assert.equal(res.crossReport.active, true);
    // Concentrated burst ("翡翠": [15, 1, 1, 0]) has high DP and is filtered out
    assert.ok(!res.crossReport.crutches.some((c) => c.term === "翡翠"));
    // 6-char 3-token phrase "空气仿佛凝固" is detected while shorter covered sub-phrases are suppressed
    assert.ok(res.crossReport.phrases.some((p) => p.term === "空气仿佛凝固"));
    assert.ok(!res.crossReport.phrases.some((p) => p.term === "空气仿佛"));
    assert.ok(
      res.focusDiagnostics.some(
        (d) => d.pass === "cross-doc" && d.id === "cross-doc-phrase:空气仿佛凝固",
      ),
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("cross-document phrase collocation G2 filters independent high-frequency pairs", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-phrase-g2-"));
  try {
    // Component words "青石" and "木门" each appear many times independently across filler sentences,
    // so an incidental 4 occurrences of "青石木门" lack collocation strength (low G2),
    // whereas "空气仿佛凝固" appears exclusively as a cohesive collocation (high G2).
    const filler = [
      "青石铺就小路，青石砌成井台，青石压住墙角，青石垫稳台阶，青石磨平门槛，青石立在庭前。",
      "木门挂着铜锁，木门隔开风声，木门映出灯影，木门挡住雨点，木门连着廊柱，木门对着院墙。",
      "青石旁边种着翠竹，木门对面摆着茶桌，老匠人擦干手掌坐在石凳上休息。",
    ].join("\n");
    for (let i = 1; i <= 4; i += 1) {
      const doc = [
        filler,
        "他走过青石木门时停了一步，空气仿佛凝固。",
        "夜风停在廊下，空气仿佛凝固。",
      ].join("\n");
      fs.writeFileSync(path.join(tmpDir, `0${i}.md`), doc, "utf8");
    }

    const res = scanForensics({ directory: tmpDir, focusFile: "04.md" });
    assert.ok(
      res.crossReport.phrases.some((p) => p.term === "空气仿佛凝固" && p.collocationG2 >= 10.83),
    );
    assert.ok(!res.crossReport.phrases.some((p) => p.term === "青石木门"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("forensics 2.0 cross-document budget aggregation and --focus mild hints", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-budget-forensics-"));
  try {
    const filler =
      "清晨风吹过院墙下的老槐树，木门吱呀半掩，桌上摆着粗瓷茶碗，他放下木勺推开窗棂看向青石板路，远巷传来梆子声。";
    // Each chapter hits antithesis-skeleton 2 times (< minCount 3), so single-doc scan passes,
    // while across 4 chapters the window density exceeds 1.2/1k and triggers forensics budget aggregation.
    const line =
      "这不是普通失误，而是整条产线隐患。真正的问题不在于速度，而在于收尾是否扎实。";
    for (let i = 1; i <= 4; i += 1) {
      const content = [line, filler, filler, filler, filler, filler, filler].join("\n");
      fs.writeFileSync(path.join(tmpDir, `ch0${i}.md`), content, "utf8");
    }

    const res = scanForensics({ directory: tmpDir, focusFile: "ch04.md" });
    const cluster = res.crossReport.budgetClusters.find((b) => b.id === "antithesis-skeleton");
    assert.ok(cluster);
    assert.equal(cluster.coveredDocs, 4);
    assert.equal(cluster.focusExceeded, false);
    assert.ok(res.crossReport.focusBudgetHits.some((b) => b.id === "antithesis-skeleton"));
    assert.ok(
      res.focusDiagnostics.some(
        (d) =>
          d.pass === "cross-doc" &&
          d.id === "cross-doc-budget:antithesis-skeleton" &&
          d.severity === "suggestion",
      ),
    );
    assert.ok(res.boardText.includes("跨章词族与句法预算聚集"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("forensics small-sample guards: minTotalCount, stopWords, and inner function-word fragments", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-slop-forensics-guards-"));
  try {
    const filler =
      "清晨风吹过院墙下的老槐树，木门吱呀半掩，桌上摆着粗瓷茶碗与铜钥匙。或者按实际步骤排成扁平列表，或者先用短句和带子句的长句核对。";
    const docs = [
      `${filler}命运的齿轮转动一次，命运的齿轮停在原地。`,
      `${filler}命运的齿轮又响了一声，命运的齿轮卡在门缝。`,
      `${filler}命运的齿轮慢慢咬合，命运的齿轮再次转起来。`,
      `${filler}门外风声停了下来，院里只剩水缸与石阶。`,
    ];
    for (let i = 0; i < docs.length; i += 1) {
      fs.writeFileSync(path.join(tmpDir, `doc0${i + 1}.md`), `${docs[i]}\n`, "utf8");
    }

    const res = scanForensics({ directory: tmpDir, presets: ["nonfiction"], noProjectConfig: true });
    assert.equal(res.crossReport.active, true);
    // Stop-word "或者" and low-total-count term/phrase ("扁平列表" total=3 < 4) are filtered out
    assert.ok(!res.crossReport.crutches.some((c) => c.term === "或者"));
    assert.ok(!res.crossReport.phrases.some((p) => p.term === "扁平列表"));
    // Broken fragment "子句的长" from "带子句的长句" is filtered out, while cohesive "命运的齿轮" (total=6) passes
    assert.ok(!res.crossReport.phrases.some((p) => p.term === "子句的长"));
    assert.ok(res.crossReport.phrases.some((p) => p.term === "命运的齿轮"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
