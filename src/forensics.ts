import fs from "node:fs";
import path from "node:path";
import type { DensityResult } from "./analyzer.ts";
import type { Config } from "./config.ts";
import { DATA_DIR } from "./config.ts";
import { computeDensities } from "./detectors/density.ts";
import type { DocumentIR } from "./document.ts";
import { scopeHanzi } from "./document.ts";
import { HANZI_WORD_RE, segmentHanziWordRuns } from "./text.ts";

export interface ForensicsWindowItem {
  label: string;
  ir: DocumentIR;
}

export interface CrossDocumentCrutch {
  term: string;
  totalCount: number;
  coveredDocs: number;
  windowSize: number;
  coverage: number;
  per1k: number;
  dp: number;
  keynessG2: number;
  logRatio: number;
  score: number;
  perDoc: number[];
  focusCount: number;
  focusLines: number[];
}

export interface CrossDocumentPhrase {
  term: string;
  totalCount: number;
  coveredDocs: number;
  windowSize: number;
  coverage: number;
  per1k: number;
  dp: number;
  collocationG2: number;
  score: number;
  perDoc: number[];
  focusCount: number;
  focusLines: number[];
}

export interface CrossDocumentBudgetCluster {
  id: string;
  category: string;
  label: string;
  totalCount: number;
  coveredDocs: number;
  windowSize: number;
  coverage: number;
  per1k: number;
  maxPer1k: number;
  perDoc: number[];
  focusCount: number;
  focusLines: number[];
  focusExceeded: boolean;
}

export interface CrossDocumentReport {
  active: boolean;
  minDocs: number;
  windowSize: number;
  windowLabels: string[];
  windowHanzi: number;
  focusLabel: string | null;
  crutches: CrossDocumentCrutch[];
  focusHits: CrossDocumentCrutch[];
  phrases: CrossDocumentPhrase[];
  focusPhraseHits: CrossDocumentPhrase[];
  budgetClusters: CrossDocumentBudgetCluster[];
  focusBudgetHits: CrossDocumentBudgetCluster[];
}

interface FreqTableData {
  minCb: number;
  floorProb: number;
  bins: string[];
}

interface LoadedFreqTable {
  probs: Map<string, number>;
  floorProb: number;
}

// 在窗口词数远小于千万级时，近似已知参考分布的似然比极限并对低频未登录词提供平滑
const REF_CORPUS_SIZE = 10_000_000;
const FUNCTION_BOUNDARY_WORDS = new Set([
  "的", "了", "着", "过", "吗", "呢", "吧", "啊", "哦", "嗯",
  "把", "被", "和", "与", "及", "而", "但", "却", "就", "也",
  "都", "还", "在", "是", "有", "从", "向", "往", "对", "给",
  "让", "为", "以", "之", "其",
]);

let cachedFreqTable: LoadedFreqTable | null = null;

function loadFreqTable(): LoadedFreqTable {
  if (cachedFreqTable) return cachedFreqTable;
  const freqPath = path.join(DATA_DIR, "zh-freq.json");
  const raw = JSON.parse(fs.readFileSync(freqPath, "utf8")) as FreqTableData;
  const probs = new Map<string, number>();
  for (let i = 0; i < raw.bins.length; i += 1) {
    const line = raw.bins[i];
    if (!line) continue;
    const prob = 10 ** (-(raw.minCb + i) / 100);
    for (const word of line.split(" ")) {
      if (word) probs.set(word, prob);
    }
  }
  cachedFreqTable = { probs, floorProb: raw.floorProb };
  return cachedFreqTable;
}

function computeGriesDP(perDoc: number[], docSizes: number[], totalDocSize: number): number {
  const k = perDoc.length;
  let totalCount = 0;
  for (const c of perDoc) totalCount += c;
  if (totalCount <= 0 || k < 2) return 1;

  const expected =
    totalDocSize > 0 ? docSizes.map((h) => h / totalDocSize) : docSizes.map(() => 1 / k);
  const minS = Math.min(...expected);

  let dp = 0;
  for (let i = 0; i < k; i += 1) {
    dp += Math.abs((perDoc[i] ?? 0) / totalCount - (expected[i] ?? 0)) / 2;
  }
  return Math.min(1, dp / (1 - minS));
}

