import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildIgnoreTermsMaskRegex, escapeRegExp, HANZI_CHAR_RE } from "./text.ts";

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
export const PLUGIN_ROOT = path.resolve(SRC_DIR, "..");
export const DATA_DIR = path.join(PLUGIN_ROOT, "data");
export const PRESETS_DIR = path.join(DATA_DIR, "presets");
export const PROJECT_CONFIG_FILENAME = ".zh-anti-slop.json";

export type Scope = "all" | "dialogue" | "narration";
export type RuleSeverity = "suggestion" | "warning";

export interface RawHardPattern {
  id: string;
  category?: string;
  scope: Scope;
  severity?: RuleSeverity;
  pattern: string;
  hint?: string;
  minCount?: number;
}

export interface RawDensityBudget {
  id: string;
  category?: string;
  label?: string;
  scope?: Scope;
  pattern?: string;
  maxPer1k?: number;
  minCount?: number;
  hint?: string;
}

export interface ParsingConfig {
  splitDialogue: boolean;
}

export interface RhythmThresholds {
  longParagraphChars: number;
  minLongParagraphStreak: number;
  hrMinCount: number;
}

export interface EndingsThresholds {
  endingCheckLines: number;
  endingMinHanzi: number;
}

export interface StructureConfig {
  fragmentRunMinCount: number;
  fragmentMaxHanzi: number;
  whHeadingMinCount: number;
  duplicateMinHanzi: number;
}

export interface ProximityConfig {
  windowChars: number;
  minCount: number;
}

export interface SeverityConfig {
  warningRatio: number;
}

export interface CrossDocThresholds {
  window: number;
  minDocs: number;
  minCoverage: number;
  minPer1k: number;
  minTotalCount: number;
  lintMinPer1k: number;
  lintMaxItems: number;
  boardMaxItems: number;
  focusMinCount: number;
  minG2: number;
  minLogRatio: number;
  maxDP: number;
  phraseMinPer1k: number;
  phraseMinTotalCount: number;
  phraseLintMinPer1k: number;
  phraseMinG2: number;
  phraseMinChars: number;
  phraseMaxChars: number;
  budgetMinCoverage: number;
  budgetWindowRatio: number;
}

export interface CompiledConfig {
  skipBlockStartPatterns: RegExp[];
  endingPatterns: RegExp[];
  ignoreTermsMaskRe: RegExp | null;
  proximityWatchRegex: RegExp | null;
  crossDocStopWords: Set<string>;
}

export interface RawPresetFile {
  id?: string;
  description?: string;
  disabledBudgets?: string[];
  hardPatterns?: RawHardPattern[];
  densityBudgets?: RawDensityBudget[];
  parsing?: Partial<ParsingConfig> & { skipBlockStartPatterns?: string[] };
  rhythm?: Partial<RhythmThresholds>;
  endings?: Partial<EndingsThresholds> & { endingPatterns?: string[] };
  structure?: Partial<StructureConfig>;
  proximity?: Partial<ProximityConfig> & { watchTerms?: string[] };
  severity?: Partial<SeverityConfig>;
  crossDoc?: Partial<CrossDocThresholds> & { stopWords?: string[] };
}

export interface HardPattern {
  id: string;
  category: string;
  scope: Scope;
  severity: RuleSeverity;
  regex: RegExp;
  hint: string;
  minCount: number;
}

export interface DensityBudget {
  id: string;
  category: string;
  label: string;
  scope: Scope;
  regex: RegExp;
  maxPer1k: number;
  minCount: number;
  hint: string;
}

export interface Config {
  hardPatterns: HardPattern[];
  densityBudgets: DensityBudget[];
  parsing: ParsingConfig;
  rhythm: RhythmThresholds;
  endings: EndingsThresholds;
  structure: StructureConfig;
  proximity: ProximityConfig;
  severity: SeverityConfig;
  crossDoc: CrossDocThresholds;
  compiled: CompiledConfig;
  disabledChecks: Set<string>;
  activePresets: string[];
}

export interface PresetMeta {
  id: string;
  description: string;
  budgetCount: number;
  filePath: string;
}

export interface LoadConfigOptions {
  presets?: string[];
  customPresetPath?: string;
  bannedPhrases?: string[];
  bannedPhrasesFile?: string;
  ignoreTerms?: string[];
  disabledChecks?: string[];
  configPath?: string;
  noProjectConfig?: boolean;
}

