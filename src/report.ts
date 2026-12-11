import type { DiagnosticPass, DocumentAnalysis, Diagnostic } from "./analyzer.ts";
import type { CrossDocumentReport } from "./forensics.ts";

function formatDiagnosticLocation(d: Diagnostic): string {
  if (d.column !== undefined) {
    return `L${d.line}:${d.column}`;
  }
  if (d.lines && d.lines.length > 0) {
    const sample = d.lines.slice(0, 6).map((n) => `L${n}`).join("/");
    return d.lines.length > 6 ? `${sample}...` : sample;
  }
  return `L${d.line}`;
}

function formatDiagnosticLine(d: Diagnostic): string {
  const sevTag = d.severity === "warning" ? "显著" : "轻度";
  const loc = formatDiagnosticLocation(d);
  const snippet = d.snippet ? ` | ${d.snippet}` : "";
  return `  - [${sevTag}][${d.label}] ${loc}：${d.detail}${snippet} — ${d.hint}`;
}

export function formatDocumentReport(
  analysis: DocumentAnalysis,
  diagnostics: Diagnostic[],
): string {
  const lines: string[] = [];

  const statusTag = diagnostics.length === 0 ? "CLEAN" : `${diagnostics.length} 项关注`;
  const presetTag =
    analysis.activePresets.length > 0 ? `｜预设: ${analysis.activePresets.join("+")}` : "";
  lines.push(
    `=== 《${analysis.title}》 (${analysis.relPath}) — ${analysis.metrics.totalHanzi} 汉字${presetTag}｜${statusTag} ===`,
  );

  if (diagnostics.length === 0) {
    lines.push("未检出超出阈值的关注项（正常区间内无需为压数值而改稿）。");
    return lines.join("\n");
  }

  const byPass = new Map<DiagnosticPass, Diagnostic[]>();
  for (const d of diagnostics) {
    let bucket = byPass.get(d.pass);
    if (!bucket) {
      bucket = [];
      byPass.set(d.pass, bucket);
    }
    bucket.push(d);
  }

  const sections: Array<{ title: string; items: Diagnostic[] }> = [
    {
      title: "硬命中词面与禁用词",
      items: byPass.get("hardPattern") || [],
    },
    {
      title: "词族与句法密度超标",
      items: byPass.get("densityBudget") || [],
    },
    {
      title: "节奏与文体提示",
      items: byPass.get("rhythm") || [],
    },
    {
      title: "近距重复词",
      items: byPass.get("proximity") || [],
    },
    {
      title: "跨文档重复与聚集",
      items: byPass.get("cross-doc") || [],
    },
  ];

  let idx = 1;
  for (const sec of sections) {
    if (sec.items.length === 0) continue;
    lines.push(`[${idx}] ${sec.title}（${sec.items.length} 项）：`);
    for (const item of sec.items) {
      lines.push(formatDiagnosticLine(item));
    }
    idx += 1;
  }

  return lines.join("\n");
}

export function formatCrossDocumentBoard(crossReport: CrossDocumentReport): string {
  if (!crossReport.active) {
    return `=== 跨文档重复词检测（文档数：${crossReport.windowSize}，至少需要 ${crossReport.minDocs} 篇） ===`;
  }
  const lines: string[] = [];
  const winLabel = crossReport.windowLabels.join(", ");
  lines.push(
    `=== 跨文档高频重复词（窗口 ${crossReport.windowSize} 篇：[${winLabel}]｜共 ${crossReport.windowHanzi} 汉字） ===`,
  );
  if (crossReport.crutches.length === 0) {
    lines.push("  （未检出跨文档高密度重复词）");
  } else {
    for (const c of crossReport.crutches) {
      lines.push(
        `  - 「${c.term}」：共 ${c.totalCount} 次｜覆盖 ${c.coveredDocs}/${c.windowSize} 篇｜${c.per1k}/千字｜各篇分布 [${c.perDoc.join(", ")}]`,
      );
    }
  }
  if (crossReport.phrases.length > 0) {
    lines.push("跨文档高频短语（2–3 词组合）：");
    for (const p of crossReport.phrases) {
      lines.push(
        `  - 「${p.term}」：共 ${p.totalCount} 次｜覆盖 ${p.coveredDocs}/${p.windowSize} 篇｜${p.per1k}/千字｜各篇分布 [${p.perDoc.join(", ")}]`,
      );
    }
  }
  if (crossReport.budgetClusters.length > 0) {
    lines.push("跨章词族与句法预算聚集：");
    for (const b of crossReport.budgetClusters) {
      lines.push(
        `  - [${b.category}·${b.label}]：共 ${b.totalCount} 次｜覆盖 ${b.coveredDocs}/${b.windowSize} 篇｜${b.per1k}/千字（单篇上限 ${b.maxPer1k}）｜各篇分布 [${b.perDoc.join(", ")}]`,
      );
    }
  }
  if (
    crossReport.focusLabel === null &&
    (crossReport.crutches.length > 0 ||
      crossReport.phrases.length > 0 ||
      crossReport.budgetClusters.length > 0)
  ) {
    lines.push("提示：传入 --focus <文件>（MCP 参数 focusFile）可查看目标文档的逐行定位。");
  }
  return lines.join("\n");
}