export function computeForensicsWindow(
  totalDocs: number,
  windowLimit: number,
  focusIndex: number | null,
): { sliceStart: number; sliceEnd: number; effectiveFocusIdx: number | null } {
  const limit = Math.max(1, windowLimit);
  if (focusIndex !== null && focusIndex >= 0 && focusIndex < totalDocs) {
    const sliceEnd = focusIndex + 1;
    const sliceStart = Math.max(0, sliceEnd - limit);
    return {
      sliceStart,
      sliceEnd,
      effectiveFocusIdx: sliceEnd - sliceStart - 1,
    };
  }
  return {
    sliceStart: Math.max(0, totalDocs - limit),
    sliceEnd: totalDocs,
    effectiveFocusIdx: null,
  };
}

function addDocTermHit(
  map: Map<string, { totalCount: number; byDoc: Map<number, { count: number; lines: number[] }> }>,
  term: string,
  docIdx: number,
  lineNo: number,
): void {
  let rec = map.get(term);
  if (!rec) {
    rec = { totalCount: 0, byDoc: new Map() };
    map.set(term, rec);
  }
  rec.totalCount += 1;
  let docEntry = rec.byDoc.get(docIdx);
  if (!docEntry) {
    docEntry = { count: 0, lines: [] };
    rec.byDoc.set(docIdx, docEntry);
  }
  docEntry.count += 1;
  if (docEntry.lines.at(-1) !== lineNo) {
    docEntry.lines.push(lineNo);
  }
}

function addMapCount(map: Map<string, number>, key: string): void {
  map.set(key, (map.get(key) ?? 0) + 1);
}

function collocationG2(k11: number, left: number, right: number, total: number): number {
  if (total <= 0 || k11 <= 0 || left <= 0 || right <= 0) return 0;
  const e11 = (left * right) / total;
  if (!(k11 > e11)) return 0;
  const k12 = Math.max(0, left - k11);
  const k21 = Math.max(0, right - k11);
  const k22 = Math.max(0, total - k11 - k12 - k21);
  const row2 = k21 + k22;
  const col2 = k12 + k22;
  const cells: Array<[number, number]> = [
    [k11, e11],
    [k12, (left * col2) / total],
    [k21, (row2 * right) / total],
    [k22, (row2 * col2) / total],
  ];
  let sum = 0;
  for (const [k, e] of cells) {
    if (k > 0 && e > 0) {
      sum += k * Math.log(k / e);
    }
  }
  return 2 * sum;
}

