export const DIALOGUE_SEGMENT_RE =
  /(“[^”\n]*”|「[^」\n]*」|『[^』\n]*』|(?<![A-Za-z0-9_=])"[^"\n]*")/g;
export const HANZI_RE = /\p{Script=Han}/gu;
export const HANZI_CHAR_RE = /\p{Script=Han}/u;
export const HANZI_WORD_RE = /^\p{Script=Han}{2,4}$/u;

const ZH_WORD_SEGMENTER = new Intl.Segmenter("zh-CN", { granularity: "word" });

export interface ScopeMask {
  all: string;
  dialogue: string;
  narration: string;
}

export interface ParsedDocumentText {
  body: string;
  bodyStartLine: number;
  title: string;
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function countHanzi(str: string): number {
  const m = str.match(HANZI_RE);
  return m ? m.length : 0;
}

export function maskLineByScope(line: string, splitDialogue: boolean): ScopeMask {
  if (!splitDialogue) {
    return {
      all: line,
      dialogue: "",
      narration: line,
    };
  }

  const maskedDialogue: string[] = [];
  const maskedNarration: string[] = [];
  let lastIdx = 0;

  for (const m of line.matchAll(DIALOGUE_SEGMENT_RE)) {
    if (m.index > lastIdx) {
      const narSeg = line.slice(lastIdx, m.index);
      maskedNarration.push(narSeg);
      maskedDialogue.push("\n".repeat(narSeg.length));
    }
    maskedDialogue.push(m[0]);
    maskedNarration.push("\n".repeat(m[0].length));
    lastIdx = m.index + m[0].length;
  }

  if (lastIdx < line.length) {
    const tail = line.slice(lastIdx);
    maskedNarration.push(tail);
    maskedDialogue.push("\n".repeat(tail.length));
  }

  return {
    all: line,
    dialogue: maskedDialogue.join(""),
    narration: maskedNarration.join(""),
  };
}

export function buildIgnoreTermsMaskRegex(sortedUniqueHanziTerms: string[]): RegExp | null {
  if (sortedUniqueHanziTerms.length === 0) return null;
  return new RegExp(sortedUniqueHanziTerms.map(escapeRegExp).join("|"), "g");
}

export function segmentHanziWords(text: string): string[] {
  const words: string[] = [];
  for (const seg of ZH_WORD_SEGMENTER.segment(text)) {
    if (!seg.isWordLike) continue;
    if (!HANZI_CHAR_RE.test(seg.segment)) continue;
    words.push(seg.segment);
  }
  return words;
}

const NON_HANZI_SPLIT_RE = /[^\p{Script=Han}]+/u;

export function segmentHanziWordRuns(text: string): string[][] {
  const runs: string[][] = [];
  for (const chunk of text.split(NON_HANZI_SPLIT_RE)) {
    if (!chunk) continue;
    const words = segmentHanziWords(chunk);
    if (words.length > 0) {
      runs.push(words);
    }
  }
  return runs;
}

export function extractMarkdownTitleFromText(markdown: string): string {
  const match = markdown.match(/^#\s+(.+)$/m);
  return match?.[1] ? match[1].trim() : "";
}

export function stripFrontmatter(raw: string): ParsedDocumentText {
  const normalized = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return {
      body: normalized,
      bodyStartLine: 1,
      title: extractMarkdownTitleFromText(normalized),
    };
  }

  const endMatch = normalized.slice(4).match(/\n---(?:\n|$)/);
  if (!endMatch || endMatch.index === undefined) {
    return {
      body: normalized,
      bodyStartLine: 1,
      title: extractMarkdownTitleFromText(normalized),
    };
  }

  const fmText = normalized.slice(4, 4 + endMatch.index);
  const bodyOffset = 4 + endMatch.index + endMatch[0].length;
  const body = normalized.slice(bodyOffset);
  const consumedLines = normalized.slice(0, bodyOffset).split("\n").length - 1;
  const bodyStartLine = consumedLines + 1;

  let title = "";
  const titleMatch = fmText.match(/^title\s*:\s*(.+)$/m);
  if (titleMatch?.[1]) {
    const val = titleMatch[1].trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      title = val.slice(1, -1).trim();
    } else {
      title = val;
    }
  }
  if (!title) {
    title = extractMarkdownTitleFromText(body);
  }

  return { body, bodyStartLine, title };
}

const IGNORE_FENCE_START_RE = /^\s*<!--\s*zh-anti-slop:ignore-start\s*-->\s*$/;
const IGNORE_FENCE_END_RE = /^\s*<!--\s*zh-anti-slop:ignore-end\s*-->\s*$/;

