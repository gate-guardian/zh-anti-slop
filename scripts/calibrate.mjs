#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "../src/config.ts";
import { DETECTORS } from "../src/detectors/index.ts";
import { scanFile } from "../src/index.ts";

const Z_95 = 1.959963984540054;

function printHelp() {
  process.stdout.write(
    [
      "zh-anti-slop 离线阈值校准与评测脚本",
      "",
      "用法:",
      "  node scripts/calibrate.mjs --human <dir> [--ai <dir>] [options]",
      "",
      "选项:",
      "  --human <dir>       人工样本目录（可重复传入）",
      "  --ai <dir>          AI 生成样本目录（可重复传入，可选）",
      "  --preset <id>      启用预设（可重复或逗号分隔，如 nonfiction、fiction）",
      "  --min-hanzi <n>     纳入统计的最小汉字数（默认 300）",
      "  --split <ratio>     dev/test 切分比例（0 到 1 之间，如 0.5）",
      "  --group-by <mode>   切分分组键：file（默认）| dir | prefix",
      "  --json              以 JSON 格式输出校准结果",
      "  --out <file>        将输出同时写入指定文件",
      "  -h, --help          显示帮助",
      "",
    ].join("\n"),
  );
}

function collectFiles(dirs) {
  const files = [];
  for (const rawDir of dirs) {
    const absDir = path.resolve(rawDir);
    if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
      throw new Error(`找不到样本目录: ${absDir}`);
    }
    const stack = [absDir];
    while (stack.length > 0) {
      const cur = stack.pop();
      if (!cur) continue;
      for (const ent of fs.readdirSync(cur, { withFileTypes: true })) {
        if (ent.name.startsWith(".")) continue;
        const full = path.join(cur, ent.name);
        if (ent.isDirectory()) {
          stack.push(full);
        } else if (ent.isFile()) {
          const ext = path.extname(ent.name).toLowerCase();
          if (ext === ".md" || ext === ".txt") {
            files.push(full);
          }
        }
      }
    }
  }
  return files.sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }));
}

function quantile(sorted, q) {
  if (sorted.length === 0) return null;
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  const frac = pos - lo;
  return sorted[lo] * (1 - frac) + sorted[hi] * frac;
}

function summarizeDistribution(values, decimals = 2) {
  const valid = values.filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (valid.length === 0) {
    return { n: 0, median: null, mad: null, p1: null, p5: null, p10: null, p90: null, p95: null, p99: null };
  }
  const med = quantile(valid, 0.5);
  const absDevs = valid.map((v) => Math.abs(v - med)).sort((a, b) => a - b);
  const mad = quantile(absDevs, 0.5);
  const fmt = (v) => (v === null ? null : Number(v.toFixed(decimals)));
  return {
    n: valid.length,
    median: fmt(med),
    mad: fmt(mad),
    p1: fmt(quantile(valid, 0.01)),
    p5: fmt(quantile(valid, 0.05)),
    p10: fmt(quantile(valid, 0.1)),
    p90: fmt(quantile(valid, 0.9)),
    p95: fmt(quantile(valid, 0.95)),
    p99: fmt(quantile(valid, 0.99)),
  };
}

function wilsonCI95(k, n) {
  if (!n || n <= 0) return null;
  const p = k / n;
  const z2 = Z_95 * Z_95;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const margin = (Z_95 * Math.sqrt((p * (1 - p) + z2 / (4 * n)) / n)) / denom;
  return {
    low: Number(Math.max(0, center - margin).toFixed(4)),
    high: Number(Math.min(1, center + margin).toFixed(4)),
  };
}

function fnv1a32(str) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash;
}

function getGroupKey(filePath, groupBy) {
  if (groupBy === "dir") {
    return path.dirname(filePath);
  }
  if (groupBy === "prefix") {
    const base = path.basename(filePath, path.extname(filePath));
    const idx = base.search(/[-_]/);
    return idx > 0 ? base.slice(0, idx) : base;
  }
  return filePath;
}

function splitDocsByGroup(docs, splitRatio, groupBy, allowFileFallback = false) {
  const byGroup = new Map();
  for (const doc of docs) {
    const key = getGroupKey(doc.file, groupBy);
    let arr = byGroup.get(key);
    if (!arr) {
      arr = [];
      byGroup.set(key, arr);
    }
    arr.push(doc);
  }

  let effectiveGroupBy = groupBy;
  if (byGroup.size < 2 && allowFileFallback && docs.length >= 2 && groupBy !== "file") {
    effectiveGroupBy = "file";
    byGroup.clear();
    for (const doc of docs) {
      byGroup.set(doc.file, [doc]);
    }
  }

  if (byGroup.size < 2) {
    throw new Error(`按 ${effectiveGroupBy} 分组后仅 ${byGroup.size} 组，至少需要 2 组才能执行 dev/test 切分`);
  }

  const keys = Array.from(byGroup.keys()).sort(
    (a, b) => fnv1a32(a) - fnv1a32(b) || a.localeCompare(b),
  );
  const devCount = Math.max(1, Math.min(keys.length - 1, Math.round(keys.length * splitRatio)));
  const devKeys = keys.slice(0, devCount);
  const testKeys = keys.slice(devCount);

  const dev = devKeys.flatMap((k) => byGroup.get(k) || []);
  const test = testKeys.flatMap((k) => byGroup.get(k) || []);
  return {
    effectiveGroupBy,
    dev,
    test,
    devGroupKeys: devKeys,
    testGroupKeys: testKeys,
  };
}