export function analyzeCrossDocumentSlop(
  windowItems: ForensicsWindowItem[],
  config: Config,
  focusIndex: number | null = null,
  focusDensities?: DensityResult[],
): CrossDocumentReport {
  const {
    minDocs,
    minCoverage,
    minPer1k,
    minTotalCount,
    lintMinPer1k,
    lintMaxItems,
    boardMaxItems,
    focusMinCount,
    minG2,
    minLogRatio,
    maxDP,
    phraseMinPer1k,
    phraseMinTotalCount,
    phraseLintMinPer1k,
    phraseMinG2,
    phraseMinChars,
    phraseMaxChars,
    budgetMinCoverage,
    budgetWindowRatio,
  } = config.crossDoc;
  const stopWords = config.compiled.crossDocStopWords;
  const windowLabels = windowItems.map((item) => item.label);
  const focusLabel =
    focusIndex !== null ? (windowItems[focusIndex]?.label ?? null) : null;

  if (windowItems.length < minDocs) {
    return {
      active: false,
      minDocs,
      windowSize: windowItems.length,
      windowLabels,
      windowHanzi: 0,
      focusLabel,
      crutches: [],
      focusHits: [],
      phrases: [],
      focusPhraseHits: [],
      budgetClusters: [],
      focusBudgetHits: [],
    };
  }

  const freqTable = loadFreqTable();
  let windowHanzi = 0;
  let windowTokenTotal = 0;
  const docHanzi: number[] = [];
  const termMap = new Map<
    string,
    { totalCount: number; byDoc: Map<number, { count: number; lines: number[] }> }
  >();
  const phraseMap = new Map<
    string,
    { totalCount: number; byDoc: Map<number, { count: number; lines: number[] }> }
  >();
  const phraseSplits = new Map<
    string,
    Map<string, { n: 2 | 3; a: string; b: string; c?: string; ab: string; bc?: string; count: number }>
  >();
  const l1Counts = new Map<string, number>();
  const r1Counts = new Map<string, number>();
  const l2Counts = new Map<string, number>();
  const r1Of3Counts = new Map<string, number>();
  const l1Of3Counts = new Map<string, number>();
  const r2Counts = new Map<string, number>();
  let n2Total = 0;
  let n3Total = 0;

  for (const [docIdx, item] of windowItems.entries()) {
    const ir = item.ir;
    windowHanzi += ir.totalHanzi;
    docHanzi.push(ir.totalHanzi);

    for (const line of ir.lines) {
      const wordRuns = segmentHanziWordRuns(line.maskedText);
      for (const run of wordRuns) {
        for (const word of run) {
          if (!HANZI_WORD_RE.test(word)) continue;
          windowTokenTotal += 1;
          if (stopWords.has(word)) continue;
          addDocTermHit(termMap, word, docIdx, line.lineNo);
        }

        if (run.length < 2) continue;
        for (let i = 0; i <= run.length - 2; i += 1) {
          const a = run[i];
          const b = run[i + 1];
          if (!a || !b) continue;
          n2Total += 1;
          addMapCount(l1Counts, a);
          addMapCount(r1Counts, b);

          if (FUNCTION_BOUNDARY_WORDS.has(a) || FUNCTION_BOUNDARY_WORDS.has(b)) continue;
          if (stopWords.has(a) && stopWords.has(b)) continue;
          const phrase = `${a}${b}`;
          const charLen = [...phrase].length;
          if (charLen < phraseMinChars || charLen > phraseMaxChars) continue;
          addDocTermHit(phraseMap, phrase, docIdx, line.lineNo);
          const splitKey = `${a}\0${b}`;
          let bySplit = phraseSplits.get(phrase);
          if (!bySplit) {
            bySplit = new Map();
            phraseSplits.set(phrase, bySplit);
          }
          const existing = bySplit.get(splitKey);
          if (existing) {
            existing.count += 1;
          } else {
            bySplit.set(splitKey, { n: 2, a, b, ab: splitKey, count: 1 });
          }
        }

        if (run.length >= 3) {
          for (let i = 0; i <= run.length - 3; i += 1) {
            const a = run[i];
            const b = run[i + 1];
            const c = run[i + 2];
            if (!a || !b || !c) continue;
            const ab = `${a}\0${b}`;
            const bc = `${b}\0${c}`;
            n3Total += 1;
            addMapCount(l2Counts, ab);
            addMapCount(r1Of3Counts, c);
            addMapCount(l1Of3Counts, a);
            addMapCount(r2Counts, bc);

            if (FUNCTION_BOUNDARY_WORDS.has(a) || FUNCTION_BOUNDARY_WORDS.has(c)) continue;
            if (FUNCTION_BOUNDARY_WORDS.has(b) && ([...a].length < 2 || [...c].length < 2)) continue;
            if (stopWords.has(a) && stopWords.has(b) && stopWords.has(c)) continue;
            const phrase = `${a}${b}${c}`;
            const charLen = [...phrase].length;
            if (charLen < phraseMinChars || charLen > phraseMaxChars) continue;
            addDocTermHit(phraseMap, phrase, docIdx, line.lineNo);
            const splitKey = `${a}\0${b}\0${c}`;
            let bySplit = phraseSplits.get(phrase);
            if (!bySplit) {
              bySplit = new Map();
              phraseSplits.set(phrase, bySplit);
            }
            const existing = bySplit.get(splitKey);
            if (existing) {
              existing.count += 1;
            } else {
              bySplit.set(splitKey, { n: 3, a, b, c, ab, bc, count: 1 });
            }
          }
        }
      }
    }
  }

  const scale = windowHanzi > 0 ? windowHanzi / 1000 : 1;
  const n1 = Math.max(1, windowTokenTotal);
  const n2 = REF_CORPUS_SIZE;
  const crutches: CrossDocumentCrutch[] = [];

  for (const [term, rec] of termMap.entries()) {
    const coveredDocs = rec.byDoc.size;
    if (coveredDocs < minDocs) continue;
    if (minTotalCount > 0 && rec.totalCount < minTotalCount) continue;
    const coverage = coveredDocs / windowItems.length;
    if (coverage < minCoverage) continue;
    const per1k = Number((rec.totalCount / scale).toFixed(2));
    if (per1k < minPer1k) continue;

    const perDoc = windowItems.map((_, idx) => rec.byDoc.get(idx)?.count ?? 0);
    const dpNorm = computeGriesDP(perDoc, docHanzi, windowHanzi);
    const dp = Number(dpNorm.toFixed(3));
    if (dp > maxDP) continue;

    const o1 = rec.totalCount;
    const pRef = freqTable.probs.get(term) ?? freqTable.floorProb;
    const pObs = o1 / n1;
    if (pObs <= pRef) continue;

    const o2 = Math.max(0.5, n2 * pRef);
    const e1 = n1 * ((o1 + o2) / (n1 + n2));
    const e2 = n2 * ((o1 + o2) / (n1 + n2));
    const rawG2 = 2 * (o1 * Math.log(o1 / e1) + o2 * Math.log(o2 / e2));
    const rawLogRatio = Math.log2(pObs / pRef);
    const g2 = Number(rawG2.toFixed(2));
    const logRatio = Number(rawLogRatio.toFixed(2));

    if (minG2 > 0 && g2 < minG2) continue;
    if (minLogRatio > 0 && logRatio < minLogRatio) continue;

    const focusInfo =
      focusIndex !== null
        ? (rec.byDoc.get(focusIndex) ?? { count: 0, lines: [] })
        : { count: 0, lines: [] };

    crutches.push({
      term,
      totalCount: rec.totalCount,
      coveredDocs,
      windowSize: windowItems.length,
      coverage: Number(coverage.toFixed(2)),
      per1k,
      dp,
      keynessG2: g2,
      logRatio,
      score: Number((rawG2 * (1 - dpNorm)).toFixed(3)),
      perDoc,
      focusCount: focusInfo.count,
      focusLines: focusInfo.lines,
    });
  }

  crutches.sort(
    (a, b) =>
      b.score - a.score ||
      b.logRatio - a.logRatio ||
      b.totalCount - a.totalCount ||
      a.term.localeCompare(b.term, "zh-CN"),
  );
  const topCrutches = crutches.slice(0, Math.max(boardMaxItems, lintMaxItems));
  const focusHits =
    focusIndex !== null
      ? crutches
          .filter((c) => c.focusCount >= focusMinCount && c.per1k >= lintMinPer1k)
          .slice(0, lintMaxItems)
      : [];

  const rawPhrases: CrossDocumentPhrase[] = [];
  for (const [term, rec] of phraseMap.entries()) {
    const coveredDocs = rec.byDoc.size;
    if (coveredDocs < minDocs) continue;
    if (phraseMinTotalCount > 0 && rec.totalCount < phraseMinTotalCount) continue;
    const coverage = coveredDocs / windowItems.length;
    if (coverage < minCoverage) continue;
    const per1k = Number((rec.totalCount / scale).toFixed(2));
    if (per1k < phraseMinPer1k) continue;

    const perDoc = windowItems.map((_, idx) => rec.byDoc.get(idx)?.count ?? 0);
    const dpNorm = computeGriesDP(perDoc, docHanzi, windowHanzi);
    const dp = Number(dpNorm.toFixed(3));
    if (dp > maxDP) continue;

    let rawG2 = 0;
    const splits = phraseSplits.get(term);
    if (splits) {
      for (const sp of splits.values()) {
        const spG2 =
          sp.n === 2
            ? collocationG2(
                sp.count,
                l1Counts.get(sp.a) ?? 0,
                r1Counts.get(sp.b) ?? 0,
                n2Total,
              )
            : Math.min(
                collocationG2(
                  sp.count,
                  l2Counts.get(sp.ab) ?? 0,
                  r1Of3Counts.get(sp.c ?? "") ?? 0,
                  n3Total,
                ),
                collocationG2(
                  sp.count,
                  l1Of3Counts.get(sp.a) ?? 0,
                  r2Counts.get(sp.bc ?? "") ?? 0,
                  n3Total,
                ),
              );
        if (spG2 > rawG2) rawG2 = spG2;
      }
    }
    const g2 = Number(rawG2.toFixed(2));
    if (phraseMinG2 > 0 && g2 < phraseMinG2) continue;

    const focusInfo =
      focusIndex !== null
        ? (rec.byDoc.get(focusIndex) ?? { count: 0, lines: [] })
        : { count: 0, lines: [] };

    rawPhrases.push({
      term,
      totalCount: rec.totalCount,
      coveredDocs,
      windowSize: windowItems.length,
      coverage: Number(coverage.toFixed(2)),
      per1k,
      dp,
      collocationG2: g2,
      score: Number((rawG2 * (1 - dpNorm)).toFixed(3)),
      perDoc,
      focusCount: focusInfo.count,
      focusLines: focusInfo.lines,
    });
  }

  rawPhrases.sort(
    (a, b) =>
      [...b.term].length - [...a.term].length ||
      b.totalCount - a.totalCount ||
      a.term.localeCompare(b.term, "zh-CN"),
  );
  const retainedPhrases: CrossDocumentPhrase[] = [];
  for (const cand of rawPhrases) {
    const suppressed = retainedPhrases.some(
      (longer) => longer.term.includes(cand.term) && cand.totalCount <= longer.totalCount * 1.25,
    );
    if (!suppressed) {
      retainedPhrases.push(cand);
    }
  }
  retainedPhrases.sort(
    (a, b) =>
      b.score - a.score || b.totalCount - a.totalCount || a.term.localeCompare(b.term, "zh-CN"),
  );

  const topPhrases = retainedPhrases.slice(0, Math.max(boardMaxItems, lintMaxItems));
  const focusPhraseHits =
    focusIndex !== null
      ? retainedPhrases
          .filter((p) => p.focusCount >= focusMinCount && p.per1k >= phraseLintMinPer1k)
          .slice(0, lintMaxItems)
      : [];

  const budgetClusters: CrossDocumentBudgetCluster[] = [];
  if (budgetMinCoverage > 0 && budgetWindowRatio > 0) {
    const densitiesByDoc = windowItems.map((item, idx) =>
      idx === focusIndex && focusDensities ? focusDensities : computeDensities(item.ir, config),
    );
    for (const [bIdx, budget] of config.densityBudgets.entries()) {
      const perDoc: number[] = [];
      let totalCount = 0;
      let coveredDocs = 0;
      let totalScopeHanzi = 0;

      for (const [docIdx, item] of windowItems.entries()) {
        totalScopeHanzi += scopeHanzi(item.ir, budget.scope);
        const docCount = densitiesByDoc[docIdx]?.[bIdx]?.count ?? 0;
        perDoc.push(docCount);
        totalCount += docCount;
        if (docCount > 0) coveredDocs += 1;
      }

      if (totalScopeHanzi <= 0 || coveredDocs < minDocs) continue;
      const coverage = coveredDocs / windowItems.length;
      if (coverage < budgetMinCoverage) continue;
      if (totalCount < budget.minCount * 2) continue;

      const per1k = Number((totalCount / (totalScopeHanzi / 1000)).toFixed(2));
      if (per1k <= budget.maxPer1k * budgetWindowRatio) continue;

      const focusDensity = focusIndex !== null ? densitiesByDoc[focusIndex]?.[bIdx] : undefined;
      const focusCount = focusDensity?.count ?? 0;
      const focusLines = focusDensity?.lines ?? [];
      const focusExceeded = Boolean(focusDensity?.exceeded);

      budgetClusters.push({
        id: budget.id,
        category: budget.category,
        label: budget.label,
        totalCount,
        coveredDocs,
        windowSize: windowItems.length,
        coverage: Number(coverage.toFixed(2)),
        per1k,
        maxPer1k: budget.maxPer1k,
        perDoc,
        focusCount,
        focusLines,
        focusExceeded,
      });
    }
  }

  budgetClusters.sort(
    (a, b) =>
      b.per1k / Math.max(0.01, b.maxPer1k) - a.per1k / Math.max(0.01, a.maxPer1k) ||
      b.totalCount - a.totalCount ||
      a.id.localeCompare(b.id),
  );
  const topBudgetClusters = budgetClusters.slice(0, Math.max(boardMaxItems, lintMaxItems));
  const focusBudgetHits =
    focusIndex !== null
      ? budgetClusters
          .filter((b) => !b.focusExceeded && b.focusCount >= focusMinCount)
          .slice(0, lintMaxItems)
      : [];

  return {
    active: true,
    minDocs,
    windowSize: windowItems.length,
    windowLabels,
    windowHanzi,
    focusLabel,
    crutches: topCrutches,
    focusHits,
    phrases: topPhrases,
    focusPhraseHits,
    budgetClusters: topBudgetClusters,
    focusBudgetHits,
  };
}
