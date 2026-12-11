# ZH Anti-Slop

中文写作与小说文体分析工具集、命令行工具及 Antigravity 插件。

这套工具按写审分离设计：起草阶段只接触正向写法，常驻规则与起草指南不收禁用词表和反面例句，避免动笔前受禁用词暗示；完稿后再用扫描工具和审校指南做量化检查与局部改写，改稿时保住原有的叙事分量与信息量。

## 工作原理

- 起草期：常驻规则 [rules/AGENTS.md](rules/AGENTS.md) 与起草 Skill `zh-style-guide` 只写正向做法。
- 完稿后：审校 Skill `zh-anti-slop` 调用 CLI 或 MCP 输出统计报告与行号，对照参考文档做局部改写。也可交给只读子代理 `zh-slop-reviewer` 在隔离上下文里出报告。

工具只输出测量数据与行号，辅助文体审校，不用于判定作者身份，也不充当 AI 鉴定器。套话、翻译腔、行业黑话和题材错位需要结合上下文判断，交给审校环节处理。

## 快速上手

运行环境需要 Node.js 22.18 及以上。中文分词使用运行时内置的 `Intl.Segmenter("zh-CN")`，安装后无需外部依赖。

```bash
git clone <this-repo-url>
cd zh-anti-slop
node scripts/install.mjs install   # 安装插件文件并运行 doctor 自检

# 直接扫描一份文稿（Markdown/TXT，自动对齐 frontmatter 后的物理行号）
node dist/cli.mjs scan ./article.md --preset nonfiction
node dist/cli.mjs scan ./chapter-01.md --preset fiction --ignore "主角名,地名"
```

## 安装方式

### 安装脚本（推荐）

脚本会筛选必需文件，并执行 `doctor` 验证 CLI 与 MCP 握手：

```bash
node scripts/install.mjs install                          # 默认 ~/.gemini/config/plugins/zh-anti-slop
node scripts/install.mjs install --project /path/to/repo  # 项目级：.agents/plugins/zh-anti-slop
node scripts/install.mjs install --link                   # 软链源码目录，适合本地开发
```

常用维护命令：

```bash
node scripts/install.mjs doctor     # 校验插件文件、CLI 与 MCP Stdio 握手
node scripts/install.mjs uninstall  # 卸载插件（支持 --project / --target）
```

### 手动克隆到插件目录

macOS / Linux：

```bash
git clone <this-repo-url> ~/.gemini/config/plugins/zh-anti-slop
```

Windows PowerShell：

```powershell
git clone <this-repo-url> "$env:USERPROFILE\.gemini\config\plugins\zh-anti-slop"
```

### `agy` 官方 CLI

```bash
agy plugin install /path/to/zh-anti-slop
agy plugin enable zh-anti-slop
```

### 在其他环境复用

如果要在其他支持 `SKILL.md` 的 Agent 里只复用提示词部分，可以手动复制 `skills/zh-style-guide/` 到对应工具的 `skills/` 目录。纯审校文档需配合本地 CLI 运行扫描。网页端对话（ChatGPT、Claude.ai、Gemini 等）可以把 [rules/AGENTS.md](rules/AGENTS.md)（纯正向中文回复规则）贴入对话开头，写完再通过本地 CLI 检查。

## 功能概览

- `scan`：单篇文体统计与行号级告警，覆盖词族、句法与标点的密度预算及固定套路硬模式，数值告警按偏离程度分 `轻度` 与 `显著` 两级，`--banned` 追加自定义禁用词。
- `forensics`：不少于 3 篇文档的跨篇统计，挑出多篇反复出现的高频词、固定短语与预算聚集，`--focus` 输出聚焦篇行号。
- 预设与配置：`base` 为通用基线，`fiction` 开启对话分域与小说预算，`nonfiction` 增加工程黑话、空泛套话与排版检查。支持 `.zh-anti-slop.json` 项目配置、自定义预设与忽略围栏。
- 已移除指标：`MATTR-100`、4-gram 重复率、全文「的/地」密度、句长 CV 类统计与单段聚集等低区分度或易诱发过度改写的检查已移除，名单与实测见 [docs/calibration.md](docs/calibration.md)。
- 插件组件：常驻规则 `rules/AGENTS.md`、起草 Skill `zh-style-guide`（小说、散文专栏、技术三篇参考文档）、审校 Skill `zh-anti-slop`（含日轻西幻与去欧化参考文档）、只读子代理 `zh-slop-reviewer`、MCP 服务 `audit`。

