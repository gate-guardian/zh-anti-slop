#!/usr/bin/env node
// zh-anti-slop MCP Stdio Server (bundled ESM)

// src/mcp.ts
import readline from "node:readline";

// package.json
var package_default = {
  name: "zh-anti-slop",
  version: "1.0.0",
  description: "Chinese prose & fiction anti-AI-slop toolkit, CLI, and Antigravity plugin.",
  type: "module",
  license: "MIT",
  engines: {
    node: ">=22.18.0",
    pnpm: ">=10.0.0"
  },
  packageManager: "pnpm@12.9.0",
  bin: {
    "zh-anti-slop": "./dist/cli.mjs",
    "zh-anti-slop-mcp": "./dist/mcp.mjs"
  },
  files: [
    "plugin.json",
    "mcp_config.json",
    "dist",
    "data",
    "rules",
    "skills",
    "agents",
    "assets",
    "examples",
    "scripts/install.mjs",
    "LICENSE",
    "README.md"
  ],
  scripts: {
    build: "node scripts/build.mjs",
    cli: "node dist/cli.mjs",
    mcp: "node dist/mcp.mjs",
    "install-plugin": "node scripts/install.mjs install",
    doctor: "node scripts/install.mjs doctor",
    test: 'node --test "test/**/*.test.ts"',
    typecheck: "tsc --noEmit",
    "check:dist": "node scripts/build.mjs --check",
    check: "pnpm run typecheck && pnpm run check:dist && pnpm test"
  },
  devDependencies: {
    "@types/node": "^24.19.4",
    esbuild: "^0.28.2",
    typescript: "^7.0.2"
  }
};

// src/index.ts
import fs3 from "node:fs";
import path3 from "node:path";

