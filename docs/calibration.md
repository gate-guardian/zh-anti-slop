# 中文语料阈值校准记录

本文记录 [scripts/calibrate.mjs](../scripts/calibrate.mjs) 采用 `dev/test` 切分在公开中文语料上的实测分布，以及 `base`、`fiction` 与 `nonfiction` 预设的阈值依据。

## 工具定位与使用边界

本工具用于行号级中文文体检查与局部改写，只标出明显的句法模板与局部重复，**不用于判定作者身份，也不充当 AI 鉴定器**。下文的误报率反映规则在人类样本上的保守程度，AI 触发率反映生成样本上的命中频次，均不代表二分类精度。

## 测试环境与样本切分

- 运行环境：Node.js v24.22.3，ICU 78.3（`Intl.Segmenter("zh-CN")`）
- 虚构小说人工样本（280 篇，均不少于 600 汉字，中位 760 字）：从公开数据集 `honghaier/chinese-novel-dataset` 抽取 20 个间隔区段，每段去重取 14 篇独立成组（`--group-by dir --split 0.5`）。再按 10 组对 10 组切分为 `dev` 140 篇与 `test` 140 篇，防止相邻章节跨集泄漏。
- 非虚构与技术人工样本（114 篇，均不少于 300 汉字）：取自 `vuejs-translations/docs-zh-cn` 指南、`ruanyf/weekly` 周刊与 `ruanyf/es6tutorial` 教程（合计 64 篇 Markdown 技术文档），以及 `Hello-SimpleAI/HC3-Chinese` 人工回答（50 篇纯文本）。按文件切分为 `dev` 57 篇与 `test` 57 篇。
- 现代 AI 小说对照样本（2024–2026）：
  - `zai-org/LongWriter-6k`（200 篇简体长篇小说章节，均不少于 1,000 汉字，中位 5,751 字，分段正常，来自 GPT-4o 与 AgentWrite 管线）。
  - `NLP2CT/NLPCC-2025-Task1`（`Storal` Normal 场景同题创作配对：人类 1,793 篇，中位 538 字；DeepSeek-V3 1,998 篇，中位 676 字）。该语料无分段换行，对比时排除段落长度规则。
  - `zake7749/chinese-writing-bench-judgements`（抽取 7 款 2025–2026 模型在故事续写与角色叙事 64 题上的生成文本，经 OpenCC `tw2s` 转为简体，单模型保留不少于 300 汉字样本 45–61 篇，中位 660–1,713 字）。
- 现代非虚构三分类对照样本（`NLP2CT/NLPCC-2026-Task6-Detection`，DetectRL-X）：每类各抽 300 篇简体非虚构文本（实际有效扫描 `HWT` 300 篇、`LGT` 300 篇、`HLT` 298 篇，中位 975–1,165 字），并将人类 `HWT` 按奇偶拆分为 `dev` 150 篇与 `test` 150 篇。该语料同样无分段换行，对比时排除段落长度规则。

## 已移除的低区分度与高误报指标

经过公开语料测试与实际改稿验证，以下两批指标已从检测引擎和报告输出中移除：

### 1. `MATTR-100` 与字级 4-gram 重复率

1. `MATTR-100` 在 2025–2026 模型上已无区分度。新一代模型词藻普遍丰富，在 `chinese-writing-bench` 七款模型上的中位数（0.808–0.855）高于人类小说（0.757），在 `NLPCC-2026` 原生 AI 非虚构样本上（0.808）也高于人类（0.734）。该指标触发召回接近 0%，还会随 Node/ICU 分词版本漂移。
2. 字级 4-gram 重复率同样几乎无召回。虽然不依赖分词，但前沿模型极少陷入机械字串循环，在 `LongWriter-6k` 与 `NLPCC-2026` 原生 AI 样本上的超限召回均只有 0.0%，在 `CWB` 其余各模型上也仅有 0%–3.6%。
3. 缺少行号定位。两者只给全文汇总值，不像密度预算或节奏规则那样能标出修改行号。重复检查现由带行号的 240 字近距复读（`proximity-repeat`）和跨文档 `forensics`（统计高频词、固定短语与预算聚集）负责。

