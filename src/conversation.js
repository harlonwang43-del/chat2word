// 各种来源的对话 → 统一格式
// { title, messages: [{ role: 'user' | 'assistant', text, note?, time?, quotes?, images: [{ src, alt? }], files: [name] }] }
// note 表示 AI 边干活边说的过程说明，不是最后的正式回答。

const ROLES = { user: 'user', human: 'user', assistant: 'assistant', ai: 'assistant', model: 'assistant' };
const TOOL_USE = /^(tool_use|function_call|custom_tool_call|local_shell_call)$/;

/** 各家 harness 塞进用户消息里的系统内容，不是用户写的 */
const HARNESS_TAGS = /<(system-reminder|command-name|command-message|command-args|local-command-stdout|local-command-caveat|environment_context|user_instructions|turn_aborted|in-app-browser-context|current_time|manually_attached_skills)(?: [^>\n]*)?>[\s\S]*?<\/\1>/g;

const baseName = (p) => String(p).split(/[\\/]/).pop();
const isImage = (mime) => /^image\//.test(mime || '');

/** 一条消息的内容可能是字符串，也可能是文字、图片、附件、工具调用混排的数组 */
function readContent(content) {
  const out = { texts: [], images: [], files: [], toolUse: false };
  if (typeof content === 'string') { out.texts.push(content); return out; }
  for (const b of Array.isArray(content) ? content : []) {
    if (typeof b === 'string') out.texts.push(b);
    else if (!b) continue;
    else if (['text', 'input_text', 'output_text'].includes(b.type) || (b.type === undefined && typeof b.text === 'string') || b.type === 'Text') out.texts.push(b.text || '');
    else if (b.type === 'image' && b.source) out.images.push({ src: b.source.type === 'base64' ? `data:${b.source.media_type};base64,${b.source.data}` : b.source.url }); // Anthropic
    else if (b.type === 'image_url' || b.type === 'input_image') out.images.push({ src: b.image_url?.url ?? b.image_url }); // OpenAI
    else if (b.type === 'image_blob_ref' && b.blob_path) out.images.push({ src: b.blob_path }); // WorkBuddy
    else if (b.type === 'local_image') out.images.push({ src: b.path }); // Codex
    else if (b.type === 'image' && b.attachment) out.images.push({ src: `dsh:${b.attachment.attachmentId}`, alt: b.attachment.name }); // DeepSeek Harness
    else if (b.type === 'image' && (b.url || b.path || b.image_url)) out.images.push({ src: b.url || b.path || b.image_url, alt: b.alt });
    else if (isImage(b.inlineData?.mimeType)) out.images.push({ src: `data:${b.inlineData.mimeType};base64,${b.inlineData.data}` }); // Gemini
    else if (['document', 'file', 'input_file'].includes(b.type)) out.files.push(b.title || b.filename || b.file?.filename || b.attachment?.name || '附件');
    else if (TOOL_USE.test(b.type) || b.type === 'tool-call') out.toolUse = true;
  }
  out.images = out.images.filter((i) => i.src);
  return out;
}

function build(role, { texts, images = [], files = [] }, extra) {
  let text = texts.filter(Boolean).join('\n\n');
  if (role === 'user') text = text.replace(HARNESS_TAGS, '');
  text = text.trim();
  return text || images.length || files.length ? { role, text, images, files, ...extra } : null;
}

const isAntigravity = (rows) => rows.some((r) => r && r.step_index !== undefined && r.source && r.type);

/** 语音对话的记录：[时间] user: "…"，用户说的话也在里面，不能丢 */
const spoken = (block) => block.replace(/^\[\d{4}-[^\]\n]*\]\s*(user|talker):\s*"?(.*?)"?\s*$/gim, (_, who, words) => `${/user/i.test(who) ? '我（语音）' : '语音助手'}：${words}`).trim();

/** Antigravity 在用户原话外面包了标签，外面还会附系统说明；只取原话 */
function antigravityRequest(content = '') {
  const inner = [...content.matchAll(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/g)].map((m) => m[1]);
  return (inner.length ? inner.join('\n\n') : content)
    .replace(/<voice_instructions>[\s\S]*?<\/voice_instructions>/g, '')
    .replace(/<talker_agent_context>([\s\S]*?)<\/talker_agent_context>/g, (_, block) => spoken(block));
}