// src/text.ts
var DIALOGUE_SEGMENT_RE = /(“[^”\n]*”|「[^」\n]*」|『[^』\n]*』|(?<![A-Za-z0-9_=])"[^"\n]*")/g;
var HANZI_RE = new RegExp("\\p{Script=Han}", "gu");
var HANZI_CHAR_RE = new RegExp("\\p{Script=Han}", "u");
var HANZI_WORD_RE = new RegExp("^\\p{Script=Han}{2,4}$", "u");
var ZH_WORD_SEGMENTER = new Intl.Segmenter("zh-CN", { granularity: "word" });
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function countHanzi(str) {
  const m = str.match(HANZI_RE);
  return m ? m.length : 0;
}
function maskLineByScope(line, splitDialogue) {
  if (!splitDialogue) {
    return {
      all: line,
      dialogue: "",
      narration: line
    };
  }
  const maskedDialogue = [];
  const maskedNarration = [];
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
    narration: maskedNarration.join("")
  };
}
function buildIgnoreTermsMaskRegex(sortedUniqueHanziTerms) {
  if (sortedUniqueHanziTerms.length === 0) return null;
  return new RegExp(sortedUniqueHanziTerms.map(escapeRegExp).join("|"), "g");
}
function segmentHanziWords(text) {
  const words = [];
  for (const seg of ZH_WORD_SEGMENTER.segment(text)) {
    if (!seg.isWordLike) continue;
    if (!HANZI_CHAR_RE.test(seg.segment)) continue;
    words.push(seg.segment);
  }
  return words;
}
var NON_HANZI_SPLIT_RE = /[^\p{Script=Han}]+/u;
function segmentHanziWordRuns(text) {
  const runs = [];
  for (const chunk of text.split(NON_HANZI_SPLIT_RE)) {
    if (!chunk) continue;
    const words = segmentHanziWords(chunk);
    if (words.length > 0) {
      runs.push(words);
    }
  }
  return runs;
}
function extractMarkdownTitleFromText(markdown) {
  const match = markdown.match(/^#\s+(.+)$/m);
  return match?.[1] ? match[1].trim() : "";
}
function stripFrontmatter(raw) {
  const normalized = raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return {
      body: normalized,
      bodyStartLine: 1,
      title: extractMarkdownTitleFromText(normalized)
    };
  }
  const endMatch = normalized.slice(4).match(/\n---(?:\n|$)/);
  if (!endMatch || endMatch.index === void 0) {
    return {
      body: normalized,
      bodyStartLine: 1,
      title: extractMarkdownTitleFromText(normalized)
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
    if (val.startsWith('"') && val.endsWith('"') || val.startsWith("'") && val.endsWith("'")) {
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
var IGNORE_FENCE_START_RE = /^\s*<!--\s*zh-anti-slop:ignore-start\s*-->\s*$/;
var IGNORE_FENCE_END_RE = /^\s*<!--\s*zh-anti-slop:ignore-end\s*-->\s*$/;
function stripCommentsAndCodeLines(markdown) {
  const preserveNewlines = (match) => "\n".repeat((match.match(/\n/g) || []).length);
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const isCodeLine = new Array(lines.length).fill(false);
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
    isCodeLine
  };
}
function stripInlineCode(line) {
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
function maskMarkdownImages(line) {
  if (!line.includes("![")) return line;
  return line.replace(/!\[[^\]]*\]\([^)\n]+\)/g, (m) => " ".repeat(m.length));
}
function countCleanedNetChars(clean) {
  const cjkChars = countHanzi(clean);
  const cjkPunctMatches = clean.match(/[\u3001-\u303f\uff01-\uff0f\uff1a-\uff20\uff3b-\uff40\uff5b-\uff65]/gu) || [];
  const latinWordMatches = clean.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g) || [];
  const asciiPunctMatches = clean.match(/[.,!?;:"'()—–…]/g) || [];
  return cjkChars + cjkPunctMatches.length + latinWordMatches.length + asciiPunctMatches.length;
}
function stripInlineMarkdownSyntax(text) {
  return text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/[`*_~>]/g, "");
}
function countPlainLineNetChars(alreadyStrippedLine) {
  const clean = stripInlineMarkdownSyntax(alreadyStrippedLine);
  return countCleanedNetChars(clean);
}
function buildCenteredSnippet(text, index, matchLen, radius = 20) {
  if (!text) return "";
  const safeStart = Math.max(0, Math.min(index, text.length));
  const safeEnd = Math.max(safeStart, Math.min(safeStart + Math.max(1, matchLen), text.length));
  const left = Math.max(0, safeStart - radius);
  const right = Math.min(text.length, safeEnd + radius);
  const prefix = left > 0 ? "\u2026" : "";
  const suffix = right < text.length ? "\u2026" : "";
  return `${prefix}${text.slice(left, right).trim()}${suffix}`;
}
function forEachNonEmptyMatch(text, regex, onMatch) {
  if (!text) return;
  for (const m of text.matchAll(regex)) {
    if (m[0].length === 0) continue;
    onMatch(m);
  }
}

// src/document.ts
var NON_PROSE_LINE_RE = /^\s{0,3}(?:\||>|[-*+]\s|\d+[.、)]\s)/;
function paragraphBlocks(ir) {
  const blocks = [];
  let cur = [];
  const flush = () => {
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
function scopeHanzi(ir, scope) {
  if (scope === "narration") return ir.narrationHanzi;
  if (scope === "dialogue") return ir.dialogueHanzi;
  return ir.totalHanzi;
}
var HEADING_RE = /^#{1,6}\s/;
var BOLD_LINE_RE = /^\*\*[^*\n]{2,40}\*\*\s*$/;
var HR_RE = /^(?:[-*_]\s*){3,}$/;
var QUOTE_OPENER_RE = /^[“「『"]/;
var SENTENCE_SPLIT_RE = /[。！？!?…\n]+/;
function parseDocument(doc, config) {
  const { splitDialogue } = config.parsing;
  const { ignoreTermsMaskRe, skipBlockStartPatterns } = config.compiled;
  const { lines: rawLines, isCodeLine } = stripCommentsAndCodeLines(doc.body);
  const lines = [];
  let inPanelBlock = false;
  let blankLinesSinceLast = 0;
  let pendingBreak = false;
  const hrLines = [];
  const headings = [];
  let totalHanzi = 0;
  let dialogueHanzi = 0;
  let narrationHanzi = 0;
  const narrationSentences = [];
  const maskIgnoreTerms = (s) => ignoreTermsMaskRe ? s.replace(ignoreTermsMaskRe, (m) => " ".repeat(m.length)) : s;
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
        hanzi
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
      breakBefore: pendingBreak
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
    narrationSentences
  };
}

// src/severity.ts
function severityFor(value, threshold, warningRatio) {
  return value >= threshold * warningRatio ? "warning" : "suggestion";
}

// src/detectors/density.ts
function computeDensities(ir, config) {
  const state = config.densityBudgets.map((b) => ({
    budget: b,
    count: 0,
    lines: []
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
    const per1k = denom > 0 ? Number((ds.count / (denom / 1e3)).toFixed(2)) : 0;
    const exceeded = denom > 0 && ds.count >= ds.budget.minCount && per1k > ds.budget.maxPer1k;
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
      hint: ds.budget.hint
    };
  });
}
var densityBudgetDetector = {
  id: "densityBudget",
  pass: "densityBudget",
  run({ densities, config }) {
    const diagnostics = [];
    for (const d of densities) {
      if (!d.exceeded) continue;
      diagnostics.push({
        id: d.id,
        pass: "densityBudget",
        severity: severityFor(d.per1k, d.maxPer1k, config.severity.warningRatio),
        label: `${d.category}\u8FC7\u5BC6\xB7${d.label}`,
        line: d.lines[0] ?? 1,
        lines: d.lines,
        detail: `\u5171 ${d.count} \u6B21\uFF08${d.per1k}/\u5343\u5B57 > \u4E0A\u9650 ${d.maxPer1k}\uFF09`,
        hint: d.hint
      });
    }
    return diagnostics;
  }
};

// src/detectors/hard-pattern.ts
var hardPatternDetector = {
  id: "hardPattern",
  pass: "hardPattern",
  run({ ir, config }) {
    const entries = [];
    const counts = /* @__PURE__ */ new Map();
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
              detail: `\u547D\u4E2D\u300C${m[0]}\u300D`,
              hint: rule.hint
            }
          });
          counts.set(rule.id, (counts.get(rule.id) || 0) + 1);
        });
      }
    }
    return entries.filter((e) => (counts.get(e.rule.id) || 0) >= e.rule.minCount).map((e) => e.diag);
  }
};

// src/detectors/rhythm.ts
var longParagraphStreakDetector = {
  id: "long-paragraph-streak",
  pass: "rhythm",
  run({ ir, config }) {
    const { minLongParagraphStreak, longParagraphChars } = config.rhythm;
    if (minLongParagraphStreak <= 0) return [];
    const diagnostics = [];
    let longParagraphLines = [];
    const flush = () => {
      if (longParagraphLines.length >= minLongParagraphStreak) {
        diagnostics.push({
          id: "long-paragraph-streak",
          pass: "rhythm",
          severity: severityFor(longParagraphLines.length, minLongParagraphStreak, config.severity.warningRatio),
          label: "\u8FDE\u7EED\u957F\u6BB5",
          line: longParagraphLines[0] ?? 1,
          lines: longParagraphLines,
          detail: `\u8FDE\u7EED ${longParagraphLines.length} \u6BB5\u5747\u8D85 ${longParagraphChars} \u5B57\u4E14\u65E0\u77ED\u6BB5\u6216\u5BF9\u8BDD\u7A7F\u63D2`,
          hint: "\u5EFA\u8BAE\u9002\u5F53\u5207\u6BB5\u7559\u767D\u6216\u7A7F\u63D2\u77ED\u53E5\u5BF9\u8BDD"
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
  }
};
var hruleStreakDetector = {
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
        label: "\u6210\u6392\u5206\u9694\u7EBF",
        line: ir.hrLines[0] ?? 1,
        lines: ir.hrLines,
        detail: `\u5168\u6587\u51FA\u73B0 ${ir.hrLines.length} \u5904 --- \u7C7B\u5206\u9694\u7EBF`,
        hint: "\u5C0F\u8282\u95F4\u4E0D\u7528\u6210\u6392\u5206\u9694\u7EBF\u6491\u5F00\uFF0C\u9760\u6587\u5B57\u81EA\u7136\u8854\u63A5"
      }
    ];
  }
};
var endingElevationDetector = {
  id: "ending-elevation",
  pass: "rhythm",
  run({ ir, config }) {
    const { endingCheckLines, endingMinHanzi } = config.endings;
    const patterns = config.compiled.endingPatterns;
    if (endingCheckLines <= 0 || ir.totalHanzi < endingMinHanzi || patterns.length === 0) {
      return [];
    }
    const diagnostics = [];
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
            label: "\u7BC7\u672B\u5957\u8BDD\u4E0E\u62D4\u9AD8\u603B\u7ED3",
            line: line.lineNo,
            match: m[0],
            snippet: buildCenteredSnippet(line.raw, m.index, m[0].length),
            detail: `\u7ED3\u5C3E\u5904\u51FA\u73B0\u6A21\u677F\u6536\u5C3E\u6216\u62D4\u9AD8\u53E5\u5F0F\u300C${m[0]}\u300D`,
            hint: "\u5220\u53BB\u7BC7\u672B\u603B\u7ED3\u5957\u8BDD\u6216\u62D4\u9AD8\u611F\u53F9\uFF0C\u52A8\u4F5C\u6216\u5224\u65AD\u8BB2\u6E05\u5373\u6536\u7B14"
          });
          break;
        }
      }
    }
    return diagnostics;
  }
};
var ISO_SENT_SPLIT_RE = /[。！？；]/;
var ISO_CLAUSE_SPLIT_RE = /(?=[，：；（）「」『』、])/;
var ISO_CLAUSE_STRIP_RE = /[，：；（）「」『』、]/g;
var ISO_CLAUSE_PUNCT_RE = /^[，：；（）「」『』、]/;
function isoSentenceSignature(sentence) {
  return sentence.split(ISO_CLAUSE_SPLIT_RE).map((seg) => seg.trim()).filter(Boolean).map((seg) => {
    const punct = ISO_CLAUSE_PUNCT_RE.test(seg) ? seg[0] ?? "" : "";
    return punct + Math.floor(seg.replace(ISO_CLAUSE_STRIP_RE, "").length / 3);
  }).join("|");
}
var isomorphicTripleDetector = {
  id: "isomorphic-triple",
  pass: "rhythm",
  run({ ir, config }) {
    const groupLines = [];
    for (const line of ir.lines) {
      const sents = line.scopeMask.narration.split(ISO_SENT_SPLIT_RE).map((s) => s.trim()).filter((s) => s.length > 10);
      if (sents.length < 3) continue;
      for (let i = 0; i + 3 <= sents.length; i++) {
        const sig = isoSentenceSignature(sents[i]);
        if (isoSentenceSignature(sents[i + 1]) === sig && isoSentenceSignature(sents[i + 2]) === sig) {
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
        label: "\u540C\u6784\u4E09\u8FDE\u53E5\u7EC4",
        line: groupLines[0] ?? 1,
        lines: groupLines,
        detail: `\u5171 ${groupLines.length} \u5904\u8FDE\u7EED\u4E09\u53E5\u53E5\u6CD5\u6307\u7EB9\u5168\u540C\uFF08\u5206\u53E5\u957F\u5EA6\u6A21\u5F0F\u4E00\u81F4\uFF09`,
        hint: "\u7C97\u7B5B\u53E3\u5F84\u504F\u5BBD\uFF0C\u4EBA\u5DE5\u786E\u8BA4\u9AA8\u67B6\u9010\u5B57\u590D\u7528\u3001\u975E\u523B\u610F\u6392\u6BD4\u540E\u518D\u6253\u6563\u5176\u4E2D\u4E00\u53E5\uFF0C\u4E0D\u5220\u5185\u5BB9"
      }
    ];
  }
};
var ISO_PAIR_MAX_PER_100P = 12;
var ISO_PAIR_MIN_HITS = 3;
var isomorphicPairDetector = {
  id: "isomorphic-pair",
  pass: "rhythm",
  run({ ir }) {
    const blocks = paragraphBlocks(ir);
    const hitLines = [];
    let pairWindows = 0;
    for (const block of blocks) {
      const sents = block.flatMap((line) => line.scopeMask.narration.split(ISO_SENT_SPLIT_RE)).map((s) => s.trim()).filter((s) => s.length > 10);
      for (let i = 0; i + 2 <= sents.length; i += 1) {
        const sig = isoSentenceSignature(sents[i]);
        if (isoSentenceSignature(sents[i + 1]) === sig) {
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
        label: "\u540C\u6784\u53E5\u5BF9\u5BC6\u5EA6\u504F\u9AD8",
        line: hitLines[0] ?? 1,
        lines: hitLines,
        detail: `\u8FDE\u7EED\u4E24\u53E5\u53E5\u6CD5\u6307\u7EB9\u5168\u540C\u5171 ${pairWindows} \u5904\uFF08${per100p.toFixed(1)}/\u767E\u6BB5 > \u4E0A\u9650 ${ISO_PAIR_MAX_PER_100P}\uFF0C\u4EBA\u7C7B P90 \u7EA6 11\uFF09`,
        hint: "\u7C97\u7B5B\u53E3\u5F84\u504F\u5BBD\uFF0C\u4EBA\u5DE5\u786E\u8BA4\u9AA8\u67B6\u590D\u7528\u3001\u975E\u53D9\u4E8B\u63A8\u8FDB\u4E0E\u523B\u610F\u6392\u6BD4\u540E\u6253\u6563\u5176\u4E2D\u4E00\u53E5\uFF0C\u4E0D\u5220\u5185\u5BB9"
      }
    ];
  }
};

// src/detectors/proximity.ts
var proximityRepeatDetector = {
  id: "proximity-repeat",
  pass: "proximity",
  run({ ir, config }) {
    const { windowChars, minCount } = config.proximity;
    const watchRegex = config.compiled.proximityWatchRegex;
    if (minCount === 0 || !watchRegex) return [];
    const occurrences = /* @__PURE__ */ new Map();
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
    const hotspots = [];
    for (const [term, list] of occurrences.entries()) {
      if (list.length < minCount) continue;
      let j = 0;
      let clusterStart = -1;
      let clusterEnd = -1;
      const flushCluster = () => {
        if (clusterStart === -1) return;
        const lineSet = /* @__PURE__ */ new Set();
        for (let k = clusterStart; k <= clusterEnd; k += 1) {
          const item = list[k];
          if (item) lineSet.add(item.lineNo);
        }
        const lines = Array.from(lineSet).sort((a, b) => a - b);
        hotspots.push({
          term,
          count: clusterEnd - clusterStart + 1,
          line: lines[0] ?? 1,
          lines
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
    return hotspots.map((rep) => ({
      id: "proximity-repeat",
      pass: "proximity",
      severity: severityFor(rep.count, minCount, config.severity.warningRatio),
      label: "\u8FD1\u8DDD\u91CD\u590D\u8BCD",
      line: rep.line,
      lines: rep.lines,
      match: rep.term,
      detail: `\u300C${rep.term}\u300D\u5728\u76F8\u90BB\u7A97\u53E3\u5185\u51FA\u73B0 ${rep.count} \u6B21`,
      hint: "\u6362\u7528\u52A8\u4F5C\u6216\u5B9E\u5728\u7269\u4EF6\u8BCD\u5206\u6563\u8868\u8FBE"
    }));
  }
};

// src/detectors/paragraph.ts
var HEADING_MAX_PER_1K = 0.5;
var HEADING_MIN_COUNT = 3;
var headingDensityDetector = {
  id: "heading-density",
  pass: "rhythm",
  run({ ir }) {
    const count = ir.headings.length;
    if (count < HEADING_MIN_COUNT || ir.totalHanzi <= 0) return [];
    const per1k = count / (ir.totalHanzi / 1e3);
    if (per1k <= HEADING_MAX_PER_1K) return [];
    return [
      {
        id: "heading-density",
        pass: "rhythm",
        severity: "suggestion",
        label: "\u5C0F\u6807\u9898\u5BC6\u5EA6\u504F\u9AD8",
        line: ir.headings[0]?.lineNo ?? 1,
        lines: ir.headings.map((h) => h.lineNo),
        detail: `\u5171 ${count} \u4E2A\u5C0F\u6807\u9898\u6216\u52A0\u7C97\u6807\u9898\u884C\uFF08${per1k.toFixed(2)}/\u5343\u5B57 > \u4E0A\u9650 ${HEADING_MAX_PER_1K}\uFF0C\u4EBA\u7C7B\u4E2D\u4F4D\u7EA6 0.32\uFF09`,
        hint: "\u6574\u7BC7\u8FDE\u5199\u4E3A\u4E3B\uFF0C\u4EC5\u5728\u786E\u9700\u5206\u8282\u65F6\u653E\u5C0F\u6807\u9898\uFF1B\u89C4\u8303\u3001\u6587\u6863\u4E0E\u6E05\u5355\u7C7B\u6587\u672C\u6B63\u5E38\u4FDD\u7559"
      }
    ];
  }
};
var WH_HEADING_RE = /^(?:#{1,6}\s{0,3}|\*\*)(?:为什么|如何|什么是|怎么|哪里|哪儿|何时|哪些|谁|多少)/;
var whHeadingDetector = {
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
        label: "\u7591\u95EE\u5F0F\u5C0F\u6807\u9898\u5BC6\u96C6",
        line: hits[0] ?? 1,
        lines: hits,
        detail: `\u5171 ${hits.length} \u4E2A\u300C\u4EC0\u4E48/\u4E3A\u4EC0\u4E48/\u5982\u4F55\u300D\u5F0F\u7591\u95EE\u5C0F\u6807\u9898\uFF0C\u662F\u5C0F\u6807\u9898\u7684\u9ED8\u8BA4\u5957\u5F62`,
        hint: "\u5C0F\u6807\u9898\u5199\u9648\u8FF0\u5F0F\u5E73\u5B9E\u77ED\u8BED\u5373\u53EF\uFF1BFAQ\u3001\u95EE\u7B54\u5F55\u4E0E\u6559\u7A0B\u7B54\u7591\u6587\u6863\u5C5E\u6B63\u5E38\u7528\u6CD5"
      }
    ];
  }
};
var TERMINATED_SENT_RE = /[^。！？!?…]+[。！？!?…]+/g;
var fragmentRunDetector = {
  id: "fragment-run",
  pass: "rhythm",
  run({ ir, config }) {
    const minBlocks = config.structure.fragmentRunMinCount;
    const maxHanzi = config.structure.fragmentMaxHanzi;
    if (minBlocks <= 0 || maxHanzi <= 0) return [];
    const diagnostics = [];
    let cur = [];
    const flush = () => {
      if (cur.length >= minBlocks) {
        diagnostics.push({
          id: "fragment-run",
          pass: "rhythm",
          severity: "suggestion",
          label: "\u77ED\u53E5\u788E\u6BB5\u8FDE\u6392",
          line: cur[0] ?? 1,
          lines: cur,
          detail: `\u8FDE\u7EED ${cur.length} \u4E2A \u2264${maxHanzi} \u5B57\u77ED\u53E5\u72EC\u7ACB\u6210\u6BB5\uFF0C\u523B\u610F\u5207\u77ED\u5236\u9020\u5F3A\u8C03`,
          hint: "\u5F3A\u8C03\u9760\u9009\u8BCD\u548C\u4F4D\u7F6E\u4E0D\u9760\u5207\u53E5\uFF0C\u628A\u788E\u53E5\u5E76\u56DE\u5B8C\u6574\u8868\u8FF0\uFF1B\u5BF9\u8BDD\u4E0E\u52A8\u4F5C\u8FDE\u5199\u5C5E\u6B63\u5E38\u7528\u6CD5"
        });
      }
      cur = [];
    };
    for (const block of paragraphBlocks(ir)) {
      const sents = block.flatMap((line) => [...line.scopeMask.narration.matchAll(TERMINATED_SENT_RE)].map((m) => m[0])).map((s) => s.trim()).filter((s) => s !== "");
      if (sents.length === 1 && countHanzi(sents[0] ?? "") <= maxHanzi) {
        cur.push(block[0]?.lineNo ?? 1);
      } else {
        flush();
        if (sents.length > minBlocks && sents.every((s) => countHanzi(s) <= maxHanzi)) {
          diagnostics.push({
            id: "fragment-run",
            pass: "rhythm",
            severity: "suggestion",
            label: "\u77ED\u53E5\u788E\u6BB5\u8FDE\u6392",
            line: block[0]?.lineNo ?? 1,
            lines: block.map((l) => l.lineNo),
            detail: `\u5355\u6BB5 ${sents.length} \u53E5\u5168\u90E8 \u2264${maxHanzi} \u5B57\uFF0C\u523B\u610F\u5207\u77ED\u5236\u9020\u5F3A\u8C03`,
            hint: "\u5F3A\u8C03\u9760\u9009\u8BCD\u548C\u4F4D\u7F6E\u4E0D\u9760\u5207\u53E5\uFF0C\u628A\u788E\u53E5\u5E76\u56DE\u5B8C\u6574\u8868\u8FF0\uFF1B\u5BF9\u8BDD\u4E0E\u52A8\u4F5C\u8FDE\u5199\u5C5E\u6B63\u5E38\u7528\u6CD5"
          });
        }
      }
    }
    flush();
    return diagnostics;
  }
};
var duplicateBlockDetector = {
  id: "duplicate-block",
  pass: "rhythm",
  run({ ir, config }) {
    const minHanzi = config.structure.duplicateMinHanzi;
    if (minHanzi <= 0) return [];
    const seen = /* @__PURE__ */ new Map();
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
        label: "\u6BB5\u843D\u9010\u5B57\u91CD\u590D",
        line: lines[0] ?? 1,
        lines,
        detail: `\u5171 ${groups.length} \u7EC4 \u2265${minHanzi} \u5B57\u884C\u6587\u9010\u5B57\u91CD\u590D\uFF08${lines.length} \u884C\uFF09\uFF0C\u957F\u6587\u5931\u7126\u7684\u6B8B\u7559`,
        hint: "\u540C\u4E00\u5185\u5BB9\u7559\u4E00\u5904\u5373\u53EF\uFF0C\u523B\u610F\u56DE\u73AF\u6216\u547C\u5E94\u5F0F\u590D\u73B0\u7684\u4FEE\u8F9E\u91CD\u590D\u4FDD\u7559"
      }
    ];
  }
};

// src/detectors/index.ts
var DETECTORS = [
  hardPatternDetector,
  densityBudgetDetector,
  longParagraphStreakDetector,
  endingElevationDetector,
  hruleStreakDetector,
  proximityRepeatDetector,
  isomorphicTripleDetector,
  isomorphicPairDetector,
  headingDensityDetector,
  whHeadingDetector,
  fragmentRunDetector,
  duplicateBlockDetector
];

// src/analyzer.ts
function computeMetrics(ir) {
  const sentences = ir.narrationSentences;
  const sentenceCount = sentences.length;
  let avgSentenceLen = 0;
  if (sentenceCount > 0) {
    let sum = 0;
    for (const s of sentences) sum += s.hanzi;
    avgSentenceLen = Number((sum / sentenceCount).toFixed(1));
  }
  const dialogueRatio = ir.totalHanzi > 0 ? Number((ir.dialogueHanzi / ir.totalHanzi * 100).toFixed(1)) : 0;
  return {
    totalHanzi: ir.totalHanzi,
    narrationHanzi: ir.narrationHanzi,
    dialogueHanzi: ir.dialogueHanzi,
    dialogueRatio,
    sentenceCount,
    avgSentenceLen
  };
}
function buildCrossDocDiagnostics(crossReport, config) {
  if (!crossReport?.active) return [];
  const diagnostics = [];
  const focusMinCount = config.crossDoc.focusMinCount;
  const warningRatio = config.severity.warningRatio;
  for (const hit of crossReport.focusHits) {
    diagnostics.push({
      id: `cross-doc:${hit.term}`,
      pass: "cross-doc",
      severity: severityFor(hit.focusCount, focusMinCount, warningRatio),
      label: `\u8DE8\u6587\u6863\u91CD\u590D\u8BCD\xB7${hit.term}`,
      line: hit.focusLines[0] ?? 1,
      lines: hit.focusLines,
      match: hit.term,
      detail: `\u672C\u6587 ${hit.focusCount} \u6B21\uFF0C\u7A97\u53E3\u5171 ${hit.totalCount} \u6B21\uFF08\u8986\u76D6 ${hit.coveredDocs}/${hit.windowSize} \u7BC7\uFF0C${hit.per1k}/\u5343\u5B57\uFF09`,
      hint: "\u8DE8\u6587\u6863\u9AD8\u9891\u91CD\u590D\u7528\u8BCD\uFF0C\u5EFA\u8BAE\u5C40\u90E8\u66FF\u6362\u6216\u5206\u6563\u8868\u8FBE"
    });
  }
  for (const hit of crossReport.focusPhraseHits) {
    diagnostics.push({
      id: `cross-doc-phrase:${hit.term}`,
      pass: "cross-doc",
      severity: severityFor(hit.focusCount, focusMinCount, warningRatio),
      label: `\u8DE8\u6587\u6863\u91CD\u590D\u77ED\u8BED\xB7${hit.term}`,
      line: hit.focusLines[0] ?? 1,
      lines: hit.focusLines,
      match: hit.term,
      detail: `\u672C\u6587 ${hit.focusCount} \u6B21\uFF0C\u7A97\u53E3\u5171 ${hit.totalCount} \u6B21\uFF08\u8986\u76D6 ${hit.coveredDocs}/${hit.windowSize} \u7BC7\uFF0C${hit.per1k}/\u5343\u5B57\uFF09`,
      hint: "\u8DE8\u6587\u6863\u91CD\u590D\u56FA\u5B9A\u77ED\u8BED\uFF0C\u5EFA\u8BAE\u62C6\u89E3\u6539\u5199\u6216\u6362\u7528\u5177\u4F53\u52A8\u4F5C"
    });
  }
  for (const hit of crossReport.focusBudgetHits) {
    diagnostics.push({
      id: `cross-doc-budget:${hit.id}`,
      pass: "cross-doc",
      severity: "suggestion",
      label: `\u8DE8\u6587\u6863\u9884\u7B97\u805A\u96C6\xB7${hit.label}`,
      line: hit.focusLines[0] ?? 1,
      lines: hit.focusLines,
      detail: `\u672C\u6587 ${hit.focusCount} \u6B21\uFF08\u672A\u8FBE\u5355\u7BC7\u95E8\u9650\uFF09\uFF0C\u7A97\u53E3\u5171 ${hit.totalCount} \u6B21\uFF08\u8986\u76D6 ${hit.coveredDocs}/${hit.windowSize} \u7BC7\uFF0C\u7A97\u53E3 ${hit.per1k}/\u5343\u5B57 > \u4E0A\u9650 ${hit.maxPer1k}\uFF09`,
      hint: "\u5355\u7BC7\u672A\u8D85\u6807\u4F46\u8DE8\u591A\u7AE0\u6301\u7EED\u9AD8\u9891\u51FA\u73B0\uFF0C\u5EFA\u8BAE\u62BD\u6362\u540C\u7C7B\u8868\u8FBE"
    });
  }
  return diagnostics;
}
function dedupeDiagnostics(diagnostics, config) {
  const budgetById = new Map(config.densityBudgets.map((b) => [b.id, b]));
  const densityTargets = [];
  for (const [diagIdx, d] of diagnostics.entries()) {
    if (d.pass !== "densityBudget") continue;
    const budget = budgetById.get(d.id);
    if (!budget) continue;
    densityTargets.push({
      diagIdx,
      diag: d,
      probeRe: new RegExp(budget.regex.source, budget.regex.flags.replace("g", "")),
      mergedLines: new Set(d.lines ?? [d.line])
    });
  }
  if (densityTargets.length === 0) return diagnostics;
  const absorbedProximity = /* @__PURE__ */ new Set();
  const updatedDensityByIdx = /* @__PURE__ */ new Map();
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
      lines: sortedLines
    });
  }
  const out = [];
  for (const [idx, d] of diagnostics.entries()) {
    if (absorbedProximity.has(idx)) continue;
    out.push(updatedDensityByIdx.get(idx) ?? d);
  }
  return out;
}
function analyzeDocumentFromIR(ir, config, precomputedDensities) {
  const metrics = computeMetrics(ir);
  const densities = precomputedDensities ?? computeDensities(ir, config);
  const ctx = { ir, config, densities };
  const rawDiagnostics = [];
  for (const detector of DETECTORS) {
    rawDiagnostics.push(...detector.run(ctx));
  }
  const diagnostics = dedupeDiagnostics(rawDiagnostics, config).filter(
    (d) => !config.disabledChecks.has(d.id)
  );
  return {
    title: ir.title,
    relPath: ir.relPath,
    activePresets: config.activePresets,
    metrics,
    densities,
    diagnostics
  };
}

// src/config.ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
var SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
var PLUGIN_ROOT = path.resolve(SRC_DIR, "..");
var DATA_DIR = path.join(PLUGIN_ROOT, "data");
var PRESETS_DIR = path.join(DATA_DIR, "presets");
var PROJECT_CONFIG_FILENAME = ".zh-anti-slop.json";
var CONFIG_GROUPS = [
  "parsing",
  "rhythm",
  "endings",
  "structure",
  "proximity",
  "severity",
  "crossDoc"
];
var GROUP_SCHEMAS = {
  parsing: {
    splitDialogue: "boolean",
    skipBlockStartPatterns: "string[]"
  },
  rhythm: {
    longParagraphChars: "number",
    minLongParagraphStreak: "number",
    hrMinCount: "number"
  },
  endings: {
    endingCheckLines: "number",
    endingMinHanzi: "number",
    endingPatterns: "string[]"
  },
  structure: {
    fragmentRunMinCount: "number",
    fragmentMaxHanzi: "number",
    whHeadingMinCount: "number",
    duplicateMinHanzi: "number"
  },
  proximity: {
    windowChars: "number",
    minCount: "number",
    watchTerms: "string[]"
  },
  severity: {
    warningRatio: "number"
  },
  crossDoc: {
    window: "number",
    minDocs: "number",
    minCoverage: "number",
    minPer1k: "number",
    minTotalCount: "number",
    lintMinPer1k: "number",
    lintMaxItems: "number",
    boardMaxItems: "number",
    focusMinCount: "number",
    minG2: "number",
    minLogRatio: "number",
    maxDP: "number",
    phraseMinPer1k: "number",
    phraseMinTotalCount: "number",
    phraseLintMinPer1k: "number",
    phraseMinG2: "number",
    phraseMinChars: "number",
    phraseMaxChars: "number",
    budgetMinCoverage: "number",
    budgetWindowRatio: "number",
    stopWords: "string[]"
  }
};
var cachedBaseData = null;
function getBaseData() {
  if (cachedBaseData) return cachedBaseData;
  const basePath = path.join(DATA_DIR, "base.json");
  const parsed = readPresetFile(basePath);
  for (const group of CONFIG_GROUPS) {
    const groupObj = parsed[group];
    if (!groupObj) {
      throw new Error(`base.json \u7F3A\u5C11\u914D\u7F6E\u5206\u7EC4 "${group}"`);
    }
    for (const key of Object.keys(GROUP_SCHEMAS[group])) {
      if (!Object.hasOwn(groupObj, key) || groupObj[key] === void 0) {
        throw new Error(`base.json: ${group} \u7F3A\u5C11\u5FC5\u9700\u914D\u7F6E\u952E "${key}"`);
      }
    }
  }
  cachedBaseData = parsed;
  return parsed;
}
var ALLOWED_TOP_LEVEL_KEYS = /* @__PURE__ */ new Set([
  "id",
  "description",
  "disabledBudgets",
  "hardPatterns",
  "densityBudgets",
  "parsing",
  "rhythm",
  "endings",
  "structure",
  "proximity",
  "severity",
  "crossDoc"
]);
var ALLOWED_PATTERN_KEYS = /* @__PURE__ */ new Set([
  "id",
  "category",
  "scope",
  "severity",
  "pattern",
  "hint",
  "minCount"
]);
var ALLOWED_BUDGET_KEYS = /* @__PURE__ */ new Set([
  "id",
  "category",
  "label",
  "scope",
  "pattern",
  "maxPer1k",
  "minCount",
  "hint"
]);
var ALLOWED_PROJECT_CONFIG_KEYS = /* @__PURE__ */ new Set([
  "presets",
  "customPresetPath",
  "bannedPhrases",
  "bannedPhrasesFile",
  "ignoreTerms",
  "disabledChecks"
]);
var PRESET_ID_RE = /^[a-z0-9_-]+$/i;
function assertPlainObject(val, message) {
  if (!val || typeof val !== "object" || Array.isArray(val)) {
    throw new Error(message);
  }
}
function assertStringArray(val, label) {
  if (!Array.isArray(val)) {
    throw new Error(`${label} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6570\u7EC4`);
  }
  const out = [];
  for (const [idx, item] of val.entries()) {
    if (typeof item !== "string" || !item.trim()) {
      throw new Error(`${label}[${idx}] \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32`);
    }
    out.push(item.trim());
  }
  return out;
}
function assertScope(val, label) {
  if (val === void 0) return "all";
  if (val === "all" || val === "dialogue" || val === "narration") return val;
  throw new Error(`${label} \u975E\u6CD5 (${String(val)})\uFF0C\u5141\u8BB8\u503C: all | dialogue | narration`);
}
function assertSeverity(val, label) {
  if (val === void 0) return "warning";
  if (val === "suggestion" || val === "warning") return val;
  throw new Error(`${label} \u975E\u6CD5 (${String(val)})\uFF0C\u5141\u8BB8\u503C: suggestion | warning`);
}
function assertOptionalString(val, label) {
  if (val === void 0) return void 0;
  if (typeof val !== "string") {
    throw new Error(`${label} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
  }
  return val;
}
function validateFieldValue(fieldType, val, label) {
  if (fieldType === "boolean") {
    if (typeof val !== "boolean") throw new Error(`${label} \u5FC5\u987B\u662F\u5E03\u5C14\u503C`);
    return val;
  }
  if (fieldType === "string") {
    if (typeof val !== "string") throw new Error(`${label} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
    return val;
  }
  if (fieldType === "string[]") {
    return assertStringArray(val, label);
  }
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0) {
    throw new Error(`${label} \u5FC5\u987B\u662F\u4E0D\u5C0F\u4E8E 0 \u7684\u6709\u9650\u6570\u5B57`);
  }
  return val;
}
function parseConfigGroup(rawGroup, groupName, fileLabel) {
  const fullLabel = `${fileLabel}: ${groupName}`;
  assertPlainObject(rawGroup, `${fullLabel} \u5FC5\u987B\u662F JSON \u5BF9\u8C61`);
  const schema = GROUP_SCHEMAS[groupName];
  const out = {};
  for (const [key, val] of Object.entries(rawGroup)) {
    const fieldType = Object.hasOwn(schema, key) ? schema[key] : void 0;
    if (!fieldType) {
      throw new Error(`${fullLabel} \u5305\u542B\u672A\u77E5\u914D\u7F6E\u952E "${key}"`);
    }
    out[key] = validateFieldValue(fieldType, val, `${fullLabel}.${key}`);
  }
  return out;
}
function assertUnknownKeys(obj, allowed, label) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new Error(`${label} \u5305\u542B\u672A\u77E5\u5B57\u6BB5 "${key}"`);
    }
  }
}
function parsePresetFile(raw, label) {
  assertPlainObject(raw, `${label}: \u9884\u8BBE\u6587\u4EF6\u5FC5\u987B\u662F JSON \u5BF9\u8C61`);
  assertUnknownKeys(raw, ALLOWED_TOP_LEVEL_KEYS, label);
  const out = {};
  if (raw.id !== void 0) {
    if (typeof raw.id !== "string" || !raw.id.trim()) {
      throw new Error(`${label}: id \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32`);
    }
    out.id = raw.id.trim();
  }
  if (raw.description !== void 0) {
    if (typeof raw.description !== "string") {
      throw new Error(`${label}: description \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
    }
    out.description = raw.description;
  }
  if (raw.disabledBudgets !== void 0) {
    out.disabledBudgets = assertStringArray(raw.disabledBudgets, `${label}: disabledBudgets`);
  }
  if (raw.hardPatterns !== void 0) {
    if (!Array.isArray(raw.hardPatterns)) throw new Error(`${label}: hardPatterns \u5FC5\u987B\u662F\u6570\u7EC4`);
    out.hardPatterns = raw.hardPatterns.map((item, idx) => {
      const itemLabel = `${label}: hardPatterns[${idx}]`;
      assertPlainObject(item, `${itemLabel} \u5FC5\u987B\u662F\u5BF9\u8C61`);
      assertUnknownKeys(item, ALLOWED_PATTERN_KEYS, itemLabel);
      if (typeof item.id !== "string" || !item.id.trim()) {
        throw new Error(`${itemLabel}.id \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32`);
      }
      if (typeof item.pattern !== "string" || !item.pattern) {
        throw new Error(`${itemLabel}.pattern \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32`);
      }
      if (item.minCount !== void 0 && (!Number.isInteger(item.minCount) || item.minCount < 1)) {
        throw new Error(`${itemLabel}.minCount \u5FC5\u987B\u662F \u22651 \u7684\u6574\u6570`);
      }
      return {
        id: item.id.trim(),
        category: assertOptionalString(item.category, `${itemLabel}.category`),
        scope: assertScope(item.scope, `${itemLabel}.scope`),
        severity: assertSeverity(item.severity, `${itemLabel}.severity`),
        pattern: item.pattern,
        hint: assertOptionalString(item.hint, `${itemLabel}.hint`),
        minCount: item.minCount
      };
    });
  }
  if (raw.densityBudgets !== void 0) {
    if (!Array.isArray(raw.densityBudgets)) throw new Error(`${label}: densityBudgets \u5FC5\u987B\u662F\u6570\u7EC4`);
    out.densityBudgets = raw.densityBudgets.map((item, idx) => {
      const itemLabel = `${label}: densityBudgets[${idx}]`;
      assertPlainObject(item, `${itemLabel} \u5FC5\u987B\u662F\u5BF9\u8C61`);
      assertUnknownKeys(item, ALLOWED_BUDGET_KEYS, itemLabel);
      if (typeof item.id !== "string" || !item.id.trim()) {
        throw new Error(`${itemLabel}.id \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32`);
      }
      if (item.pattern !== void 0 && (typeof item.pattern !== "string" || !item.pattern)) {
        throw new Error(`${itemLabel}.pattern \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32`);
      }
      if (item.maxPer1k !== void 0 && (typeof item.maxPer1k !== "number" || !Number.isFinite(item.maxPer1k) || item.maxPer1k <= 0)) {
        throw new Error(`${itemLabel}.maxPer1k \u5FC5\u987B\u662F\u5927\u4E8E 0 \u7684\u6709\u9650\u6570\u5B57`);
      }
      if (item.minCount !== void 0 && (typeof item.minCount !== "number" || !Number.isInteger(item.minCount) || item.minCount <= 0)) {
        throw new Error(`${itemLabel}.minCount \u5FC5\u987B\u662F\u5927\u4E8E 0 \u7684\u6574\u6570`);
      }
      return {
        id: item.id.trim(),
        category: assertOptionalString(item.category, `${itemLabel}.category`),
        label: assertOptionalString(item.label, `${itemLabel}.label`),
        scope: item.scope === void 0 ? void 0 : assertScope(item.scope, `${itemLabel}.scope`),
        pattern: item.pattern,
        maxPer1k: item.maxPer1k,
        minCount: item.minCount,
        hint: assertOptionalString(item.hint, `${itemLabel}.hint`)
      };
    });
  }
  for (const group of CONFIG_GROUPS) {
    if (raw[group] !== void 0) {
      out[group] = parseConfigGroup(
        raw[group],
        group,
        label
      );
    }
  }
  return out;
}
function readPresetFile(filePath) {
  const absPath = path.resolve(filePath);
  const text = fs.readFileSync(absPath, "utf8");
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`\u89E3\u6790 JSON \u5931\u8D25 (${absPath}): ${err instanceof Error ? err.message : String(err)}`);
  }
  return parsePresetFile(parsed, path.basename(absPath));
}
function listBuiltInPresets() {
  if (!fs.existsSync(PRESETS_DIR)) return [];
  const entries = fs.readdirSync(PRESETS_DIR, { withFileTypes: true });
  const metas = [];
  for (const ent of entries) {
    if (!ent.isFile() || !ent.name.endsWith(".json")) continue;
    const filePath = path.join(PRESETS_DIR, ent.name);
    const data = readPresetFile(filePath);
    const id = ent.name.replace(/\.json$/i, "");
    metas.push({
      id,
      description: data.description || "",
      budgetCount: data.densityBudgets?.length ?? 0,
      filePath
    });
  }
  return metas.sort((a, b) => a.id.localeCompare(b.id));
}
function compilePatternRegex(pattern, flags = "g", label = "pattern") {
  let compiled;
  try {
    compiled = new RegExp(pattern, flags);
  } catch (err) {
    throw new Error(
      `${label}: \u6B63\u5219\u8868\u8FBE\u5F0F\u8BED\u6CD5\u65E0\u6548 (${pattern}): ${err instanceof Error ? err.message : String(err)}`
    );
  }
  const probe = new RegExp(pattern, flags.replace(/[gy]/g, ""));
  if (probe.test("")) {
    throw new Error(`${label}: \u6B63\u5219\u8868\u8FBE\u5F0F\u4E0D\u80FD\u5339\u914D\u7A7A\u5B57\u7B26\u4E32 (${pattern})`);
  }
  return compiled;
}
function compileBannedPhraseRegex(phrase) {
  const trimmed = phrase.trim();
  const slashMatch = trimmed.match(/^\/(.+)\/([gimsuy]*)$/);
  if (slashMatch?.[1]) {
    const rawFlags = slashMatch[2] || "";
    const flags = rawFlags.includes("g") ? rawFlags : `${rawFlags}g`;
    return compilePatternRegex(slashMatch[1], flags, "bannedPhrase");
  }
  return compilePatternRegex(escapeRegExp(trimmed), "g", "bannedPhrase");
}
function findProjectConfig(startPath) {
  let cur = path.resolve(startPath || process.cwd());
  try {
    if (fs.existsSync(cur) && fs.statSync(cur).isFile()) {
      cur = path.dirname(cur);
    }
  } catch {
    cur = path.dirname(cur);
  }
  while (!fs.existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
  while (true) {
    const candidate = path.join(cur, PROJECT_CONFIG_FILENAME);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
    if (fs.existsSync(path.join(cur, ".git"))) {
      return null;
    }
    const parent = path.dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
}
function loadProjectConfig(configPath) {
  const absConfig = path.resolve(configPath);
  if (!fs.existsSync(absConfig)) {
    throw new Error(`\u627E\u4E0D\u5230\u9879\u76EE\u914D\u7F6E\u6587\u4EF6: ${absConfig}`);
  }
  const configDir = path.dirname(absConfig);
  const raw = fs.readFileSync(absConfig, "utf8").replace(/^\uFEFF/, "");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `\u89E3\u6790\u9879\u76EE\u914D\u7F6E\u6587\u4EF6\u5931\u8D25 (${absConfig}): ${err instanceof Error ? err.message : String(err)}`
    );
  }
  assertPlainObject(parsed, `\u9879\u76EE\u914D\u7F6E\u6587\u4EF6\u5FC5\u987B\u662F JSON \u5BF9\u8C61: ${absConfig}`);
  assertUnknownKeys(parsed, ALLOWED_PROJECT_CONFIG_KEYS, `\u9879\u76EE\u914D\u7F6E\u6587\u4EF6 (${absConfig})`);
  const out = { configPath: absConfig };
  const resolveRel = (val, field) => {
    if (val === void 0) return void 0;
    if (typeof val !== "string" || !val.trim()) {
      throw new Error(`\u9879\u76EE\u914D\u7F6E\u6587\u4EF6 ${field} \u5FC5\u987B\u662F\u975E\u7A7A\u5B57\u7B26\u4E32: ${absConfig}`);
    }
    const trimmed = val.trim();
    return path.isAbsolute(trimmed) ? trimmed : path.resolve(configDir, trimmed);
  };
  if (parsed.presets !== void 0) {
    out.presets = assertStringArray(parsed.presets, `\u9879\u76EE\u914D\u7F6E\u6587\u4EF6 presets (${absConfig})`);
  }
  out.customPresetPath = resolveRel(parsed.customPresetPath, "customPresetPath");
  if (parsed.bannedPhrases !== void 0) {
    const bp = assertStringArray(parsed.bannedPhrases, `\u9879\u76EE\u914D\u7F6E\u6587\u4EF6 bannedPhrases (${absConfig})`);
    if (bp.length > 0) out.bannedPhrases = bp;
  }
  out.bannedPhrasesFile = resolveRel(parsed.bannedPhrasesFile, "bannedPhrasesFile");
  if (parsed.ignoreTerms !== void 0) {
    const ig = assertStringArray(parsed.ignoreTerms, `\u9879\u76EE\u914D\u7F6E\u6587\u4EF6 ignoreTerms (${absConfig})`);
    if (ig.length > 0) out.ignoreTerms = ig;
  }
  if (parsed.disabledChecks !== void 0) {
    const dc = assertStringArray(parsed.disabledChecks, `\u9879\u76EE\u914D\u7F6E\u6587\u4EF6 disabledChecks (${absConfig})`);
    if (dc.length > 0) out.disabledChecks = dc;
  }
  return out;
}
function resolveProjectOptions(startDir, options) {
  if (options.noProjectConfig) {
    return { options, projectConfigPath: null };
  }
  const explicitCfg = options.configPath?.trim();
  const cfgPath = explicitCfg ? path.resolve(explicitCfg) : findProjectConfig(startDir);
  if (!cfgPath) {
    return { options, projectConfigPath: null };
  }
  const proj = loadProjectConfig(cfgPath);
  const mergeUnique = (a, b) => {
    const out = Array.from(/* @__PURE__ */ new Set([...a || [], ...b || []]));
    return out.length > 0 ? out : void 0;
  };
  return {
    projectConfigPath: proj.configPath,
    options: {
      ...options,
      presets: options.presets && options.presets.length > 0 ? options.presets : proj.presets,
      customPresetPath: options.customPresetPath?.trim() ? options.customPresetPath : proj.customPresetPath,
      bannedPhrasesFile: options.bannedPhrasesFile !== void 0 ? options.bannedPhrasesFile.trim() || void 0 : proj.bannedPhrasesFile,
      bannedPhrases: mergeUnique(proj.bannedPhrases, options.bannedPhrases),
      ignoreTerms: mergeUnique(proj.ignoreTerms, options.ignoreTerms),
      disabledChecks: mergeUnique(proj.disabledChecks, options.disabledChecks)
    }
  };
}
function assignScalarFields(target, source, excluded) {
  if (!source) return;
  for (const [k, v] of Object.entries(source)) {
    if (!excluded.has(k) && v !== void 0) {
      target[k] = v;
    }
  }
}
function applyDensityBudget(budgetMap, b, sourceLabel) {
  const existing = budgetMap.get(b.id);
  if (existing) {
    budgetMap.set(b.id, {
      id: b.id,
      category: b.category || existing.category,
      label: b.label || existing.label,
      scope: b.scope ?? existing.scope,
      regex: b.pattern !== void 0 ? compilePatternRegex(b.pattern, "g", `${sourceLabel}:${b.id}`) : existing.regex,
      maxPer1k: b.maxPer1k ?? existing.maxPer1k,
      minCount: b.minCount ?? existing.minCount,
      hint: b.hint ?? existing.hint
    });
    return;
  }
  if (typeof b.pattern !== "string" || !b.pattern) {
    throw new Error(`${sourceLabel}:${b.id}: \u65B0\u589E\u5BC6\u5EA6\u9884\u7B97\u5FC5\u987B\u63D0\u4F9B\u975E\u7A7A pattern`);
  }
  if (b.maxPer1k === void 0) {
    throw new Error(`${sourceLabel}:${b.id}: \u65B0\u589E\u5BC6\u5EA6\u9884\u7B97\u5FC5\u987B\u63D0\u4F9B maxPer1k`);
  }
  if (b.minCount === void 0) {
    throw new Error(`${sourceLabel}:${b.id}: \u65B0\u589E\u5BC6\u5EA6\u9884\u7B97\u5FC5\u987B\u63D0\u4F9B minCount`);
  }
  budgetMap.set(b.id, {
    id: b.id,
    category: b.category || "\u8BCD\u65CF",
    label: b.label || b.id,
    scope: b.scope ?? "all",
    regex: compilePatternRegex(b.pattern, "g", `${sourceLabel}:${b.id}`),
    maxPer1k: b.maxPer1k,
    minCount: b.minCount,
    hint: b.hint || ""
  });
}
function loadConfig(options = {}) {
  const baseData = getBaseData();
  const hardPatternMap = /* @__PURE__ */ new Map();
  for (const r of baseData.hardPatterns || []) {
    hardPatternMap.set(r.id, {
      id: r.id,
      category: r.category || "\u786C\u547D\u4E2D",
      scope: r.scope,
      severity: r.severity ?? "warning",
      regex: compilePatternRegex(r.pattern, "g", `base.json:${r.id}`),
      hint: r.hint || "",
      minCount: r.minCount ?? 1
    });
  }
  const budgetMap = /* @__PURE__ */ new Map();
  for (const b of baseData.densityBudgets || []) {
    applyDensityBudget(budgetMap, b, "base.json");
  }
  const parsingAcc = {};
  const rhythmAcc = {};
  const endingsAcc = {};
  const structureAcc = {};
  const proximityAcc = {};
  const severityAcc = {};
  const crossDocAcc = {};
  const skipPatternStrings = new Set(baseData.parsing?.skipBlockStartPatterns || []);
  const endingPatternStrings = new Set(baseData.endings?.endingPatterns || []);
  const watchTerms = new Set(baseData.proximity?.watchTerms || []);
  const crossDocStopWords = new Set(baseData.crossDoc?.stopWords || []);
  const mergeFileScalars = (fileData) => {
    assignScalarFields(parsingAcc, fileData.parsing, /* @__PURE__ */ new Set(["skipBlockStartPatterns"]));
    assignScalarFields(rhythmAcc, fileData.rhythm, /* @__PURE__ */ new Set());
    assignScalarFields(endingsAcc, fileData.endings, /* @__PURE__ */ new Set(["endingPatterns"]));
    assignScalarFields(structureAcc, fileData.structure, /* @__PURE__ */ new Set());
    assignScalarFields(proximityAcc, fileData.proximity, /* @__PURE__ */ new Set(["watchTerms"]));
    assignScalarFields(severityAcc, fileData.severity, /* @__PURE__ */ new Set());
    assignScalarFields(crossDocAcc, fileData.crossDoc, /* @__PURE__ */ new Set(["stopWords"]));
  };
  mergeFileScalars(baseData);
  const presetPayloads = [];
  for (const rawId of options.presets || []) {
    const id = rawId.trim().toLowerCase();
    if (!PRESET_ID_RE.test(id)) {
      throw new Error(`\u975E\u6CD5\u5185\u7F6E\u9884\u8BBE\u540D\u79F0 "${rawId}"\uFF08\u4EC5\u5141\u8BB8\u5B57\u6BCD\u3001\u6570\u5B57\u3001\u8FDE\u5B57\u7B26\u548C\u4E0B\u5212\u7EBF\uFF09`);
    }
    const filePath = path.join(PRESETS_DIR, `${id}.json`);
    if (!fs.existsSync(filePath)) {
      const avail = listBuiltInPresets().map((o) => o.id).join(", ");
      throw new Error(`\u672A\u77E5\u5185\u7F6E\u9884\u8BBE "${id}"\u3002\u53EF\u7528\u9884\u8BBE: ${avail || "(empty)"}`);
    }
    const data = readPresetFile(filePath);
    presetPayloads.push({ id, data });
  }
  if (options.customPresetPath?.trim()) {
    const absCustom = path.resolve(options.customPresetPath.trim());
    if (!fs.existsSync(absCustom)) {
      throw new Error(`\u627E\u4E0D\u5230\u81EA\u5B9A\u4E49\u9884\u8BBE\u6587\u4EF6: ${absCustom}`);
    }
    const data = readPresetFile(absCustom);
    presetPayloads.push({
      id: data.id || path.basename(absCustom, path.extname(absCustom)),
      data
    });
  }
  const activePresets = [];
  for (const preset of presetPayloads) {
    activePresets.push(preset.id);
    for (const budgetId of preset.data.disabledBudgets || []) {
      if (!budgetMap.has(budgetId)) {
        throw new Error(`${preset.id}: disabledBudgets \u5305\u542B\u672A\u77E5\u6216\u672A\u542F\u7528\u7684\u5BC6\u5EA6\u9884\u7B97 "${budgetId}"`);
      }
      budgetMap.delete(budgetId);
    }
    for (const r of preset.data.hardPatterns || []) {
      hardPatternMap.set(r.id, {
        id: r.id,
        category: r.category || "\u9884\u8BBE\u8BCD\u9762",
        scope: r.scope,
        severity: r.severity ?? "warning",
        regex: compilePatternRegex(r.pattern, "g", `${preset.id}:${r.id}`),
        hint: r.hint || "",
        minCount: r.minCount ?? 1
      });
    }
    for (const b of preset.data.densityBudgets || []) {
      applyDensityBudget(budgetMap, b, preset.id);
    }
    mergeFileScalars(preset.data);
    for (const sp of preset.data.parsing?.skipBlockStartPatterns || []) skipPatternStrings.add(sp);
    for (const ep of preset.data.endings?.endingPatterns || []) endingPatternStrings.add(ep);
    for (const wt of preset.data.proximity?.watchTerms || []) watchTerms.add(wt);
    for (const sw of preset.data.crossDoc?.stopWords || []) crossDocStopWords.add(sw);
  }
  const hardPatterns = Array.from(hardPatternMap.values());
  const densityBudgets = Array.from(budgetMap.values());
  const addBannedTerm = (term, idx, sourceNote) => {
    const clean = term.trim();
    if (!clean || clean.startsWith("#")) return;
    hardPatterns.push({
      id: `custom-banned-${idx}`,
      category: "\u81EA\u5B9A\u4E49\u7981\u7528\u8BCD",
      scope: "all",
      severity: "warning",
      regex: compileBannedPhraseRegex(clean),
      hint: `\u547D\u4E2D${sourceNote}\u7684\u7981\u7528\u8BCD`,
      minCount: 1
    });
  };
  let bannedSeq = 1;
  for (const phrase of options.bannedPhrases || []) {
    addBannedTerm(phrase, bannedSeq, "\u53C2\u6570\u6307\u5B9A");
    bannedSeq += 1;
  }
  if (options.bannedPhrasesFile?.trim()) {
    const absBanned = path.resolve(options.bannedPhrasesFile.trim());
    if (!fs.existsSync(absBanned)) {
      throw new Error(`\u627E\u4E0D\u5230\u7981\u7528\u8BCD\u6587\u4EF6: ${absBanned}`);
    }
    const lines = fs.readFileSync(absBanned, "utf8").replace(/\r\n/g, "\n").split("\n");
    for (const line of lines) {
      addBannedTerm(line, bannedSeq, path.basename(absBanned));
      bannedSeq += 1;
    }
  }
  const ignoreTerms = Array.from(
    new Set(
      (options.ignoreTerms || []).map((t) => t.trim()).filter((t) => t.length >= 2 && HANZI_CHAR_RE.test(t))
    )
  ).sort((a, b) => b.length - a.length);
  const sortedWatchTerms = Array.from(watchTerms).sort((a, b) => b.length - a.length);
  const proximityWatchRegex = sortedWatchTerms.length > 0 ? new RegExp(sortedWatchTerms.map(escapeRegExp).join("|"), "g") : null;
  const parsing = parsingAcc;
  const rhythm = rhythmAcc;
  const endings = endingsAcc;
  const structure = structureAcc;
  const proximity = proximityAcc;
  const severity = severityAcc;
  const crossDoc = crossDocAcc;
  const disabledChecks = new Set(
    (options.disabledChecks || []).map((s) => s.trim()).filter((s) => s.length > 0)
  );
  if (disabledChecks.size > 0) {
    const knownIds = /* @__PURE__ */ new Set([
      ...budgetMap.keys(),
      ...hardPatterns.map((p) => p.id),
      "long-paragraph-streak",
      "ending-elevation",
      "hrule-streak",
      "proximity-repeat",
      "isomorphic-triple",
      "isomorphic-pair",
      "heading-density",
      "duplicate-block",
      "fragment-run",
      "wh-heading"
    ]);
    const unknown = Array.from(disabledChecks).filter((id) => !knownIds.has(id));
    if (unknown.length > 0) {
      console.warn(`zh-anti-slop: disabledChecks \u542B\u672A\u8BC6\u522B\u68C0\u67E5\u9879 ${unknown.join(", ")}`);
    }
  }
  const enabledHardPatterns = disabledChecks.size ? hardPatterns.filter((p) => !disabledChecks.has(p.id)) : hardPatterns;
  const enabledBudgets = disabledChecks.size ? densityBudgets.filter((b) => !disabledChecks.has(b.id)) : densityBudgets;
  const compiled = {
    skipBlockStartPatterns: Array.from(skipPatternStrings).map(
      (p) => compilePatternRegex(p, "", "parsing.skipBlockStartPatterns")
    ),
    endingPatterns: Array.from(endingPatternStrings).map(
      (p) => compilePatternRegex(p, "", "endings.endingPatterns")
    ),
    ignoreTermsMaskRe: buildIgnoreTermsMaskRegex(ignoreTerms),
    proximityWatchRegex,
    crossDocStopWords
  };
  return {
    hardPatterns: enabledHardPatterns,
    densityBudgets: enabledBudgets,
    parsing,
    rhythm,
    endings,
    structure,
    proximity,
    severity,
    crossDoc,
    compiled,
    disabledChecks,
    activePresets
  };
}

// src/forensics.ts
import fs2 from "node:fs";
import path2 from "node:path";
var REF_CORPUS_SIZE = 1e7;
var FUNCTION_BOUNDARY_WORDS = /* @__PURE__ */ new Set([
  "\u7684",
  "\u4E86",
  "\u7740",
  "\u8FC7",
  "\u5417",
  "\u5462",
  "\u5427",
  "\u554A",
  "\u54E6",
  "\u55EF",
  "\u628A",
  "\u88AB",
  "\u548C",
  "\u4E0E",
  "\u53CA",
  "\u800C",
  "\u4F46",
  "\u5374",
  "\u5C31",
  "\u4E5F",
  "\u90FD",
  "\u8FD8",
  "\u5728",
  "\u662F",
  "\u6709",
  "\u4ECE",
  "\u5411",
  "\u5F80",
  "\u5BF9",
  "\u7ED9",
  "\u8BA9",
  "\u4E3A",
  "\u4EE5",
  "\u4E4B",
  "\u5176"
]);
var cachedFreqTable = null;
function loadFreqTable() {
  if (cachedFreqTable) return cachedFreqTable;
  const freqPath = path2.join(DATA_DIR, "zh-freq.json");
  const raw = JSON.parse(fs2.readFileSync(freqPath, "utf8"));
  const probs = /* @__PURE__ */ new Map();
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
function computeGriesDP(perDoc, docSizes, totalDocSize) {
  const k = perDoc.length;
  let totalCount = 0;
  for (const c of perDoc) totalCount += c;
  if (totalCount <= 0 || k < 2) return 1;
  const expected = totalDocSize > 0 ? docSizes.map((h) => h / totalDocSize) : docSizes.map(() => 1 / k);
  const minS = Math.min(...expected);
  let dp = 0;
  for (let i = 0; i < k; i += 1) {
    dp += Math.abs((perDoc[i] ?? 0) / totalCount - (expected[i] ?? 0)) / 2;
  }
  return Math.min(1, dp / (1 - minS));
}
function computeForensicsWindow(totalDocs, windowLimit, focusIndex) {
  const limit = Math.max(1, windowLimit);
  if (focusIndex !== null && focusIndex >= 0 && focusIndex < totalDocs) {
    const sliceEnd = focusIndex + 1;
    const sliceStart = Math.max(0, sliceEnd - limit);
    return {
      sliceStart,
      sliceEnd,
      effectiveFocusIdx: sliceEnd - sliceStart - 1
    };
  }
  return {
    sliceStart: Math.max(0, totalDocs - limit),
    sliceEnd: totalDocs,
    effectiveFocusIdx: null
  };
}
function addDocTermHit(map, term, docIdx, lineNo) {
  let rec = map.get(term);
  if (!rec) {
    rec = { totalCount: 0, byDoc: /* @__PURE__ */ new Map() };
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
function addMapCount(map, key) {
  map.set(key, (map.get(key) ?? 0) + 1);
}
function collocationG2(k11, left, right, total) {
  if (total <= 0 || k11 <= 0 || left <= 0 || right <= 0) return 0;
  const e11 = left * right / total;
  if (!(k11 > e11)) return 0;
  const k12 = Math.max(0, left - k11);
  const k21 = Math.max(0, right - k11);
  const k22 = Math.max(0, total - k11 - k12 - k21);
  const row2 = k21 + k22;
  const col2 = k12 + k22;
  const cells = [
    [k11, e11],
    [k12, left * col2 / total],
    [k21, row2 * right / total],
    [k22, row2 * col2 / total]
  ];
  let sum = 0;
  for (const [k, e] of cells) {
    if (k > 0 && e > 0) {
      sum += k * Math.log(k / e);
    }
  }
  return 2 * sum;
}
function analyzeCrossDocumentSlop(windowItems, config, focusIndex = null, focusDensities) {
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
    budgetWindowRatio
  } = config.crossDoc;
  const stopWords = config.compiled.crossDocStopWords;
  const windowLabels = windowItems.map((item) => item.label);
  const focusLabel = focusIndex !== null ? windowItems[focusIndex]?.label ?? null : null;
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
      focusBudgetHits: []
    };
  }
  const freqTable = loadFreqTable();
  let windowHanzi = 0;
  let windowTokenTotal = 0;
  const docHanzi = [];
  const termMap = /* @__PURE__ */ new Map();
  const phraseMap = /* @__PURE__ */ new Map();
  const phraseSplits = /* @__PURE__ */ new Map();
  const l1Counts = /* @__PURE__ */ new Map();
  const r1Counts = /* @__PURE__ */ new Map();
  const l2Counts = /* @__PURE__ */ new Map();
  const r1Of3Counts = /* @__PURE__ */ new Map();
  const l1Of3Counts = /* @__PURE__ */ new Map();
  const r2Counts = /* @__PURE__ */ new Map();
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
            bySplit = /* @__PURE__ */ new Map();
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
              bySplit = /* @__PURE__ */ new Map();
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
  const scale = windowHanzi > 0 ? windowHanzi / 1e3 : 1;
  const n1 = Math.max(1, windowTokenTotal);
  const n2 = REF_CORPUS_SIZE;
  const crutches = [];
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
    const focusInfo = focusIndex !== null ? rec.byDoc.get(focusIndex) ?? { count: 0, lines: [] } : { count: 0, lines: [] };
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
      focusLines: focusInfo.lines
    });
  }
  crutches.sort(
    (a, b) => b.score - a.score || b.logRatio - a.logRatio || b.totalCount - a.totalCount || a.term.localeCompare(b.term, "zh-CN")
  );
  const topCrutches = crutches.slice(0, Math.max(boardMaxItems, lintMaxItems));
  const focusHits = focusIndex !== null ? crutches.filter((c) => c.focusCount >= focusMinCount && c.per1k >= lintMinPer1k).slice(0, lintMaxItems) : [];
  const rawPhrases = [];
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
        const spG2 = sp.n === 2 ? collocationG2(
          sp.count,
          l1Counts.get(sp.a) ?? 0,
          r1Counts.get(sp.b) ?? 0,
          n2Total
        ) : Math.min(
          collocationG2(
            sp.count,
            l2Counts.get(sp.ab) ?? 0,
            r1Of3Counts.get(sp.c ?? "") ?? 0,
            n3Total
          ),
          collocationG2(
            sp.count,
            l1Of3Counts.get(sp.a) ?? 0,
            r2Counts.get(sp.bc ?? "") ?? 0,
            n3Total
          )
        );
        if (spG2 > rawG2) rawG2 = spG2;
      }
    }
    const g2 = Number(rawG2.toFixed(2));
    if (phraseMinG2 > 0 && g2 < phraseMinG2) continue;
    const focusInfo = focusIndex !== null ? rec.byDoc.get(focusIndex) ?? { count: 0, lines: [] } : { count: 0, lines: [] };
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
      focusLines: focusInfo.lines
    });
  }
  rawPhrases.sort(
    (a, b) => [...b.term].length - [...a.term].length || b.totalCount - a.totalCount || a.term.localeCompare(b.term, "zh-CN")
  );
  const retainedPhrases = [];
  for (const cand of rawPhrases) {
    const suppressed = retainedPhrases.some(
      (longer) => longer.term.includes(cand.term) && cand.totalCount <= longer.totalCount * 1.25
    );
    if (!suppressed) {
      retainedPhrases.push(cand);
    }
  }
  retainedPhrases.sort(
    (a, b) => b.score - a.score || b.totalCount - a.totalCount || a.term.localeCompare(b.term, "zh-CN")
  );
  const topPhrases = retainedPhrases.slice(0, Math.max(boardMaxItems, lintMaxItems));
  const focusPhraseHits = focusIndex !== null ? retainedPhrases.filter((p) => p.focusCount >= focusMinCount && p.per1k >= phraseLintMinPer1k).slice(0, lintMaxItems) : [];
  const budgetClusters = [];
  if (budgetMinCoverage > 0 && budgetWindowRatio > 0) {
    const densitiesByDoc = windowItems.map(
      (item, idx) => idx === focusIndex && focusDensities ? focusDensities : computeDensities(item.ir, config)
    );
    for (const [bIdx, budget] of config.densityBudgets.entries()) {
      const perDoc = [];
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
      const per1k = Number((totalCount / (totalScopeHanzi / 1e3)).toFixed(2));
      if (per1k <= budget.maxPer1k * budgetWindowRatio) continue;
      const focusDensity = focusIndex !== null ? densitiesByDoc[focusIndex]?.[bIdx] : void 0;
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
        focusExceeded
      });
    }
  }
  budgetClusters.sort(
    (a, b) => b.per1k / Math.max(0.01, b.maxPer1k) - a.per1k / Math.max(0.01, a.maxPer1k) || b.totalCount - a.totalCount || a.id.localeCompare(b.id)
  );
  const topBudgetClusters = budgetClusters.slice(0, Math.max(boardMaxItems, lintMaxItems));
  const focusBudgetHits = focusIndex !== null ? budgetClusters.filter((b) => !b.focusExceeded && b.focusCount >= focusMinCount).slice(0, lintMaxItems) : [];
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
    focusBudgetHits
  };
}

