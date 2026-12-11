---
name: zh-style-guide
description: >-
  Positive drafting craft skill for Chinese fiction, essays, blogs, columns,
  technical docs, engineering replies, and code comments. Routes by writing
  scenario to load only the matching positive drafting guide during initial
  drafting without loading post-draft slop catalogs or audit tools.
---

# 中文写作起草技法

本 Skill 用于初稿起草和正向写作。动笔阶段只管把内容顺畅写出来，不调用 `scan` 或 `forensics`，也不翻看审校词表。

## 按场景选一篇来读

动笔前，按照这次要写的体裁只打开对应的一份参考文档：

| 使用场景 | 对应文档 | 写作侧重 |
| :--- | :--- | :--- |
| 小说与故事 | [fiction.md](./references/fiction.md) | 场景开局、动作感官、人物区分度、中文语序 |
| 散文与公众号专栏 | [nonfiction.md](./references/nonfiction.md) | 问题开篇、整段推进、实在细节、干脆收尾 |
| 技术文档、工程回复、评审与代码注释 | [technical.md](./references/technical.md) | 先说结论、扁平列表、准确术语、注释意图 |

## 口吻与语域

为特定说话人起草内容时，先想清楚三件事：平时习惯短句还是带子句的长句，偏口语还是书面；整体语气偏克制、自嘲还是平实；对方绝不会说出口的腔调和套话有哪些。同时看清发在专栏、邮件、即时消息、文档还是代码评审里，邮件与即时消息只输出纯文本，不带多余格式标记。

如果没指定特殊人设，保持坦诚且略带口语感的写法，相信读者能看懂。按这些习惯写就行，正文中不谈规范本身。

## 完稿之后

初稿写完，如果想做量化指标核对或逐段修改：

- 在当前对话里启用 `zh-anti-slop` Skill，配合 MCP 工具做扫描与局部润色；
- 或者把稿子交给只读子代理 `zh-slop-reviewer`，在隔离上下文中生成修改意见。
