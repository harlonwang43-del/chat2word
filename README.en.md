<img src="assets/logo.svg" width="88" alt="">

# 成章 chat2word

Export your AI agent conversations to a Word document you can actually hand to someone, with no Markdown debris.

[中文](README.md)

![Exported document with a two-level table of contents, highlighted questions, images and formulas](docs/preview.png)

- **Grouped by task**: long conversations become tasks and questions, with a clickable table of contents.
- **Original images** in place, both the ones you uploaded and the ones the AI made.
- **Editable formulas**: LaTeX becomes native Word equations.
- **Nothing is dropped** by default. The AI only writes titles and groups rounds; it never touches the text.
- **Local conversion**: this tool uploads nothing. When you ask your agent to write titles, it does see each question and a short excerpt of each answer, so those go to the AI service you already use. The command line avoids that.

Labels inside the document ("目录", "上一问", …) are currently in Chinese. If you need another language, please open an issue.

## Install

Needs Node.js 22.20+ and git. Run this and pick your agent (Antigravity, Claude Code, Codex, …):

```bash
npx skills add harlonwang43-del/chat2word -g
```

Then open a **new** conversation and say:

> Export the previous conversation to Word, grouped by task.

Antigravity is the best tested: it finds the current and previous conversation by itself. Claude Code logs work but have seen less testing, and Codex logs are supported from the public format only.

Without git, or with Node.js 20, download `chat2word.mjs` from [Releases](https://github.com/harlonwang43-del/chat2word/releases/latest) and run `node chat2word.mjs setup` (Antigravity only; `uninstall` reverts it). For other MCP-capable agents, `node chat2word.mjs mcp-config` prints the server entry.

MIT licensed. Not affiliated with Google, Anthropic, OpenAI or Microsoft.
