import type { Diagnostic } from "../analyzer.ts";
import { paragraphBlocks } from "../document.ts";
import { countHanzi } from "../text.ts";
import type { Detector } from "./types.ts";

const HEADING_MAX_PER_1K = 0.5;
const HEADING_MIN_COUNT = 3;

export const headingDensityDetector: Detector = {
  id: "heading-density",
  pass: "rhythm",
  run({ ir }) {
    const count = ir.headings.length;
    if (count < HEADING_MIN_COUNT || ir.totalHanzi <= 0) return [];
    const per1k = count / (ir.totalHanzi / 1000);
    if (per1k <= HEADING_MAX_PER_1K) return [];
    return [
      {
        id: "heading-density",
        pass: "rhythm",
        severity: "suggestion",
        label: "小标题密度偏高",
        line: ir.headings[0]?.lineNo ?? 1,
        lines: ir.headings.map((h) => h.lineNo),
        detail: `共 ${count} 个小标题或加粗标题行（${per1k.toFixed(2)}/千字 > 上限 ${HEADING_MAX_PER_1K}，人类中位约 0.32）`,
        hint: "整篇连写为主，仅在确需分节时放小标题；规范、文档与清单类文本正常保留",
      },
    ];
  },
};

const WH_HEADING_RE = /^(?:#{1,6}\s{0,3}|\*\*)(?:为什么|如何|什么是|怎么|哪里|哪儿|何时|哪些|谁|多少)/;

export const whHeadingDetector: Detector = {
  id: "wh-heading",
  pass: "rhythm",
  run({ ir, config }) {
    const min = config.structure.whHeadingMinCount;
    if (min <= 0) return [];
    const hits = ir.headings.filter((h) => WH_HEADING_RE.test(h.text)).map((h) => h.lineNo);
    if (hits.length < min) return [];
    return [
      {
        id: "wh-heading",
        pass: "rhythm",
        severity: "suggestion",
        label: "疑问式小标题密集",
        line: hits[0] ?? 1,
        lines: hits,
        detail: `共 ${hits.length} 个「什么/为什么/如何」式疑问小标题，是小标题的默认套形`,
        hint: "小标题写陈述式平实短语即可；FAQ、问答录与教程答疑文档属正常用法",
      },
    ];
  },
};

const TERMINATED_SENT_RE = /[^。！？!?…]+[。！？!?…]+/g;

export const fragmentRunDetector: Detector = {
  id: "fragment-run",
  pass: "rhythm",
  run({ ir, config }) {
    const minBlocks = config.structure.fragmentRunMinCount;
    const maxHanzi = config.structure.fragmentMaxHanzi;
    if (minBlocks <= 0 || maxHanzi <= 0) return [];
    const diagnostics: Diagnostic[] = [];
    let cur: number[] = [];
    const flush = (): void => {
      if (cur.length >= minBlocks) {
        diagnostics.push({
          id: "fragment-run",
          pass: "rhythm",
          severity: "suggestion",
          label: "短句碎段连排",
          line: cur[0] ?? 1,
          lines: cur,
          detail: `连续 ${cur.length} 个 ≤${maxHanzi} 字短句独立成段，刻意切短制造强调`,
          hint: "强调靠选词和位置不靠切句，把碎句并回完整表述；对话与动作连写属正常用法",
        });
      }
      cur = [];
    };
    for (const block of paragraphBlocks(ir)) {
      const sents = block
        .flatMap((line) => [...line.scopeMask.narration.matchAll(TERMINATED_SENT_RE)].map((m) => m[0]))
        .map((s) => s.trim())
        .filter((s) => s !== "");
      if (sents.length === 1 && countHanzi(sents[0] ?? "") <= maxHanzi) {
        cur.push(block[0]?.lineNo ?? 1);
      } else {
        flush();
        if (sents.length > minBlocks && sents.every((s) => countHanzi(s) <= maxHanzi)) {
          diagnostics.push({
            id: "fragment-run",
            pass: "rhythm",
            severity: "suggestion",
            label: "短句碎段连排",
            line: block[0]?.lineNo ?? 1,
            lines: block.map((l) => l.lineNo),
            detail: `单段 ${sents.length} 句全部 ≤${maxHanzi} 字，刻意切短制造强调`,
            hint: "强调靠选词和位置不靠切句，把碎句并回完整表述；对话与动作连写属正常用法",
          });
        }
      }
    }
    flush();
    return diagnostics;
  },
};

export const duplicateBlockDetector: Detector = {
  id: "duplicate-block",
  pass: "rhythm",
  run({ ir, config }) {
    const minHanzi = config.structure.duplicateMinHanzi;
    if (minHanzi <= 0) return [];
    const seen = new Map<string, number[]>();
    for (const block of paragraphBlocks(ir)) {
      for (const line of block) {
        const key = line.trimmed.replace(/\s+/g, "");
        if (countHanzi(key) < minHanzi) continue;
        const arr = seen.get(key);
        if (arr) arr.push(line.lineNo);
        else seen.set(key, [line.lineNo]);
      }
    }
    const groups = [...seen.values()].filter((v) => v.length >= 2);
    if (groups.length === 0) return [];
    const lines = groups.flat().sort((a, b) => a - b);
    return [
      {
        id: "duplicate-block",
        pass: "rhythm",
        severity: "suggestion",
        label: "段落逐字重复",
        line: lines[0] ?? 1,
        lines,
        detail: `共 ${groups.length} 组 ≥${minHanzi} 字行文逐字重复（${lines.length} 行），长文失焦的残留`,
        hint: "同一内容留一处即可，刻意回环或呼应式复现的修辞重复保留",
      },
    ];
  },
};