### 2. 易诱导过度压缩与抽干文字的规则

1. **全文「的/地」密度（`high-de-density` / `high-di-density`）**：人类小说误报率分别高达 9.8% 与 7.4%（非虚构「的」误报 5.3%），且不带行号。实际改稿中，模型一看到「的」字汇总数字就删掉正常的感官定语。预设定语滥用已由带行号的 `de-modifier-chain` 与 `weak-adverb` 负责。
2. **句长节律与单段聚集规则（`uniform-sentence-streak` / `sentence-opener-streak` / `sentence-ending-streak` / `low-burstiness` / `local-burstiness` / `paragraph-cluster`）**：`sentence-ending-streak` 在现代模型上召回趋近 0；`uniform-sentence-streak`、`low-burstiness` 与 `local-burstiness` 虽在长篇小说上有较高区分度（详见下方复测表），但只要把句长方差告警喂给改稿模型，模型就容易靠机械拆断句子来拉高波动，把正常的中文逗号流水句砍碎。`paragraph-cluster` 按段统计虽可定位段落，但也容易诱发整段推倒重写并削薄细节。最终决定将这批节奏方差与单段聚集规则全部从自动扫描中移除，句子长短与段落轻重改由审校指南配合人工通读判断。
3. **三联并列正则（`triple-enum`）与动作粘连词（`action-glue-family`）**：正则无法区分空洞修饰凑足三项与真实并列条件（且容易截断四项并列），导致模型为了避开告警删掉有效信息。三联排查交由审校指南结合上下文判断。

## `dev` 集历史参考指标分位（含已移除指标对比）

| 配置 | 指标 | `dev` 样本数 | 中位数 (MAD) | P1 | P5 | P95 | P99 |
| :--- | :--- | ---: | :--- | ---: | ---: | ---: | ---: |
| `fiction`（小说） | `sentenceLenCV`（已移除） | 128 | 0.700 (0.120) | 0.393 | 0.483 | 1.016 | 1.060 |
| `fiction`（小说） | `dePer1k`（已移除） | 120 | 45.3 (7.8) | 22.8 | 28.0 | 64.3 | 68.4 |
| `fiction`（小说） | `diPer1k`（已移除） | 120 | 1.9 (1.9) | 0.0 | 0.0 | 15.4 | 27.5 |
| `nonfiction` | `sentenceLenCV`（已移除） | 43 | 0.560 (0.060) | 0.401 | 0.430 | 0.670 | 0.696 |
| `nonfiction` | `dePer1k`（已移除） | 57 | 44.4 (4.7) | 26.9 | 29.8 | 58.2 | 71.2 |
| `nonfiction` | `diPer1k`（已移除） | 57 | 0.4 (0.4) | 0.0 | 0.0 | 2.7 | 5.2 |

## 阈值设置与 `held-out test` 集误报率

下表误报率与 Wilson 95% 置信区间均在未参与调参的 `test` 集上测得。当前配置已按体裁分层：`base` 保留 9 项通用预算与连续长段门槛；`fiction` 启用对话分域、篇末拔高、近距复读词表和 13 项小说预算；`nonfiction` 新增非虚构空泛套话与篇末模板检查，可独立启用。

