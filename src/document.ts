import type { Config, Scope } from "./config.ts";
import type { ScopeMask } from "./text.ts";
import {
  countHanzi,
  countPlainLineNetChars,
  maskLineByScope,
  maskMarkdownImages,
  stripCommentsAndCodeLines,
  stripInlineCode,
} from "./text.ts";

export interface DocumentInput {
  title?: string;
  relPath?: string;
  bodyStartLine?: number;
  body: string;
}

export interface NarrationSentenceMeta {
  lineNo: number;
  hanzi: number;
}

export interface ParsedProseLine {
  lineNo: number;
  raw: string;
  trimmed: string;
  maskedText: string;
  scopeMask: ScopeMask;
  dialogueHanzi: number;
  netChars: number;
  isQuotedLine: boolean;
  blankLinesBefore: number;
  breakBefore: boolean;
}

export interface DocumentIR {
  title: string;
  relPath: string;
  lines: ParsedProseLine[];
  hrLines: number[];
  headings: { lineNo: number; text: string }[];
  totalHanzi: number;
  dialogueHanzi: number;
  narrationHanzi: number;
  narrationSentences: NarrationSentenceMeta[];
}

const NON_PROSE_LINE_RE = /^\s{0,3}(?:\||>|[-*+]\s|\d+[.、)]\s)/;

export function paragraphBlocks(ir: DocumentIR): ParsedProseLine[][] {
  const blocks: ParsedProseLine[][] = [];
  let cur: ParsedProseLine[] = [];
  const flush = (): void => {
    if (cur.length > 0) blocks.push(cur);
    cur = [];
  };
  for (const line of ir.lines) {
    if (NON_PROSE_LINE_RE.test(line.trimmed)) {
      flush();
      continue;
    }
    if (line.breakBefore || line.blankLinesBefore > 0) flush();
    cur.push(line);
  }
  flush();
  return blocks;
}

export function scopeHanzi(ir: DocumentIR, scope: Scope): number {
  if (scope === "narration") return ir.narrationHanzi;
  if (scope === "dialogue") return ir.dialogueHanzi;
  return ir.totalHanzi;
}

const HEADING_RE = /^#{1,6}\s/;
const BOLD_LINE_RE = /^\*\*[^*\n]{2,40}\*\*\s*$/;
const HR_RE = /^(?:[-*_]\s*){3,}$/;
const QUOTE_OPENER_RE = /^[“「『"]/;
const SENTENCE_SPLIT_RE = /[。！？!?…\n]+/;

export function parseDocument(doc: DocumentInput, config: Config): DocumentIR {
  const { splitDialogue } = config.parsing;
  const { ignoreTermsMaskRe, skipBlockStartPatterns } = config.compiled;
  const { lines: rawLines, isCodeLine } = stripCommentsAndCodeLines(doc.body);
  const lines: ParsedProseLine[] = [];

  let inPanelBlock = false;
  let blankLinesSinceLast = 0;
  let pendingBreak = false;
  const hrLines: number[] = [];
  const headings: { lineNo: number; text: string }[] = [];
  let totalHanzi = 0;
  let dialogueHanzi = 0;
  let narrationHanzi = 0;
  const narrationSentences: NarrationSentenceMeta[] = [];

  const maskIgnoreTerms = (s: string): string =>
    ignoreTermsMaskRe ? s.replace(ignoreTermsMaskRe, (m) => " ".repeat(m.length)) : s;

  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i] ?? "";
    if (isCodeLine[i]) {
      inPanelBlock = false;
      pendingBreak = true;
      blankLinesSinceLast = 0;
      continue;
    }
    const trimmed = raw.trim();
    if (!trimmed) {
      inPanelBlock = false;
      blankLinesSinceLast += 1;
      continue;
    }
    const lineNo = (doc.bodyStartLine ?? 1) + i;
    if (HEADING_RE.test(trimmed) || HR_RE.test(trimmed)) {
      if (HEADING_RE.test(trimmed)) {
        headings.push({ lineNo, text: trimmed });
      } else {
        hrLines.push(lineNo);
      }
      inPanelBlock = false;
      pendingBreak = true;
      blankLinesSinceLast = 0;
      continue;
    }
    if (skipBlockStartPatterns.some((re) => re.test(trimmed))) {
      inPanelBlock = true;
      pendingBreak = true;
      blankLinesSinceLast = 0;
      continue;
    }
    if (inPanelBlock) {
      pendingBreak = true;
      continue;
    }
    if (BOLD_LINE_RE.test(trimmed)) {
      headings.push({ lineNo, text: trimmed });
    }

    const cleaned = maskMarkdownImages(stripInlineCode(raw));
    const cleanedTrimmed = cleaned.trim();
    const scopeMask = maskLineByScope(cleaned, splitDialogue);
    const maskedText = maskIgnoreTerms(cleaned);

    const lineTotalHanzi = countHanzi(cleanedTrimmed);
    const lineDialogueHanzi = countHanzi(scopeMask.dialogue);
    const lineNarrationHanzi = lineTotalHanzi - lineDialogueHanzi;
    const netChars = countPlainLineNetChars(cleanedTrimmed);
    const isQuotedLine = splitDialogue && QUOTE_OPENER_RE.test(trimmed);

    for (const rawSent of scopeMask.narration.split(SENTENCE_SPLIT_RE)) {
      const hanzi = countHanzi(rawSent);
      if (hanzi < 2) continue;
      narrationSentences.push({
        lineNo,
        hanzi,
      });
    }

    totalHanzi += lineTotalHanzi;
    dialogueHanzi += lineDialogueHanzi;
    narrationHanzi += lineNarrationHanzi;

    lines.push({
      lineNo,
      raw,
      trimmed,
      maskedText,
      scopeMask,
      dialogueHanzi: lineDialogueHanzi,
      netChars,
      isQuotedLine,
      blankLinesBefore: blankLinesSinceLast,
      breakBefore: pendingBreak,
    });
    blankLinesSinceLast = 0;
    pendingBreak = false;
  }

  return {
    title: doc.title || doc.relPath || "inline",
    relPath: doc.relPath || "<inline>",
    lines,
    hrLines,
    headings,
    totalHanzi,
    dialogueHanzi,
    narrationHanzi,
    narrationSentences,
  };
}
