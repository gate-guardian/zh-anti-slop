import type { RuleSeverity, Config } from "./config.ts";
import { DETECTORS } from "./detectors/index.ts";
import { computeDensities } from "./detectors/density.ts";
import type { DocumentIR } from "./document.ts";
import type { CrossDocumentReport } from "./forensics.ts";
import { severityFor } from "./severity.ts";

export type DiagnosticSeverity = RuleSeverity;

export type DiagnosticPass =
  | "hardPattern"
  | "densityBudget"
  | "rhythm"
  | "proximity"
  | "cross-doc";

export interface Diagnostic {
  id: string;
  pass: DiagnosticPass;
  severity: DiagnosticSeverity;
  label: string;
  line: number;
  column?: number;
  lines?: number[];
  match?: string;
  snippet?: string;
  detail: string;
  hint: string;
}

export interface DensityResult {
  id: string;
  category: string;
  label: string;
  scope: string;
  count: number;
  per1k: number;
  maxPer1k: number;
  minCount: number;
  exceeded: boolean;
  lines: number[];
  hint: string;
}

export interface DocumentMetrics {
  totalHanzi: number;
  narrationHanzi: number;
  dialogueHanzi: number;
  dialogueRatio: number;
  sentenceCount: number;
  avgSentenceLen: number;
}

export interface DocumentAnalysis {
  title: string;
  relPath: string;
  activePresets: string[];
  metrics: DocumentMetrics;
  densities: DensityResult[];
  diagnostics: Diagnostic[];
}

export function computeMetrics(ir: DocumentIR): DocumentMetrics {
  const sentences = ir.narrationSentences;
  const sentenceCount = sentences.length;
  let avgSentenceLen = 0;

  if (sentenceCount > 0) {
    let sum = 0;
    for (const s of sentences) sum += s.hanzi;
    avgSentenceLen = Number((sum / sentenceCount).toFixed(1));
  }

  const dialogueRatio =
    ir.totalHanzi > 0 ? Number(((ir.dialogueHanzi / ir.totalHanzi) * 100).toFixed(1)) : 0;

  return {
    totalHanzi: ir.totalHanzi,
    narrationHanzi: ir.narrationHanzi,
    dialogueHanzi: ir.dialogueHanzi,
    dialogueRatio,
    sentenceCount,
    avgSentenceLen,
  };
}

export function buildCrossDocDiagnostics(
  crossReport: CrossDocumentReport | null | undefined,
  config: Config,
): Diagnostic[] {
  if (!crossReport?.active) return [];
  const diagnostics: Diagnostic[] = [];
  const focusMinCount = config.crossDoc.focusMinCount;
  const warningRatio = config.severity.warningRatio;

  for (const hit of crossReport.focusHits) {
    diagnostics.push({
      id: `cross-doc:${hit.term}`,
      pass: "cross-doc",
      severity: severityFor(hit.focusCount, focusMinCount, warningRatio),
      label: `跨文档重复词·${hit.term}`,
      line: hit.focusLines[0] ?? 1,
      lines: hit.focusLines,
      match: hit.term,
      detail: `本文 ${hit.focusCount} 次，窗口共 ${hit.totalCount} 次（覆盖 ${hit.coveredDocs}/${hit.windowSize} 篇，${hit.per1k}/千字）`,
      hint: "跨文档高频重复用词，建议局部替换或分散表达",
    });
  }

  for (const hit of crossReport.focusPhraseHits) {
    diagnostics.push({
      id: `cross-doc-phrase:${hit.term}`,
      pass: "cross-doc",
      severity: severityFor(hit.focusCount, focusMinCount, warningRatio),
      label: `跨文档重复短语·${hit.term}`,
      line: hit.focusLines[0] ?? 1,
      lines: hit.focusLines,
      match: hit.term,
      detail: `本文 ${hit.focusCount} 次，窗口共 ${hit.totalCount} 次（覆盖 ${hit.coveredDocs}/${hit.windowSize} 篇，${hit.per1k}/千字）`,
      hint: "跨文档重复固定短语，建议拆解改写或换用具体动作",
    });
  }

  for (const hit of crossReport.focusBudgetHits) {
    diagnostics.push({
      id: `cross-doc-budget:${hit.id}`,
      pass: "cross-doc",
      severity: "suggestion",
      label: `跨文档预算聚集·${hit.label}`,
      line: hit.focusLines[0] ?? 1,
      lines: hit.focusLines,
      detail: `本文 ${hit.focusCount} 次（未达单篇门限），窗口共 ${hit.totalCount} 次（覆盖 ${hit.coveredDocs}/${hit.windowSize} 篇，窗口 ${hit.per1k}/千字 > 上限 ${hit.maxPer1k}）`,
      hint: "单篇未超标但跨多章持续高频出现，建议抽换同类表达",
    });
  }

  return diagnostics;
}

