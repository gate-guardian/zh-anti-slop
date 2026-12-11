#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import zlib from "node:zlib";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, "..");
const DEFAULT_OUT = path.join(ROOT_DIR, "data", "zh-freq.json");
const DEFAULT_WHEEL_URL =
  "https://files.pythonhosted.org/packages/24/61/62835c475d69872d30689f284497853fe33fe1d6dd18f57346d13305861d/wordfreq-3.1.1-py3-none-any.whl";
const WHEEL_DATA_ENTRY = "wordfreq/data/large_zh.msgpack.gz";

const HANZI_CHAR_RE = /\p{Script=Han}/u;
const HANZI_WORD_RE = /^\p{Script=Han}{2,4}$/u;
const ZH_WORD_SEGMENTER = new Intl.Segmenter("zh-CN", { granularity: "word" });

const MIN_KEEP_PROB = 1e-6;
const MAX_WORDS = 25000;

function decodeMsgpack(buf) {
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let offset = 0;

  function readStr(len) {
    const end = offset + len;
    if (end > buf.length) throw new Error("Msgpack string out of bounds");
    const str = buf.toString("utf8", offset, end);
    offset = end;
    return str;
  }

  function readArray(len) {
    const arr = new Array(len);
    for (let i = 0; i < len; i += 1) {
      arr[i] = readValue();
    }
    return arr;
  }

  function readMap(len) {
    const obj = {};
    for (let i = 0; i < len; i += 1) {
      const k = readValue();
      const v = readValue();
      obj[String(k)] = v;
    }
    return obj;
  }

  function readValue() {
    if (offset >= buf.length) throw new Error("Unexpected EOF in msgpack stream");
    const byte = buf[offset];
    offset += 1;

    if (byte <= 0x7f) return byte;
    if (byte >= 0xe0) return byte - 256;
    if ((byte & 0xf0) === 0x80) return readMap(byte & 0x0f);
    if ((byte & 0xf0) === 0x90) return readArray(byte & 0x0f);
    if ((byte & 0xe0) === 0xa0) return readStr(byte & 0x1f);

    switch (byte) {
      case 0xc0:
        return null;
      case 0xc2:
        return false;
      case 0xc3:
        return true;
      case 0xc4: {
        const len = view.getUint8(offset);
        offset += 1;
        const out = buf.subarray(offset, offset + len);
        offset += len;
        return out;
      }
      case 0xc5: {
        const len = view.getUint16(offset);
        offset += 2;
        const out = buf.subarray(offset, offset + len);
        offset += len;
        return out;
      }
      case 0xc6: {
        const len = view.getUint32(offset);
        offset += 4;
        const out = buf.subarray(offset, offset + len);
        offset += len;
        return out;
      }
      case 0xca: {
        const v = view.getFloat32(offset);
        offset += 4;
        return v;
      }
      case 0xcb: {
        const v = view.getFloat64(offset);
        offset += 8;
        return v;
      }
      case 0xcc: {
        const v = view.getUint8(offset);
        offset += 1;
        return v;
      }
      case 0xcd: {
        const v = view.getUint16(offset);
        offset += 2;
        return v;
      }
      case 0xce: {
        const v = view.getUint32(offset);
        offset += 4;
        return v;
      }
      case 0xcf: {
        const v = Number(view.getBigUint64(offset));
        offset += 8;
        return v;
      }
      case 0xd0: {
        const v = view.getInt8(offset);
        offset += 1;
        return v;
      }
      case 0xd1: {
        const v = view.getInt16(offset);
        offset += 2;
        return v;
      }
      case 0xd2: {
        const v = view.getInt32(offset);
        offset += 4;
        return v;
      }
      case 0xd3: {
        const v = Number(view.getBigInt64(offset));
        offset += 8;
        return v;
      }
      case 0xd9: {
        const len = view.getUint8(offset);
        offset += 1;
        return readStr(len);
      }
      case 0xda: {
        const len = view.getUint16(offset);
        offset += 2;
        return readStr(len);
      }
      case 0xdb: {
        const len = view.getUint32(offset);
        offset += 4;
        return readStr(len);
      }
      case 0xdc: {
        const len = view.getUint16(offset);
        offset += 2;
        return readArray(len);
      }
      case 0xdd: {
        const len = view.getUint32(offset);
        offset += 4;
        return readArray(len);
      }
      case 0xde: {
        const len = view.getUint16(offset);
        offset += 2;
        return readMap(len);
      }
      case 0xdf: {
        const len = view.getUint32(offset);
        offset += 4;
        return readMap(len);
      }
      default:
        throw new Error(`Unsupported msgpack prefix byte: 0x${byte.toString(16)}`);
    }
  }

  return readValue();
}