| 配置与规则 | 阈值设置 | `test` 命中/总数 | 人工 FPR (95% CI) | 说明 |
| :--- | :--- | ---: | :--- | :--- |
| `base` `minSentenceLengthCV` | 0.35（≥25 句） | 1/135 | 0.7% (0.1%-4.1%) | 已移除（交由人工通读，历史门槛来自小说 `dev` P1=0.393） |
| `base` `local-burstiness` | `0.25` (12 句窗) | 0/135 | 0.0% (0.0%-2.8%) | 已移除（交由人工通读，避免诱发机械拆句） |
| `base` `paragraph-cluster` | 3 类且 4 次 | 7/140 | 5.0% (2.4%-10.0%) | 已移除（交由人工通读，避免整段重写） |
| `fiction` `ending-elevation` | 末尾 2 行 | 0/140 | 0.0% (0.0%-2.7%) | 仅检出章末拔高总结套路 |
| `base` `antithesis-skeleton` | 1.2/千字 (`minCount=3`) | 0/122 | 0.0% (0.0%-3.0%) | 含 `不再是…而是` 与 `不是…也不是` |
| `base` `simile-hedge` | 2.2/千字 (`minCount=4`) | 2/122 | 1.6% (0.4%-5.8%) | 含 `像…一样/似的/一般` |
| `base` `weak-adverb` | 4.5/千字 (`minCount=6`) | 0/122 | 0.0% (0.0%-3.0%) | 含 `悄然/静静/默默/隐约` |
| `fiction` `body-tic-family` | 3.0/千字 (`minCount=4`) | 0/122 | 0.0% (0.0%-3.0%) | 含 `眼底/瞳孔/指节/眼眶/喉结` |
| `fiction` `proximity-repeat` | 240 字内 3 次 | 2/140 | 1.4% (0.4%-5.1%) | 增补小说高频氛围词后保持低误报 |
| `fiction` `minSentenceLengthCV` | 0.38（≥25 句） | 2/135 | 1.5% (0.4%-5.2%) | 已移除（交由人工通读） |
| `fiction` `long-paragraph` / `long-paragraph-streak` | 420 字 / 连 3 段超 180 | 1/140 / 0/140 | 0.7% / 0.0% | `long-paragraph` 已移除，保留 `long-paragraph-streak` |
| `fiction` `fiction-micro-cliche` | 1.2/千字 (`minCount=2`) | 0/122 | 0.0% (0.0%-3.0%) | 小说微表情与气氛陈套词 |
| `fiction` `dialogue-tag-cliche` | 1.2/千字 (`minCount=2`) | 0/122 | 0.0% (0.0%-3.0%) | 冗余副词说话标签 |
| `fiction` `dialogue-bookish` | 2.0/千字 (`minCount=2`) | 0/77 | 0.0% (0.0%-4.8%) | 对话域书面连接词检测 |
| `fiction` `fiction-telling-cliche` | 1.2/千字 (`minCount=2`) | 0/122 | 0.0% (0.0%-3.0%) | 按秒报停顿与预告感叹，以及反向否定句 |
| `nonfiction` `minSentenceLengthCV` | 0（已移除） | — | — | 已移除（交由人工通读） |
| `nonfiction` `minLocalSentenceCV` | 0.22 (12 句窗) | 4/150 (`HWT`) | 2.7% (1.0%-6.7%) | 已移除（交由人工通读） |
| `nonfiction` `european-passive` | 1.5/千字 (`minCount=3`) | 0/57 | 0.0% (0.0%-6.3%) | 通用翻译腔句法，无误报 |
| `fiction` `nominalized-verb` | 2.5/千字 (`minCount=4`) | 0/122 | 0.0% (0.0%-3.0%) | 归入小说预设（中文公文与医学人工稿日常频率偏高，非虚构不启用） |

## 当代大模型小说对照实测（2024–2026，`fiction` 预设）

在 `fiction` 预设下对上述三套现代小说样本执行全规则扫描（本表采集于两轮检测器裁剪之前，保留作历史对照）。为剔除无换行语料的影响，下表去段落告警率已排除 `long-paragraph` 与 `long-paragraph-streak`。

