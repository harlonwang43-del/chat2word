import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

test('通过 MCP 列轮次、导出、拒绝覆盖', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'chat2word-'));
  const client = new Client({ name: 'test', version: '1' });
  const brain = path.join(dir, 'brain'); const logs = path.join(brain, '1234-abcd', '.system_generated', 'logs');
  await mkdir(logs, { recursive: true });
  await writeFile(path.join(logs, 'transcript_full.jsonl'), [
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>第一个问题</USER_REQUEST>' },
    { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', content: '回答一' },
    { step_index: 2, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>把对话导成 Word</USER_REQUEST>' },
    { step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', content: '好，我来导出。', tool_calls: [{ name: 'call_mcp_tool' }] },
  ].map((x) => JSON.stringify(x)).join('\n'));
  const sub = path.join(brain, '9999-sub', '.system_generated', 'logs'); // 更新、但没有用户消息的子任务，不能被当成“最近的对话”
  await mkdir(sub, { recursive: true });
  await writeFile(path.join(sub, 'transcript_full.jsonl'), JSON.stringify({ step_index: 0, source: 'MODEL', type: 'PLANNER_RESPONSE', content: '子任务' }));
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(new URL('../bin/mcp.js', import.meta.url))], env: { ...process.env, ANTIGRAVITY_BRAIN: brain } }));
  t.after(() => client.close());
  const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); return { text: r.content[0].text, isError: !!r.isError }; };

  assert.deepEqual((await client.listTools()).tools.map((x) => x.name), ['list_conversations', 'list_rounds', 'export_to_word']);
  const log = path.join(dir, 'chat.md');
  await writeFile(log, '用户：一加一？\nAI：$1+1=2$');
  assert.match((await call('list_rounds', { path: log })).text, /1\. 一加一？/);

  const out = path.join(dir, '子目录', 'a.docx');
  const first = await call('export_to_word', { path: log, output_path: out, layout: 'qa' });
  assert.equal(first.isError, false, first.text);
  assert.equal((await readFile(out)).subarray(0, 2).toString(), 'PK');
  assert.match((await call('export_to_word', { path: log, output_path: out })).text, /没有覆盖/);
  assert.equal((await call('export_to_word', { markdown: '# 合并稿', output_path: out, overwrite: true })).isError, false);
  assert.equal((await call('export_to_word', { output_path: out })).isError, true);

  assert.match((await call('list_conversations', {})).text, /1234-abcd.*2 问.*第一个问题/);
  assert.match((await call('list_rounds', { conversation: 'latest' })).text, /1\. 第一个问题 → 回答一\n2\. 把对话导成 Word（未完成）/);
  const own = await call('export_to_word', { conversation: 'latest', output_path: path.join(dir, 'b.docx'), titles: { 1: '自拟标题' }, tasks: { 1: '一个任务' }, side: { 1: 'question' } });
  assert.equal(own.isError, false, own.text);
  assert.match(own.text, /包含第 1 问[\s\S]*第 2 问还没回答完/);

  // 新开一段对话，让它导出上一段
  await new Promise((r) => setTimeout(r, 20));
  const fresh = path.join(brain, '5678-new', '.system_generated', 'logs');
  await mkdir(fresh, { recursive: true });
  await writeFile(path.join(fresh, 'transcript_full.jsonl'), JSON.stringify({ step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>把上一个对话导成 Word</USER_REQUEST>' }));
  const wrong = await call('list_rounds', { conversation: 'latest' });
  assert.ok(wrong.isError && /previous/.test(wrong.text), wrong.text);
  assert.match((await call('list_rounds', { conversation: 'previous' })).text, /第一个问题/);
  assert.equal((await call('export_to_word', { conversation: 'previous', output_path: path.join(dir, 'c.docx') })).isError, false);
});
