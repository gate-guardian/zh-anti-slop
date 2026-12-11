import fs from "node:fs";
import path from "node:path";
import type { DocumentMetrics, DocumentAnalysis, Diagnostic } from "./analyzer.ts";
import { analyzeDocumentFromIR, buildCrossDocDiagnostics } from "./analyzer.ts";
import type { LoadConfigOptions, Config } from "./config.ts";
import { loadConfig, resolveProjectOptions } from "./config.ts";
import { computeDensities } from "./detectors/density.ts";
import { parseDocument } from "./document.ts";
import type { CrossDocumentReport, ForensicsWindowItem } from "./forensics.ts";
import { analyzeCrossDocumentSlop, computeForensicsWindow } from "./forensics.ts";
import { formatCrossDocumentBoard, formatDocumentReport } from "./report.ts";
import { stripFrontmatter } from "./text.ts";

export interface ScanOptions extends LoadConfigOptions {
  title?: string;
  relPath?: string;
  configDir?: string;
}

export interface ScanResult {
  analysis: DocumentAnalysis;
  projectConfigPath: string | null;
  reportText: string;
}

export interface RuntimeEnvironment {
  node: string;
  icu: string;
}

export interface ScanJsonPayload {
  title: string;
  file: string;
  activePresets: string[];
  projectConfigPath: string | null;
  runtime: RuntimeEnvironment;
  metrics: DocumentMetrics;
  diagnosticCount: number;
  diagnostics: Diagnostic[];
}

export interface ForensicsOptions extends LoadConfigOptions {
  filePaths?: string[];
  directory?: string;
  recursive?: boolean;
  extensions?: string[];
  focusFile?: string;
}

export interface ForensicsResult {
  activePresets: string[];
  files: string[];
  crossReport: CrossDocumentReport;
  focusAnalysis: DocumentAnalysis | null;
  focusDiagnostics: Diagnostic[];
  projectConfigPath: string | null;
  boardText: string;
  reportText: string;
}

export interface ForensicsJsonPayload {
  activePresets: string[];
  projectConfigPath: string | null;
  runtime: RuntimeEnvironment;
  files: string[];
  crossReport: CrossDocumentReport;
  focus?: {
    title: string;
    file: string;
    metrics: DocumentMetrics;
    diagnosticCount: number;
    diagnostics: Diagnostic[];
  };
}

function getRuntimeEnvironment(): RuntimeEnvironment {
  return {
    node: process.versions.node,
    icu: process.versions.icu ?? "unknown",
  };
}

export function toScanJsonPayload(res: ScanResult): ScanJsonPayload {
  return {
    title: res.analysis.title,
    file: res.analysis.relPath,
    activePresets: res.analysis.activePresets,
    projectConfigPath: res.projectConfigPath,
    runtime: getRuntimeEnvironment(),
    metrics: res.analysis.metrics,
    diagnosticCount: res.analysis.diagnostics.length,
    diagnostics: res.analysis.diagnostics,
  };
}

export function toForensicsJsonPayload(res: ForensicsResult): ForensicsJsonPayload {
  return {
    activePresets: res.activePresets,
    projectConfigPath: res.projectConfigPath,
    runtime: getRuntimeEnvironment(),
    files: res.files,
    crossReport: res.crossReport,
    ...(res.focusAnalysis
      ? {
          focus: {
            title: res.focusAnalysis.title,
            file: res.focusAnalysis.relPath,
            metrics: res.focusAnalysis.metrics,
            diagnosticCount: res.focusDiagnostics.length,
            diagnostics: res.focusDiagnostics,
          },
        }
      : {}),
  };
}

export function scanText(rawText: string, options: ScanOptions = {}): ScanResult {
  const relPath = options.relPath || "<inline>";
  const startDir = options.configDir || process.cwd();
  const { options: resolvedOpts, projectConfigPath } = resolveProjectOptions(startDir, options);
  const config: Config = loadConfig(resolvedOpts);
  const parsed = stripFrontmatter(rawText);
  const title =
    resolvedOpts.title ||
    parsed.title ||
    (relPath !== "<inline>" ? path.basename(relPath) : "inline");

  const ir = parseDocument(
    {
      title,
      relPath,
      bodyStartLine: parsed.bodyStartLine,
      body: parsed.body,
    },
    config,
  );
  const analysis = analyzeDocumentFromIR(ir, config);
  const reportText = formatDocumentReport(analysis, analysis.diagnostics);

  return {
    analysis,
    projectConfigPath,
    reportText,
  };
}

export function scanFile(filePath: string, options: ScanOptions = {}): ScanResult {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) {
    throw new Error(`找不到待扫描文件: ${abs}`);
  }
  const raw = fs.readFileSync(abs, "utf8");
  return scanText(raw, {
    ...options,
    relPath: options.relPath || filePath,
    configDir: options.configDir || path.dirname(abs),
  });
}