export interface ProjectConfig {
  configPath: string;
  presets?: string[];
  customPresetPath?: string;
  bannedPhrases?: string[];
  bannedPhrasesFile?: string;
  ignoreTerms?: string[];
  disabledChecks?: string[];
}

const CONFIG_GROUPS = [
  "parsing",
  "rhythm",
  "endings",
  "structure",
  "proximity",
  "severity",
  "crossDoc",
] as const;

type ConfigGroupName = (typeof CONFIG_GROUPS)[number];
type FieldType = "boolean" | "number" | "string" | "string[]";

const GROUP_SCHEMAS: Record<ConfigGroupName, Record<string, FieldType>> = {
  parsing: {
    splitDialogue: "boolean",
    skipBlockStartPatterns: "string[]",
  },
  rhythm: {
    longParagraphChars: "number",
    minLongParagraphStreak: "number",
    hrMinCount: "number",
  },
  endings: {
    endingCheckLines: "number",
    endingMinHanzi: "number",
    endingPatterns: "string[]",
  },
  structure: {
    fragmentRunMinCount: "number",
    fragmentMaxHanzi: "number",
    whHeadingMinCount: "number",
    duplicateMinHanzi: "number",
  },
  proximity: {
    windowChars: "number",
    minCount: "number",
    watchTerms: "string[]",
  },
  severity: {
    warningRatio: "number",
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
    stopWords: "string[]",
  },
};

let cachedBaseData: RawPresetFile | null = null;

function getBaseData(): RawPresetFile {
  if (cachedBaseData) return cachedBaseData;
  const basePath = path.join(DATA_DIR, "base.json");
  const parsed = readPresetFile(basePath);
  for (const group of CONFIG_GROUPS) {
    const groupObj = parsed[group] as Record<string, unknown> | undefined;
    if (!groupObj) {
      throw new Error(`base.json 缺少配置分组 "${group}"`);
    }
    for (const key of Object.keys(GROUP_SCHEMAS[group])) {
      if (!Object.hasOwn(groupObj, key) || groupObj[key] === undefined) {
        throw new Error(`base.json: ${group} 缺少必需配置键 "${key}"`);
      }
    }
  }
  cachedBaseData = parsed;
  return parsed;
}

const ALLOWED_TOP_LEVEL_KEYS = new Set([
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
  "crossDoc",
]);

const ALLOWED_PATTERN_KEYS = new Set([
  "id",
  "category",
  "scope",
  "severity",
  "pattern",
  "hint",
  "minCount",
]);
const ALLOWED_BUDGET_KEYS = new Set([
  "id",
  "category",
  "label",
  "scope",
  "pattern",
  "maxPer1k",
  "minCount",
  "hint",
]);
const ALLOWED_PROJECT_CONFIG_KEYS = new Set([
  "presets",
  "customPresetPath",
  "bannedPhrases",
  "bannedPhrasesFile",
  "ignoreTerms",
  "disabledChecks",
]);
const PRESET_ID_RE = /^[a-z0-9_-]+$/i;

function assertPlainObject(val: unknown, message: string): asserts val is Record<string, unknown> {
  if (!val || typeof val !== "object" || Array.isArray(val)) {
    throw new Error(message);
  }
}

function assertStringArray(val: unknown, label: string): string[] {
  if (!Array.isArray(val)) {
    throw new Error(`${label} 必须是字符串数组`);
  }
  const out: string[] = [];
  for (const [idx, item] of val.entries()) {
    if (typeof item !== "string" || !item.trim()) {
      throw new Error(`${label}[${idx}] 必须是非空字符串`);
    }
    out.push(item.trim());
  }
  return out;
}

function assertScope(val: unknown, label: string): Scope {
  if (val === undefined) return "all";
  if (val === "all" || val === "dialogue" || val === "narration") return val;
  throw new Error(`${label} 非法 (${String(val)})，允许值: all | dialogue | narration`);
}

function assertSeverity(val: unknown, label: string): RuleSeverity {
  if (val === undefined) return "warning";
  if (val === "suggestion" || val === "warning") return val;
  throw new Error(`${label} 非法 (${String(val)})，允许值: suggestion | warning`);
}

function assertOptionalString(val: unknown, label: string): string | undefined {
  if (val === undefined) return undefined;
  if (typeof val !== "string") {
    throw new Error(`${label} 必须是字符串`);
  }
  return val;
}