各检查项、预设细节、配置字段与统计方法见 [docs/usage.md](docs/usage.md)。

## CLI 用法

```bash
# 查看可用内置预设
node dist/cli.mjs presets

# 扫描单篇小说（fiction 预设，支持 .md / .txt）
node dist/cli.mjs scan ./chapter-01.md --preset fiction --ignore "主角名,地名"

# 扫描公众号或技术文章（nonfiction 预设）
node dist/cli.mjs scan ./article.md --preset nonfiction

# 从标准输入读取片段测试
echo "温热的风吹过掌心，温润的茶杯在温暖的指尖发烫，温软的光落进眼里。" | node dist/cli.mjs scan --stdin --preset fiction --title "片段测试"

# 跨文档扫描（聚焦输出目标文件行号与跨章预算聚集）
node dist/cli.mjs forensics ./drafts --focus ./drafts/05.md --preset fiction --ignore "主角名"

# 输出纯 JSON（附带 Node 与 ICU 版本信息）
node dist/cli.mjs scan ./article.md --preset nonfiction --json
```

## MCP 工具

`audit` 服务以 stdio 运行（`mcp_config.json` 挂载 `dist/mcp.mjs`），提供两个只读工具：

| 工具 | 说明 |
| :--- | :--- |
| `scan` | 单文稿文体分析，入参 `text` 或 `filePath` |
| `forensics` | 跨文档高频重复词与预算聚集检测，入参 `directory` 或 `filePaths` |

两工具均支持预设、自定义禁用词、屏蔽专名、`disabledChecks` 与 `format`（`report` / `json`）。参数全表见 [docs/usage.md](docs/usage.md#mcp-工具参数)。

## 文档

| 文档 | 内容 |
| :--- | :--- |
| [docs/usage.md](docs/usage.md) | 命令行选项、检查项分类、预设与项目配置、统计方法与 MCP 参数 |
| [docs/calibration.md](docs/calibration.md) | 阈值校准记录与公开语料实测 |
| [skills/zh-style-guide/SKILL.md](skills/zh-style-guide/SKILL.md) | 起草技法，`references/` 下按文体分篇 |
| [skills/zh-anti-slop/SKILL.md](skills/zh-anti-slop/SKILL.md) | 审校流程，`references/` 下按文体分篇 |
| [agents/zh-slop-reviewer.md](agents/zh-slop-reviewer.md) | 只读审校子代理配置 |
| [examples/custom-preset.json](examples/custom-preset.json) | 自定义预设示例 |
| [data/NOTICE.md](data/NOTICE.md) | 词频表与参考来源署名 |
| [AGENTS.md](AGENTS.md) | 仓库协作规范 |

## 协议与数据署名

本仓库源码与规则配置采用 MIT 协议（见 [LICENSE](LICENSE)）。跨文档统计使用的内置参考词频表 [data/zh-freq.json](data/zh-freq.json) 衍生自 `rspeer/wordfreq`（`large_zh`，v3.1.1），单独遵循 **CC BY-SA 4.0** 协议，详细署名参见 [data/NOTICE.md](data/NOTICE.md)。

## 开发与测试

运行 CLI、MCP 与测试无需提前安装 `node_modules`：

```bash
pnpm test    # 或 node --test "test/**/*.test.ts"

# 使用自有语料做样本外分组切分评估，输出 dev 分位数与 held-out test 置信区间
node scripts/calibrate.mjs --human /path/to/human --ai /path/to/ai --split 0.5 --group-by dir --preset nonfiction
```

仓库另提供 Nix Flake 与 `pnpm` 开发配置（包含 `esbuild`、`typescript` 与 `@types/node`）：

```bash
nix run . -- presets   # 直接通过 Flake 运行 CLI；nix run .#mcp 运行 MCP
nix build              # 构建产物
nix flake check        # 构建并运行测试检查

nix develop            # 开发环境：改源码后先 build，再 check（类型、产物一致性、测试）
pnpm install
pnpm run build
pnpm run check
```
