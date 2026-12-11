import type { DensityResult, Diagnostic } from "../analyzer.ts";
import type { Config } from "../config.ts";
import type { DocumentIR } from "../document.ts";
import { scopeHanzi } from "../document.ts";
import { severityFor } from "../severity.ts";
import { forEachNonEmptyMatch } from "../text.ts";
import type { Detector } from "./types.ts";

export function computeDensities(
  ir: DocumentIR,
  config: Config,
): DensityResult[] {
  const state = config.densityBudgets.map((b) => ({
    budget: b,
    count: 0,
    lines: [] as number[],
  }));

  for (const line of ir.lines) {
    for (const ds of state) {
      const targetText = line.scopeMask[ds.budget.scope];
      forEachNonEmptyMatch(targetText, ds.budget.regex, () => {
        ds.count += 1;
        if (ds.lines.at(-1) !== line.lineNo) {
          ds.lines.push(line.lineNo);
        }
      });
    }
  }

  return state.map((ds) => {
    const denom = scopeHanzi(ir, ds.budget.scope);
    const per1k = denom > 0 ? Number((ds.count / (denom / 1000)).toFixed(2)) : 0;
    const exceeded =
      denom > 0 && ds.count >= ds.budget.minCount && per1k > ds.budget.maxPer1k;
    return {
      id: ds.budget.id,
      category: ds.budget.category,
      label: ds.budget.label,
      scope: ds.budget.scope,
      count: ds.count,
      per1k,
      maxPer1k: ds.budget.maxPer1k,
      minCount: ds.budget.minCount,
      exceeded,
      lines: ds.lines,
      hint: ds.budget.hint,
    };
  });
}

export const densityBudgetDetector: Detector = {
  id: "densityBudget",
  pass: "densityBudget",
  run({ densities, config }) {
    const diagnostics: Diagnostic[] = [];
    for (const d of densities) {
      if (!d.exceeded) continue;
      diagnostics.push({
        id: d.id,
        pass: "densityBudget",
        severity: severityFor(d.per1k, d.maxPer1k, config.severity.warningRatio),
        label: `${d.category}过密·${d.label}`,
        line: d.lines[0] ?? 1,
        lines: d.lines,
        detail: `共 ${d.count} 次（${d.per1k}/千字 > 上限 ${d.maxPer1k}）`,
        hint: d.hint,
      });
    }
    return diagnostics;
  },
};