function validateFieldValue(fieldType: FieldType, val: unknown, label: string): unknown {
  if (fieldType === "boolean") {
    if (typeof val !== "boolean") throw new Error(`${label} 必须是布尔值`);
    return val;
  }
  if (fieldType === "string") {
    if (typeof val !== "string") throw new Error(`${label} 必须是字符串`);
    return val;
  }
  if (fieldType === "string[]") {
    return assertStringArray(val, label);
  }
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0) {
    throw new Error(`${label} 必须是不小于 0 的有限数字`);
  }
  return val;
}

function parseConfigGroup<T extends Record<string, unknown>>(
  rawGroup: unknown,
  groupName: ConfigGroupName,
  fileLabel: string,
): T {
  const fullLabel = `${fileLabel}: ${groupName}`;
  assertPlainObject(rawGroup, `${fullLabel} 必须是 JSON 对象`);
  const schema = GROUP_SCHEMAS[groupName];
  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(rawGroup)) {
    const fieldType = Object.hasOwn(schema, key) ? schema[key] : undefined;
    if (!fieldType) {
      throw new Error(`${fullLabel} 包含未知配置键 "${key}"`);
    }
    out[key] = validateFieldValue(fieldType, val, `${fullLabel}.${key}`);
  }
  return out as T;
}

function assertUnknownKeys(
  obj: Record<string, unknown>,
  allowed: Set<string>,
  label: string,
): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new Error(`${label} 包含未知字段 "${key}"`);
    }
  }
}

export function parsePresetFile(raw: unknown, label: string): RawPresetFile {
  assertPlainObject(raw, `${label}: 预设文件必须是 JSON 对象`);
  assertUnknownKeys(raw, ALLOWED_TOP_LEVEL_KEYS, label);

  const out: RawPresetFile = {};
  if (raw.id !== undefined) {
    if (typeof raw.id !== "string" || !raw.id.trim()) {
      throw new Error(`${label}: id 必须是非空字符串`);
    }
    out.id = raw.id.trim();
  }
  if (raw.description !== undefined) {
    if (typeof raw.description !== "string") {
      throw new Error(`${label}: description 必须是字符串`);
    }
    out.description = raw.description;
  }
  if (raw.disabledBudgets !== undefined) {
    out.disabledBudgets = assertStringArray(raw.disabledBudgets, `${label}: disabledBudgets`);
  }

  if (raw.hardPatterns !== undefined) {
    if (!Array.isArray(raw.hardPatterns)) throw new Error(`${label}: hardPatterns 必须是数组`);
    out.hardPatterns = raw.hardPatterns.map((item, idx) => {
      const itemLabel = `${label}: hardPatterns[${idx}]`;
      assertPlainObject(item, `${itemLabel} 必须是对象`);
      assertUnknownKeys(item, ALLOWED_PATTERN_KEYS, itemLabel);
      if (typeof item.id !== "string" || !item.id.trim()) {
        throw new Error(`${itemLabel}.id 必须是非空字符串`);
      }
      if (typeof item.pattern !== "string" || !item.pattern) {
        throw new Error(`${itemLabel}.pattern 必须是非空字符串`);
      }
      if (
        item.minCount !== undefined &&
        (!Number.isInteger(item.minCount) || (item.minCount as number) < 1)
      ) {
        throw new Error(`${itemLabel}.minCount 必须是 ≥1 的整数`);
      }
      return {
        id: item.id.trim(),
        category: assertOptionalString(item.category, `${itemLabel}.category`),
        scope: assertScope(item.scope, `${itemLabel}.scope`),
        severity: assertSeverity(item.severity, `${itemLabel}.severity`),
        pattern: item.pattern,
        hint: assertOptionalString(item.hint, `${itemLabel}.hint`),
        minCount: item.minCount as number | undefined,
      };
    });
  }

  if (raw.densityBudgets !== undefined) {
    if (!Array.isArray(raw.densityBudgets)) throw new Error(`${label}: densityBudgets 必须是数组`);
    out.densityBudgets = raw.densityBudgets.map((item, idx) => {
      const itemLabel = `${label}: densityBudgets[${idx}]`;
      assertPlainObject(item, `${itemLabel} 必须是对象`);
      assertUnknownKeys(item, ALLOWED_BUDGET_KEYS, itemLabel);
      if (typeof item.id !== "string" || !item.id.trim()) {
        throw new Error(`${itemLabel}.id 必须是非空字符串`);
      }
      if (item.pattern !== undefined && (typeof item.pattern !== "string" || !item.pattern)) {
        throw new Error(`${itemLabel}.pattern 必须是非空字符串`);
      }
      if (
        item.maxPer1k !== undefined &&
        (typeof item.maxPer1k !== "number" || !Number.isFinite(item.maxPer1k) || item.maxPer1k <= 0)
      ) {
        throw new Error(`${itemLabel}.maxPer1k 必须是大于 0 的有限数字`);
      }
      if (
        item.minCount !== undefined &&
        (typeof item.minCount !== "number" || !Number.isInteger(item.minCount) || item.minCount <= 0)
      ) {
        throw new Error(`${itemLabel}.minCount 必须是大于 0 的整数`);
      }
      return {
        id: item.id.trim(),
        category: assertOptionalString(item.category, `${itemLabel}.category`),
        label: assertOptionalString(item.label, `${itemLabel}.label`),
        scope: item.scope === undefined ? undefined : assertScope(item.scope, `${itemLabel}.scope`),
        pattern: item.pattern,
        maxPer1k: item.maxPer1k,
        minCount: item.minCount,
        hint: assertOptionalString(item.hint, `${itemLabel}.hint`),
      };
    });
  }

  for (const group of CONFIG_GROUPS) {
    if (raw[group] !== undefined) {
      (out as Record<string, unknown>)[group] = parseConfigGroup(
        raw[group],
        group,
        label,
      );
    }
  }

  return out;
}