| 样本集 | 篇数 | 去段落告警率（显著率） | 平均命中数 | 主要命中规则 |
| :--- | ---: | :--- | ---: | :--- |
| `LongWriter-6k`（2024） | 200 | 97.0% (54.0%) | 3.67 | `local-burstiness` 49.0%、`paragraph-cluster` 41.5%、`simile-hedge` 33.0%、`antithesis-skeleton` 31.0%、`dialogue-bookish` 4.5% |
| `NLPCC25` DeepSeek-V3 | 1,998 | 74.9% (45.8%) | 1.23 | `paragraph-cluster` 45.7%、`low-burstiness` 14.1%、`high-di` 11.6%、`sentence-opener-streak` 7.3%、`antithesis-skeleton` 5.5% |
| `CWB` `gpt_4.1` | 45 | 53.3% (46.7%) | 0.98 | `dash` 31.1%、`paragraph-cluster` 20.0%、`simile-hedge` 8.9%、`weak-adverb` 4.4% |
| `CWB` `Deepseek_V3_0324` | 49 | 79.6% (69.4%) | 1.51 | `dash` 55.1%、`paragraph-cluster` 26.5%、`high-de` 18.4%、`antithesis` 6.1% |
| `CWB` `Deepseek_R1_0528` | 61 | 90.2% (85.2%) | 5.33 | `paragraph-cluster` 60.7%、`simile-hedge` 60.7%、`dash` 45.9%、`weak-adverb` 26.2%、`antithesis` 23.0% |
| `CWB` `gpt_5.4` | 53 | 88.7% (81.1%) | 2.81 | `antithesis-skeleton` 54.7%、`paragraph-cluster` 43.4%、`triple-enum` 34.0%、`dash` 26.4%、`weak-adverb` 15.1%、`local-burstiness` 9.4% |
| `CWB` `Gemini_3.1_Pro` | 56 | 83.9% (69.6%) | 2.07 | `paragraph-cluster` 35.7%、`simile-hedge` 33.9%、`high-de` 30.4%、`dash` 23.2%、`antithesis` 19.6% |
| `CWB` `Qwen3.5_Plus` | 53 | 79.2% (67.9%) | 1.87 | `antithesis-skeleton` 30.2%、`simile-hedge` 26.4%、`paragraph-cluster` 24.5%、`fiction-micro-cliche` 5.7% |
| `CWB` `GLM_5` | 55 | 76.4% (69.1%) | 1.95 | `antithesis-skeleton` 32.7%、`paragraph-cluster` 32.7%、`dash` 27.3%、`simile-hedge` 25.5%、`fiction-micro-cliche` 5.5% |

## 2026 非虚构三分类实测（`NLPCC-2026`，`nonfiction` 预设）

在 `nonfiction` 预设下对 `NLPCC-2026` 人类测试半集（`HWT_test` 150 篇）、AI 生成（`LGT` 300 篇）与 AI 润色（`HLT` 298 篇）运行无换行过滤对比：

| 指标或规则 | `HWT_test` (150 篇) | `LGT` (300 篇) | `HLT` (298 篇) | 实测结论 |
| :--- | ---: | ---: | ---: | :--- |
| `local-burstiness` (`0.22`) | 2.7% | 11.3% | 2.0% | 已移除，比全局 `CV` 多检出约 3 个百分点的局部平句 |
| `low-burstiness` (`0.28`) | 0.7% | 8.3% | 1.0% | 已移除，原生 AI 句长波动更小 |
| `paragraph-cluster` (4 类 6 次) | 9.3% | 21.3% | 5.0% | 已移除（注：该语料单篇被压成一整行，正常分段文档误报更低） |
| `antithesis-skeleton` | 0.0% | 16.7% | 0.7% | 非虚构原生 AI 区分度最高的句法特征 |
| `dash`（破折号） | 6.0% | 16.0% | 10.4% | 润色样本 `HLT` 唯一明显升高的强信号 |

## fiction 复测与检测器裁剪

基于 `honghaier/chinese-novel-dataset`（`--group-by dir --split 0.5`，`test` 140 篇）、`LongWriter-6k`（`test` 100 篇）与 `chinese-writing-bench`（`test` 148 篇）按「能给出行号、人工 FPR ≤ 5%、至少一套 AI 语料 Lift ≥ 3x」标准复测并完成裁剪（`NLPCC-2025` `Storal` 子集未参与本次复测；本轮未调整 `densityBudgets` 门槛）：