export function stripCommentsAndCodeLines(markdown: string): {
  lines: string[];
  isCodeLine: boolean[];
} {
  const preserveNewlines = (match: string): string =>
    "\n".repeat((match.match(/\n/g) || []).length);

  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const isCodeLine = new Array<boolean>(lines.length).fill(false);
  let fenceChar = "";
  let fenceLen = 0;
  let inIgnoreFence = false;

  for (const [i, line] of lines.entries()) {
    if (!fenceChar) {
      if (inIgnoreFence) {
        lines[i] = "";
        isCodeLine[i] = true;
        if (IGNORE_FENCE_END_RE.test(line)) {
          inIgnoreFence = false;
        }
        continue;
      }
      if (IGNORE_FENCE_START_RE.test(line)) {
        inIgnoreFence = true;
        lines[i] = "";
        isCodeLine[i] = true;
        continue;
      }
      const openBacktick = line.match(/^\s{0,3}(`{3,})[^`]*$/);
      const openTilde = line.match(/^\s{0,3}(~{3,}).*$/);
      const fence = openBacktick?.[1] ?? openTilde?.[1];
      if (fence) {
        fenceChar = fence[0] ?? "";
        fenceLen = fence.length;
        lines[i] = "";
        isCodeLine[i] = true;
      }
    } else {
      lines[i] = "";
      isCodeLine[i] = true;
      const closeMatch = line.match(/^\s{0,3}(`+|~+)\s*$/);
      const closeFence = closeMatch?.[1];
      if (closeFence && closeFence[0] === fenceChar && closeFence.length >= fenceLen) {
        fenceChar = "";
        fenceLen = 0;
      }
    }
  }

  return {
    lines: lines.join("\n").replace(/<!--[\s\S]*?-->/g, preserveNewlines).split("\n"),
    isCodeLine,
  };
}

export function stripInlineCode(line: string): string {
  if (!line.includes("`")) return line;
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] !== "`") {
      out += line[i];
      i += 1;
      continue;
    }
    let openLen = 0;
    while (i + openLen < line.length && line[i + openLen] === "`") {
      openLen += 1;
    }
    let j = i + openLen;
    let foundClose = -1;
    while (j < line.length) {
      if (line[j] !== "`") {
        j += 1;
        continue;
      }
      let closeLen = 0;
      while (j + closeLen < line.length && line[j + closeLen] === "`") {
        closeLen += 1;
      }
      if (closeLen === openLen) {
        foundClose = j + closeLen;
        break;
      }
      j += closeLen;
    }
    if (foundClose !== -1) {
      out += " ".repeat(foundClose - i);
      i = foundClose;
    } else {
      out += line.slice(i, i + openLen);
      i += openLen;
    }
  }
  return out;
}

export function maskMarkdownImages(line: string): string {
  if (!line.includes("![")) return line;
  return line.replace(/!\[[^\]]*\]\([^)\n]+\)/g, (m) => " ".repeat(m.length));
}

function countCleanedNetChars(clean: string): number {
  const cjkChars = countHanzi(clean);
  const cjkPunctMatches =
    clean.match(/[\u3001-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/gu) || [];
  const latinWordMatches = clean.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || [];
  const asciiPunctMatches = clean.match(/[.,!?;:"'()—–…]/g) || [];

  return cjkChars + cjkPunctMatches.length + latinWordMatches.length + asciiPunctMatches.length;
}

function stripInlineMarkdownSyntax(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[`*_~>]/g, "");
}

export function countPlainLineNetChars(alreadyStrippedLine: string): number {
  const clean = stripInlineMarkdownSyntax(alreadyStrippedLine);
  return countCleanedNetChars(clean);
}

export function buildCenteredSnippet(
  text: string,
  index: number,
  matchLen: number,
  radius = 20,
): string {
  if (!text) return "";
  const safeStart = Math.max(0, Math.min(index, text.length));
  const safeEnd = Math.max(safeStart, Math.min(safeStart + Math.max(1, matchLen), text.length));
  const left = Math.max(0, safeStart - radius);
  const right = Math.min(text.length, safeEnd + radius);
  const prefix = left > 0 ? "…" : "";
  const suffix = right < text.length ? "…" : "";
  return `${prefix}${text.slice(left, right).trim()}${suffix}`;
}

export function forEachNonEmptyMatch(
  text: string,
  regex: RegExp,
  onMatch: (match: RegExpExecArray) => void,
): void {
  if (!text) return;
  for (const m of text.matchAll(regex)) {
    if (m[0].length === 0) continue;
    onMatch(m);
  }
}
