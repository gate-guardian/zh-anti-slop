import assert from "node:assert/strict";
import test from "node:test";
import { scanText } from "../src/index.ts";
import { formatCrossDocumentBoard } from "../src/report.ts";

test("text report renders from diagnostics without OK budget spam or metaphors", () => {
  const cleanRes = scanText("风吹门响。\n他推开木门走进院子，拎起水壶倒了一杯凉茶。\n");
  assert.ok(cleanRes.reportText.includes("CLEAN"));
  assert.equal(cleanRes.reportText.includes("统计概览："), false);
  assert.equal(cleanRes.reportText.includes("对话占比"), false);
  assert.ok(cleanRes.reportText.includes("无需为压数值而改稿"));
  assert.ok(!cleanRes.reportText.includes("叙述「的」密度"));
  assert.ok(!cleanRes.reportText.includes("「地」状语"));
  assert.ok(!cleanRes.reportText.includes("句长 CV="));
  assert.ok(!cleanRes.reportText.includes("MATTR"));
  assert.ok(!cleanRes.reportText.includes("字级重复"));
  assert.ok(!cleanRes.reportText.includes("[ OK ]"));
  assert.ok(!cleanRes.reportText.includes("跨文档"));

  const longFicText = Array.from({ length: 26 }, (_, i) =>
    i % 2 === 0 ? "风吹过木门。" : "他拎起铜壶倒了半杯凉茶坐在院里。",
  ).join("\n");
  const longFicRes = scanText(longFicText, { presets: ["fiction"] });
  assert.ok(!longFicRes.reportText.includes("句长 CV="));

  const longNfRes = scanText(longFicText, { presets: ["nonfiction"] });
  assert.ok(!longNfRes.reportText.includes("句长 CV="));

  const issueText = [
    "他推开木门走进院子，风声把灯火吹得摇晃，空气仿佛凝固。",
    "他拿起水壶倒了半杯茶。",
    "他坐回椅子翻看账本。",
    "他合上账本吹灭油灯。",
    "滚烫的铜锁贴着虎口，滚烫的门环又一次烫到指尖，滚烫的钥匙掉在地上。",
  ].join("\n");
  const issueRes = scanText(issueText, {
    presets: ["fiction"],
    bannedPhrases: ["空气仿佛凝固"],
  });
  assert.ok(issueRes.reportText.includes("硬命中词面与禁用词"));
  assert.ok(issueRes.reportText.includes("[显著]"));
  assert.ok(issueRes.reportText.includes("[轻度]"));
  assert.ok(issueRes.reportText.includes("近距重复词"));
  assert.ok(!issueRes.reportText.includes("[ OK ]"));
  assert.ok(!issueRes.reportText.includes("闷砖块"));
  assert.ok(!issueRes.reportText.includes("口癖雷达"));

  const board = formatCrossDocumentBoard({
    active: false,
    minDocs: 3,
    windowSize: 2,
    windowLabels: ["a.md", "b.md"],
    windowHanzi: 100,
    focusLabel: null,
    crutches: [],
    focusHits: [],
    phrases: [],
    focusPhraseHits: [],
    budgetClusters: [],
    focusBudgetHits: [],
  });
  assert.ok(board.includes("至少需要 3 篇"));
  assert.ok(!board.includes("口癖雷达"));

  const activeBoard = formatCrossDocumentBoard({
    active: true,
    minDocs: 3,
    windowSize: 3,
    windowLabels: ["01.md", "02.md", "03.md"],
    windowHanzi: 600,
    focusLabel: null,
    crutches: [
      {
        term: "掌心",
        totalCount: 6,
        coveredDocs: 3,
        windowSize: 3,
        coverage: 1,
        per1k: 10,
        dp: 0.1,
        keynessG2: 45.2,
        logRatio: 8.5,
        score: 40.68,
        perDoc: [2, 2, 2],
        focusCount: 0,
        focusLines: [],
      },
    ],
    focusHits: [],
    phrases: [
      {
        term: "眼中闪过一丝",
        totalCount: 6,
        coveredDocs: 3,
        windowSize: 3,
        coverage: 1,
        per1k: 10,
        dp: 0.1,
        collocationG2: 18.5,
        score: 9,
        perDoc: [2, 2, 2],
        focusCount: 0,
        focusLines: [],
      },
    ],
    focusPhraseHits: [],
    budgetClusters: [
      {
        id: "antithesis-skeleton",
        category: "句法",
        label: "对比/排比句法骨架",
        totalCount: 6,
        coveredDocs: 3,
        windowSize: 3,
        coverage: 1,
        per1k: 2.5,
        maxPer1k: 1.2,
        perDoc: [2, 2, 2],
        focusCount: 0,
        focusLines: [],
        focusExceeded: false,
      },
    ],
    focusBudgetHits: [],
  });
  assert.equal(activeBoard.includes("G²="), false);
  assert.equal(activeBoard.includes("LogRatio"), false);
  assert.equal(activeBoard.includes("DP="), false);
  assert.ok(activeBoard.includes("各篇分布 [2, 2, 2]"));
  assert.ok(activeBoard.includes("跨文档高频短语"));
  assert.ok(activeBoard.includes("眼中闪过一丝"));
  assert.ok(activeBoard.includes("跨章词族与句法预算聚集"));
  assert.ok(activeBoard.includes("对比/排比句法骨架"));
  assert.ok(activeBoard.includes("传入 --focus <文件>（MCP 参数 focusFile）可查看目标文档的逐行定位"));

  const focusedBoard = formatCrossDocumentBoard({
    active: true,
    minDocs: 3,
    windowSize: 3,
    windowLabels: ["01.md", "02.md", "03.md"],
    windowHanzi: 600,
    focusLabel: "03.md",
    crutches: [
      {
        term: "掌心",
        totalCount: 6,
        coveredDocs: 3,
        windowSize: 3,
        coverage: 1,
        per1k: 10,
        dp: 0.1,
        keynessG2: 45.2,
        logRatio: 8.5,
        score: 40.68,
        perDoc: [2, 2, 2],
        focusCount: 2,
        focusLines: [1],
      },
    ],
    focusHits: [],
    phrases: [],
    focusPhraseHits: [],
    budgetClusters: [],
    focusBudgetHits: [],
  });
  assert.equal(focusedBoard.includes("--focus"), false);

  const emptyActiveBoard = formatCrossDocumentBoard({
    active: true,
    minDocs: 3,
    windowSize: 3,
    windowLabels: ["01.md", "02.md", "03.md"],
    windowHanzi: 600,
    focusLabel: null,
    crutches: [],
    focusHits: [],
    phrases: [],
    focusPhraseHits: [],
    budgetClusters: [],
    focusBudgetHits: [],
  });
  assert.equal(emptyActiveBoard.includes("--focus"), false);
});
