import type { Diagnostic } from "../analyzer.ts";
import { severityFor } from "../severity.ts";
import { forEachNonEmptyMatch } from "../text.ts";
import type { Detector } from "./types.ts";

export const proximityRepeatDetector: Detector = {
  id: "proximity-repeat",
  pass: "proximity",
  run({ ir, config }) {
    const { windowChars, minCount } = config.proximity;
    const watchRegex = config.compiled.proximityWatchRegex;
    if (minCount === 0 || !watchRegex) return [];

    const occurrences = new Map<string, Array<{ pos: number; lineNo: number }>>();
    let cursor = 0;

    for (const line of ir.lines) {
      if (line.breakBefore) {
        cursor += windowChars + 1;
      } else {
        cursor += line.blankLinesBefore;
      }
      forEachNonEmptyMatch(line.maskedText, watchRegex, (m) => {
        const term = m[0];
        const pos = cursor + m.index;
        let arr = occurrences.get(term);
        if (!arr) {
          arr = [];
          occurrences.set(term, arr);
        }
        arr.push({ pos, lineNo: line.lineNo });
      });
      cursor += line.maskedText.length + 1;
    }

    const hotspots: Array<{ term: string; count: number; line: number; lines: number[] }> = [];
    for (const [term, list] of occurrences.entries()) {
      if (list.length < minCount) continue;
      let j = 0;
      let clusterStart = -1;
      let clusterEnd = -1;

      const flushCluster = (): void => {
        if (clusterStart === -1) return;
        const lineSet = new Set<number>();
        for (let k = clusterStart; k <= clusterEnd; k += 1) {
          const item = list[k];
          if (item) lineSet.add(item.lineNo);
        }
        const lines = Array.from(lineSet).sort((a, b) => a - b);
        hotspots.push({
          term,
          count: clusterEnd - clusterStart + 1,
          line: lines[0] ?? 1,
          lines,
        });
      };

      for (let i = 0; i < list.length; i += 1) {
        const startItem = list[i];
        if (!startItem) continue;
        if (j < i) j = i;
        while (j + 1 < list.length) {
          const nextItem = list[j + 1];
          if (!nextItem || nextItem.pos - startItem.pos > windowChars) break;
          j += 1;
        }
        if (j - i + 1 >= minCount) {
          if (clusterStart !== -1 && i <= clusterEnd) {
            clusterEnd = Math.max(clusterEnd, j);
          } else {
            flushCluster();
            clusterStart = i;
            clusterEnd = j;
          }
        }
      }
      flushCluster();
    }

    hotspots.sort((a, b) => a.line - b.line || b.count - a.count);

    return hotspots.map((rep): Diagnostic => ({
      id: "proximity-repeat",
      pass: "proximity",
      severity: severityFor(rep.count, minCount, config.severity.warningRatio),
      label: "近距重复词",
      line: rep.line,
      lines: rep.lines,
      match: rep.term,
      detail: `「${rep.term}」在相邻窗口内出现 ${rep.count} 次`,
      hint: "换用动作或实在物件词分散表达",
    }));
  },
};