function loadCompressedMsgpack(inputPath, wheelUrl) {
  if (inputPath) {
    const abs = path.resolve(inputPath);
    if (!fs.existsSync(abs)) {
      throw new Error(`找不到输入文件: ${abs}`);
    }
    return fs.readFileSync(abs);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "zh-freq-wheel-"));
  const whlPath = path.join(tmpDir, "wordfreq.whl");
  try {
    process.stdout.write(`正在下载 wordfreq wheel: ${wheelUrl}\n`);
    execFileSync("curl", ["-fsSL", "--max-time", "60", "-o", whlPath, wheelUrl], {
      stdio: "inherit",
    });
    return execFileSync("unzip", ["-p", whlPath, WHEEL_DATA_ENTRY], {
      maxBuffer: 64 * 1024 * 1024,
    });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main() {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    strict: true,
    options: {
      input: { type: "string" },
      out: { type: "string" },
      url: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });

  if (values.help) {
    process.stdout.write(
      [
        "用法: node scripts/build-freq-table.mjs [options]",
        "  --input <file>  本地 large_zh.msgpack.gz 路径（可选，不传则自动下载 wordfreq 3.1.1 wheel）",
        "  --out <file>    输出 JSON 路径（默认 data/zh-freq.json）",
        "  --url <url>     自定义 wheel 下载地址",
        "",
      ].join("\n"),
    );
    return;
  }

  const gzBuf = loadCompressedMsgpack(values.input, values.url || DEFAULT_WHEEL_URL);
  const rawBuf = zlib.gunzipSync(gzBuf);
  const decoded = decodeMsgpack(rawBuf);

  if (!Array.isArray(decoded) || decoded.length < 2) {
    throw new Error("无效的 cBpack 数据结构");
  }
  const header = decoded[0];
  if (!header || typeof header !== "object" || header.format !== "cB" || header.version !== 1) {
    throw new Error(`不支持的 cBpack 头信息: ${JSON.stringify(header)}`);
  }

  const bins = decoded.slice(1);
  const rawProbs = new Map();
  const alignedMap = new Map();

  for (let cb = 0; cb < bins.length; cb += 1) {
    const bucket = bins[cb];
    if (!Array.isArray(bucket) || bucket.length === 0) continue;
    const prob = 10 ** (-cb / 100);
    for (const word of bucket) {
      if (typeof word !== "string" || !HANZI_CHAR_RE.test(word)) continue;
      if (!rawProbs.has(word)) rawProbs.set(word, prob);
      for (const seg of ZH_WORD_SEGMENTER.segment(word)) {
        if (!seg.isWordLike) continue;
        if (!HANZI_WORD_RE.test(seg.segment)) continue;
        alignedMap.set(seg.segment, (alignedMap.get(seg.segment) || 0) + prob);
      }
    }
  }

  const deProb = rawProbs.get("的");
  const weProb = rawProbs.get("我们");
  if (!deProb || deProb < 0.01 || deProb > 0.1) {
    throw new Error(`Sanity check 失败: 「的」原始概率异常 (${deProb})`);
  }
  if (!weProb || weProb < 0.0005 || weProb > 0.02) {
    throw new Error(`Sanity check 失败: 「我们」原始概率异常 (${weProb})`);
  }

  let normTotal = 0;
  for (const val of alignedMap.values()) {
    normTotal += val;
  }
  if (!(normTotal > 0)) {
    throw new Error("归一化总概率必须大于 0");
  }

  const entries = [];
  for (const [term, val] of alignedMap.entries()) {
    const pNorm = val / normTotal;
    if (pNorm >= MIN_KEEP_PROB) {
      entries.push({ term, pNorm });
    }
  }
  entries.sort((a, b) => b.pNorm - a.pNorm || a.term.localeCompare(b.term, "zh-CN"));

  const kept = entries.slice(0, MAX_WORDS);
  if (kept.length === 0) {
    throw new Error("未筛选出任何词频词条");
  }

  let minCb = Number.POSITIVE_INFINITY;
  let maxCb = 0;
  const cbBuckets = new Map();
  for (const item of kept) {
    const cb = Math.max(0, Math.round(-100 * Math.log10(item.pNorm)));
    if (cb < minCb) minCb = cb;
    if (cb > maxCb) maxCb = cb;
    let arr = cbBuckets.get(cb);
    if (!arr) {
      arr = [];
      cbBuckets.set(cb, arr);
    }
    arr.push(item.term);
  }

  const encodedBins = [];
  for (let cb = minCb; cb <= maxCb; cb += 1) {
    const words = cbBuckets.get(cb) || [];
    encodedBins.push(words.join(" "));
  }

  const floorProb = Number((10 ** (-(maxCb + 1) / 100)).toExponential(3));
  const payload = {
    source: "wordfreq 3.1.1 (large_zh)",
    license: "CC-BY-SA-4.0",
    attribution:
      "Robyn Speer (wordfreq), compiled from Exquisite Corpus (Wikipedia, OpenSubtitles, SUBTLEX-CH, Google Books, OSCAR, etc.)",
    node: process.versions.node,
    icu: process.versions.icu || "unknown",
    minCb,
    floorProb,
    wordCount: kept.length,
    bins: encodedBins,
  };

  const outPath = path.resolve(values.out || DEFAULT_OUT);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, `${JSON.stringify(payload)}\n`, "utf8");

  const sizeKb = (fs.statSync(outPath).size / 1024).toFixed(1);
  const lookup = (w) => {
    const found = kept.find((e) => e.term === w);
    return found ? found.pNorm.toExponential(3) : `<floor(${floorProb})`;
  };
  process.stdout.write(
    [
      `已生成 ${path.relative(ROOT_DIR, outPath)} (${sizeKb} KB)`,
      `词条数: ${kept.length} | minCb=${minCb}, maxCb=${maxCb}, floorProb=${floorProb}`,
      `原始校验: 的=${deProb.toExponential(3)}, 我们=${weProb.toExponential(3)}`,
      `归一化代表词: 我们=${lookup("我们")}, 知道=${lookup("知道")}, 掌心=${lookup("掌心")}, 青铜=${lookup("青铜")}`,
      "",
    ].join("\n"),
  );
}

main();
