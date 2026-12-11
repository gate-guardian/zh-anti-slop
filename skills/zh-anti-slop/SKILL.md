---
name: zh-anti-slop
description: >-
  Post-draft Chinese prose and fiction anti-AI-slop audit and local
  rewrite skill (strictly for post-draft review, diagnostics, and revision —
  never load during initial drafting to prevent banned-term priming). Runs a
  three-pass editorial review (Structure -> Rhythm -> Lexical) backed by the
  zh-anti-slop stylometry scanner and cross-document repeat detection.
---

# 中文写作去 AI 味审校与精修

本 Skill 只用于完稿后的定量扫描与局部改稿。初稿阶段只看常驻规则 `rules/AGENTS.md` 或起草 Skill `zh-style-guide`；动笔前不要加载本 Skill 或审校参考词表，免得受禁用词暗示而分心。想在隔离上下文中查错时，交给只读子代理 `zh-slop-reviewer`。

去 AI 味的前提是保住原本的叙事密度和信息量。改稿换用贴切动词与实在物件，把感官细节补足，同时拉开句子长短，别把文章砍成零碎的电报体。MCP 和 CLI 负责输出统计报告，包括句长统计、密度预算、近距与跨篇重复词和自定义禁用词；依赖语境的套话、翻译腔与题材错位，由本 Skill 对照参考文档判断。

## 工具调用

1. **单篇或片段扫描**：调用 `zh-anti-slop` MCP 的 `scan` 工具，传入 `filePath` 或内联 `text`。小说审校务必传入 `presets: ["fiction"]`（开启对话分域与小说预算），散文和技术文务必传入 `presets: ["nonfiction"]`；不传预设仅执行通用基线检查且不拆对话。按需附带 `bannedPhrases` 或 `ignoreTerms`；项目配置 `.zh-anti-slop.json` 支持 `disabledChecks` 按检查 id 关闭整项检查（如 `jargon-science`、`hrule-streak`）。正文中的属性面板或诗词块可用 `<!-- zh-anti-slop:ignore-start -->` 与 `<!-- zh-anti-slop:ignore-end -->` 围栏跳过；`fiction` 预设默认把 `<details>`、`<thinking>`、`<status>`、`<ooc>` 一类行首标记块整段跳到空行为止。
2. **多篇文稿跨文档扫描**：调用 `forensics` 工具，传入 `directory` 或有序 `filePaths`。文档达到 3 篇时自动开启滚动窗口，统计跨章重复词与预算聚集；需要定位行号时再传 `focusFile`。
3. **无 MCP 环境下的 CLI 备选**（路径按实际插件或仓库目录替换）：
   ```bash
   node ~/.gemini/config/plugins/zh-anti-slop/dist/cli.mjs scan <file> [--preset fiction|nonfiction] [--ignore <人名1,人名2>]
   node ~/.gemini/config/plugins/zh-anti-slop/dist/cli.mjs forensics <dir> [--focus <file>] [--preset ...]
   ```

## 三步改稿流程

改稿必须守住四条红线：
- 信息零丢失：不能为了精简删掉原文的有效条件、场景分支或感官细节。
- 严格禁止生造压缩词：不管是原文里本来就有的，还是改稿时新写出来的，都不允许出现平时没人说的抽字缩写与硬拼书面词（如 `硬禁词`、`避规`、`动作收手`、`事实实数`、`放开句幅`、`即收段`、`便收笔`）；宁可多写两三个字保留完整白话，也不用怪词缩短或替换。
- 只改真 AI 腔与真语病：扫描 `CLEAN` 且语感通顺时直接说明无需改动，不凑条数；保留正常的中文流水句、实事列举与普通否定表达，以及作者语气里的粗粝、幽默与犹豫，不为求工整抹平个性。
- 文件结构原样保留：默认只改散文正文，代码块、行内代码、命令、路径、URL、链接目标、front matter 与数据表不动；保留标题文字、层级与数量，不破坏自动锚点，列表项的独立含义与顺序也保持原样。

审校按 **结构 → 节奏 → 用词** 三步推进。只改确有毛病的句子：先列明问题和行号（报告按偏离程度区分 `显著` 与 `轻度` 两级，优先改写显著项），再给出 `原文 → 建议改法` 局部示范，不要整段推倒重写。