// src/report.ts
function formatDiagnosticLocation(d) {
  if (d.column !== void 0) {
    return `L${d.line}:${d.column}`;
  }
  if (d.lines && d.lines.length > 0) {
    const sample = d.lines.slice(0, 6).map((n) => `L${n}`).join("/");
    return d.lines.length > 6 ? `${sample}...` : sample;
  }
  return `L${d.line}`;
}
function formatDiagnosticLine(d) {
  const sevTag = d.severity === "warning" ? "\u663E\u8457" : "\u8F7B\u5EA6";
  const loc = formatDiagnosticLocation(d);
  const snippet = d.snippet ? ` | ${d.snippet}` : "";
  return `  - [${sevTag}][${d.label}] ${loc}\uFF1A${d.detail}${snippet} \u2014 ${d.hint}`;
}
function formatDocumentReport(analysis, diagnostics) {
  const lines = [];
  const statusTag = diagnostics.length === 0 ? "CLEAN" : `${diagnostics.length} \u9879\u5173\u6CE8`;
  const presetTag = analysis.activePresets.length > 0 ? `\uFF5C\u9884\u8BBE: ${analysis.activePresets.join("+")}` : "";
  lines.push(
    `=== \u300A${analysis.title}\u300B (${analysis.relPath}) \u2014 ${analysis.metrics.totalHanzi} \u6C49\u5B57${presetTag}\uFF5C${statusTag} ===`
  );
  if (diagnostics.length === 0) {
    lines.push("\u672A\u68C0\u51FA\u8D85\u51FA\u9608\u503C\u7684\u5173\u6CE8\u9879\uFF08\u6B63\u5E38\u533A\u95F4\u5185\u65E0\u9700\u4E3A\u538B\u6570\u503C\u800C\u6539\u7A3F\uFF09\u3002");
    return lines.join("\n");
  }
  const byPass = /* @__PURE__ */ new Map();
  for (const d of diagnostics) {
    let bucket = byPass.get(d.pass);
    if (!bucket) {
      bucket = [];
      byPass.set(d.pass, bucket);
    }
    bucket.push(d);
  }
  const sections = [
    {
      title: "\u786C\u547D\u4E2D\u8BCD\u9762\u4E0E\u7981\u7528\u8BCD",
      items: byPass.get("hardPattern") || []
    },
    {
      title: "\u8BCD\u65CF\u4E0E\u53E5\u6CD5\u5BC6\u5EA6\u8D85\u6807",
      items: byPass.get("densityBudget") || []
    },
    {
      title: "\u8282\u594F\u4E0E\u6587\u4F53\u63D0\u793A",
      items: byPass.get("rhythm") || []
    },
    {
      title: "\u8FD1\u8DDD\u91CD\u590D\u8BCD",
      items: byPass.get("proximity") || []
    },
    {
      title: "\u8DE8\u6587\u6863\u91CD\u590D\u4E0E\u805A\u96C6",
      items: byPass.get("cross-doc") || []
    }
  ];
  let idx = 1;
  for (const sec of sections) {
    if (sec.items.length === 0) continue;
    lines.push(`[${idx}] ${sec.title}\uFF08${sec.items.length} \u9879\uFF09\uFF1A`);
    for (const item of sec.items) {
      lines.push(formatDiagnosticLine(item));
    }
    idx += 1;
  }
  return lines.join("\n");
}
function formatCrossDocumentBoard(crossReport) {
  if (!crossReport.active) {
    return `=== \u8DE8\u6587\u6863\u91CD\u590D\u8BCD\u68C0\u6D4B\uFF08\u6587\u6863\u6570\uFF1A${crossReport.windowSize}\uFF0C\u81F3\u5C11\u9700\u8981 ${crossReport.minDocs} \u7BC7\uFF09 ===`;
  }
  const lines = [];
  const winLabel = crossReport.windowLabels.join(", ");
  lines.push(
    `=== \u8DE8\u6587\u6863\u9AD8\u9891\u91CD\u590D\u8BCD\uFF08\u7A97\u53E3 ${crossReport.windowSize} \u7BC7\uFF1A[${winLabel}]\uFF5C\u5171 ${crossReport.windowHanzi} \u6C49\u5B57\uFF09 ===`
  );
  if (crossReport.crutches.length === 0) {
    lines.push("  \uFF08\u672A\u68C0\u51FA\u8DE8\u6587\u6863\u9AD8\u5BC6\u5EA6\u91CD\u590D\u8BCD\uFF09");
  } else {
    for (const c of crossReport.crutches) {
      lines.push(
        `  - \u300C${c.term}\u300D\uFF1A\u5171 ${c.totalCount} \u6B21\uFF5C\u8986\u76D6 ${c.coveredDocs}/${c.windowSize} \u7BC7\uFF5C${c.per1k}/\u5343\u5B57\uFF5C\u5404\u7BC7\u5206\u5E03 [${c.perDoc.join(", ")}]`
      );
    }
  }
  if (crossReport.phrases.length > 0) {
    lines.push("\u8DE8\u6587\u6863\u9AD8\u9891\u77ED\u8BED\uFF082\u20133 \u8BCD\u7EC4\u5408\uFF09\uFF1A");
    for (const p of crossReport.phrases) {
      lines.push(
        `  - \u300C${p.term}\u300D\uFF1A\u5171 ${p.totalCount} \u6B21\uFF5C\u8986\u76D6 ${p.coveredDocs}/${p.windowSize} \u7BC7\uFF5C${p.per1k}/\u5343\u5B57\uFF5C\u5404\u7BC7\u5206\u5E03 [${p.perDoc.join(", ")}]`
      );
    }
  }
  if (crossReport.budgetClusters.length > 0) {
    lines.push("\u8DE8\u7AE0\u8BCD\u65CF\u4E0E\u53E5\u6CD5\u9884\u7B97\u805A\u96C6\uFF1A");
    for (const b of crossReport.budgetClusters) {
      lines.push(
        `  - [${b.category}\xB7${b.label}]\uFF1A\u5171 ${b.totalCount} \u6B21\uFF5C\u8986\u76D6 ${b.coveredDocs}/${b.windowSize} \u7BC7\uFF5C${b.per1k}/\u5343\u5B57\uFF08\u5355\u7BC7\u4E0A\u9650 ${b.maxPer1k}\uFF09\uFF5C\u5404\u7BC7\u5206\u5E03 [${b.perDoc.join(", ")}]`
      );
    }
  }
  if (crossReport.focusLabel === null && (crossReport.crutches.length > 0 || crossReport.phrases.length > 0 || crossReport.budgetClusters.length > 0)) {
    lines.push("\u63D0\u793A\uFF1A\u4F20\u5165 --focus <\u6587\u4EF6>\uFF08MCP \u53C2\u6570 focusFile\uFF09\u53EF\u67E5\u770B\u76EE\u6807\u6587\u6863\u7684\u9010\u884C\u5B9A\u4F4D\u3002");
  }
  return lines.join("\n");
}

