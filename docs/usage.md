# 用法细节

本文收录 README 未展开的参考级内容：命令行选项、检查项分类、预设说明、项目配置、跨文档统计方法与 MCP 参数。阈值依据与语料实测见 [calibration.md](./calibration.md)。

## CLI 命令

| 命令 | 作用 |
| :--- | :--- |
| `scan <file>` | 扫描单个中文 Markdown/TXT 文件，自动对齐 YAML frontmatter 后的物理行号 |
| `scan --stdin` | 从标准输入读取文本，配合 `--title` 指定显示标题 |
| `forensics <dir|files...>` | 跨文档高频重复词与预算聚集统计；传入单个目录时可用 `--recursive` 遍历子目录，也可直接跟多个文件路径 |
| `presets [--json]` | 列出内置预设 |

## CLI 选项

| 选项 | 说明 |
| :--- | :--- |
| `--preset <ids>` | 启用内置预设，逗号分隔或重复传入（`fiction` / `nonfiction`），可叠加 |
| `--custom-preset <file>` | 自定义 JSON 预设文件路径 |
| `--banned <words>` | 追加禁用词（字面量或 `/regex/`），逗号分隔或重复传入，命中一次即报错 |
| `--banned-file <file>` | 禁用词列表文件，每行一词，支持 `#` 注释；传空串 `""` 停用项目级禁用词文件 |
| `--ignore <terms>` | 屏蔽的专名与人名，逗号分隔或重复传入；仅对 2 字及以上中文专名生效，作用于近距与跨文档统计 |
| `--config <file>` | 显式指定项目配置文件路径 |
| `--no-config` | 跳过自动查找 `.zh-anti-slop.json` |
| `--focus <file>` | `forensics` 聚焦文档，输出该篇完整报告与行号 |
| `--recursive` | `forensics` 递归遍历目录 |
| `--ext <exts>` | `forensics` 扩展名过滤，默认 `.md,.txt` |
| `--title <text>` | `--stdin` 模式下的显示标题 |
| `--json` | 输出结构化 JSON |

JSON 输出附带 `runtime`（Node 与 ICU 版本），标明当前分词环境。数值告警按偏离程度分 `轻度` 与 `显著` 两级；未触发阈值时输出 `CLEAN`，正常区间内不需要为压数值改稿。

## 检查项分类

每条告警给出检查 id 与行号；项目配置或参数里的 `disabledChecks` 按 id 关闭整项检查（如 `jargon-science`、`hrule-streak`）。

- 密度预算 `densityBudgets`：词族、句法骨架与标点（感叹号、省略号、破折号、分号、装饰性 Emoji 列表、键盘打不出的箭头、加粗列表前缀等）按叙述/对话分域或全文统计，每项带 `maxPer1k` 每千字上限与 `minCount` 起报数。
- 硬模式 `hardPatterns`：单条命中即报的固定句式与词面。`base` 收 `hedge-stack`、`dang-shi-clause`、`topic-shell`、`opener-announcer`、`long-attributive`；`fiction` 收 `de-hen-shell`、`uncontrolled-verb`、`mengdi-jerk`、`quantified-parallel`、`guan-simile`、`hear-self`、`muffled-sound`、`fiction-verb-tic`、`huayin-tag`、`model-default-name`、`dao-tag-fancy`；`nonfiction` 收 `personified-vehicle`、`vague-attribution`、`patronizing-analogy`、`acknowledge-dismiss`、`comma-tail`、`false-range`、`analyst-voice`、`dramatic-reveal`、`extreme-judgment`、`pseudo-academic`、`position-pinning`、`borrowed-metaphor`。`--banned` 与项目级禁用词同走这条通道。
- 节奏与段落：`long-paragraph-streak`（连续长段）、`hrule-streak`（成排分隔线）、`isomorphic-triple` / `isomorphic-pair`（同构三连与同构句对）、`heading-density`（小标题密度）、`wh-heading`（疑问式小标题）、`fragment-run`（碎段连排）、`duplicate-block`（≥15 字行文逐字重复）。
- 篇末检查 `ending-elevation`：末尾数行的拔高总结与套话收尾，词面按预设分。
- 近距复读 `proximity-repeat`：240 字窗口内同一观察词命中 3 次即报，观察词表按预设分。
- 跨文档统计：见末节。

下列已移除检查不再输出：`MATTR-100` 与字级 4-gram 重复率（无区分度且无行号定位）；全文「的/地」密度 `high-de-density` / `high-di-density`（误报偏高且诱发过度删改）；句长节奏类 `uniform-sentence-streak` / `sentence-opener-streak` / `sentence-ending-streak` / `same-start-streak` / `staccato-streak` / `low-burstiness` / `local-burstiness` 与概览 `sentenceLenCV`（无行号定位或易诱发机械拆句）；`overlong-sentence` / `long-paragraph`（误报偏高或零召回，仅保留 `long-paragraph-streak`）；`paragraph-cluster`（易诱发整段重写）；`dunhao-run` / `synonym-rotation` / `opener-connector`（人机分布重叠或代理失效）。逐项实测与移除理由见 [calibration.md](./calibration.md)。

## 预设说明

可选预设为 `fiction` 与 `nonfiction`，两者都在 `base` 基线上叠加，也可逗号分隔同时启用；不传预设只执行 `base` 基线检查且不拆对话。