function scanCorpus(dirs, presets, minHanzi) {
  const files = collectFiles(dirs);
  const docs = [];
  let skippedShort = 0;

  for (const file of files) {
    const res = scanFile(file, { presets, noProjectConfig: true });
    if (res.analysis.metrics.totalHanzi < minHanzi) {
      skippedShort += 1;
      continue;
    }
    const diagIds = new Set(res.analysis.diagnostics.map((d) => d.id));
    docs.push({
      file,
      analysis: res.analysis,
      diagIds,
    });
  }

  return { totalFiles: files.length, skippedShort, docs };
}

function evaluateBinaryRule(humanDocs, aiDocs, pred) {
  const hElig = humanDocs.filter((d) => pred.eligible(d));
  const hTrig = hElig.filter((d) => pred.triggered(d)).length;
  const fpr = hElig.length > 0 ? Number((hTrig / hElig.length).toFixed(4)) : null;
  const fprCI95 = wilsonCI95(hTrig, hElig.length);

  let aiEligible = 0;
  let aiTriggered = 0;
  let recall = null;
  let recallCI95 = null;
  let lift = null;
  let liftLowerBoundOnly = false;

  if (aiDocs.length > 0) {
    const aElig = aiDocs.filter((d) => pred.eligible(d));
    aiEligible = aElig.length;
    aiTriggered = aElig.filter((d) => pred.triggered(d)).length;
    recall = aiEligible > 0 ? Number((aiTriggered / aiEligible).toFixed(4)) : null;
    recallCI95 = wilsonCI95(aiTriggered, aiEligible);
    if (aiEligible > 0 && hElig.length > 0) {
      const rawFpr = hTrig / hElig.length;
      const rawAiRate = aiTriggered / aiEligible;
      const denom = Math.max(rawFpr, 0.5 / hElig.length);
      lift = Number((rawAiRate / denom).toFixed(2));
      liftLowerBoundOnly = hTrig === 0;
    }
  }

  return {
    humanEligible: hElig.length,
    humanTriggered: hTrig,
    fpr,
    fprCI95,
    aiEligible,
    aiTriggered,
    recall,
    recallCI95,
    lift,
    liftLowerBoundOnly,
  };
}

function formatPct(val) {
  return val === null ? "—" : `${(val * 100).toFixed(1)}%`;
}

function formatCI(ci) {
  if (!ci) return "";
  return `, 95% CI ${(ci.low * 100).toFixed(1)}%-${(ci.high * 100).toFixed(1)}%`;
}

function computeContinuousMetrics(humanDocs, aiDocs) {
  return [
    {
      id: "avgSentenceLen",
      currentThreshold: "info",
      human: summarizeDistribution(humanDocs.map((d) => d.analysis.metrics.avgSentenceLen), 1),
      ai: summarizeDistribution(aiDocs.map((d) => d.analysis.metrics.avgSentenceLen), 1),
      suggested: "参考均值分布",
    },
  ];
}

function buildRuleEvaluations(humanDocs, aiDocs, config, minHanzi = 300) {
  const ruleDefs = [
    ...DETECTORS.filter((det) => det.id !== "hardPattern" && det.id !== "densityBudget").map(
      (det) => ({
        id: det.id,
        eligible: () => true,
        triggered: (d) => d.diagIds.has(det.id),
      }),
    ),
    ...(config.hardPatterns ?? []).map((p) => ({
      id: `pattern:${p.id}`,
      eligible: () => true,
      triggered: (d) => d.diagIds.has(p.id),
    })),
  ];

  const budgetList = humanDocs[0].analysis.densities;
  const budgets = budgetList.map((b) => {
    const scopeOk = (d) => {
      if (b.scope === "narration") return d.analysis.metrics.narrationHanzi >= minHanzi;
      if (b.scope === "dialogue") return d.analysis.metrics.dialogueHanzi >= 200;
      return d.analysis.metrics.totalHanzi >= minHanzi;
    };
    const getPer1k = (d) => d.analysis.densities.find((x) => x.id === b.id)?.per1k ?? 0;
    const isExceeded = (d) => Boolean(d.analysis.densities.find((x) => x.id === b.id)?.exceeded);
    return {
      id: b.id,
      scope: b.scope,
      maxPer1k: b.maxPer1k,
      minCount: b.minCount,
      human: summarizeDistribution(humanDocs.filter(scopeOk).map(getPer1k), 2),
      ai: summarizeDistribution(aiDocs.filter(scopeOk).map(getPer1k), 2),
      eval: evaluateBinaryRule(humanDocs, aiDocs, {
        eligible: scopeOk,
        triggered: isExceeded,
      }),
    };
  });

  const rules = [
    ...ruleDefs.map((def) => ({
      id: def.id,
      ...evaluateBinaryRule(humanDocs, aiDocs, def),
    })),
    ...budgets.map((b) => ({
      id: `density:${b.id}`,
      ...b.eval,
    })),
  ];

  return { rules, budgets };
}