/** 用户选中一段文字再提问时，正文里只有 @[Quote]，原文写在附注里 */
function antigravityQuotes(content = '') {
  return [...content.matchAll(/^@\[Quote\] is a \[Text Block\]:\n([\s\S]*?)(?=\n+(?:The user(?:'s| has)|You can embed)|\n@\[[^\]\n]*\] is a \[|\n?<\/ADDITIONAL_METADATA>)/gm)].map((m) => m[1].trim()).filter(Boolean);
}

/** Antigravity 的 transcript.jsonl：每行一个步骤，偶尔不按顺序写入 */
function fromAntigravity(rows) {
  return [...rows].sort((a, b) => a.step_index - b.step_index).map((r) => {
    if (r.type === 'USER_INPUT') {
      const media = (r.media || []).filter((m) => m?.uri);
      // 系统说明里写着上传前的文件名，比 media_1795….pdf 好认
      const original = new Map([...String(r.content).matchAll(/"([^"\n]+)"\s*\(uploaded as "([^"\n]+)"\)/g)].map((m) => [baseName(m[1]), m[2]]));
      const quotes = antigravityQuotes(r.content);
      const text = antigravityRequest(r.content);
      return build('user', {
        texts: [quotes.length ? text.replace(/^\s*@\[Quote\]\s*/, '').replace(/@\[Quote\]/g, '〔引用〕') : text],
        images: media.filter((m) => isImage(m.mime_type)).map((m) => ({ src: m.uri })),
        files: media.filter((m) => !isImage(m.mime_type)).map((m) => (/^audio\//.test(m.mime_type) ? '语音' : original.get(baseName(m.uri)) ?? baseName(m.uri))),
      }, { time: r.created_at, ...(quotes.length && { quotes }) });
    }
    if (r.type === 'PLANNER_RESPONSE') return build('assistant', { texts: [r.content] }, { time: r.created_at, note: !!r.tool_calls?.length });
    return null; // 工具结果、系统消息、检查点
  }).filter(Boolean);
}

const isCodex = (rows) => rows.some((r) => r?.payload && /^(session_meta|event_msg|response_item)$/.test(r.type));

/** Codex 桌面版会在用户的话前面附上文件清单、浏览器页面、引用的对话，用户自己写的在 My request 后面 */
function codexRequest(text) {
  const cut = /^\s*(# Files mentioned by the user:|# In app browser:|<in-app-browser-context|## Referenced ChatGPT|# Context from my IDE)/.test(text) && /^## My request(?: for Codex)?:[ \t]*\n?/m.exec(text);
  if (!cut) return { text, files: [] };
  const head = text.slice(0, cut.index);
  const files = [...head.matchAll(/^## (.+?): ((?:[A-Za-z]:[\\/]|\/|~).*)$/gm)].map(([, name, path]) => ({ path, name: /pasted-text[^\\/]*\.txt$/.test(path) ? `粘贴的文本“${[...name].slice(0, 30).join('')}”` : name }));
  for (const [, title] of head.matchAll(/^\{.*?"title":("(?:[^"\\]|\\.)*")/gm)) files.push({ name: `引用的 ChatGPT 对话“${JSON.parse(title)}”` });
  return { text: text.slice(cut.index + cut[0].length), files };
}

/**
 * ::code-comment{…} 在 Codex 里显示成批注卡片，改写成普通段落；其他 ::指令 是界面按钮，去掉。
 * :::writing{…} 和收尾的 ::: 是写作卡片的边框，只去边框，留下里面的内容和邮件主题。
 */
const codexAnswer = (text) => text.replace(/^:::[a-z-]*(?:\{(.*)\})?[ \t]*$/gm, (_, attrs = '') => { const m = /subject="([^"]*)"/.exec(attrs); return m ? `主题：${m[1]}\n` : ''; }).replace(/^::([a-z-]+)\{(.*)\}[ \t]*$/gm, (_, name, body) => {
  if (name !== 'code-comment') return '';
  const a = Object.fromEntries([...body.matchAll(/(\w+)=(?:"((?:[^"\\]|\\(?!")|\\")*)"|(\S+))/g)].map((m) => [m[1], (m[2] ?? m[3]).replace(/\\"/g, '"')]));
  return `- **${a.title ?? '批注'}** ${a.body ?? ''}${a.file ? `（${baseName(a.file)}${a.start ? ` 第 ${a.start} 行` : ''}）` : ''}`;
});

const CODEX_WORK = /^(CommandExecution|FileChange|McpToolCall|DynamicToolCall|WebSearch|Extension|ImageView)$/;

/** Codex 的 rollout 记录。同一句话会记两遍：界面事件和发给模型的内容，优先用界面事件，里面没有掺系统说明 */
function fromCodex(rows) {
  const items = rows.filter((r) => r?.type === 'event_msg' && r.payload?.item);
  const legacy = rows.filter((r) => r?.type === 'event_msg' && /^(user|agent)_message$/.test(r.payload?.type));
  const messages = [];
  // 粘贴的截图记的是临时文件，过期会被清掉；发给模型的那份内嵌在日志里，数量对得上就拿来兜底
  const inline = rows.filter((r) => r?.type === 'response_item' && r.payload?.role === 'user').flatMap((r) => readContent(r.payload.content).images.map((i) => i.src));
  const pasted = [];
  const same = (p) => String(p).replace(/^file:\/\/\/?/, '').replace(/\\/g, '/').toLowerCase();
  const user = (content, time) => {
    const { text, files } = codexRequest(content.texts.join('\n\n'));
    const shown = new Set(content.images.map((i) => same(i.src)));
    pasted.push(...content.images);
    messages.push(build('user', { texts: [text], images: content.images, files: files.filter((f) => !shown.has(same(f.path))).map((f) => f.name) }, { time }));
  };
  const agent = (text, time, phase) => messages.push(build('assistant', { texts: [codexAnswer(text)] }, { time, note: phase === 'commentary', phase }));
  if (items.some((r) => r.payload.item.type === 'UserMessage')) {
    for (const { timestamp, payload: { item } } of items) {
      if (item.type === 'UserMessage') user(readContent(item.content), timestamp);
      else if (item.type === 'AgentMessage') agent(readContent(item.content).texts.join('\n\n'), timestamp, item.phase);
      else if (item.type === 'Plan') agent(item.text ?? '', timestamp, 'final_answer');
      else if (item.type === 'ImageGeneration' && item.saved_path) agent(`![生成的图片](<${item.saved_path}>)`, timestamp, 'final_answer');
      // 旧版本没有 phase：后面又去干活了，说明前面只是过程说明
      else if (CODEX_WORK.test(item.type)) for (let i = messages.length - 1; i >= 0 && messages[i]?.role !== 'user'; i--) if (messages[i] && !messages[i].phase) messages[i].note = true;
    }
  } else if (legacy.some((r) => r.payload.type === 'user_message')) {
    for (const { timestamp, payload: p } of rows.filter((r) => r?.payload)) {
      if (p.type === 'user_message') user({ texts: [p.message ?? ''], images: [...(p.images || []), ...(p.local_images || [])].map((src) => ({ src })) }, timestamp);
      else if (p.type === 'agent_message') agent(p.message ?? '', timestamp, p.phase);
      else if (TOOL_USE.test(p.type)) for (let i = messages.length - 1; i >= 0 && messages[i]?.role !== 'user'; i--) if (messages[i] && !messages[i].phase) messages[i].note = true;
    }
  } else return fromRecords(rows.filter((r) => !/^# AGENTS\.md instructions/.test(r.payload?.content?.[0]?.text ?? '')));
  if (inline.length === pasted.length) pasted.forEach((image, i) => { image.fallback = inline[i]; });
  return messages.filter(Boolean).map(({ phase, ...m }) => m);
}

const isDsh = (rows) => rows.some((r) => r?.type === 'user/message' && r.data);

/** DeepSeek Harness 的事件记录。注入的说明、压缩摘要也是 user/message，来源写的不是 user */
function fromDsh(rows) {
  return rows.map((r) => {
    if (r?.type === 'user/message' && (r.data.source?.kind ?? 'user') === 'user') return build('user', readContent(r.data.content), { time: r.time });
    if (r?.type === 'assistant/message') { const c = readContent(r.data.message?.content); return build('assistant', c, { time: r.time, note: c.toolUse }); }
    return null;
  }).filter(Boolean);
}

/** WorkBuddy / CodeBuddy：用户原话在 user_query 里，@"路径" 在界面上显示成文件名 */
const buddyRequest = (text) => ([...text.matchAll(/<user_query>([\s\S]*?)<\/user_query>/g)].at(-1)?.[1] ?? text)
  .replace(/@(?:skill:)?"([^"\n]+)"/g, (_, p) => `@${p.replace(/[\\/]+$/, '').split(/[\\/]+/).pop()}`).replace(/@skill:(?=\S)/g, '@');

/** OpenAI / Anthropic 消息数组，以及 Claude Code、WorkBuddy 一类每行一条的会话记录 */
function fromRecords(rows) {
  const messages = [];
  for (const raw of rows) {
    const m = raw?.message ?? raw?.payload ?? raw;
    if (!m || raw?.isMeta || raw?.isSidechain || raw?.isCompactSummary || raw?.providerData?.isMeta) continue; // 自动压缩时写的摘要不是用户说的话
    const role = ROLES[String(m.role ?? '').toLowerCase()];
    const content = readContent(m.content ?? m.parts ?? m.text);
    if (role) {
      if (role === 'user' && raw.providerData) content.texts = content.texts.map(buddyRequest);
      if (Array.isArray(m.images)) content.images.push(...m.images.map((i) => (typeof i === 'string' ? { src: i } : i)));
      const msg = build(role, content, { time: raw.timestamp ?? raw.created_at ?? m.time, ...(m.note && { note: true }), ...(Array.isArray(m.quotes) && { quotes: m.quotes }) });
      if (msg) messages.push(msg);
    }
    // 后面又去调用了工具，说明前面这几句只是过程说明
    if (TOOL_USE.test(m.type) || (role === 'assistant' && (content.toolUse || m.tool_calls?.length))) {
      for (let i = messages.length - 1; i >= 0 && messages[i].role === 'assistant'; i--) messages[i].note = true;
    }
  }
  return messages;
}

const USER_WORDS = '用户|我|你|提问|问|User|Human|You|Q';
const AI_WORDS = 'AI|助手|回答|答|Assistant|Claude|ChatGPT|DeepSeek|Gemini|Kimi|豆包|A';
const SPEAKER = new RegExp(`^(?:#{1,6}\\s*)?(?:\\*\\*)?\\s*(?:(${USER_WORDS})|(${AI_WORDS}))\\s*(?:\\*\\*)?\\s*(?:[：:]\\s*(?:\\*\\*)?\\s*(.*)|)$`, 'i');

function parseTranscript(text) {
  const messages = []; let fence = null;
  for (const line of text.split('\n')) {
    const f = /^\s*(```+|~~~+)/.exec(line);
    if (f) fence = fence ? (line.trim().startsWith(fence) ? null : fence) : f[1];
    const m = !fence && !f && SPEAKER.exec(line);
    // 单独成行的“我”“答”要么带标题/加粗标记，要么带冒号，否则当正文
    if (m && (/^(#|\*\*)/.test(line) || /[：:]/.test(line))) messages.push({ role: m[1] ? 'user' : 'assistant', text: m[3] || '' });
    else if (messages.length) messages.at(-1).text += `\n${line}`;
    else if (line.trim()) return null;
  }
  const list = messages.map((m) => ({ ...m, text: m.text.trim(), images: [], files: [] })).filter((m) => m.text);
  for (const m of list.filter((x) => x.role === 'user')) {
    // 文本里的用户图片写成 ![说明](路径)，挪到附件位置
    m.text = m.text.replace(/!\[([^\]\n]*)\]\(((?:[^()\n]|\([^()\n]*\))+)\)/g, (_, alt, src) => { m.images.push({ src: src.trim(), alt }); return ''; }).trim();
  }
  return new Set(list.map((m) => m.role)).size === 2 ? list : null;
}

function tryJson(s) { try { return JSON.parse(s); } catch { return undefined; } }

/**
 * 支持：消息数组或 { title, messages } 的 JSON；每行一条的 JSONL 会话记录（Antigravity、Claude Code 等）；
 * 带“用户：/ AI：”标记的文本；普通 Markdown（当作一条 AI 回答）。
 * @param {string | object} input
 */
export function parseConversation(input) {
  let data = input;
  if (typeof input === 'string') {
    const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
    if (!text) throw new Error('输入是空的');
    data = /^[[{]/.test(text) ? tryJson(text) : undefined;
    if (data === undefined && text[0] === '{') {
      const lines = text.split('\n').filter((l) => l.trim()).map(tryJson);
      if (lines.some((l) => l !== undefined)) data = lines.filter((l) => l !== undefined);
    }
    if (data === undefined) return { messages: parseTranscript(text) || [{ role: 'assistant', text, images: [], files: [] }] };
  }
  const list = Array.isArray(data) ? data : Array.isArray(data?.messages) ? data.messages : [data];
  const antigravity = isAntigravity(list);
  const messages = antigravity ? fromAntigravity(list) : isCodex(list) ? fromCodex(list) : isDsh(list) ? fromDsh(list) : fromRecords(list);
  if (!messages.length) throw new Error('没有找到对话消息：每条需要有 role（user / assistant）和 content');
  // 第一步的编号不是 0，或 Claude Code 日志一上来就是回答，说明日志本身就缺了开头
  const missingStart = antigravity ? Math.min(...list.map((r) => r.step_index)) > 0 : messages[0].role === 'assistant' && list.some((r) => r?.uuid);
  const named = Array.isArray(data) ? list.findLast((r) => (r?.type === 'ai-title' && r.aiTitle) || (r?.type === 'session/title' && r.data?.title)) : null;
  return { title: Array.isArray(data) ? named?.aiTitle ?? named?.data.title : data.title, messages, missingStart };
}

/** 一问一答算一轮；用户连发的几条合并到同一轮 */
export function toRounds(messages, { finalOnly = false } = {}) {
  const rounds = [];
  for (const m of messages) {
    let r = rounds.at(-1);
    if (!r || (m.role === 'user' && r.answers.length)) { r = { number: rounds.length + 1, question: '', quotes: [], images: [], files: [], time: m.time, answers: [] }; rounds.push(r); }
    if (m.role === 'user') {
      r.question = [r.question, m.text].filter(Boolean).join('\n\n');
      r.quotes.push(...(m.quotes || [])); r.images.push(...(m.images || [])); r.files.push(...(m.files || []));
    } else r.answers.push(m);
  }
  if (finalOnly) for (const r of rounds) { const last = r.answers.filter((a) => !a.note); r.answers = last.length ? last : r.answers.slice(-1); }
  return rounds;
}

/** AI 还没给出正式回答的轮次，多半就是正在进行的这一轮 */
export const isUnfinished = (round) => !round.answers.some((a) => !a.note);

/** "2,4-6" 或 [2,4,5,6] → 选中的轮次 */
export function selectRounds(rounds, spec) {
  if (spec == null || spec === '') return rounds;
  const wanted = new Set();
  for (const part of Array.isArray(spec) ? spec.map(String) : String(spec).split(/[,，]/)) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!m) throw new Error(`看不懂的写法：“${part}”，应为 2 或 4-6 这样`);
    const [from, to] = [+m[1], +(m[2] ?? m[1])];
    if (from < 1 || to > rounds.length || from > to) throw new Error(`第 ${part.trim()} 问超出范围，这段对话共 ${rounds.length} 问`);
    for (let i = from; i <= to; i++) wanted.add(i);
  }
  return rounds.filter((r) => wanted.has(r.number));
}