| 检测器 | 人工 FPR（命中/总数，95% CI） | LongWriter test=100 Recall / Lift | CWB test=148 Recall / Lift | 合并 test=348 Recall / Lift | 结论 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `paragraph-cluster`（200 字滑窗版） | 10.7% (15/140, 6.6%-16.9%) | 82.0% / 7.65x | 58.1% / 5.42x | 70.4% / 6.57x | 已移除（滑窗版 FPR 超 5%，按段版易诱发整段重写） |
| `staccato-streak` | 1.4% (2/140, 0.4%-5.1%) | 0.0% / 0x | 2.7% / 1.89x | 1.1% / 0.8x | 已移除（长篇 0 召回，合并 Lift < 3x） |
| `uniform-sentence-streak` | 0.7% (1/140, 0.1%-3.9%) | 13.0% / 18.2x | 2.0% / 2.84x | 9.5% / 13.28x | 已移除（易诱导机械拆句） |
| `same-start-streak` | 0.7% (1/140, 0.1%-3.9%) | 2.0% / 2.8x | 1.4% / 1.89x | 1.7% / 2.41x | 已移除（合并 Lift 2.41x < 3x） |
| `overlong-sentence` | 17.9% (25/140, 12.4%-25.0%) | 18.0% / 1.01x | 6.1% / 0.34x | 11.8% / 0.66x | 已移除（人工 FPR 过高且 Lift < 1x） |
| `ending-elevation` | 0.0% (0/140, 0.0%-2.7%) | 1.0% / ≥2.8x | 0.7% / ≥1.89x | 1.4% / ≥4.02x | 保留（0 误报，合并 Lift ≥ 4.02x） |
| `sentence-ending-streak` | 0.0% (0/140, 0.0%-2.7%) | 0.0% / ≥0x | 0.0% / ≥0x | 0.0% / ≥0x | 已移除（召回趋近 0） |
| `low-burstiness` | 0.0% (0/133, 0.0%-2.8%) | 34.0% / ≥90.44x | 10.3% / ≥27.38x | 26.8% / ≥71.25x | 已移除（无行号定位且易诱发机械拆句） |
| `high-de-density` | 10.3% (12/116, 6.0%-17.2%) | 2.0% / 0.19x | 22.9% / 2.21x | 10.0% / 0.97x | 已移除（FPR 10.3% 且无行号） |
| `high-di-density` | 8.6% (10/116, 4.8%-15.1%) | 0.0% / 0x | 0.0% / 0x | 0.0% / 0x | 已移除（FPR 8.6% 且召回 0） |
| `long-paragraph` | 0.0% (0/140, 0.0%-2.7%) | 0.0% / ≥0x | 0.0% / ≥0x | 0.0% / ≥0x | 已移除（test 集召回 0） |
| `long-paragraph-streak` | 0.0% (0/140, 0.0%-2.7%) | 10.0% / ≥28x | 3.4% / ≥9.46x | 7.5% / ≥20.92x | 保留（0 误报，长篇 Lift ≥ 28x） |
| `local-burstiness` | 0.8% (1/133, 0.1%-4.1%) | 51.0% / 67.83x | 2.2% / 2.93x | 30.1% / 39.98x | 已移除（长篇有区分度，但算法告警易诱发模型硬拆句子） |

## 本地语料复测（百科人工语料 vs 自生成 AI 语料，nonfiction 预设）

语料：人工侧 22 篇中文维基百科全文（约 12.4 万字，`--preset nonfiction`）；AI 侧 15 篇助手直接生成的千字文（约 1 万字，主题覆盖远程办公、学习方法、新能源车等）。语料不入库，重跑方式见末节。该轮复测前各项均自撰初值，下表为实测修正结果。

