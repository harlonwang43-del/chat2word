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

Needs Node.js 22.20+ and git. Paste this into a terminal and pick your agent (Antigravity, Claude Code, Codex, …):

```bash
npx skills add harlonwang43-del/chat2word -g
```

Then open a **new** conversation and say:

> Export the previous conversation to Word, grouped by task.

Antigravity is the best tested: it finds the current and previous conversation by itself. Claude Code logs work but have seen less testing, and Codex logs are supported from the public format only.

Without git, or with Node.js 20, download `chat2word.mjs` from [Releases](https://github.com/harlonwang43-del/chat2word/releases/latest) and run `node chat2word.mjs setup` (Antigravity only; `uninstall` reverts it). For other MCP-capable agents, `node chat2word.mjs mcp-config` prints the server entry.

If something looks off in your document, please [open an issue](https://github.com/harlonwang43-del/chat2word/issues). Feedback from Codex users is especially welcome.

MIT licensed. The character in the logo comes from [Ma Shan Zheng](https://fonts.google.com/specimen/Ma+Shan+Zheng) (OFL). Not affiliated with Google, Anthropic, OpenAI or Microsoft.
