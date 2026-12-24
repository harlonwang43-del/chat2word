<img src="assets/logo.svg" width="88" alt="">

# 成章 chat2word

把你和 AI agent 的对话导出成**能直接交出去的 Word**，不是一堆 Markdown 符号。名字取自“出口成章”。

[English](README.en.md)

![导出效果：带任务和问答两层目录，提问有底色，图片和公式都在](docs/preview.png)

<sub>由仓库里的[虚构示例](samples/实验报告示例)导出，用 LibreOffice 渲染；Word 和 WPS 里字体会略有不同。</sub>

- **按任务分组**：长对话分成“任务 → 问答”两层，目录和每一问开头的“上一问 | 下一问”都能点着跳。
- **图片放原图**：你上传的、AI 画的，都在原来的位置。
- **公式能编辑**：LaTeX 转成 Word 自带的公式，不是截图。
- **没有 Markdown 味**：零散的加粗、圆点、代码底色换成正常排版，表格是三线表，文字不改。想保留原样也可以。
- **默认不删任何内容**：AI 只负责起标题和分组，碰不到正文。

适合要把过程给别人看的时候：交作业附 AI 使用记录、给导师或客户看工作过程、整理复习笔记。

## 安装

需要 [Node.js](https://nodejs.org) 22.20 以上（`node -v` 可以看版本）和 [git](https://git-scm.com)。在终端里运行，按提示选你用的 agent：

```bash
npx skills add harlonwang43-del/chat2word -g
```

也可以直接对 agent 说：“帮我安装这个 skill：https://github.com/harlonwang43-del/chat2word”。装完新开一个对话就能用，更新是 `npx skills update`，卸载是 `npx skills remove chat2word -g`。

| agent | 情况 |
|---|---|
| **Antigravity** | 能自动找到“当前对话”和“上一个对话”，测得最多 |
| **Claude Code** | 能读会话记录，真实记录测得还不多 |
| **Codex** | 按公开格式支持，还没用真实记录测过 |

<details>
<summary>没有 git、Node.js 版本不够，或者上面的命令连不上（仅 Antigravity）</summary>

从 [Releases](https://github.com/harlonwang43-del/chat2word/releases/latest) 下载 `chat2word.mjs` 这一个文件，Node.js 20 以上就能运行：

```bash
node chat2word.mjs setup
```

然后重启 Antigravity。它会把程序放到 `~/.chat2word/`，在 `~/.gemini/config/` 里加上 `chat2word` 的 MCP 配置和技能说明，别的配置不动，改之前先备份。把 `setup` 换成 `uninstall` 会撤销这些改动。
</details>

## 使用

**新开一个对话**，说：

> 把上一个对话导成 Word，按任务分好组

想要指定的，说清是哪段就行，比如“把问死锁的那段对话导成 Word”。不满意可以接着改：“第 5 问开始才是新任务”“不要每问分页”“压缩一下图片”。

**为什么要新开对话？** AI 每走一步都会把当前对话从头重读一遍。在一段很长的对话里直接说“导成 Word”，花的主要是重读历史的额度。

不想花额度，可以从 [Releases](https://github.com/harlonwang43-del/chat2word/releases/latest) 下载 `chat2word.mjs`，自己用命令行导。标题自动取，不分任务：

```bash
node chat2word.mjs antigravity                              # 列出最近的 Antigravity 对话
node chat2word.mjs antigravity:latest -o 今天的工作.docx      # 导出最近一段
node chat2word.mjs 会话记录.jsonl -o 今天的工作.docx          # 导出某个记录文件
```

## 版式和格式

| 版式 | 适合 | 做法 |
|---|---|---|
| `transcript` 记录式（默认） | 工作记录、存档 | 双方的话都在，有时间，提问有底色 |
| `qa` 问答式 | 复习、笔记 | 问题是标题，下面是回答 |
| `article` 文章式 | 单篇成稿 | 只留回答，来源统一放文末 |

| 格式 | 做法 |
|---|---|
| `document` 文档风格（默认） | 正常的 Word 排版：首行缩进、三线表，去掉标题首尾的表情 |
| `markdown` 保留原格式 | 圆点、加粗、引用竖线照旧 |

在对话里直接说“用问答式”“保留原格式”，或者用命令行的 `-l`、`-s`。全部选项见 `--help`。

## 其他来源

- **支持 MCP 的 agent**：运行 `node chat2word.mjs mcp-config`，把打印的配置加进去，再告诉它会话记录文件的路径。
- **网页对话**：还不能自动读取。可以整理成下面的文本再导：

  ```
  用户：什么是死锁？
  AI：……
  ```
- 也接受 JSON 消息数组（OpenAI、Anthropic、Gemini 的写法都行）和普通 Markdown。

需要哪个，请[提 issue](https://github.com/harlonwang43-del/chat2word/issues)，按需要的人多少来做。

## 常见问题

**目录点了没反应？** Word 和 WPS 默认要按住 Ctrl 再点。更方便的是侧边目录：**视图 → 导航窗格**，单击就跳。

**目录没有页码？** 右键目录，选“更新域”。

**对话会上传到哪里吗？** 本工具不上传任何内容，读取和转换都在本机完成。但让 AI 分组、起标题时，它需要看到每一问的提问和回答摘要，这些会像平时聊天一样发给你正在用的那个 AI 服务；不想这样就用命令行导出。会联网的还有两处：对话里引用了网络图片时，导出会去下载那张图；`npx skills` 是第三方工具，它会匿名统计安装量。

**发给别人之前要注意什么？** 对话里原本有的内容都会在文档里，包括你说过的话和提到的文件路径，发之前请自己看一遍。

**文档说“原始记录缺少开头”？** 有些对话的日志本身就没有前面的部分，工具读不到，只能注明。

**提示没装图片组件？** 压缩图片、转换 webp 要用一个单独的组件，让 AI 运行 `image-tool` 补装就行，不装不影响其他功能。

**放不进去的内容？** 对话里嵌的交互网页会写明文件名；Mermaid 图目前保留为代码。

## 参与开发

```bash
npm install
npm test          # 会先打包，再跑全部测试
```

改完请连同 `skills/` 一起提交，里面有打包好的程序，安装用的就是它。

```
src/conversation.js  各种输入 → 统一的对话格式
src/markdown.js      Markdown → 内容块
src/math.js          LaTeX → Word 公式
src/style.js         文档风格
src/layout.js        版式、标题、目录、分页
src/docx.js          内容块 → .docx
src/antigravity.js   查找本机的 Antigravity 对话
src/mcp.js           MCP 服务
src/setup.js         单文件的安装和卸载
skills/chat2word/    给 agent 的说明和打包好的程序
```

## 协议

[MIT](LICENSE)。打包进程序的第三方代码见 [THIRD-PARTY-NOTICES](skills/chat2word/scripts/THIRD-PARTY-NOTICES.txt)。

本项目与 Google、Anthropic、OpenAI、Microsoft、金山办公无关，提到的产品名归各自所有者。