function dedupeDiagnostics(
  diagnostics: Diagnostic[],
  config: Config,
): Diagnostic[] {
  const budgetById = new Map(config.densityBudgets.map((b) => [b.id, b]));
  const densityTargets: Array<{
    diagIdx: number;
    diag: Diagnostic;
    probeRe: RegExp;
    mergedLines: Set<number>;
  }> = [];

  for (const [diagIdx, d] of diagnostics.entries()) {
    if (d.pass !== "densityBudget") continue;
    const budget = budgetById.get(d.id);
    if (!budget) continue;
    densityTargets.push({
      diagIdx,
      diag: d,
      probeRe: new RegExp(budget.regex.source, budget.regex.flags.replace("g", "")),
      mergedLines: new Set(d.lines ?? [d.line]),
    });
  }

  if (densityTargets.length === 0) return diagnostics;

  const absorbedProximity = new Set<number>();
  const updatedDensityByIdx = new Map<number, Diagnostic>();

  for (const [idx, d] of diagnostics.entries()) {
    if (d.pass !== "proximity" || !d.match) continue;
    const dLines = d.lines && d.lines.length > 0 ? d.lines : [d.line];
    for (const entry of densityTargets) {
      if (!entry.probeRe.test(d.match)) continue;
      for (const ln of dLines) {
        entry.mergedLines.add(ln);
      }
      absorbedProximity.add(idx);
      updatedDensityByIdx.set(entry.diagIdx, entry.diag);
    }
  }

  if (absorbedProximity.size === 0) return diagnostics;

  for (const entry of densityTargets) {
    if (!updatedDensityByIdx.has(entry.diagIdx)) continue;
    const sortedLines = Array.from(entry.mergedLines).sort((a, b) => a - b);
    updatedDensityByIdx.set(entry.diagIdx, {
      ...entry.diag,
      line: sortedLines[0] ?? entry.diag.line,
      lines: sortedLines,
    });
  }

  const out: Diagnostic[] = [];
  for (const [idx, d] of diagnostics.entries()) {
    if (absorbedProximity.has(idx)) continue;
    out.push(updatedDensityByIdx.get(idx) ?? d);
  }
  return out;
}

export function analyzeDocumentFromIR(
  ir: DocumentIR,
  config: Config,
  precomputedDensities?: DensityResult[],
): DocumentAnalysis {
  const metrics = computeMetrics(ir);
  const densities = precomputedDensities ?? computeDensities(ir, config);
  const ctx = { ir, config, densities };
  const rawDiagnostics: Diagnostic[] = [];
  for (const detector of DETECTORS) {
    rawDiagnostics.push(...detector.run(ctx));
  }
  const diagnostics = dedupeDiagnostics(rawDiagnostics, config).filter(
    (d) => !config.disabledChecks.has(d.id),
  );

  return {
    title: ir.title,
    relPath: ir.relPath,
    activePresets: config.activePresets,
    metrics,
    densities,
    diagnostics,
  };
}
