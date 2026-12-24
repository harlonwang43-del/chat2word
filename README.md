<img src="assets/logo.svg" width="96" alt="成章">

# 成章 chat2word

和 AI 聊完，说一句“导成 Word”，就能拿到一份可以直接交出去的文档：有目录，有原图，公式能改，也没有满屏的 `**` 和 `#`。

[English](README.en.md)

![导出效果：带任务和问答两层目录，提问有底色，图片和公式都在](docs/preview.png)

<sub>这是用仓库里的[虚构示例](samples/实验报告示例)导出的，用 LibreOffice 截的图；在 Word 和 WPS 里打开，字体会略有不同。</sub>

## 什么时候用得上

作业要附 AI 使用记录，想把整个过程拿给导师或客户看，或者期末想把问过的问题整理成笔记。这些时候，一份 Word 往往比一条聊天链接好用。

- **聊得再长也不乱**：按“任务 → 问答”分成两层，目录和“上一问 | 下一问”都能点着跳。
- **图片都在原位**：你上传的、AI 画的，都放原图。
- **公式是真公式**：LaTeX 会变成 Word 自带的公式，点进去就能改。
- **看着像人写的文档**：零散的加粗和圆点换成正常排版，表格用三线表，你们说过的话一个字不改。喜欢原来的样子，也可以保留。
- **不会偷偷删东西**：AI 只帮忙起标题、分任务，碰不到正文。

## 安装

