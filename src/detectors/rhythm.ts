import type { Diagnostic } from "../analyzer.ts";
import { severityFor } from "../severity.ts";
import { buildCenteredSnippet, countHanzi } from "../text.ts";
import { paragraphBlocks } from "../document.ts";
import type { Detector } from "./types.ts";

export const longParagraphStreakDetector: Detector = {
  id: "long-paragraph-streak",
  pass: "rhythm",
  run({ ir, config }) {
    const { minLongParagraphStreak, longParagraphChars } = config.rhythm;
    if (minLongParagraphStreak <= 0) return [];
    const diagnostics: Diagnostic[] = [];
    let longParagraphLines: number[] = [];

    const flush = (): void => {
      if (longParagraphLines.length >= minLongParagraphStreak) {
        diagnostics.push({
          id: "long-paragraph-streak",
          pass: "rhythm",
          severity: severityFor(longParagraphLines.length, minLongParagraphStreak, config.severity.warningRatio),
          label: "连续长段",
          line: longParagraphLines[0] ?? 1,
          lines: longParagraphLines,
          detail: `连续 ${longParagraphLines.length} 段均超 ${longParagraphChars} 字且无短段或对话穿插`,
          hint: "建议适当切段留白或穿插短句对话",
        });
      }
      longParagraphLines = [];
    };

    for (const line of ir.lines) {
      if (line.breakBefore) flush();
      if (line.netChars >= longParagraphChars && !line.isQuotedLine) {
        longParagraphLines.push(line.lineNo);
      } else {
        flush();
      }
    }
    flush();
    return diagnostics;
  },
};

export const hruleStreakDetector: Detector = {
  id: "hrule-streak",
  pass: "rhythm",
  run({ ir, config }) {
    const { hrMinCount } = config.rhythm;
    if (hrMinCount <= 0 || ir.hrLines.length < hrMinCount) return [];
    return [
      {
        id: "hrule-streak",
        pass: "rhythm",
        severity: severityFor(ir.hrLines.length, hrMinCount, config.severity.warningRatio),
        label: "成排分隔线",
        line: ir.hrLines[0] ?? 1,
        lines: ir.hrLines,
        detail: `全文出现 ${ir.hrLines.length} 处 --- 类分隔线`,
        hint: "小节间不用成排分隔线撑开，靠文字自然衔接",
      },
    ];
  },
};

export const endingElevationDetector: Detector = {
  id: "ending-elevation",
  pass: "rhythm",
  run({ ir, config }) {
    const { endingCheckLines, endingMinHanzi } = config.endings;
    const patterns = config.compiled.endingPatterns;
    if (endingCheckLines <= 0 || ir.totalHanzi < endingMinHanzi || patterns.length === 0) {
      return [];
    }
    const diagnostics: Diagnostic[] = [];
    for (const line of ir.lines.slice(-endingCheckLines)) {
      const nar = line.scopeMask.narration;
      if (countHanzi(nar) < 6) continue;
      for (const re of patterns) {
        const m = re.exec(nar);
        if (m && m[0].length > 0) {
          diagnostics.push({
            id: "ending-elevation",
            pass: "rhythm",
            severity: "suggestion",
            label: "篇末套话与拔高总结",
            line: line.lineNo,
            match: m[0],
            snippet: buildCenteredSnippet(line.raw, m.index, m[0].length),
            detail: `结尾处出现模板收尾或拔高句式「${m[0]}」`,
            hint: "删去篇末总结套话或拔高感叹，动作或判断讲清即收笔",
          });
          break;
        }
      }
    }
    return diagnostics;
  },
};

const ISO_SENT_SPLIT_RE = /[。！？；]/;

const ISO_CLAUSE_SPLIT_RE = /(?=[，：；（）「」『』、])/;
const ISO_CLAUSE_STRIP_RE = /[，：；（）「」『』、]/g;
const ISO_CLAUSE_PUNCT_RE = /^[，：；（）「」『』、]/;

function isoSentenceSignature(sentence: string): string {
  return sentence
    .split(ISO_CLAUSE_SPLIT_RE)
    .map((seg) => seg.trim())
    .filter(Boolean)
    .map((seg) => {
      const punct = ISO_CLAUSE_PUNCT_RE.test(seg) ? (seg[0] ?? "") : "";
      return punct + Math.floor(seg.replace(ISO_CLAUSE_STRIP_RE, "").length / 3);
    })
    .join("|");
}

export const isomorphicTripleDetector: Detector = {
  id: "isomorphic-triple",
  pass: "rhythm",
  run({ ir, config }) {
    const groupLines: number[] = [];
    for (const line of ir.lines) {
      const sents = line.scopeMask.narration
        .split(ISO_SENT_SPLIT_RE)
        .map((s) => s.trim())
        .filter((s) => s.length > 10);
      if (sents.length < 3) continue;
      for (let i = 0; i + 3 <= sents.length; i++) {
        const sig = isoSentenceSignature(sents[i]!);
        if (
          isoSentenceSignature(sents[i + 1]!) === sig &&
          isoSentenceSignature(sents[i + 2]!) === sig
        ) {
          groupLines.push(line.lineNo);
          break;
        }
      }
    }
    if (groupLines.length < 3) return [];
    return [
      {
        id: "isomorphic-triple",
        pass: "rhythm",
        severity: severityFor(groupLines.length, 3, config.severity.warningRatio),
        label: "同构三连句组",
        line: groupLines[0] ?? 1,
        lines: groupLines,
        detail: `共 ${groupLines.length} 处连续三句句法指纹全同（分句长度模式一致）`,
        hint: "粗筛口径偏宽，人工确认骨架逐字复用、非刻意排比后再打散其中一句，不删内容",
      },
    ];
  },
};

const ISO_PAIR_MAX_PER_100P = 12.0;
const ISO_PAIR_MIN_HITS = 3;

export const isomorphicPairDetector: Detector = {
  id: "isomorphic-pair",
  pass: "rhythm",
  run({ ir }) {
    const blocks = paragraphBlocks(ir);
    const hitLines: number[] = [];
    let pairWindows = 0;
    for (const block of blocks) {
      const sents = block
        .flatMap((line) => line.scopeMask.narration.split(ISO_SENT_SPLIT_RE))
        .map((s) => s.trim())
        .filter((s) => s.length > 10);
      for (let i = 0; i + 2 <= sents.length; i += 1) {
        const sig = isoSentenceSignature(sents[i]!);
        if (isoSentenceSignature(sents[i + 1]!) === sig) {
          pairWindows += 1;
          if (hitLines.length < 12) hitLines.push(block[0]?.lineNo ?? 1);
        }
      }
    }
    if (pairWindows < ISO_PAIR_MIN_HITS || blocks.length === 0) return [];
    const per100p = pairWindows / (blocks.length / 100);
    if (per100p <= ISO_PAIR_MAX_PER_100P) return [];
    return [
      {
        id: "isomorphic-pair",
        pass: "rhythm",
        severity: "suggestion",
        label: "同构句对密度偏高",
        line: hitLines[0] ?? 1,
        lines: hitLines,
        detail: `连续两句句法指纹全同共 ${pairWindows} 处（${per100p.toFixed(1)}/百段 > 上限 ${ISO_PAIR_MAX_PER_100P}，人类 P90 约 11）`,
        hint: "粗筛口径偏宽，人工确认骨架复用、非叙事推进与刻意排比后打散其中一句，不删内容",
      },
    ];
  },
};