export function readPresetFile(filePath: string): RawPresetFile {
  const absPath = path.resolve(filePath);
  const text = fs.readFileSync(absPath, "utf8");
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new Error(`解析 JSON 失败 (${absPath}): ${err instanceof Error ? err.message : String(err)}`);
  }
  return parsePresetFile(parsed, path.basename(absPath));
}

export function listBuiltInPresets(): PresetMeta[] {
  if (!fs.existsSync(PRESETS_DIR)) return [];
  const entries = fs.readdirSync(PRESETS_DIR, { withFileTypes: true });
  const metas: PresetMeta[] = [];
  for (const ent of entries) {
    if (!ent.isFile() || !ent.name.endsWith(".json")) continue;
    const filePath = path.join(PRESETS_DIR, ent.name);
    const data = readPresetFile(filePath);
    const id = ent.name.replace(/\.json$/i, "");
    metas.push({
      id,
      description: data.description || "",
      budgetCount: data.densityBudgets?.length ?? 0,
      filePath,
    });
  }
  return metas.sort((a, b) => a.id.localeCompare(b.id));
}

export function compilePatternRegex(pattern: string, flags = "g", label = "pattern"): RegExp {
  let compiled: RegExp;
  try {
    compiled = new RegExp(pattern, flags);
  } catch (err) {
    throw new Error(
      `${label}: 正则表达式语法无效 (${pattern}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const probe = new RegExp(pattern, flags.replace(/[gy]/g, ""));
  if (probe.test("")) {
    throw new Error(`${label}: 正则表达式不能匹配空字符串 (${pattern})`);
  }
  return compiled;
}

export function compileBannedPhraseRegex(phrase: string): RegExp {
  const trimmed = phrase.trim();
  const slashMatch = trimmed.match(/^\/(.+)\/([gimsuy]*)$/);
  if (slashMatch?.[1]) {
    const rawFlags = slashMatch[2] || "";
    const flags = rawFlags.includes("g") ? rawFlags : `${rawFlags}g`;
    return compilePatternRegex(slashMatch[1], flags, "bannedPhrase");
  }
  return compilePatternRegex(escapeRegExp(trimmed), "g", "bannedPhrase");
}

export function findProjectConfig(startPath: string): string | null {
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

export function loadProjectConfig(configPath: string): ProjectConfig {
  const absConfig = path.resolve(configPath);
  if (!fs.existsSync(absConfig)) {
    throw new Error(`找不到项目配置文件: ${absConfig}`);
  }
  const configDir = path.dirname(absConfig);
  const raw = fs.readFileSync(absConfig, "utf8").replace(/^\uFEFF/, "");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(
      `解析项目配置文件失败 (${absConfig}): ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  assertPlainObject(parsed, `项目配置文件必须是 JSON 对象: ${absConfig}`);

  assertUnknownKeys(parsed, ALLOWED_PROJECT_CONFIG_KEYS, `项目配置文件 (${absConfig})`);

  const out: ProjectConfig = { configPath: absConfig };
  const resolveRel = (val: unknown, field: string): string | undefined => {
    if (val === undefined) return undefined;
    if (typeof val !== "string" || !val.trim()) {
      throw new Error(`项目配置文件 ${field} 必须是非空字符串: ${absConfig}`);
    }
    const trimmed = val.trim();
    return path.isAbsolute(trimmed) ? trimmed : path.resolve(configDir, trimmed);
  };

  if (parsed.presets !== undefined) {
    out.presets = assertStringArray(parsed.presets, `项目配置文件 presets (${absConfig})`);
  }
  out.customPresetPath = resolveRel(parsed.customPresetPath, "customPresetPath");
  if (parsed.bannedPhrases !== undefined) {
    const bp = assertStringArray(parsed.bannedPhrases, `项目配置文件 bannedPhrases (${absConfig})`);
    if (bp.length > 0) out.bannedPhrases = bp;
  }
  out.bannedPhrasesFile = resolveRel(parsed.bannedPhrasesFile, "bannedPhrasesFile");
  if (parsed.ignoreTerms !== undefined) {
    const ig = assertStringArray(parsed.ignoreTerms, `项目配置文件 ignoreTerms (${absConfig})`);
    if (ig.length > 0) out.ignoreTerms = ig;
  }
  if (parsed.disabledChecks !== undefined) {
    const dc = assertStringArray(parsed.disabledChecks, `项目配置文件 disabledChecks (${absConfig})`);
    if (dc.length > 0) out.disabledChecks = dc;
  }

  return out;
}

export function resolveProjectOptions<T extends LoadConfigOptions>(
  startDir: string,
  options: T,
): { options: T; projectConfigPath: string | null } {
  if (options.noProjectConfig) {
    return { options, projectConfigPath: null };
  }
  const explicitCfg = options.configPath?.trim();
  const cfgPath = explicitCfg ? path.resolve(explicitCfg) : findProjectConfig(startDir);
  if (!cfgPath) {
    return { options, projectConfigPath: null };
  }
  const proj = loadProjectConfig(cfgPath);
  const mergeUnique = (a?: string[], b?: string[]): string[] | undefined => {
    const out = Array.from(new Set([...(a || []), ...(b || [])]));
    return out.length > 0 ? out : undefined;
  };

  return {
    projectConfigPath: proj.configPath,
    options: {
      ...options,
      presets: options.presets && options.presets.length > 0 ? options.presets : proj.presets,
      customPresetPath: options.customPresetPath?.trim()
        ? options.customPresetPath
        : proj.customPresetPath,
      bannedPhrasesFile:
        options.bannedPhrasesFile !== undefined
          ? options.bannedPhrasesFile.trim() || undefined
          : proj.bannedPhrasesFile,
      bannedPhrases: mergeUnique(proj.bannedPhrases, options.bannedPhrases),
      ignoreTerms: mergeUnique(proj.ignoreTerms, options.ignoreTerms),
      disabledChecks: mergeUnique(proj.disabledChecks, options.disabledChecks),
    },
  };
}

function assignScalarFields(
  target: Record<string, unknown>,
  source: Record<string, unknown> | undefined,
  excluded: Set<string>,
): void {
  if (!source) return;
  for (const [k, v] of Object.entries(source)) {
    if (!excluded.has(k) && v !== undefined) {
      target[k] = v;
    }
  }
}

function applyDensityBudget(
  budgetMap: Map<string, DensityBudget>,
  b: RawDensityBudget,
  sourceLabel: string,
): void {
  const existing = budgetMap.get(b.id);
  if (existing) {
    budgetMap.set(b.id, {
      id: b.id,
      category: b.category || existing.category,
      label: b.label || existing.label,
      scope: b.scope ?? existing.scope,
      regex:
        b.pattern !== undefined
          ? compilePatternRegex(b.pattern, "g", `${sourceLabel}:${b.id}`)
          : existing.regex,
      maxPer1k: b.maxPer1k ?? existing.maxPer1k,
      minCount: b.minCount ?? existing.minCount,
      hint: b.hint ?? existing.hint,
    });
    return;
  }

  if (typeof b.pattern !== "string" || !b.pattern) {
    throw new Error(`${sourceLabel}:${b.id}: 新增密度预算必须提供非空 pattern`);
  }
  if (b.maxPer1k === undefined) {
    throw new Error(`${sourceLabel}:${b.id}: 新增密度预算必须提供 maxPer1k`);
  }
  if (b.minCount === undefined) {
    throw new Error(`${sourceLabel}:${b.id}: 新增密度预算必须提供 minCount`);
  }
  budgetMap.set(b.id, {
    id: b.id,
    category: b.category || "词族",
    label: b.label || b.id,
    scope: b.scope ?? "all",
    regex: compilePatternRegex(b.pattern, "g", `${sourceLabel}:${b.id}`),
    maxPer1k: b.maxPer1k,
    minCount: b.minCount,
    hint: b.hint || "",
  });
}

export function loadConfig(options: LoadConfigOptions = {}): Config {
  const baseData = getBaseData();

  const hardPatternMap = new Map<string, HardPattern>();
  for (const r of baseData.hardPatterns || []) {
    hardPatternMap.set(r.id, {
      id: r.id,
      category: r.category || "硬命中",
      scope: r.scope,
      severity: r.severity ?? "warning",
      regex: compilePatternRegex(r.pattern, "g", `base.json:${r.id}`),
      hint: r.hint || "",
      minCount: r.minCount ?? 1,
    });
  }

  const budgetMap = new Map<string, DensityBudget>();
  for (const b of baseData.densityBudgets || []) {
    applyDensityBudget(budgetMap, b, "base.json");
  }

  const parsingAcc: Record<string, unknown> = {};
  const rhythmAcc: Record<string, unknown> = {};
  const endingsAcc: Record<string, unknown> = {};
  const structureAcc: Record<string, unknown> = {};
  const proximityAcc: Record<string, unknown> = {};
  const severityAcc: Record<string, unknown> = {};
  const crossDocAcc: Record<string, unknown> = {};

  const skipPatternStrings = new Set<string>(baseData.parsing?.skipBlockStartPatterns || []);
  const endingPatternStrings = new Set<string>(baseData.endings?.endingPatterns || []);
  const watchTerms = new Set<string>(baseData.proximity?.watchTerms || []);
  const crossDocStopWords = new Set<string>(baseData.crossDoc?.stopWords || []);

  const mergeFileScalars = (fileData: RawPresetFile): void => {
    assignScalarFields(parsingAcc, fileData.parsing, new Set(["skipBlockStartPatterns"]));
    assignScalarFields(rhythmAcc, fileData.rhythm, new Set());
    assignScalarFields(endingsAcc, fileData.endings, new Set(["endingPatterns"]));
    assignScalarFields(structureAcc, fileData.structure, new Set());
    assignScalarFields(proximityAcc, fileData.proximity, new Set(["watchTerms"]));
    assignScalarFields(severityAcc, fileData.severity, new Set());
    assignScalarFields(crossDocAcc, fileData.crossDoc, new Set(["stopWords"]));
  };

  mergeFileScalars(baseData);

  const presetPayloads: Array<{ id: string; data: RawPresetFile }> = [];
  for (const rawId of options.presets || []) {
    const id = rawId.trim().toLowerCase();
    if (!PRESET_ID_RE.test(id)) {
      throw new Error(`非法内置预设名称 "${rawId}"（仅允许字母、数字、连字符和下划线）`);
    }
    const filePath = path.join(PRESETS_DIR, `${id}.json`);
    if (!fs.existsSync(filePath)) {
      const avail = listBuiltInPresets()
        .map((o) => o.id)
        .join(", ");
      throw new Error(`未知内置预设 "${id}"。可用预设: ${avail || "(empty)"}`);
    }
    const data = readPresetFile(filePath);
    presetPayloads.push({ id, data });
  }

  if (options.customPresetPath?.trim()) {
    const absCustom = path.resolve(options.customPresetPath.trim());
    if (!fs.existsSync(absCustom)) {
      throw new Error(`找不到自定义预设文件: ${absCustom}`);
    }
    const data = readPresetFile(absCustom);
    presetPayloads.push({
      id: data.id || path.basename(absCustom, path.extname(absCustom)),
      data,
    });
  }

  const activePresets: string[] = [];
  for (const preset of presetPayloads) {
    activePresets.push(preset.id);
    for (const budgetId of preset.data.disabledBudgets || []) {
      if (!budgetMap.has(budgetId)) {
        throw new Error(`${preset.id}: disabledBudgets 包含未知或未启用的密度预算 "${budgetId}"`);
      }
      budgetMap.delete(budgetId);
    }
    for (const r of preset.data.hardPatterns || []) {
      hardPatternMap.set(r.id, {
        id: r.id,
        category: r.category || "预设词面",
        scope: r.scope,
        severity: r.severity ?? "warning",
        regex: compilePatternRegex(r.pattern, "g", `${preset.id}:${r.id}`),
        hint: r.hint || "",
        minCount: r.minCount ?? 1,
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

  const addBannedTerm = (term: string, idx: number, sourceNote: string): void => {
    const clean = term.trim();
    if (!clean || clean.startsWith("#")) return;
    hardPatterns.push({
      id: `custom-banned-${idx}`,
      category: "自定义禁用词",
      scope: "all",
      severity: "warning",
      regex: compileBannedPhraseRegex(clean),
      hint: `命中${sourceNote}的禁用词`,
      minCount: 1,
    });
  };

  let bannedSeq = 1;
  for (const phrase of options.bannedPhrases || []) {
    addBannedTerm(phrase, bannedSeq, "参数指定");
    bannedSeq += 1;
  }

  if (options.bannedPhrasesFile?.trim()) {
    const absBanned = path.resolve(options.bannedPhrasesFile.trim());
    if (!fs.existsSync(absBanned)) {
      throw new Error(`找不到禁用词文件: ${absBanned}`);
    }
    const lines = fs.readFileSync(absBanned, "utf8").replace(/\r\n/g, "\n").split("\n");
    for (const line of lines) {
      addBannedTerm(line, bannedSeq, path.basename(absBanned));
      bannedSeq += 1;
    }
  }

  const ignoreTerms = Array.from(
    new Set(
      (options.ignoreTerms || [])
        .map((t) => t.trim())
        .filter((t) => t.length >= 2 && HANZI_CHAR_RE.test(t)),
    ),
  ).sort((a, b) => b.length - a.length);

  const sortedWatchTerms = Array.from(watchTerms).sort((a, b) => b.length - a.length);
  const proximityWatchRegex =
    sortedWatchTerms.length > 0
      ? new RegExp(sortedWatchTerms.map(escapeRegExp).join("|"), "g")
      : null;

  const parsing = parsingAcc as unknown as ParsingConfig;
  const rhythm = rhythmAcc as unknown as RhythmThresholds;
  const endings = endingsAcc as unknown as EndingsThresholds;
  const structure = structureAcc as unknown as StructureConfig;
  const proximity = proximityAcc as unknown as ProximityConfig;
  const severity = severityAcc as unknown as SeverityConfig;
  const crossDoc = crossDocAcc as unknown as CrossDocThresholds;

  const disabledChecks = new Set(
    (options.disabledChecks || []).map((s) => s.trim()).filter((s) => s.length > 0),
  );
  if (disabledChecks.size > 0) {
    const knownIds = new Set([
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
      "wh-heading",
    ]);
    const unknown = Array.from(disabledChecks).filter((id) => !knownIds.has(id));
    if (unknown.length > 0) {
      console.warn(`zh-anti-slop: disabledChecks 含未识别检查项 ${unknown.join(", ")}`);
    }
  }
  const enabledHardPatterns = disabledChecks.size
    ? hardPatterns.filter((p) => !disabledChecks.has(p.id))
    : hardPatterns;
  const enabledBudgets = disabledChecks.size
    ? densityBudgets.filter((b) => !disabledChecks.has(b.id))
    : densityBudgets;

  const compiled: CompiledConfig = {
    skipBlockStartPatterns: Array.from(skipPatternStrings).map((p) =>
      compilePatternRegex(p, "", "parsing.skipBlockStartPatterns"),
    ),
    endingPatterns: Array.from(endingPatternStrings).map((p) =>
      compilePatternRegex(p, "", "endings.endingPatterns"),
    ),
    ignoreTermsMaskRe: buildIgnoreTermsMaskRegex(ignoreTerms),
    proximityWatchRegex,
    crossDocStopWords,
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
    activePresets,
  };
}
