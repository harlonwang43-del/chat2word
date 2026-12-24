// 各家 agent 的记录：找得到、认得对、不漏内容、不混进系统说明和子任务
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { strFromU8, unzipSync } from 'fflate';
import { chatToWord, parseConversation, toRounds } from '../src/index.js';
import { listConversations, openConversation, parseSpec, unpack } from '../src/sessions.js';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const jsonl = (rows) => `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;
const packs = !!zlib.zstdCompressSync;
/** 每行压成单独一帧，和追加写入的记录一样 */
const pack = (text) => Buffer.concat(text.split(/(?<=\n)/).map((l) => zlib.zstdCompressSync(Buffer.from(l), { params: { [zlib.constants.ZSTD_c_checksumFlag]: 1 } })));
async function put(file, data, minutesAgo = 0) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
  const t = new Date(Date.now() - minutesAgo * 60000); await utimes(file, t, t);
}
const words = async (text, options) => strFromU8(unzipSync((await chatToWord(text, options)).bytes)['word/document.xml']).replace(/<[^>]+>/g, '');

const T = '2026-12-24T10:00:00Z';
const item = (i) => ({ timestamp: T, type: 'event_msg', payload: { type: 'item_completed', item: i } });
const codex = (id, meta, ...rows) => jsonl([{ timestamp: T, type: 'session_meta', payload: { id, cwd: '/proj', source: 'vscode', ...meta } }, ...rows]);
const ask = (text, ...more) => item({ type: 'UserMessage', id: 'u', content: [{ type: 'text', text, text_elements: [] }, ...more] });
const say = (text, phase) => item({ type: 'AgentMessage', id: 'a', content: [{ type: 'Text', text }], phase });

test('“codex:latest”这类写法', () => {
  assert.deepEqual(parseSpec('codex:latest'), { agent: 'codex', which: 'latest' });
  assert.deepEqual(parseSpec('CodeBuddy'), { agent: 'workbuddy', which: undefined });
  for (const file of ['C:\\a\\b.jsonl', './codex.jsonl', 'chat.json', '对话.md', 'constructor']) assert.equal(parseSpec(file), null);
});

test('Codex：取用户原话，附件和截图归位，批注和写作卡片改成正文', async () => {
  const log = codex('x', {},
    { timestamp: T, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '# AGENTS.md instructions\n系统说明甲' }] } },
    ask('\n# Files mentioned by the user:\n\n## 图.png: C:/Temp/图.png\n\n## 实验 数据.csv: C:\\x\\实验 数据.csv\n\n## 长文 - 开头: C:\\x\\pasted-text.txt\n\n## My request for Codex:\n看看这张图\n', { type: 'local_image', path: 'C:\\Temp\\图.png' }),
    { timestamp: T, type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '看看这张图' }, { type: 'input_image', image_url: PNG }] } },
    say('我先看看。', 'commentary'),
    { timestamp: T, type: 'response_item', payload: { type: 'message', role: 'assistant', phase: 'commentary', content: [{ type: 'output_text', text: '我先看看。' }] } },
    say('结论如下。\n\n::code-comment{title="[P1] 少了校验" body="输入 \\"空\\" 会出错。" file="C:\\Users\\me\\a.py" start=12}\n\n::git-stage{cwd="C:\\x"}\n\n:::writing{variant="email" subject="请假"}\n老师您好\n:::', 'final_answer'));
  const { messages } = parseConversation(log);
  assert.deepEqual(messages.map((m) => [m.role, !!m.note]), [['user', false], ['assistant', true], ['assistant', false]], '同一句话不能出现两遍');
  assert.equal(messages[0].text, '看看这张图');
  assert.deepEqual(messages[0].files, ['实验 数据.csv', '粘贴的文本“长文 - 开头”'], '已经放进正文的截图不再列成附件');
  assert.equal(messages[2].text, '结论如下。\n\n- **[P1] 少了校验** 输入 "空" 会出错。（a.py 第 12 行）\n\n\n\n主题：请假\n\n老师您好');
  const gone = await chatToWord(log, { readImage: async () => { throw new Error('找不到文件'); } });
  assert.equal(gone.imageCount, 1, '临时截图被清掉后，用日志里内嵌的那份');
});

test('Codex 旧版记录：没有 phase，靠后面有没有去干活来区分过程说明', () => {
  const event = (payload) => ({ timestamp: T, type: 'event_msg', payload });
  const { messages } = parseConversation(codex('x', {}, event({ type: 'user_message', message: '改一下' }), event({ type: 'agent_message', message: '先看代码。' }), { timestamp: T, type: 'response_item', payload: { type: 'function_call', name: 'shell' } }, event({ type: 'agent_message', message: '改好了。' })));
  assert.deepEqual(messages.map((m) => [m.text, !!m.note]), [['改一下', false], ['先看代码。', true], ['改好了。', false]]);
});

test('WorkBuddy：去掉系统说明和后台通知，文件只写名字', () => {
  const m = (role, text, extra) => ({ type: 'message', role, timestamp: Date.parse(T), content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }], providerData: { ...extra } });
  const { title, messages } = parseConversation(jsonl([
    { type: 'session-meta' }, { type: 'ai-title', aiTitle: '比较两篇论文' },
    m('user', '<system-reminder data-role="user-context">\n环境说明\n</system-reminder>\n<user_query>\n@skill:"写作" @"C:\\论文\\A B.pdf" 比较一下\n</user_query>'),
    m('assistant', '我先读一下。'), { type: 'function_call', name: 'Read' }, { type: 'function_call_result' },
    m('user', '<task-notification>后台任务结束</task-notification>', { isMeta: true }), m('assistant', '区别有三点。'),
  ]));
  assert.equal(title, '比较两篇论文');
  assert.deepEqual(messages.map((x) => [x.text, !!x.note]), [['@写作 @A B.pdf 比较一下', false], ['我先读一下。', true], ['区别有三点。', false]]);
});

const dsh = (text) => jsonl([
  { type: 'session', version: 4, id: 'x', delegationDepth: 0 },
  { type: 'user/message', time: 1, data: { role: 'user', content: [{ type: 'text', text: '注入的说明' }], source: { kind: 'agent-instructions' } } },
  { type: 'user/message', time: 2, data: { role: 'user', content: [{ type: 'text', text }, { type: 'file', attachment: { name: '数据.csv' } }], source: { kind: 'user' } } },
  { type: 'assistant/message', time: 3, data: { message: { role: 'assistant', content: [{ type: 'reasoning', text: '内部思考' }, { type: 'text', text: '先看数据。' }, { type: 'tool-call', name: 'bash' }] } } },
  { type: 'assistant/message', time: 4, data: { message: { role: 'assistant', content: [{ type: 'text', text: '看完了。' }] } } },
  { type: 'session/title', time: 5, data: { title: '分析数据' } },
]);

test('DeepSeek Harness：只取用户和 AI 说的话', async () => {
  const { title, messages } = parseConversation(dsh('分析一下'));
  assert.equal(title, '分析数据');
  assert.deepEqual(messages.map((m) => [m.text, m.files.join(), !!m.note]), [['分析一下', '数据.csv', false], ['先看数据。', '', true], ['看完了。', '', false]]);
  assert.doesNotMatch(await words(dsh('分析一下')), /注入的说明|内部思考/);
});

test('在本机找到各家的对话，跳过子任务', async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), '记录 目录-'));
  const keep = { ...process.env }; t.after(() => { for (const k of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'DSH_HOME']) if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; });
  Object.assign(process.env, { CODEX_HOME: path.join(home, 'codex'), CLAUDE_CONFIG_DIR: path.join(home, 'claude'), DSH_HOME: path.join(home, 'dsh') });
  const ext = packs ? '.zst' : ''; const enc = packs ? pack : (x) => x;
  const id = (n) => `019b4f2a-000${n}-7abc-8def-0123456789ab`;
  const file = (n) => path.join(home, 'codex', 'sessions', '2026', '12', '24', `rollout-2026-12-24T10-00-0${n}-${id(n)}.jsonl`);
  await put(file(1) + ext, enc(codex(id(1), {}, ask('旧问题'), say('旧回答', 'final_answer'), ask('第二问'), say('好', 'final_answer'))), 30);
  await put(file(2) + ext, enc(codex(id(2), { source: { subagent: { other: 'guardian' } } }, ask('子任务'), say('通过', 'final_answer'))), 1);
  await put(file(3), codex(id(3), {}, ask('把上一个对话导成 Word')));
  assert.deepEqual((await listConversations('codex')).map((c) => [c.id, c.rounds]), [[id(3), 1], [id(1), 2]]);
  await assert.rejects(openConversation('codex', 'latest'), /刚新开/);
  const c = await openConversation('codex', 'previous');
  assert.deepEqual([c.id, c.dir, c.name], [id(1), '/proj', 'Codex']);
  assert.equal(toRounds(parseConversation(c.text).messages).length, 2, '分段压缩的记录要全部读到');
  assert.equal((await openConversation('codex', '019b4f2a-0001')).id, id(1));
  await assert.rejects(openConversation('codex', '019b'), /多写几位/);

  const main = '11111111-1111-4111-8111-111111111111';
  const claude = jsonl([{ type: 'user', cwd: '/p', message: { role: 'user', content: '问' } }, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '答' }] } }]);
  await put(path.join(home, 'claude', 'projects', '-p', `${main}.jsonl`), claude, 5);
  await put(path.join(home, 'claude', 'projects', '-p', main, 'subagents', 'agent-a1.jsonl'), claude);
  assert.deepEqual((await listConversations('claude')).map((x) => x.id), [main]);

  const session = path.join(home, 'dsh', 'sessions', '--p--', 'abc');
  await put(path.join(session, 'session.v3.jsonl'), dsh('升级前'), 60);
  await put(path.join(session, `session.v10.jsonl${packs ? '.zstd' : ''}`), enc(dsh('升级后')));
  assert.deepEqual((await listConversations('dsh')).map((x) => x.first), ['升级后'], '同一段对话只列一次，用最新格式的那份');
});

test('正在写入、末尾不完整的压缩记录：读到完整的部分为止', { skip: !packs && 'Node 版本不支持 zstd' }, () => {
  const whole = pack('第一行\n第二行\n第三行\n');
  assert.equal(unpack(whole).toString(), '第一行\n第二行\n第三行\n');
  assert.equal(unpack(whole.subarray(0, whole.length - 5)).toString(), '第一行\n第二行\n');
  assert.throws(() => unpack(Buffer.from('这不是压缩文件，只是普通文字')), /损坏/);
});
