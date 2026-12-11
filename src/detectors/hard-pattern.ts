import { buildCenteredSnippet, forEachNonEmptyMatch } from "../text.ts";
import type { Diagnostic } from "../analyzer.ts";
import type { Detector } from "./types.ts";
import type { HardPattern } from "../config.ts";

export const hardPatternDetector: Detector = {
  id: "hardPattern",
  pass: "hardPattern",
  run({ ir, config }) {
    const entries: { rule: HardPattern; diag: Diagnostic }[] = [];
    const counts = new Map<string, number>();
    for (const line of ir.lines) {
      for (const rule of config.hardPatterns) {
        const targetText = line.scopeMask[rule.scope];
        forEachNonEmptyMatch(targetText, rule.regex, (m) => {
          entries.push({
            rule,
            diag: {
              id: rule.id,
              pass: "hardPattern",
              severity: rule.severity,
              label: rule.category,
              line: line.lineNo,
              column: m.index + 1,
              match: m[0],
              snippet: buildCenteredSnippet(line.raw, m.index, m[0].length),
              detail: `命中「${m[0]}」`,
              hint: rule.hint,
            },
          });
          counts.set(rule.id, (counts.get(rule.id) || 0) + 1);
        });
      }
    }
    return entries
      .filter((e) => (counts.get(e.rule.id) || 0) >= e.rule.minCount)
      .map((e) => e.diag);
  },
};