先准备好 [Node.js](https://nodejs.org)（22.20 以上，`node -v` 可以看版本）和 [git](https://git-scm.com)，然后在终端里粘贴这一行，用空格勾选你在用的 agent，回车就装好了：

```bash
npx skills add harlonwang43-del/chat2word -g
```

不想碰终端的话，直接跟你的 agent 说：“帮我安装这个 skill：https://github.com/harlonwang43-del/chat2word”。

以后想更新，运行 `npx skills update`；想卸载，运行 `npx skills remove chat2word -g`。

| agent | 目前的情况 |
|---|---|
| **Antigravity** | 测得最多，几十段真实对话都导过 |
| **Codex**（桌面版、命令行） | 用 30 段真实对话测过，粘贴的截图也能放进去 |
| **Claude Code** | 能用，真实对话还测得不多 |
| **WorkBuddy、CodeBuddy** | 用少量真实对话测过，安装方法见下面 |
| **DeepSeek Harness** | 用它官方程序生成的记录测过，还没用真实对话测过，很想听听你的反馈 |

它们都能自己找到“当前对话”和“上一个对话”，不用你去翻文件。

- **DeepSeek Harness** 会读 `~/.agents/skills`，装给 Codex 的那一份它也能用。
- **WorkBuddy** 不在安装命令的列表里。下载这个仓库，把 `skills/chat2word` 整个文件夹复制到 `~/.workbuddy/skills/` 就行。

<details>
<summary>没有 git、Node.js 版本不够，或者命令连不上？（Antigravity 用户看这里）</summary>

从 [Releases](https://github.com/harlonwang43-del/chat2word/releases/latest) 下载 `chat2word.mjs` 这一个文件，有 Node.js 20 以上就能装：

```bash
node chat2word.mjs setup
```

然后重启 Antigravity。它会把程序放到 `~/.chat2word/`，再在 `~/.gemini/config/` 里加上自己的 MCP 配置和技能说明。你原有的配置不会动，改之前也会先备份。哪天不想要了，把 `setup` 换成 `uninstall`，这些改动会全部撤销。
</details>

## 怎么用

**新开一个对话**，像平时那样说就行：

> 把上一个对话导成 Word，按任务分好组

想导更早的，告诉它是哪段，比如“把问死锁的那段对话导成 Word”。

拿到之后不满意，接着说就好：“第 5 问开始才是新任务”“不要每问分页”“用问答式，我要拿来复习”。

> **为什么要新开对话？** AI 每走一步，都会把当前对话从头重读一遍。对话很长的时候，直接在里面导出，额度大多花在重读上，新开一个能省下不少。

一点额度都不想花，也有办法：从 [Releases](https://github.com/harlonwang43-del/chat2word/releases/latest) 下载 `chat2word.mjs`，自己在命令行里导。标题会自动取，只是不分任务。`codex` 可以换成 `antigravity`、`claude`、`workbuddy` 或 `dsh`（DeepSeek Harness）。

```bash
node chat2word.mjs codex                              # 看看最近有哪些 Codex 对话
node chat2word.mjs codex:latest -o 今天的工作.docx      # 导出最近一段
node chat2word.mjs 会话记录.jsonl -o 今天的工作.docx    # 导出某个记录文件
```

## 选一个喜欢的样子

| 版式 | 适合 | 长什么样 |
|---|---|---|
| **记录式**（默认） | 工作记录、存档 | 两边说的话都在，带时间，提问有底色 |
| **问答式** | 复习、笔记 | 问题当标题，下面是回答 |
| **文章式** | 单篇成稿 | 只留回答，来源统一放到文末 |

| 格式 | 长什么样 |
|---|---|
| **文档风格**（默认） | 正常的 Word 排版：首行缩进、三线表，去掉标题首尾的表情 |
| **保留原格式** | 圆点、加粗、引用竖线都照旧 |

直接跟 AI 说“用问答式”“保留原格式”就行。用命令行的话，对应的选项是 `-l` 和 `-s`，完整说明见 `--help`。

## 你可能会问

**目录点了没反应？** Word 和 WPS 默认要按住 Ctrl 再点。我更推荐打开侧边目录：**视图 → 导航窗格**，单击就能跳。

**目录里没有页码？** 右键目录，选“更新域”就有了。

**我的对话会被上传吗？** 成章自己不上传任何内容，读取和转换都在你的电脑上完成。有三件事需要你知道：

- 让 AI 分任务、起标题时，它要看每一问的提问和回答摘要，这些会像平时聊天一样发给你在用的那个 AI。介意的话，可以用上面的命令行导出。
- 对话里引用了网上的图片，导出时会去下载那张图。
- `npx skills` 是第三方的安装工具，它会匿名统计安装量。

**发给别人之前要检查什么？** 对话里有的，文档里都会有，包括你随口说的话和提到的文件路径。发出去之前，记得自己翻一遍。

**提示“原始记录缺少开头”？** 有些对话的日志本身就没存下前面的部分，这个没法补，只能在文档里注明。

**提示要 Node.js 22.15 以上？** Codex 和 DeepSeek Harness 的记录是压缩过的，读它需要新一点的 Node.js，升级一下就好。

**提示没装图片组件？** 压缩图片、转换 webp 要用到它。让 AI 运行 `image-tool` 装上就好，不装也不影响别的功能。

**有什么是放不进去的？** 对话里嵌的交互网页只能写明文件名，Mermaid 图目前会保留成代码。

## 用的是别的工具？

- **其他支持 MCP 的 agent**：运行 `node chat2word.mjs mcp-config`，把打印出来的配置加进去，再告诉它会话记录文件在哪。
- **网页版对话**：还不能自动读取。可以先整理成这样的文本再导：

  ```
  用户：什么是死锁？
  AI：……
  ```
- JSON 消息数组（OpenAI、Anthropic、Gemini 的写法都行）和普通 Markdown 也可以直接导。

想要哪个工具的支持，来[提个 issue](https://github.com/harlonwang43-del/chat2word/issues) 吧，要的人多就先做。

## 一起完善

导出的文档哪里不对劲，欢迎[告诉我](https://github.com/harlonwang43-del/chat2word/issues)，附上一小段能重现问题的原文就更好了（有隐私的话记得先打码）。如果它帮你省了事，点个 Star，也能让更多人看到它。

想改代码的话：

```bash
npm install
npm test          # 会先打包，再跑全部测试
```

提交时请带上 `skills/` 里打包好的程序，安装用的就是它。

<details>
<summary>代码都在哪</summary>

```
src/conversation.js  各种输入 → 统一的对话格式
src/markdown.js      Markdown → 内容块
src/math.js          LaTeX → Word 公式
src/style.js         文档风格
src/layout.js        版式、标题、目录、分页
src/docx.js          内容块 → .docx
src/sessions.js      查找本机各家 agent 的对话
src/mcp.js           MCP 服务
src/setup.js         单文件的安装和卸载
skills/chat2word/    给 agent 的说明和打包好的程序
```
</details>

## 协议

[MIT](LICENSE)，随便用，随便改。打包进来的第三方代码见 [THIRD-PARTY-NOTICES](skills/chat2word/scripts/THIRD-PARTY-NOTICES.txt)。

成章是独立的个人项目，与 Google、Anthropic、OpenAI、腾讯、DeepSeek、Microsoft、金山办公没有关系，文中的产品名归各自的所有者。
