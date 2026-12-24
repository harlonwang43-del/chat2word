// MCP 服务（stdio）。支持 MCP 的 agent 或 harness 都能把它当工具调用。
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { describeRounds, exportDocx, openSource } from './save.js';
import { AGENT_NAMES, describeConversations, parseSpec } from './sessions.js';
import { VERSION } from './version.js';

export async function startServer() {
const server = new McpServer({ name: 'chat2word', version: VERSION });

const source = {
  conversation: z.string().optional().describe('A conversation saved on this computer, written "<agent>:<which>", e.g. "codex:latest"; <agent> is the app you are running in: antigravity (default when omitted), codex, claude, workbuddy or dsh (DeepSeek Harness). "latest": the current conversation. "previous": the one the user was in before this one; use it when this conversation was opened just to export another. Otherwise an id or id prefix from list_conversations.'),
  path: z.string().optional().describe('Absolute path to a conversation file: JSON messages, a JSONL session log, a "User:/AI:" transcript, or plain Markdown'),
  messages: z.array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() })).optional().describe('The conversation itself. Only when no log file exists: repeating a long conversation here is slow and may alter the text.'),
  markdown: z.string().optional().describe('A single Markdown document'),
  final_only: z.boolean().optional().describe('Leave out progress notes written between tool calls. Default: keep them, in grey'),
};

async function load({ conversation, path, messages, markdown }) {
  if ([conversation, path, messages, markdown].filter((x) => x !== undefined).length !== 1) throw new Error('conversation、path、messages、markdown 四选一');
  if (conversation !== undefined) return openSource(parseSpec(conversation) ? conversation : `antigravity:${conversation}`);
  if (path !== undefined) return openSource(path);
  return { text: messages ?? [{ role: 'assistant', content: markdown }], baseDir: process.cwd() };
}

const reply = (fn) => async (args) => {
  try { return { content: [{ type: 'text', text: await fn(args) }] }; } catch (err) { return { isError: true, content: [{ type: 'text', text: err.message }] }; }
};
const readOnly = { readOnlyHint: true };

server.registerTool('list_conversations', {
  title: '列出本机的对话', description: 'List recent conversations of one agent on this computer (id, time, number of rounds, first question).',
  inputSchema: { agent: z.enum(AGENT_NAMES).default('antigravity'), limit: z.number().int().min(1).max(50).default(10) }, annotations: readOnly,
}, reply(({ agent, limit }) => describeConversations(agent, limit)));

server.registerTool('list_rounds', {
  title: '列出每次问答', description: 'List the rounds of a conversation with their automatic titles. One round = one user message plus the reply to it. Shows each question and what its reply covers, which is enough to write titles and group the rounds into tasks: do not read the log or write scripts to get more, every extra step re-reads the whole conversation.',
  inputSchema: source, annotations: readOnly,
}, reply(async (a) => {
  return `${describeRounds((await load(a)).text, { finalOnly: a.final_only })}

箭头后面是回答的要点。以上足够拟标题和划分任务，请直接调用 export_to_word，不必再读日志。`;
}));

server.registerTool('export_to_word', {
  title: '导出为 Word',
  description: 'Export an AI conversation to a .docx with a clickable table of contents, task and round titles, images, native tables and editable formulas. Nothing is dropped from the conversation unless the user asks; never decide on your own which rounds to leave out.',
  inputSchema: {
    ...source,
    output_path: z.string().describe('Where to write the .docx; use an absolute path'),
    layout: z.enum(['transcript', 'qa', 'article']).default('transcript').describe('transcript: work log, both speakers, round by round. qa: each question is a heading followed by the answer. article: answers only.'),
    style: z.enum(['document', 'markdown']).default('document').describe('document: looks like a normal Word document (bullets become paragraphs, scattered bold removed, wording unchanged). markdown: keep bullets, bold and code styling.'),
    title: z.string().optional().describe('Document title'),
    titles: z.record(z.string(), z.string()).optional().describe('Short title for each round, keyed by round number, e.g. {"1":"选题","2":"加上准确率一列"}. Say what the round changed or answered, in the language of the conversation, at most 20 characters, no numbering, no emoji.'),
    tasks: z.record(z.string(), z.string()).optional().describe('Group rounds into tasks: key = the round where the task starts, value = task name, e.g. {"1":"排查卡顿原因","5":"编写清理脚本"}. Each task runs until the next one starts, so order never changes and nothing is left out. A task is one goal the user works toward over several rounds; follow-ups, fixes and side questions stay inside it. Leave out when the whole conversation has a single goal. When the user returns to an earlier task, start a new entry named like "排查卡顿原因（续）".'),
    side: z.record(z.string(), z.enum(['question', 'offtopic'])).optional().describe('Rounds that are not steps of the task: question = the user asks only to understand something about the task; offtopic = unrelated to the task, whether a question or small talk. They stay in place, get a label, and are also listed under the table of contents.'),
    rounds: z.string().optional().describe('Only when the user asks for certain rounds, e.g. "2,4-6"'),
    images: z.enum(['original', 'compact', 'none']).default('original').describe('compact: shrink large images for a smaller file'),
    remote_images: z.boolean().default(true).describe('Download images referenced by http(s) links'),
    user_name: z.string().optional(), ai_name: z.string().optional(),
    page_breaks: z.boolean().default(true).describe('Start each round on a new page (very short rounds share one). Set false when the user wants a compact document.'),
    strip_chatter: z.boolean().optional().describe('article layout, only when the user asks: remove opening and closing pleasantries'),
    overwrite: z.boolean().default(false),
  },
}, reply(async (a) => {
  const src = await load(a);
  return exportDocx(src, a.output_path, {
    layout: a.layout, style: a.style, title: a.title, titles: a.titles, tasks: a.tasks, side: a.side, rounds: a.rounds, images: a.images, remoteImages: a.remote_images, userName: a.user_name, aiName: a.ai_name,
    finalOnly: a.final_only, stripChatter: a.strip_chatter, pageBreaks: a.page_breaks, overwrite: a.overwrite, skipUnfinished: !!src.live,
  });
}));

await server.connect(new StdioServerTransport());
}
