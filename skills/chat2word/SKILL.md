---
name: chat2word
description: 成章：把当前或以往的 AI 对话导出成 Word（.docx），带目录、任务划分、标题、原图和可编辑公式。用户说“用成章导出”“导成 Word”“把刚才的对话存成文档”“导出聊天记录”时使用。Export the current or a past agent conversation (chat history) to a Word document.
---

# 把对话导出成 Word

用本技能自带的程序，不要自己复述对话内容，也不要自己写脚本生成 Word。

“一问”指用户发一次消息加上它得到的回答。一个任务通常由好几问组成。

每多走一步都会把当前对话从头重读一遍，长对话里很费额度。所以只做下面几步，不要另外读日志、写脚本或核对文件。

## 1. 看有哪几问

有 chat2word 的 MCP 工具就调用 `list_rounds`，没有就在终端运行（`<程序>` 是本文件旁边的 `scripts/chat2word.mjs`，写绝对路径，需要 Node.js 20 以上）：

    node "<程序>" list <对话>

`<对话>` 写成 `<agent>:<哪一段>`（MCP 里填 `conversation`）。

`<agent>` 是你现在所在的软件：`antigravity`、`codex`、`claude`（Claude Code）、`workbuddy`（WorkBuddy、CodeBuddy）或 `dsh`（DeepSeek Harness）。用户点名要导另一个软件里的对话，就写那一个。

`<哪一段>`：

- 当前这段对话：`latest`，例如 `codex:latest`。
- 用户新开了对话来导出“上一个对话”：`previous`，例如 `codex:previous`。
- 用户说了是哪段对话：先运行 `node "<程序>" <agent>`（MCP 是 `list_conversations`）找到编号，再写编号，例如 `codex:019b4f2a-0001`。

不是上面这些软件，就填会话记录文件的绝对路径（MCP 里填 `path`）。

## 2. 拟标题、分任务

键都是第几问：

- `titles`：每一问的标题，不超过 20 字，说清问了什么或改了什么，例如“表格加上准确率一列”。不写编号，不用表情。
- `tasks`：每个任务从第几问开始，例如 `{"1":"排查卡顿原因","5":"编写清理脚本"}`。
  - 按目标划分：用户想达成的事变了，才算新任务。追问、返工、修错、补充要求都留在原任务里。
  - 又回到前面的任务时，另起一个，名字后面加“（续）”。
  - 整段对话只有一个目标，就不填。
- `side`：不属于任务步骤的问答。围绕任务、只为弄懂某件事而问的填 `question`；与任务无关的填 `offtopic`，不管是提问还是闲聊。拿不准就不标。

## 3. 导出

MCP 调用 `export_to_word`，把上面三样直接作为参数，`output_path` 填当前工作区里的绝对路径。

终端方式先把三样写进一个 UTF-8 的 JSON 文件 `{"titles":{…},"tasks":{…},"side":{…}}`，再运行：

    node "<程序>" <对话> --outline <JSON 文件> -o <当前工作区里的绝对路径.docx>

- 版式：用户没说就用默认的记录式；说要笔记、复习用时用 `qa`（终端加 `-l qa`）。
- 格式：用户没说就用默认的文档风格；明确要保留圆点、加粗时用 `markdown`（终端加 `-s markdown`）。
- 其他选项见 `node "<程序>" --help`。

## 4. 告诉用户

说明文件在哪，并用一两行列出你划分的任务，方便他指出哪里分错了。程序报告的缺图或转换失败要如实转述；提示没装图片组件时，问用户要不要运行 `node "<程序>" image-tool` 补装。

划分和标记只影响标题与目录，不会改动内容，也不会挪动顺序。不要替用户决定删掉哪几问；只有用户点名时才用 `rounds`（终端 `-r`）。