// src/index.ts
function getRuntimeEnvironment() {
  return {
    node: process.versions.node,
    icu: process.versions.icu ?? "unknown"
  };
}
function toScanJsonPayload(res) {
  return {
    title: res.analysis.title,
    file: res.analysis.relPath,
    activePresets: res.analysis.activePresets,
    projectConfigPath: res.projectConfigPath,
    runtime: getRuntimeEnvironment(),
    metrics: res.analysis.metrics,
    diagnosticCount: res.analysis.diagnostics.length,
    diagnostics: res.analysis.diagnostics
  };
}
function toForensicsJsonPayload(res) {
  return {
    activePresets: res.activePresets,
    projectConfigPath: res.projectConfigPath,
    runtime: getRuntimeEnvironment(),
    files: res.files,
    crossReport: res.crossReport,
    ...res.focusAnalysis ? {
      focus: {
        title: res.focusAnalysis.title,
        file: res.focusAnalysis.relPath,
        metrics: res.focusAnalysis.metrics,
        diagnosticCount: res.focusDiagnostics.length,
        diagnostics: res.focusDiagnostics
      }
    } : {}
  };
}
function scanText(rawText, options = {}) {
  const relPath = options.relPath || "<inline>";
  const startDir = options.configDir || process.cwd();
  const { options: resolvedOpts, projectConfigPath } = resolveProjectOptions(startDir, options);
  const config = loadConfig(resolvedOpts);
  const parsed = stripFrontmatter(rawText);
  const title = resolvedOpts.title || parsed.title || (relPath !== "<inline>" ? path3.basename(relPath) : "inline");
  const ir = parseDocument(
    {
      title,
      relPath,
      bodyStartLine: parsed.bodyStartLine,
      body: parsed.body
    },
    config
  );
  const analysis = analyzeDocumentFromIR(ir, config);
  const reportText = formatDocumentReport(analysis, analysis.diagnostics);
  return {
    analysis,
    projectConfigPath,
    reportText
  };
}
function scanFile(filePath, options = {}) {
  const abs = path3.resolve(filePath);
  if (!fs3.existsSync(abs)) {
    throw new Error(`\u627E\u4E0D\u5230\u5F85\u626B\u63CF\u6587\u4EF6: ${abs}`);
  }
  const raw = fs3.readFileSync(abs, "utf8");
  return scanText(raw, {
    ...options,
    relPath: options.relPath || filePath,
    configDir: options.configDir || path3.dirname(abs)
  });
}
function walkDirectoryFiles(dirPath, extensions, recursive) {
  const found = [];
  const stack = [dirPath];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) continue;
    const entries = fs3.readdirSync(cur, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name.startsWith(".")) continue;
      const full = path3.join(cur, ent.name);
      if (ent.isDirectory()) {
        if (recursive) stack.push(full);
      } else if (ent.isFile()) {
        const ext = path3.extname(ent.name).toLowerCase();
        if (extensions.has(ext)) found.push(full);
      }
    }
  }
  return found.sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }));
}
function scanForensics(options) {
  const extSet = new Set(
    (options.extensions?.length ? options.extensions : [".md", ".txt"]).map(
      (e) => e.startsWith(".") ? e.toLowerCase() : `.${e.toLowerCase()}`
    )
  );
  let targetFiles = [];
  let startDir = process.cwd();
  let baseDir = null;
  if (options.filePaths && options.filePaths.length > 0) {
    for (const fp of options.filePaths) {
      const abs = path3.resolve(fp);
      if (!fs3.existsSync(abs)) {
        throw new Error(`\u627E\u4E0D\u5230\u6587\u6863: ${abs}`);
      }
      targetFiles.push(abs);
    }
    if (targetFiles[0]) startDir = path3.dirname(targetFiles[0]);
  } else if (options.directory?.trim()) {
    const absDir = path3.resolve(options.directory.trim());
    if (!fs3.existsSync(absDir) || !fs3.statSync(absDir).isDirectory()) {
      throw new Error(`\u627E\u4E0D\u5230\u76EE\u5F55\u6216\u76EE\u6807\u4E0D\u662F\u76EE\u5F55: ${absDir}`);
    }
    startDir = absDir;
    baseDir = absDir;
    targetFiles = walkDirectoryFiles(absDir, extSet, Boolean(options.recursive));
  } else {
    throw new Error("\u8BF7\u63D0\u4F9B filePaths \u6216 directory");
  }
  if (targetFiles.length === 0) {
    throw new Error("\u672A\u627E\u5230\u53EF\u5206\u6790\u7684\u4E2D\u6587\u6587\u6863\uFF08\u9ED8\u8BA4\u5339\u914D .md / .txt\uFF0C\u8DF3\u8FC7 . \u5F00\u5934\u9690\u85CF\u9879\uFF09");
  }
  const { options: resolvedOpts, projectConfigPath } = resolveProjectOptions(startDir, options);
  const config = loadConfig(resolvedOpts);
  let focusIndex = null;
  if (resolvedOpts.focusFile?.trim()) {
    const rawFocus = resolvedOpts.focusFile.trim();
    const candidates = [path3.resolve(rawFocus)];
    if (baseDir) {
      candidates.push(path3.resolve(baseDir, rawFocus));
    }
    let idx = -1;
    for (const cand of candidates) {
      idx = targetFiles.indexOf(cand);
      if (idx !== -1) break;
    }
    if (idx === -1) {
      throw new Error(`focusFile "${resolvedOpts.focusFile}" \u4E0D\u5728\u672C\u6B21\u6587\u6863\u5217\u8868\u4E2D`);
    }
    focusIndex = idx;
  }
  const { sliceStart, sliceEnd, effectiveFocusIdx } = computeForensicsWindow(
    targetFiles.length,
    config.crossDoc.window,
    focusIndex
  );
  const windowFiles = targetFiles.slice(sliceStart, sliceEnd);
  const windowItems = windowFiles.map((abs) => {
    const parsed = stripFrontmatter(fs3.readFileSync(abs, "utf8"));
    const label = path3.basename(abs);
    return {
      label,
      ir: parseDocument(
        {
          title: parsed.title || label,
          relPath: abs,
          bodyStartLine: parsed.bodyStartLine,
          body: parsed.body
        },
        config
      )
    };
  });
  const focusItem = effectiveFocusIdx !== null ? windowItems[effectiveFocusIdx] : void 0;
  const focusDensities = focusItem ? computeDensities(focusItem.ir, config) : void 0;
  const crossReport = analyzeCrossDocumentSlop(
    windowItems,
    config,
    effectiveFocusIdx,
    focusDensities
  );
  const boardText = formatCrossDocumentBoard(crossReport);
  let focusAnalysis = null;
  let focusDiagnostics = [];
  let reportText = boardText;
  if (focusItem) {
    focusAnalysis = analyzeDocumentFromIR(focusItem.ir, config, focusDensities);
    focusDiagnostics = [
      ...focusAnalysis.diagnostics,
      ...buildCrossDocDiagnostics(crossReport, config)
    ];
    reportText = `${formatDocumentReport(focusAnalysis, focusDiagnostics)}

${boardText}`;
  }
  return {
    activePresets: config.activePresets,
    files: windowFiles,
    crossReport,
    focusAnalysis,
    focusDiagnostics,
    projectConfigPath,
    boardText,
    reportText
  };
}

