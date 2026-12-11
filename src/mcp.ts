import readline from "node:readline";
import pkg from "../package.json" with { type: "json" };
import {
  scanFile,
  scanForensics,
  scanText,
  toForensicsJsonPayload,
  toScanJsonPayload,
} from "./index.ts";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

const MCP_PROTOCOL_VERSION = "2025-06-18";

const SERVER_INSTRUCTIONS = [
  "ZH Anti-Slop MCP server (read-only audit engine).",
  "Stage isolation: call `scan` and `forensics` only during post-draft audit, revision, or polishing — never during initial drafting.",
  "Use `scan` for single-document or inline stylometry (with optional genre presets, banned phrases, and ignoreTerms), and `forensics` for cross-document recurring-word detection.",
].join(" ");

function optStr(args: Record<string, unknown>, key: string): string | undefined {
  const val = args[key];
  if (val === undefined) return undefined;
  if (typeof val !== "string") {
    throw new Error(`参数 ${key} 必须是字符串`);
  }
  const trimmed = val.trim();
  return trimmed ? trimmed : undefined;
}

function optStrAllowEmpty(args: Record<string, unknown>, key: string): string | undefined {
  const val = args[key];
  if (val === undefined) return undefined;
  if (typeof val !== "string") {
    throw new Error(`参数 ${key} 必须是字符串`);
  }
  return val.trim();
}

function optBool(args: Record<string, unknown>, key: string): boolean | undefined {
  const val = args[key];
  if (val === undefined) return undefined;
  if (typeof val !== "boolean") {
    throw new Error(`参数 ${key} 必须是布尔值`);
  }
  return val;
}

function optStrArray(args: Record<string, unknown>, key: string): string[] | undefined {
  const val = args[key];
  if (val === undefined) return undefined;
  if (!Array.isArray(val)) {
    throw new Error(`参数 ${key} 必须是字符串数组`);
  }
  const items: string[] = [];
  for (const [idx, item] of val.entries()) {
    if (typeof item !== "string") {
      throw new Error(`参数 ${key}[${idx}] 必须是字符串`);
    }
    const trimmed = item.trim();
    if (trimmed) items.push(trimmed);
  }
  return items.length > 0 ? items : undefined;
}

const TOOLS = [
  {
    name: "scan",
    title: "ZH Anti-Slop Scan",
    description:
      "Run Chinese computational stylometry, word-family/punctuation/syntax density budgets, proximity-repeat alerts, and optional custom banned-phrase/preset patterns on a Chinese text snippet or Markdown/TXT file. Provide either `text` or `filePath`. Use ONLY during post-draft review/revision.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description:
            "Inline Chinese prose/markdown text to audit (required if `filePath` is omitted; provide either `text` or `filePath`).",
        },
        filePath: {
          type: "string",
          description:
            "Absolute path to a Chinese Markdown/TXT file to audit (required if `text` is omitted; provide either `text` or `filePath`).",
        },
        title: {
          type: "string",
          description: "Optional display title override for inline text.",
        },
        presets: {
          type: "array",
          items: { type: "string" },
          description: "Built-in genre/style preset(s): `fiction`, `nonfiction`.",
        },
        customPresetPath: {
          type: "string",
          description: "Optional absolute path to a custom JSON preset rule file.",
        },
        bannedPhrases: {
          type: "array",
          items: { type: "string" },
          description: "Optional extra banned literal phrases (or `/regex/` patterns).",
        },
        bannedPhrasesFile: {
          type: "string",
          description:
            "Optional absolute path to a newline-delimited banned-phrases file (pass \"\" to disable project config's bannedPhrasesFile).",
        },
        ignoreTerms: {
          type: "array",
          items: { type: "string" },
          description: "Proper nouns / character names / terms masked from repeat alerts.",
        },
        disabledChecks: {
          type: "array",
          items: { type: "string" },
          description: "Check ids to turn off for this call (merges with project config's disabledChecks).",
        },
        configPath: {
          type: "string",
          description: "Optional explicit path to a `.zh-anti-slop.json` project config.",
        },
        noProjectConfig: {
          type: "boolean",
          description:
            "Skip auto-discovering `.zh-anti-slop.json` (inline `text` without `filePath` or `configPath` skips server cwd discovery by default).",
        },
        format: {
          type: "string",
          enum: ["report", "json"],
          description:
            "Output format: `report` (human-readable text, default) or `json` (structured JSON payload).",
        },
      },
    },
  },
  {
    name: "forensics",
    title: "Cross-Document Repeat Detection",
    description:
      "Analyze multiple Chinese documents across a rolling window to detect cross-document recurring words and optional focused document line hits. Provide either `directory` or `filePaths`. Use ONLY during post-draft review/revision.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        directory: {
          type: "string",
          description:
            "Absolute path to directory containing Chinese Markdown/TXT files (required if `filePaths` is omitted; provide either `directory` or `filePaths`).",
        },
        filePaths: {
          type: "array",
          items: { type: "string" },
          description:
            "Explicit ordered list of absolute file paths (required if `directory` is omitted; provide either `directory` or `filePaths`).",
        },
        recursive: {
          type: "boolean",
          description: "Whether to recurse into subdirectories when scanning `directory`.",
        },
        extensions: {
          type: "array",
          items: { type: "string" },
          description: "File extensions filter (default `[\".md\", \".txt\"]`).",
        },
        focusFile: {
          type: "string",
          description: "Optional target file within the set to produce full per-line diagnostics.",
        },
        presets: {
          type: "array",
          items: { type: "string" },
          description: "Built-in preset IDs (`fiction`, `nonfiction`).",
        },
        customPresetPath: {
          type: "string",
          description: "Optional absolute path to a custom JSON preset rule file.",
        },
        bannedPhrases: {
          type: "array",
          items: { type: "string" },
          description: "Optional extra banned literal phrases (or `/regex/` patterns) for focused document scan.",
        },
        bannedPhrasesFile: {
          type: "string",
          description:
            "Optional absolute path to a newline-delimited banned-phrases file (pass \"\" to disable project config's bannedPhrasesFile).",
        },
        ignoreTerms: {
          type: "array",
          items: { type: "string" },
          description: "Proper nouns / character names masked from cross-document repeat detection.",
        },
        disabledChecks: {
          type: "array",
          items: { type: "string" },
          description: "Check ids to turn off for this call (merges with project config's disabledChecks).",
        },
        configPath: {
          type: "string",
          description: "Optional explicit path to a `.zh-anti-slop.json` project config.",
        },
        noProjectConfig: {
          type: "boolean",
          description: "Skip auto-discovering `.zh-anti-slop.json`.",
        },
        format: {
          type: "string",
          enum: ["report", "json"],
          description:
            "Output format: `report` (human-readable text, default) or `json` (structured JSON payload).",
        },
      },
    },
  },
];