| 项目 | 修正前 | 修正后 | 处理 |
|---|---|---|---|
| `isomorphic-pair` | FPR 95.5%（上限 8/百段，旧指纹=逗号数+标点+长度档过粗，人类 P50 34.4） | FPR 9.1%（指纹改分句长度模式，/3 桶；上限调 12/百段，人类 P90≈11.4） | 已修复并保留；两轮语料召回均 0，与 `synonym-rotation` 不同在于指纹直接测量现象本身，保留观察 |
| `fragment-run` | FPR 77.3%（句流统计误伤百科短陈述） | FPR 0.0%（改块语义：单句短段 ≥3 连排或单段 ≥4 句全短，且只统计带句末标点的句子——「相关条目」式无标点枚举行天然豁免） | 已修复并保留 |
| `dunhao-run` | FPR 90.9%（上限 1.5/千字，人类 P50 3.32） | **已移除** | 先校准到 7/千字后 FPR 降至 4.5%，但公众号体裁复测显示人机分布完全重叠（AI P50 3.29 vs 人类 3.32，AI P95 5.8 < 人类 P95 6.82），任何阈值下无区分度 |
| `synonym-rotation` | — | **已移除** | FPR 13.6% / 召回 0，词面共现代理无法判定同指（上游真信号是语义同指换名），天然测不到；同义换名改由审校语义复核人工确认 |
| `semicolon` | FPR 72.7%（上限 1.0/千字，人类 P50 1.27） | FPR 4.5%（上限调 3.5/千字，对齐人类 P95 3.46） | 已校准为极端值告警；AI 侧 P95 2.73、P50=0 说明本语料不用分号，保留理由是上游实测的 GPT 专属指纹（δ+0.80），GPT 输出仍可能命中 |
| `dash`（nonfiction 覆盖 0.5） | FPR 18.2% / 召回 60% / Lift 3.3x | FPR 4.5% / 召回 60% / Lift 13.2x（上限调 1.2/千字，对齐人类 P95 1.15） | 已校准，操作点全面占优 |
| `heading-density` | — | FPR 0% / 召回 100% | 部分受格式影响（维基纯文本无 `##` 标记），方向与上游 1.26 vs 0.32 一致 |
| `nonfiction-filler-cliche` | — | FPR 0% / 召回 53.3% / Lift ≥23.5x | 验证有效，最强词面预算 |
| `antithesis-skeleton` | — | FPR 0% / 召回 33.3% / Lift ≥14.7x | 验证有效 |
| `ending-elevation` | — | FPR 0% / 召回 20% / Lift ≥8.8x | 验证有效 |
| `opener-announcer` | — | FPR 0% / 召回 26.7% / Lift ≥11.7x | 验证有效 |
| `vague-attribution` | — | FPR 18.2% / 召回 46.7% / Lift 2.57x | 可用，逐条复核定位 |
| `opener-connector` | — | — | **已移除**：逐文档命中分布人机完全重叠（人类 P50=1 = AI P50=1，≥3 次文档占比人类 5/22 > AI 2/25），任何 minCount 下均无区分度，且逐条误报为全清单最高；句首垫词改为审校文档人工复核项 |
| `topic-shell` / `long-attributive` / `dang-shi-clause` | — | 文档级 FPR 18-36%、召回 0-20% | 同为逐条复核项，二值指标失真；上游逐条口径下方向成立，保留 suggestion 级 |
| `wh-heading` | — | FPR 0% / 召回 5.9% | 窄但有效（公众号语料首次命中） |
| `duplicate-block` / `personified-vehicle` / `patronizing-analogy` / `acknowledge-dismiss` / `comma-tail` / `false-range` / `unicode-arrow` / `isomorphic-triple` | — | 两侧 0 触发 | 语料未覆盖，不代表无效，待更大样本 |

## 本地语料复测（小说侧：DeepSeek 语料 vs 网文人类基线，fiction 预设）