| 预设 | 内容 |
| :--- | :--- |
| `base` | 9 项通用预算、5 条通用硬模式、连续长段（240 字连 4 段）、基础近距观察词表、`duplicate-block` |
| `fiction` | 对话分域（叙述与对话分开统计）、篇末拔高（末尾 2 行）、13 项小说预算、11 条小说硬模式、小说近距词表与跨篇停用词；连续长段收紧为 180 字连 3 段，默认把 `<details>`、`<thinking>`、`<status>`、`<ooc>` 一类行首标记块整段跳到空行为止 |
| `nonfiction` | 10 项预算（工程黑话、空泛套话、Emoji 列表、借译词、结论提示冒号、装饰箭头等）、12 条非虚构硬模式、近距泛化词表（`严禁 / 极简 / 精准 / 全面`）、篇末套话（末尾 2 行）、`wh-heading`、`fragment-run`、`hrule-streak`；连续长段放宽为 280 字连 5 段 |

正文里需要跳过的属性面板或诗词块，用围栏包住：

```text
<!-- zh-anti-slop:ignore-start -->
……
<!-- zh-anti-slop:ignore-end -->
```

自定义预设写法见 [examples/custom-preset.json](../examples/custom-preset.json)：`disabledBudgets` 按 id 关闭预算、`densityBudgets` 按同 id 局部覆盖阈值、`hardPatterns` 新增词面（`severity` 可选 `suggestion` / `warning`，`minCount` 控制起报数）、`parsing.skipBlockStartPatterns` 追加忽略块行首正则、`rhythm` 覆盖标量门槛。

## 项目配置 `.zh-anti-slop.json`

扫描时从目标文件所在目录向上自动查找 `.zh-anti-slop.json`（`--stdin` 模式从当前工作目录查找）；`--config` 显式指定，`--no-config` 整体跳过。示例：

```json
{
  "presets": ["fiction"],
  "bannedPhrases": ["空气仿佛凝固"],
  "ignoreTerms": ["主角名"],
  "disabledChecks": ["jargon-science"]
}
```

| 字段 | 说明 |
| :--- | :--- |
| `presets` | 默认启用的预设 id 数组；命令行传入 `--preset` 时以命令行为准 |
| `customPresetPath` | 自定义预设文件路径；同上以命令行为准 |
| `bannedPhrases` | 项目级禁用词数组（字面量或 `/regex/`），与 `--banned` 合并 |
| `bannedPhrasesFile` | 禁用词文件路径，按配置文件所在目录解析；`--banned-file ""` 可停用 |
| `ignoreTerms` | 屏蔽专名数组，与 `--ignore` 合并 |
| `disabledChecks` | 关闭的检查 id 数组，与命令行传入合并 |

## `forensics` 统计方法

文档按 `filePaths` 顺序或目录内文件名排序进入窗口：默认取末尾至多 `window`（10）篇；传 `--focus` 时窗口改为聚焦篇及其之前至多 10 篇。窗口内文档数达到 `minDocs`（默认 3）才输出跨篇统计，否则只报篇数不足。

- 高频词：对照参考词频表 [data/zh-freq.json](../data/zh-freq.json) 计算对数似然比 $G^2$、Log Ratio 与离散度 $DP$，过滤内置功能词停用表并要求最小总频次（默认 6），`fiction` 预设叠加小说停用词。
- 固定短语：按搭配强度 $G^2$ 筛出 2 至 3 词高频组合，同样设最小频次门槛。
- 预算聚集：挑出单篇未超标、多篇反复命中的密度预算项。

`--focus` 输出聚焦篇的完整行号报告；`--ignore` 与 `ignoreTerms` 同时作用于近距与跨文档统计。

## MCP 工具参数

MCP 服务以 stdio 运行（`mcp_config.json` 挂载 `${PLUGIN_ROOT}/dist/mcp.mjs`，协议版本 `2025-06-18`），两个工具均为只读。

`scan` 的输入参数：`text`（内联文本）与 `filePath`（绝对路径）二选一，`title` 可选。

`forensics` 的输入参数：`directory`（目录绝对路径）与 `filePaths`（有序绝对路径数组）二选一；另有 `recursive`（是否递归子目录）、`extensions`（扩展名数组，默认 `[".md", ".txt"]`）、`focusFile`（聚焦文档）。

两工具共享的选项参数：

| 参数 | 说明 |
| :--- | :--- |
| `presets` | 预设 id 数组（`fiction` / `nonfiction`） |
| `customPresetPath` | 自定义预设 JSON 绝对路径 |
| `bannedPhrases` | 追加禁用词（字面量或 `/regex/`） |
| `bannedPhrasesFile` | 禁用词文件绝对路径，传 `""` 停用项目级禁用词文件 |
| `ignoreTerms` | 屏蔽专名数组 |
| `disabledChecks` | 本次关闭的检查 id，与项目配置合并 |
| `configPath` | 显式指定 `.zh-anti-slop.json` 路径 |
| `noProjectConfig` | 跳过自动查找项目配置；仅传 `text` 时本就跳过服务进程目录 |
| `format` | 输出格式：`report`（默认，文本报告）或 `json`（结构化结果） |
