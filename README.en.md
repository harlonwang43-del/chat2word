<img src="assets/logo.svg" width="96" alt="Chengzhang">

# 成章 chat2word

Finished talking to your AI? Say "export it to Word" and get a document you can hand straight to someone: a clickable table of contents, the original images, editable formulas, and no stray `**` or `#`.

The Chinese name, 成章 (chéngzhāng), comes from an idiom for people whose words come out as finished prose.

[中文](README.md)

![Exported document with a two-level table of contents, highlighted questions, images and formulas](docs/preview.png)

- **Grouped by task**: long conversations become tasks and questions, with a clickable table of contents.
- **Original images** in place, both the ones you uploaded and the ones the AI made.
- **Editable formulas**: LaTeX becomes native Word equations.
- **Nothing is dropped** by default. The AI only writes titles and groups rounds; it never touches the text.
- **Local conversion**: this tool uploads nothing. When you ask your agent to write titles, it does see each question and a short excerpt of each answer, so those go to the AI service you already use. The command line avoids that.

Labels inside the document ("目录", "上一问", …) are currently in Chinese. If you need another language, please open an issue.

## Install

Needs Node.js 22.20+ and git. Paste this into a terminal and pick your agent (Codex, Antigravity, Claude Code, …):

```bash
npx skills add harlonwang43-del/chat2word -g
```

Then open a **new** conversation and say:

> Export the previous conversation to Word, grouped by task.

It finds the current and previous conversation by itself in Antigravity, Codex, Claude Code, WorkBuddy / CodeBuddy and DeepSeek Harness. Antigravity and Codex are the best tested, on dozens of real conversations each; the others have seen less real use. DeepSeek Harness reads `~/.agents/skills`, so the copy installed for Codex works there too. For WorkBuddy, copy the `skills/chat2word` folder to `~/.workbuddy/skills/`.

Without git, or with Node.js 20, download `chat2word.mjs` from [Releases](https://github.com/harlonwang43-del/chat2word/releases/latest) and run `node chat2word.mjs setup` (Antigravity only; `uninstall` reverts it). For other MCP-capable agents, `node chat2word.mjs mcp-config` prints the server entry.

If something looks off in your document, please [open an issue](https://github.com/harlonwang43-del/chat2word/issues). Feedback from DeepSeek Harness and WorkBuddy users is especially welcome.

MIT licensed. Not affiliated with Google, Anthropic, OpenAI, Tencent, DeepSeek or Microsoft.