function buildTextReport(payload) {
  const lines = [];
  const ovLabel = payload.presets.length > 0 ? payload.presets.join("+") : "base";
  const splitLabel = payload.split !== null ? `｜切分: ${payload.split} (${payload.groupBy})` : "";
  lines.push(
    `=== zh-anti-slop 校准报告（配置: ${ovLabel}｜最小汉字: ${payload.minHanzi}${splitLabel}） ===`,
  );
  if (payload.split !== null) {
    lines.push(
      `样本规模：人工 dev ${payload.dev.humanUsed} 篇（${payload.dev.humanGroups} 组）/ test ${payload.test.humanUsed} 篇（${payload.test.humanGroups} 组）` +
        (payload.ai.used > 0
          ? `｜AI dev ${payload.dev.aiUsed} 篇 / test ${payload.test.aiUsed} 篇`
          : "｜未提供 AI 样本"),
    );
  } else {
    lines.push(
      `样本规模：人工 ${payload.human.used}/${payload.human.totalFiles} 篇（跳过过短 ${payload.human.skippedShort} 篇）` +
        (payload.ai.totalFiles > 0
          ? `｜AI ${payload.ai.used}/${payload.ai.totalFiles} 篇（跳过过短 ${payload.ai.skippedShort} 篇）`
          : "｜未提供 AI 样本"),
    );
  }

  const distTag = payload.split !== null ? "（dev 集稳健分位数）" : "（人工样本稳健分位数）";
  lines.push("");
  lines.push(`[1] 连续文体指标分布${distTag}`);
  for (const m of payload.continuousMetrics) {
    const h = m.human;
    const aiText =
      m.ai && m.ai.n > 0 ? `｜AI median=${m.ai.median} (P5=${m.ai.p5}, P95=${m.ai.p95})` : "";
    lines.push(
      `  - ${m.id}（当前 ${m.currentThreshold}，建议 ${m.suggested}）：n=${h.n}｜median=${h.median} (MAD=${h.mad})｜P1=${h.p1}｜P5=${h.p5}｜P95=${h.p95}｜P99=${h.p99}${aiText}`,
    );
  }

  const evalTag = payload.split !== null ? "（held-out test 集，附 Wilson 95% CI）" : "（附 Wilson 95% CI）";
  lines.push("");
  lines.push(`[2] 规则与预算触发评估${evalTag}`);
  const hasAiEval = payload.split !== null ? payload.test.aiUsed > 0 : payload.ai.used > 0;
  for (const r of payload.rules) {
    const liftText =
      r.lift === null ? "—" : r.liftLowerBoundOnly ? `≥${r.lift}x` : `${r.lift}x`;
    const aiCols = hasAiEval
      ? `｜AI Recall=${formatPct(r.recall)} (${r.aiTriggered}/${r.aiEligible}${formatCI(r.recallCI95)})｜Lift=${liftText}`
      : "";
    lines.push(
      `  - ${r.id}：人工 FPR=${formatPct(r.fpr)} (${r.humanTriggered}/${r.humanEligible}${formatCI(r.fprCI95)})${aiCols}`,
    );
  }

  const budgetTag = payload.split !== null ? "（dev 分位数 / test FPR）" : "（每千字）";
  lines.push("");
  lines.push(`[3] 词族与句法密度预算分位数${budgetTag}`);
  for (const b of payload.budgets) {
    const h = b.human;
    const testEval = payload.rules.find((r) => r.id === `density:${b.id}`) ?? b.eval;
    const aiText = b.ai && b.ai.n > 0 ? `｜AI P50=${b.ai.median}/P95=${b.ai.p95}` : "";
    lines.push(
      `  - ${b.id}（当前上限 ${b.maxPer1k}）：dev P50=${h.median}｜P90=${h.p90}｜P95=${h.p95}｜P99=${h.p99}｜FPR=${formatPct(testEval.fpr)}${aiText}`,
    );
  }
  return lines.join("\n");
}