语料：AI 侧 90 篇 [Yi-111-a/cn-antislop](https://github.com/Yi-111-a/cn-antislop) 仓库公开的 `deepseek-v4-flash` 生成小说（11 题材多 prompt 多轮抽样，约 23 万字，MIT，sparse clone `corpus/ai` 自取）；人类侧 35 段 `az237234926/chinese-novel-dataset` 的 `input` 字段真人小说原文（截 6000 字/篇，HF datasets-server 抽样）。语料不入库。扩样后结果：

| 项目 | FPR | 召回 | 判定 |
|---|---|---|---|
| `fiction-verb-tic`（渗出/纹丝不动/咬紧牙关/踉跄/扑面而来/细密汗珠/椅背等动词癖） | 0% | 52.2% | ≥36.6x，新增最强词面 |
| `huayin-tag`（话音未落/刚落） | 0% | 16.7% | ≥11.7x |
| `de-hen-shell`（X 得很长/低/重/深） | 0% | 8.9% | ≥6.2x |
| `mengdi-jerk`（猛地一缩/颤/怔） | 0% | 8.9% | ≥6.2x |
| `model-default-name`（DeepSeek 人名池，minCount=2 共现才报） | 0% | 7.8% | ≥5.4x；单个名字的误报由 minCount 挡住，召回几乎无损 |
| `dao-tag-fancy`（沉声道等裸「道」标签） | 0% | 5.6% | ≥3.9x |
| `hear-self`（能听见自己的…） | 0% | 4.4% | ≥3.1x |
| `guan-simile`（像灌了…） | 0% | 3.3% | ≥2.3x |
| `uncontrolled-verb` / `muffled-sound` / `quantified-parallel` | 0% | 2.2% | ≥1.6x，窄但零误报 |
| `long-attributive`（既有，量词头长定语） | 0% | 12.2% | ≥8.6x，小说侧意外有效 |
| `dash`（既有，narration 1.5/千字） | 0% | 40.5% | ≥18.6x，印证上游结构报告（DeepSeek 10.45 vs 人类 0.60/千字） |
| `weak-adverb`（既有） | 0% | 15.7% | ≥7.2x |
| `fiction-micro-cliche`（既有） | 0% | 12.4% | ≥5.7x |
| `simile-hedge` / `body-tic-family`（既有） | 0% | 10.1% | ≥4.7x |
| `proximity-repeat`（既有） | 0% | 5.6% | ≥3.9x |
| `dang-shi-clause`（既有） | 0% | 3.3% | ≥2.3x |
| `ending-elevation`（既有） | 0% | 2.2% | ≥1.6x |
| `topic-shell`（既有） | 2.9% | 1.1% | 0.39x 反向但计数极低（1/35 vs 1/90），逐条复核定位维持 |
| `duplicate-block` | 0% | 0% | 换 35 段基线后 FPR 归零（上一轮 33 段基线 6.1% 为网文章末重复语），保留观察 |
| `wen-family`/`reflex-opener`/`daizhe-mood`/`while-glue`/`lingren-feeling`/`nominalized-verb`/`dialogue-tag-cliche`/`fiction-telling-cliche`/`translationese-frame`/`jargon-science`/`isomorphic-pair`/`isomorphic-triple`/`semicolon`/`de-modifier-chain`/`european-passive`/`antithesis-skeleton`/`exclamation`/`ellipsis`/`long-paragraph-streak`/`hrule-streak`/`fragment-run`/`wh-heading`/`hedge-stack`/`opener-announcer` | 0% | ≤1.1% | DeepSeek 基本不犯这些检查（多为 GPT/Claude 味或翻译腔方向），静默正常，FPR 0 无副作用 |

非虚构侧新增五项（`analyst-voice`/`dramatic-reveal`/`extreme-judgment`/`pseudo-academic`/`position-pinning`）源自 OUBIGFA/De-AI-Prompt-Enhancer-Writer-Booster-SKILL 与 Yien1024/de-ai-flavor 人工清单，未参与本语料复测，按 suggestion 级处理。后续词面整理中 `extreme-judgment` 的 `之处在于` / `最X地方在于` 替代项并入 `position-pinning`（同属指示性收束句式），`patronizing-analogy` 删除 `就像X一样` 普通明喻替代项（误报范围过宽）。其后新增 `borrowed-metaphor`（医学/军事/营销/牌桌/体育借喻词面）为自撰初值，词表只收隐喻主导词，防火墙/护城河/天花板/下半场/赛道等字面义高频词有意不收；未参与本语料复测，按 suggestion 级处理。

## 局限说明

1. 经过 AI 轻度润色的混合文本（`HLT`）通常保留人类原稿句长与虚词骨架，除破折号 `dash` 外，单篇统计学指标极易回落至人类基线。复测后还进一步移除了 `local-burstiness`、概览 `sentenceLenCV` 与 `paragraph-cluster`，让自动扫描只负责精确词面、固定套路、连续长段、篇末套话与近距/跨篇重复，不再给出会诱导模型硬拆句子或整段重写的统计告警。
2. `chinese-writing-bench` 原文为繁体中文并经 OpenCC 转换，少量台湾习惯用词与内地简体小说不完全等价。
3. `NLPCC` 系列公开测试集缺少分段换行与长篇网文章节结构。
4. `rhythm.hrMinCount`（`hrule-streak` 分隔线检查）、`list-bold-label` 排版预算、`nonfiction` 近距泛化词表（`严禁 / 极简 / 精准 / 全面`）、`hedge-stack` 限定词堆叠规则与 `nonfiction-filler-cliche` 的新增词面（`标志着 / 彰显了 / 充分体现了 / 好问题 / 客服式收尾 / 起跑式铺垫 / 不断发展的时代`，以及 `试想一下 / 本文将 / 意义重大 / 最妙的是 / 值得注意的是 / 充当了` 等）按审校指南同步新增，靠起报门槛控制误报，未参与公开语料复测。`fiction` 预设的 `jargon-science` 词族、`body-tic-family` 与 `fiction-micro-cliche` 新增词面（`瞳孔地震 / 呼吸一滞 / 雪松 / 心尖 / 捕食者` 等）、`skipBlockStartPatterns` 标记块跳过与篇末读者问句模式同源新增，同样未参与复测。
5. 参考 `lieflat-less-ai-tone` 的 520 万字语料方向新增的 `semicolon`、`announcer-colon`、`isomorphic-triple`、`isomorphic-pair`、`heading-density`、`opener-announcer`、`dang-shi-clause`、`topic-shell`、`long-attributive`、`personified-vehicle` 与 `antithesis-skeleton` / `nonfiction-filler-cliche` 扩写词面，词面与阈值为本仓库自撰后已经上节语料复测修正：`semicolon` / `dash` 上调至人类 P95 上方，`isomorphic-pair` 指纹换分句长度模式并上调上限，`topic-shell` / `long-attributive` / `dang-shi-clause` 维持逐条复核定位。`dunhao-run`、`synonym-rotation` 与 `opener-connector` 经复测确认无区分度或代理失效，已移除（见上表）。上游已否决或降级的特征未采纳：序数词小标题、`这意味着` 复述、空转句引列表、概括替代、精确数字堆砌、`其` 字用量（复测方向反转或净零）；段首零主语评论（约 1.5 倍弱信号已降级）；引号下限（缺失型指纹无可改命中）；mtld、句长 CV 与节长 CV（人机无差异且易诱发机械拆句，与移除 `low-burstiness` 同因）；名词化、明喻、设问、模糊量词与首先其次等经典清单项（非虚构语料不显著，fiction 侧翻译骨架检查保留）。

6. 参考 [tropes.fyi](https://tropes.fyi/) 模式目录（英文、个人观察清单非语料实测）新增的 `vague-attribution`（匿名权威归属）、`patronizing-analogy`（教化式类比）、`acknowledge-dismiss`（让步翻转套式）、`comma-tail`（句尾四字评注）、`false-range`（松散假范围）、`unicode-arrow` 预算、`wh-heading`（疑问式小标题，`structure.whHeadingMinCount` 默认关、nonfiction 预设开）、`fragment-run`（单句短段 ≥3 连排或单段 ≥4 句全短且带句末标点，`structure.fragmentRunMinCount` 默认关、nonfiction 预设开）与 `duplicate-block`（≥15 字行文逐字重复，`structure.duplicateMinHanzi` 默认开）。词面与阈值为自撰后经上节复测修正：`fragment-run` 首版句流统计 FPR 77%，改块语义加句末标点约束后归零。该目录与上游语料冲突处按语料处理：`首先/其次` 枚举与自问自答设问上游已否决仍不采，`扮演角色` 类判断式动词上游已否决仍不采；`主要有三点` 式预告条数因中文人类用法高频未收，仅在审校语义复核中提示。

## 本地复现方式

上节复测语料的配方：人工侧用维基百科 API `action=query&prop=extracts&explaintext` 定点抓取长词条正文（随机词条多为短条目不适用）；AI 侧由助手直接成文。两类语料均不入库（维基正文 CC BY-SA 另有署名与同许可要求）。局限：AI 样本来自单一助手，可能与前沿模型输出分布有偏差；百科体裁合法分号偏多，`semicolon` 的 FPR 会高于普通文章体裁。

将自有人工样本与 AI 样本按目录分好（不包含在版本库中），使用 `--split` 与 `--group-by` 即可在样本外测试集上输出分布与 Wilson 95% 置信区间；对比 AI 样本时输出改为 `lift`，`Precision` 与 `F1` 已移除：

```bash
node scripts/calibrate.mjs \
  --human /path/to/human-grouped \
  --ai /path/to/ai-docs \
  --split 0.5 \
  --group-by dir \
  --preset fiction \
  --min-hanzi 300
```
