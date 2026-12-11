# 数据文件版权与许可说明

本仓库源码及规则配置（`src/`、`scripts/`、`data/base.json`、`data/presets/` 等）遵循仓库根目录 [LICENSE](../LICENSE) 中的 **MIT License**。

`data/zh-freq.json` 是独立的中文参考词频表，由 [scripts/build-freq-table.mjs](../scripts/build-freq-table.mjs) 从 `wordfreq`（`large_zh.msgpack.gz`，v3.1.1）提取，再经 `Intl.Segmenter("zh-CN")` 归并生成。按上游数据源条款，`data/zh-freq.json` 单独以 **Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0)** 协议分发：

- 上游项目：[rspeer/wordfreq](https://github.com/rspeer/wordfreq)（Robyn Speer）
- 上游数据来源：Exquisite Corpus 汇总语料，包含 Wikipedia、OpenSubtitles、SUBTLEX-CH（Cai & Brysbaert）、Google Books、OSCAR、NewsCrawl、Twitter、Reddit 及 jieba 基础词表
- 协议要求：二次分发或修改 `data/zh-freq.json` 时须保留上述署名，并沿用 CC BY-SA 4.0 协议共享衍生数据文件。

另有若干检查项（`semicolon`、`announcer-colon`、`isomorphic-triple`、`isomorphic-pair`、`heading-density`、`opener-announcer`、`dang-shi-clause`、`topic-shell`、`long-attributive`、`personified-vehicle`，以及审校文档中的语义复核判据方向）的立项方向参考了 [larashero3-dotcom/lieflat-less-ai-tone](https://github.com/larashero3-dotcom/lieflat-less-ai-tone)（基于约 520 万字语料统计的去 AI 味研究，上游以 CC BY-NC 4.0 许可发布）。本仓库仅吸收其统计结论与判据方向，对应词面、正则、阈值与实现均为自撰，未复制上游受版权保护的表达内容，故不影响仓库其余部分的 MIT 许可。

另有一批检查项（`vague-attribution`、`patronizing-analogy`、`acknowledge-dismiss`、`comma-tail`、`false-range`、`unicode-arrow`、`wh-heading`、`fragment-run`、`duplicate-block`，以及审校文档中的部分语义复核判据与 `rules/AGENTS.md` 的回复行为条目）的立项方向参考了 [tropes.fyi](https://tropes.fyi/)（Ossama Chaib 维护的英文 AI 文风模式目录）。该目录为英文语料的个人观察清单，本仓库仅借鉴其模式命名与判据思路，中文词面、正则、阈值、检测器实现与文档表述均为自撰，未复制其英文条目原文。

另有一批小说侧检查项（`de-hen-shell`、`uncontrolled-verb`、`mengdi-jerk`、`quantified-parallel`、`guan-simile`、`hear-self`、`muffled-sound`、`fiction-verb-tic`、`huayin-tag`、`model-default-name`、`dao-tag-fancy`）的词面方向参考了 [Yi-111-a/cn-antislop](https://github.com/Yi-111-a/cn-antislop)（MIT 许可；其指纹基于 `deepseek-v4-flash` 约 287 万字小说语料与 946 万字真人基线的 n-gram 频率比统计，词面为模型与体裁专属）。本仓库仅吸收其公开词表方向并按自有正则实现，未复制其语料与代码；使用其 AI 语料做过本地评测但未入库。

另有一批非虚构侧检查项与审校条目（`analyst-voice`、`dramatic-reveal`、`extreme-judgment`、`pseudo-academic`、`position-pinning`，以及审校文档中的 `正文交代步骤` `大纲测试` `问题序列` `中段塌陷` `关联词过度标记` `机构串联` 等结构判据）的立项方向参考了 [OUBIGFA/De-AI-Prompt-Enhancer-Writer-Booster-SKILL](https://github.com/OUBIGFA/De-AI-Prompt-Enhancer-Writer-Booster-SKILL) 的分层审校清单与 [Yien1024/de-ai-flavor](https://github.com/Yien1024/de-ai-flavor) 的自检清单。两者均为人工整理清单非语料实测，本仓库仅借鉴判据思路，词面、正则与实现均自撰。