function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    strict: true,
    options: {
      human: { type: "string", multiple: true },
      ai: { type: "string", multiple: true },
      preset: { type: "string", multiple: true },
      "min-hanzi": { type: "string" },
      split: { type: "string" },
      "group-by": { type: "string" },
      json: { type: "boolean" },
      out: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });

  if (values.help) {
    printHelp();
    return;
  }

  const humanDirs = values.human || [];
  if (humanDirs.length === 0) {
    throw new Error("请至少传入一个 --human <dir> 目录");
  }
  const aiDirs = values.ai || [];
  const presets = (values.preset || [])
    .flatMap((s) => s.split(","))
    .map((s) => s.trim())
    .filter(Boolean);
  const minHanzi = values["min-hanzi"] ? Number.parseInt(values["min-hanzi"], 10) : 300;
  if (!Number.isInteger(minHanzi) || minHanzi < 0) {
    throw new Error(`非法 --min-hanzi: ${values["min-hanzi"]}`);
  }

  let splitRatio = null;
  if (values.split !== undefined) {
    splitRatio = Number.parseFloat(values.split);
    if (!Number.isFinite(splitRatio) || splitRatio <= 0 || splitRatio >= 1) {
      throw new Error(`--split 必须在 0 到 1 之间（不含端点），实际: ${values.split}`);
    }
  }
  const groupBy = values["group-by"] || "file";
  if (groupBy !== "file" && groupBy !== "dir" && groupBy !== "prefix") {
    throw new Error(`非法 --group-by "${groupBy}"，允许值: file | dir | prefix`);
  }

  const human = scanCorpus(humanDirs, presets, minHanzi);
  const ai =
    aiDirs.length > 0
      ? scanCorpus(aiDirs, presets, minHanzi)
      : { totalFiles: 0, skippedShort: 0, docs: [] };

  if (human.docs.length === 0) {
    throw new Error("人工目录中未找到满足最小汉字数要求的文档");
  }

  const config = loadConfig({ presets, noProjectConfig: true });
  let payload;
  if (splitRatio !== null) {
    const humanSplit = splitDocsByGroup(human.docs, splitRatio, groupBy, false);
    const aiSplit =
      ai.docs.length >= 2
        ? splitDocsByGroup(ai.docs, splitRatio, groupBy, true)
        : {
            effectiveGroupBy: groupBy,
            dev: ai.docs,
            test: ai.docs,
            devGroupKeys: [],
            testGroupKeys: [],
          };

    const continuousMetrics = computeContinuousMetrics(humanSplit.dev, aiSplit.dev);
    const devEval = buildRuleEvaluations(humanSplit.dev, aiSplit.dev, config, minHanzi);
    const testEval = buildRuleEvaluations(humanSplit.test, aiSplit.test, config, minHanzi);

    payload = {
      presets,
      minHanzi,
      split: splitRatio,
      groupBy: humanSplit.effectiveGroupBy,
      human: {
        totalFiles: human.totalFiles,
        skippedShort: human.skippedShort,
        used: human.docs.length,
      },
      ai: {
        totalFiles: ai.totalFiles,
        skippedShort: ai.skippedShort,
        used: ai.docs.length,
      },
      dev: {
        humanUsed: humanSplit.dev.length,
        humanGroups: humanSplit.devGroupKeys.length,
        humanGroupKeys: humanSplit.devGroupKeys,
        aiUsed: aiSplit.dev.length,
        rules: devEval.rules,
      },
      test: {
        humanUsed: humanSplit.test.length,
        humanGroups: humanSplit.testGroupKeys.length,
        humanGroupKeys: humanSplit.testGroupKeys,
        aiUsed: aiSplit.test.length,
        rules: testEval.rules,
      },
      continuousMetrics,
      rules: testEval.rules,
      budgets: devEval.budgets,
    };
  } else {
    const continuousMetrics = computeContinuousMetrics(human.docs, ai.docs);
    const { rules, budgets } = buildRuleEvaluations(human.docs, ai.docs, config, minHanzi);
    payload = {
      presets,
      minHanzi,
      split: null,
      groupBy,
      human: {
        totalFiles: human.totalFiles,
        skippedShort: human.skippedShort,
        used: human.docs.length,
      },
      ai: {
        totalFiles: ai.totalFiles,
        skippedShort: ai.skippedShort,
        used: ai.docs.length,
      },
      continuousMetrics,
      rules,
      budgets,
    };
  }

  const output = values.json ? `${JSON.stringify(payload, null, 2)}\n` : `${buildTextReport(payload)}\n`;
  if (values.out) {
    const outPath = path.resolve(values.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, output, "utf8");
  }
  process.stdout.write(output);
}

main();
