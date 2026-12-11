import fs from "node:fs";
import { parseArgs } from "node:util";
import { listBuiltInPresets } from "./config.ts";
import {
  scanFile,
  scanForensics,
  scanText,
  toForensicsJsonPayload,
  toScanJsonPayload,
} from "./index.ts";

function printHelp(): void {
  process.stdout.write(
    [
      "zh-anti-slop — 中文写作与小说去 AI 味统计分析 CLI",
      "",
      "用法:",
      "  zh-anti-slop scan <file> [options]        扫描单个中文 Markdown/TXT 文件",
      "  zh-anti-slop scan --stdin [options]       从标准输入读取文本扫描",
      "  zh-anti-slop forensics <dir|files...>     跨文档高频重复词统计",
      "  zh-anti-slop presets [--json]            列出内置题材/文体预设",
      "",
      "常用选项:",
      "  --preset <ids>          内置预设，逗号分隔或重复传入（如 fiction 或 nonfiction）",
      "  --custom-preset <file>  自定义 JSON 预设文件路径",
      "  --banned <words>         临时追加禁用词（字面量或 /regex/），逗号分隔或重复传入",
      "  --banned-file <file>     禁用词列表文件（每行一词，支持 # 注释；传空串 \"\" 可停用项目级禁用词文件）",
      "  --ignore <terms>         屏蔽的专有名词/人名，逗号分隔或重复传入（仅对 2 字及以上中文专名生效，用于近距与跨文档统计）",
      "  --config <file>          显式指定项目配置文件路径（默认自动向上查找 .zh-anti-slop.json）",
      "  --no-config              跳过自动加载项目级 .zh-anti-slop.json",
      "  --focus <file>           forensics 聚焦文档（输出单篇完整报告 + 跨篇统计）",
      "  --recursive              forensics 递归遍历目录",
      "  --ext <exts>             forensics 扩展名过滤，默认 .md,.txt",
      "  --title <text>           --stdin 模式下指定标题",
      "  --json                   以去重后的 JSON 格式输出结构化结果",
      "  -h, --help               显示帮助",
      "",
    ].join("\n"),
  );
}

function collectCsvList(values: string[] | undefined): string[] {
  if (!values) return [];
  const out: string[] = [];
  for (const raw of values) {
    for (const part of raw.split(",")) {
      const trimmed = part.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

function assertAllowedOptions(
  values: Record<string, unknown>,
  allowed: Set<string>,
  cmd: string,
): void {
  for (const [key, val] of Object.entries(values)) {
    if (val !== undefined && !allowed.has(key)) {
      throw new Error(`子命令 ${cmd} 不支持选项 --${key}`);
    }
  }
}

const PRESETS_ALLOWED = new Set(["help", "json"]);
const SCAN_ALLOWED = new Set([
  "help",
  "json",
  "stdin",
  "no-config",
  "preset",
  "custom-preset",
  "banned",
  "banned-file",
  "ignore",
  "config",
  "title",
]);
const FORENSICS_ALLOWED = new Set([
  "help",
  "json",
  "recursive",
  "no-config",
  "preset",
  "custom-preset",
  "banned",
  "banned-file",
  "ignore",
  "config",
  "focus",
  "ext",
]);

export function runCli(argv: string[]): void {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      help: { type: "boolean", short: "h" },
      json: { type: "boolean" },
      stdin: { type: "boolean" },
      recursive: { type: "boolean" },
      "no-config": { type: "boolean" },
      preset: { type: "string", multiple: true },
      "custom-preset": { type: "string" },
      banned: { type: "string", multiple: true },
      "banned-file": { type: "string" },
      ignore: { type: "string", multiple: true },
      config: { type: "string" },
      focus: { type: "string" },
      ext: { type: "string", multiple: true },
      title: { type: "string" },
    },
  });

  const cmd = positionals[0];
  if (values.help || !cmd) {
    printHelp();
    return;
  }

  const asJson = Boolean(values.json);

  if (cmd === "presets") {
    assertAllowedOptions(values, PRESETS_ALLOWED, cmd);
    if (positionals.length > 1) {
      throw new Error(`presets 不接受位置参数: ${positionals.slice(1).join(" ")}`);
    }
    const presets = listBuiltInPresets();
    if (asJson) {
      process.stdout.write(`${JSON.stringify(presets, null, 2)}\n`);
    } else {
      process.stdout.write("可用内置预设:\n");
      for (const o of presets) {
        process.stdout.write(`  - ${o.id}: ${o.description}\n`);
      }
    }
    return;
  }

  if (cmd === "scan") {
    assertAllowedOptions(values, SCAN_ALLOWED, cmd);
    const useStdin = Boolean(values.stdin);
    const targetFiles = positionals.slice(1);
    if (useStdin && targetFiles.length > 0) {
      throw new Error(`使用 --stdin 时不能同时传文件路径: ${targetFiles.join(" ")}`);
    }
    if (!useStdin && targetFiles.length === 0) {
      throw new Error("请指定待扫描文件路径，或传入 --stdin");
    }
    if (!useStdin && targetFiles.length > 1) {
      throw new Error(`scan 仅支持单个文件，多余参数: ${targetFiles.slice(1).join(" ")}`);
    }

    const commonOpts = {
      presets: collectCsvList(values.preset),
      customPresetPath: values["custom-preset"],
      bannedPhrases: collectCsvList(values.banned),
      bannedPhrasesFile: values["banned-file"],
      ignoreTerms: collectCsvList(values.ignore),
      configPath: values.config,
      noProjectConfig: Boolean(values["no-config"]),
      title: values.title,
    };

    const res = useStdin
      ? scanText(fs.readFileSync(0, "utf8"), commonOpts)
      : scanFile(targetFiles[0] as string, commonOpts);

    if (asJson) {
      process.stdout.write(`${JSON.stringify(toScanJsonPayload(res), null, 2)}\n`);
    } else {
      process.stdout.write(`${res.reportText}\n`);
    }
    return;
  }

  if (cmd === "forensics") {
    assertAllowedOptions(values, FORENSICS_ALLOWED, cmd);
    const targets = positionals.slice(1);
    if (targets.length === 0) {
      throw new Error("请提供至少一个目录或文件路径");
    }

    let directory: string | undefined;
    let filePaths: string[] | undefined;
    if (
      targets.length === 1 &&
      targets[0] &&
      fs.existsSync(targets[0]) &&
      fs.statSync(targets[0]).isDirectory()
    ) {
      directory = targets[0];
    } else {
      filePaths = targets;
    }

    const res = scanForensics({
      directory,
      filePaths,
      recursive: Boolean(values.recursive),
      extensions: collectCsvList(values.ext),
      focusFile: values.focus,
      presets: collectCsvList(values.preset),
      customPresetPath: values["custom-preset"],
      bannedPhrases: collectCsvList(values.banned),
      bannedPhrasesFile: values["banned-file"],
      ignoreTerms: collectCsvList(values.ignore),
      configPath: values.config,
      noProjectConfig: Boolean(values["no-config"]),
    });

    if (asJson) {
      process.stdout.write(`${JSON.stringify(toForensicsJsonPayload(res), null, 2)}\n`);
    } else {
      process.stdout.write(`${res.reportText}\n`);
    }
    return;
  }

  throw new Error(`未知子命令: ${cmd}（运行 --help 查看用法）`);
}
