# zh-anti-slop 仓库协作规范

本仓库提供中文文体检测引擎、命令行工具、MCP 服务以及配合使用的写作与审校 Skill。所有改动不得引入外部运行时依赖，代码、命令、标识符和日志保持原样。

## 目录结构

- `src/`：TypeScript 源码，包括文档解析、指标统计、跨篇分析、报告格式化与 CLI/MCP 入口。
- `data/`：基础配置 `base.json`、文体配置 `presets/fiction.json` 与 `presets/nonfiction.json`，以及参考词频表 `zh-freq.json` 与协议说明 `NOTICE.md`。
- `docs/`：用法细节 `usage.md` 与阈值校准记录 `calibration.md`。
- `rules/AGENTS.md`：插件安装后对用户会话生效的纯正向中文写作规则（无 frontmatter）。
- `skills/`：`zh-style-guide`（写前按文体查阅的正向写作指南）和 `zh-anti-slop`（写后量化扫描与人工审校指南）。
- `agents/zh-slop-reviewer.md`：只读审校子代理配置。
- `scripts/`：esbuild 打包脚本、词频构建脚本 `build-freq-table.mjs`、离线校准脚本 `calibrate.mjs` 与插件安装脚本。
- `examples/`：自定义预设示例（演示 `disabledBudgets`、阈值覆盖与 `skipBlockStartPatterns`）。
- `assets/`：插件图标等静态资源。
- `plugin.json` 与 `mcp_config.json`：插件清单与 MCP 挂载配置，`plugin.json` 的 `version` 须与 `package.json` 保持一致（dogfood 测试强制校验）。
- `dist/` 与 `test/`：预打包的单文件 ESM 产物与自动化测试。

## 开发与校验命令

修改源码或配置后，在 Nix 开发环境中先重新打包，再执行类型检查、产物一致性校验与测试，并将重新生成的 `dist/` 产物一同暂存。

```bash
nix develop --command pnpm run build
nix develop --command pnpm run check
nix flake check
node scripts/install.mjs doctor --target ~/.gemini/config/plugins/zh-anti-slop
```

修改任何说明文档、规则或 Skill 后，运行工具对改动文件自检，确保格式规范且自身不触发告警：

```bash
node dist/cli.mjs scan <file> --preset nonfiction --no-config
```

## 仓库语言规范

编写本仓库的中文文档与提示词时，用平实准确的现代中文说明功能，遵循以下要求：

1. 去掉医学、军事或营销暗喻，改写为平时常用的技术表述。例如用 `局部改写`、`扫描报告`、`常见问题`、`重复词检测`、`连续长段`、`受禁用词暗示`、`干脆收尾`、`人物说话区分度`、`句长和段落节奏`、`常驻写作规则`、`定稿复核`、`无需额外依赖`，替代生造比喻。
2. 标题采用平实短语，不刻意凑四字对称。正文按实际需要决定列举数量，避免每处都凑三项并列，也不要把四五个分句塞进超过 70 字的超长句里。
3. 减少排版装饰。小节间不用成排 `---` 分隔，文档开头不连叠 `>` 引用块；短列表不强加粗体小标题，普通名词不加装饰引号。
4. 避免在同一段里反复堆砌 `直接`、`具体`、`自然`、`精准`、`严禁`、`极简`、`全面` 等泛化词；单次自然出现不必强行换词，严禁为了省字、凑短标签或躲避重复把常用短语抽字硬拼成平时没人说的压缩词。
5. 保持写审阶段分离：`rules/AGENTS.md` 与 `skills/zh-style-guide/` 下全部文件不放反面示例或禁用词列表；正常中文里的“不/别”说明语句照常使用，不必为了凑“纯正向”强行改写。`skills/zh-anti-slop/` 中的禁用词条和反例统一收入反引号或表格。