// src/mcp.ts
var MCP_PROTOCOL_VERSION = "2025-06-18";
var SERVER_INSTRUCTIONS = [
  "ZH Anti-Slop MCP server (read-only audit engine).",
  "Stage isolation: call `scan` and `forensics` only during post-draft audit, revision, or polishing \u2014 never during initial drafting.",
  "Use `scan` for single-document or inline stylometry (with optional genre presets, banned phrases, and ignoreTerms), and `forensics` for cross-document recurring-word detection."
].join(" ");
function optStr(args, key) {
  const val = args[key];
  if (val === void 0) return void 0;
  if (typeof val !== "string") {
    throw new Error(`\u53C2\u6570 ${key} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
  }
  const trimmed = val.trim();
  return trimmed ? trimmed : void 0;
}
function optStrAllowEmpty(args, key) {
  const val = args[key];
  if (val === void 0) return void 0;
  if (typeof val !== "string") {
    throw new Error(`\u53C2\u6570 ${key} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
  }
  return val.trim();
}
function optBool(args, key) {
  const val = args[key];
  if (val === void 0) return void 0;
  if (typeof val !== "boolean") {
    throw new Error(`\u53C2\u6570 ${key} \u5FC5\u987B\u662F\u5E03\u5C14\u503C`);
  }
  return val;
}
function optStrArray(args, key) {
  const val = args[key];
  if (val === void 0) return void 0;
  if (!Array.isArray(val)) {
    throw new Error(`\u53C2\u6570 ${key} \u5FC5\u987B\u662F\u5B57\u7B26\u4E32\u6570\u7EC4`);
  }
  const items = [];
  for (const [idx, item] of val.entries()) {
    if (typeof item !== "string") {
      throw new Error(`\u53C2\u6570 ${key}[${idx}] \u5FC5\u987B\u662F\u5B57\u7B26\u4E32`);
    }
    const trimmed = item.trim();
    if (trimmed) items.push(trimmed);
  }
  return items.length > 0 ? items : void 0;
}
var TOOLS = [
  {
    name: "scan",
    title: "ZH Anti-Slop Scan",
    description: "Run Chinese computational stylometry, word-family/punctuation/syntax density budgets, proximity-repeat alerts, and optional custom banned-phrase/preset patterns on a Chinese text snippet or Markdown/TXT file. Provide either `text` or `filePath`. Use ONLY during post-draft review/revision.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "Inline Chinese prose/markdown text to audit (required if `filePath` is omitted; provide either `text` or `filePath`)."
        },
        filePath: {
          type: "string",
          description: "Absolute path to a Chinese Markdown/TXT file to audit (required if `text` is omitted; provide either `text` or `filePath`)."
        },
        title: {
          type: "string",
          description: "Optional display title override for inline text."
        },
        presets: {
          type: "array",
          items: { type: "string" },
          description: "Built-in genre/style preset(s): `fiction`, `nonfiction`."
        },
        customPresetPath: {
          type: "string",
          description: "Optional absolute path to a custom JSON preset rule file."
        },
        bannedPhrases: {
          type: "array",
          items: { type: "string" },
          description: "Optional extra banned literal phrases (or `/regex/` patterns)."
        },
        bannedPhrasesFile: {
          type: "string",
          description: `Optional absolute path to a newline-delimited banned-phrases file (pass "" to disable project config's bannedPhrasesFile).`
        },
        ignoreTerms: {
          type: "array",
          items: { type: "string" },
          description: "Proper nouns / character names / terms masked from repeat alerts."
        },
        disabledChecks: {
          type: "array",
          items: { type: "string" },
          description: "Check ids to turn off for this call (merges with project config's disabledChecks)."
        },
        configPath: {
          type: "string",
          description: "Optional explicit path to a `.zh-anti-slop.json` project config."
        },
        noProjectConfig: {
          type: "boolean",
          description: "Skip auto-discovering `.zh-anti-slop.json` (inline `text` without `filePath` or `configPath` skips server cwd discovery by default)."
        },
        format: {
          type: "string",
          enum: ["report", "json"],
          description: "Output format: `report` (human-readable text, default) or `json` (structured JSON payload)."
        }
      }
    }
  },
  {
    name: "forensics",
    title: "Cross-Document Repeat Detection",
    description: "Analyze multiple Chinese documents across a rolling window to detect cross-document recurring words and optional focused document line hits. Provide either `directory` or `filePaths`. Use ONLY during post-draft review/revision.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false
    },
    inputSchema: {
      type: "object",
      properties: {
        directory: {
          type: "string",
          description: "Absolute path to directory containing Chinese Markdown/TXT files (required if `filePaths` is omitted; provide either `directory` or `filePaths`)."
        },
        filePaths: {
          type: "array",
          items: { type: "string" },
          description: "Explicit ordered list of absolute file paths (required if `directory` is omitted; provide either `directory` or `filePaths`)."
        },
        recursive: {
          type: "boolean",
          description: "Whether to recurse into subdirectories when scanning `directory`."
        },
        extensions: {
          type: "array",
          items: { type: "string" },
          description: 'File extensions filter (default `[".md", ".txt"]`).'
        },
        focusFile: {
          type: "string",
          description: "Optional target file within the set to produce full per-line diagnostics."
        },
        presets: {
          type: "array",
          items: { type: "string" },
          description: "Built-in preset IDs (`fiction`, `nonfiction`)."
        },
        customPresetPath: {
          type: "string",
          description: "Optional absolute path to a custom JSON preset rule file."
        },
        bannedPhrases: {
          type: "array",
          items: { type: "string" },
          description: "Optional extra banned literal phrases (or `/regex/` patterns) for focused document scan."
        },
        bannedPhrasesFile: {
          type: "string",
          description: `Optional absolute path to a newline-delimited banned-phrases file (pass "" to disable project config's bannedPhrasesFile).`
        },
        ignoreTerms: {
          type: "array",
          items: { type: "string" },
          description: "Proper nouns / character names masked from cross-document repeat detection."
        },
        disabledChecks: {
          type: "array",
          items: { type: "string" },
          description: "Check ids to turn off for this call (merges with project config's disabledChecks)."
        },
        configPath: {
          type: "string",
          description: "Optional explicit path to a `.zh-anti-slop.json` project config."
        },
        noProjectConfig: {
          type: "boolean",
          description: "Skip auto-discovering `.zh-anti-slop.json`."
        },
        format: {
          type: "string",
          enum: ["report", "json"],
          description: "Output format: `report` (human-readable text, default) or `json` (structured JSON payload)."
        }
      }
    }
  }
];
function handleToolCall(name, args) {
  const format = optStr(args, "format") || "report";
  if (format !== "report" && format !== "json") {
    throw new Error(`\u975E\u6CD5 format "${format}"\uFF0C\u5141\u8BB8\u503C\uFF1Areport | json`);
  }
  if (name === "scan") {
    if (args.text !== void 0 && typeof args.text !== "string") {
      throw new Error("\u53C2\u6570 text \u5FC5\u987B\u662F\u5B57\u7B26\u4E32");
    }
    const text = typeof args.text === "string" ? args.text : void 0;
    const filePath = optStr(args, "filePath");
    if (!text && !filePath) {
      throw new Error("\u8BF7\u63D0\u4F9B `text` \u6216 `filePath`");
    }
    const configPath = optStr(args, "configPath");
    const explicitNoCfg = optBool(args, "noProjectConfig");
    const scanOpts = {
      title: optStr(args, "title"),
      presets: optStrArray(args, "presets"),
      customPresetPath: optStr(args, "customPresetPath"),
      bannedPhrases: optStrArray(args, "bannedPhrases"),
      bannedPhrasesFile: optStrAllowEmpty(args, "bannedPhrasesFile"),
      ignoreTerms: optStrArray(args, "ignoreTerms"),
      disabledChecks: optStrArray(args, "disabledChecks"),
      configPath,
      noProjectConfig: explicitNoCfg !== void 0 ? explicitNoCfg : !filePath && !configPath
    };
    const res = filePath ? scanFile(filePath, scanOpts) : scanText(text || "", scanOpts);
    if (format === "report") {
      return {
        content: [{ type: "text", text: res.reportText }]
      };
    }
    const structured = toScanJsonPayload(res);
    return {
      content: [{ type: "text", text: JSON.stringify(structured) }],
      structuredContent: structured
    };
  }
  if (name === "forensics") {
    const filePaths = optStrArray(args, "filePaths");
    const directory = optStr(args, "directory");
    if (!filePaths && !directory) {
      throw new Error("\u8BF7\u63D0\u4F9B `directory` \u6216 `filePaths`");
    }
    const res = scanForensics({
      filePaths,
      directory,
      recursive: optBool(args, "recursive"),
      extensions: optStrArray(args, "extensions"),
      focusFile: optStr(args, "focusFile"),
      presets: optStrArray(args, "presets"),
      customPresetPath: optStr(args, "customPresetPath"),
      bannedPhrases: optStrArray(args, "bannedPhrases"),
      bannedPhrasesFile: optStrAllowEmpty(args, "bannedPhrasesFile"),
      ignoreTerms: optStrArray(args, "ignoreTerms"),
      disabledChecks: optStrArray(args, "disabledChecks"),
      configPath: optStr(args, "configPath"),
      noProjectConfig: optBool(args, "noProjectConfig")
    });
    if (format === "report") {
      return {
        content: [{ type: "text", text: res.reportText }]
      };
    }
    const structured = toForensicsJsonPayload(res);
    return {
      content: [{ type: "text", text: JSON.stringify(structured) }],
      structuredContent: structured
    };
  }
  throw new Error(`Unknown tool: ${name}`);
}
function sendMessage(msg) {
  process.stdout.write(`${JSON.stringify(msg)}
`);
}
function sendResult(id, result) {
  sendMessage({ jsonrpc: "2.0", id, result });
}
function sendError(id, code, message) {
  sendMessage({ jsonrpc: "2.0", id, error: { code, message } });
}
function startMcpServer() {
  process.stdout.on("error", (err) => {
    if (err.code === "EPIPE") {
      process.exit(0);
    }
  });
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Number.POSITIVE_INFINITY
  });
  rl.on("close", () => {
    process.exit(0);
  });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      sendError(null, -32700, "Parse error");
      return;
    }
    const id = req.id ?? null;
    if (req.method === "notifications/initialized" || req.method === "notifications/cancelled") {
      return;
    }
    if (req.method === "ping") {
      if (id !== null) sendResult(id, {});
      return;
    }
    if (req.method === "initialize") {
      sendResult(id, {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {
          tools: {}
        },
        serverInfo: {
          name: "zh-anti-slop",
          version: package_default.version
        },
        instructions: SERVER_INSTRUCTIONS
      });
      return;
    }
    if (req.method === "tools/list") {
      sendResult(id, { tools: TOOLS });
      return;
    }
    if (req.method === "tools/call") {
      const toolName = String(req.params?.name || "");
      const toolArgs = req.params?.arguments && typeof req.params.arguments === "object" ? req.params.arguments : {};
      try {
        sendResult(id, handleToolCall(toolName, toolArgs));
      } catch (err) {
        sendResult(id, {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }]
        });
      }
      return;
    }
    if (id !== null) {
      sendError(id, -32601, `Method not found: ${String(req.method || "")}`);
    }
  });
}

// src/bin-mcp.ts
startMcpServer();