1. **第一步｜结构与真实度**
   先抓出情绪贴标签、人物当众科普前情、硬凑整数年数、死物乱加灵性和空洞气氛预告。如果稿件属于非虚构或技术文档（`nonfiction`），对照 [nonfiction.md](./references/nonfiction.md) 或 [technical.md](./references/technical.md) 删去开头寒暄、过程播报、结尾套话与职场黑话，让每一段都落在事实和因果上。改稿后复查有没有因为听从意见而写出反向否定自证句（比如 `非但没 X 反而 Y`）。
2. **第二步｜节奏与段落长度**
   对照 `scan` 报告处理触发告警的连续长段（`long-paragraph-streak`）与篇末套话及拔高总结（`ending-elevation`），并在人工通读时留意大段句长过于齐平、连续 4 句以上的短单句连排、连续同首字起段、过长单句或长段，以及单段里密集堆砌多种套路的情况。同时看看段落有没有落进「总起、解释、举例、过渡」的单一模板，删掉强接的段尾过渡句；保留流畅的中文逗号流水句，不要把句子硬拆成口号短句。
3. **第三步｜用词和句式检查**
   结合上下文和对应体裁文档排查语境陈词与文体错位。先清句式与标点毛病：习惯性空洞三联并列（如 `高效、稳定、安全`，不动真实并列条件）、欧式被动（`被…所…`）、弱动词名词化（仅在 `fiction` 启用，如 `进行观察 / 做出决定`）、感叹号或省略号过多，以及装饰性 Emoji 列表和装饰性 `「」`。再清理伪具体数字、模棱两可的表述、拿腔拿调的比喻和成串四字格。同时逐段排查把常用短语抽字硬拼出来的生造压缩词（如 `硬禁词`、`避规`、`读感`），重点看小标题、表格表头和列表前缀。判断时直接问一句「口头跟人说话时会不会顺口说出这个词」：平时会拆开说的就还原成完整白话，行业公认术语和小说专有设定词原样保留。非虚构稿件同步排查 `nonfiction-filler-cliche` 标出的公关官腔与篇末模板收尾；译制腔句式和 `铁律 / 基石 / 蓝图 / 解锁` 等英文借译词，借助 [common-de-translation.md](./references/common-de-translation.md) 做中英回译核对。此外也要留意微表情词族过密、为了躲避重复硬造的换称（比如 `那装置 / 柱体`），以及报告中近距重复词与跨文档重复列出的高频词和固定短语；命中自定义禁用词时必须改掉。改写时保住现代白话的松弛语流，不要把逗号顺开的口语短语硬压成顿号名词串或半文言提纲腔。

## 按场景读取对应参考文档

审校时只读跟当下题材匹配的那一份文档：

| 使用场景 | 推荐 `presets` | 审校参考文档 | 审校侧重点 |
| :--- | :--- | :--- | :--- |
| 小说精修 | `fiction` | [fiction.md](./references/fiction.md) | 小说常见问题、微动作与说话标签、对白书面腔、比喻节制 |
| 日轻和西幻故事 | `fiction` | [jrpg.md](./references/jrpg.md) | 异界台词串味、公文腔、战技喊招与面板播报 |
| 散文和公众号专栏 | `nonfiction` | [nonfiction.md](./references/nonfiction.md) | 时代套话开篇与职场黑话 |
| 技术文档、工程回复、评审与注释 | `nonfiction` | [technical.md](./references/technical.md) | 开头结尾精简与黑话替换 |
| 译制腔复核 | 任意文体 | [common-de-translation.md](./references/common-de-translation.md) | 中文语序调整与借译词替换 |

## 定稿复核

改动全部落定以后，再核查最后几件事：

1. 把改过的句子放回上下文通读一遍，逐个核对改写后比原文变短的新增词，确认没有写出平时没人说的生造压缩词，没有丢掉原本的感官画面和口语松弛，也没有破坏动宾搭配；同时核对 `可能`、`据称`、`仅`、`正在`、`计划` 一类限定词的含义没有被改写强化；拿不准有没有比原文更好时，立刻退回原文。
2. 把文中的人名和项目名遮住，看剩下这段话是不是换个产品或人物一样成立；如果成立，说明细节太虚，补回专属动作与真实操作。
3. 清掉没出处的 `研究表明`、`效率提升 X%` 和把臆想当亲历写的例子；没实测的数字改写为范围估计，假设情景明确写清 `假设`。
4. 审校只改目标文本本身，成稿里不留 `按照规范修改` 或 `去除了 AI 腔` 等说明文字；回复收尾不加 `希望对你有帮助`、`随时问我` 一类客套话，不自述 `作为AI`、`本回答` 一类身份说明，不汇报读过什么或分了几步，不用 `让我们一起`、`你需要知道的` 一类解说腔引导对方。