function walkDirectoryFiles(
  dirPath: string,
  extensions: Set<string>,
  recursive: boolean,
): string[] {
  const found: string[] = [];
  const stack = [dirPath];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (!cur) continue;
    const entries = fs.readdirSync(cur, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name.startsWith(".")) continue;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        if (recursive) stack.push(full);
      } else if (ent.isFile()) {
        const ext = path.extname(ent.name).toLowerCase();
        if (extensions.has(ext)) found.push(full);
      }
    }
  }
  return found.sort((a, b) => a.localeCompare(b, "zh-CN", { numeric: true }));
}

export function scanForensics(options: ForensicsOptions): ForensicsResult {
  const extSet = new Set(
    (options.extensions?.length ? options.extensions : [".md", ".txt"]).map((e) =>
      e.startsWith(".") ? e.toLowerCase() : `.${e.toLowerCase()}`,
    ),
  );

  let targetFiles: string[] = [];
  let startDir = process.cwd();
  let baseDir: string | null = null;
  if (options.filePaths && options.filePaths.length > 0) {
    for (const fp of options.filePaths) {
      const abs = path.resolve(fp);
      if (!fs.existsSync(abs)) {
        throw new Error(`找不到文档: ${abs}`);
      }
      targetFiles.push(abs);
    }
    if (targetFiles[0]) startDir = path.dirname(targetFiles[0]);
  } else if (options.directory?.trim()) {
    const absDir = path.resolve(options.directory.trim());
    if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) {
      throw new Error(`找不到目录或目标不是目录: ${absDir}`);
    }
    startDir = absDir;
    baseDir = absDir;
    targetFiles = walkDirectoryFiles(absDir, extSet, Boolean(options.recursive));
  } else {
    throw new Error("请提供 filePaths 或 directory");
  }

  if (targetFiles.length === 0) {
    throw new Error("未找到可分析的中文文档（默认匹配 .md / .txt，跳过 . 开头隐藏项）");
  }

  const { options: resolvedOpts, projectConfigPath } = resolveProjectOptions(startDir, options);
  const config = loadConfig(resolvedOpts);

  let focusIndex: number | null = null;
  if (resolvedOpts.focusFile?.trim()) {
    const rawFocus = resolvedOpts.focusFile.trim();
    const candidates = [path.resolve(rawFocus)];
    if (baseDir) {
      candidates.push(path.resolve(baseDir, rawFocus));
    }
    let idx = -1;
    for (const cand of candidates) {
      idx = targetFiles.indexOf(cand);
      if (idx !== -1) break;
    }
    if (idx === -1) {
      throw new Error(`focusFile "${resolvedOpts.focusFile}" 不在本次文档列表中`);
    }
    focusIndex = idx;
  }

  const { sliceStart, sliceEnd, effectiveFocusIdx } = computeForensicsWindow(
    targetFiles.length,
    config.crossDoc.window,
    focusIndex,
  );
  const windowFiles = targetFiles.slice(sliceStart, sliceEnd);
  const windowItems: ForensicsWindowItem[] = windowFiles.map((abs) => {
    const parsed = stripFrontmatter(fs.readFileSync(abs, "utf8"));
    const label = path.basename(abs);
    return {
      label,
      ir: parseDocument(
        {
          title: parsed.title || label,
          relPath: abs,
          bodyStartLine: parsed.bodyStartLine,
          body: parsed.body,
        },
        config,
      ),
    };
  });

  const focusItem = effectiveFocusIdx !== null ? windowItems[effectiveFocusIdx] : undefined;
  const focusDensities = focusItem ? computeDensities(focusItem.ir, config) : undefined;
  const crossReport = analyzeCrossDocumentSlop(
    windowItems,
    config,
    effectiveFocusIdx,
    focusDensities,
  );
  const boardText = formatCrossDocumentBoard(crossReport);

  let focusAnalysis: DocumentAnalysis | null = null;
  let focusDiagnostics: Diagnostic[] = [];
  let reportText = boardText;
  if (focusItem) {
    focusAnalysis = analyzeDocumentFromIR(focusItem.ir, config, focusDensities);
    focusDiagnostics = [
      ...focusAnalysis.diagnostics,
      ...buildCrossDocDiagnostics(crossReport, config),
    ];
    reportText = `${formatDocumentReport(focusAnalysis, focusDiagnostics)}\n\n${boardText}`;
  }

  return {
    activePresets: config.activePresets,
    files: windowFiles,
    crossReport,
    focusAnalysis,
    focusDiagnostics,
    projectConfigPath,
    boardText,
    reportText,
  };
}