function handleToolCall(name: string, args: Record<string, unknown>) {
  const format = optStr(args, "format") || "report";
  if (format !== "report" && format !== "json") {
    throw new Error(`非法 format "${format}"，允许值：report | json`);
  }

  if (name === "scan") {
    if (args.text !== undefined && typeof args.text !== "string") {
      throw new Error("参数 text 必须是字符串");
    }
    const text = typeof args.text === "string" ? args.text : undefined;
    const filePath = optStr(args, "filePath");
    if (!text && !filePath) {
      throw new Error("请提供 `text` 或 `filePath`");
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
      noProjectConfig: explicitNoCfg !== undefined ? explicitNoCfg : !filePath && !configPath,
    };

    const res = filePath ? scanFile(filePath, scanOpts) : scanText(text || "", scanOpts);
    if (format === "report") {
      return {
        content: [{ type: "text", text: res.reportText }],
      };
    }

    const structured = toScanJsonPayload(res);
    return {
      content: [{ type: "text", text: JSON.stringify(structured) }],
      structuredContent: structured,
    };
  }

  if (name === "forensics") {
    const filePaths = optStrArray(args, "filePaths");
    const directory = optStr(args, "directory");
    if (!filePaths && !directory) {
      throw new Error("请提供 `directory` 或 `filePaths`");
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
      noProjectConfig: optBool(args, "noProjectConfig"),
    });

    if (format === "report") {
      return {
        content: [{ type: "text", text: res.reportText }],
      };
    }

    const structured = toForensicsJsonPayload(res);
    return {
      content: [{ type: "text", text: JSON.stringify(structured) }],
      structuredContent: structured,
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

function sendMessage(msg: unknown): void {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function sendResult(id: string | number | null, result: unknown): void {
  sendMessage({ jsonrpc: "2.0", id, result });
}

function sendError(id: string | number | null, code: number, message: string): void {
  sendMessage({ jsonrpc: "2.0", id, error: { code, message } });
}

export function startMcpServer(): void {
  process.stdout.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EPIPE") {
      process.exit(0);
    }
  });

  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Number.POSITIVE_INFINITY,
  });

  rl.on("close", () => {
    process.exit(0);
  });

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req: JsonRpcRequest;
    try {
      req = JSON.parse(trimmed) as JsonRpcRequest;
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
          tools: {},
        },
        serverInfo: {
          name: "zh-anti-slop",
          version: pkg.version,
        },
        instructions: SERVER_INSTRUCTIONS,
      });
      return;
    }
    if (req.method === "tools/list") {
      sendResult(id, { tools: TOOLS });
      return;
    }
    if (req.method === "tools/call") {
      const toolName = String(req.params?.name || "");
      const toolArgs =
        req.params?.arguments && typeof req.params.arguments === "object"
          ? (req.params.arguments as Record<string, unknown>)
          : {};
      try {
        sendResult(id, handleToolCall(toolName, toolArgs));
      } catch (err) {
        sendResult(id, {
          isError: true,
          content: [{ type: "text", text: err instanceof Error ? err.message : String(err) }],
        });
      }
      return;
    }

    if (id !== null) {
      sendError(id, -32601, `Method not found: ${String(req.method || "")}`);
    }
  });
}
