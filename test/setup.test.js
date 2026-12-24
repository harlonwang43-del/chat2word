import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { VERSION } from '../src/version.js';

const root = fileURLToPath(new URL('..', import.meta.url));

/** 一个干净的用户目录，里面只有刚“下载”的单个文件 */
async function machine() {
  const home = await mkdtemp(path.join(tmpdir(), '用户 目录-'));
  const download = path.join(home, 'Downloads', 'chat2word.mjs');
  await mkdir(path.dirname(download), { recursive: true });
  await copyFile(path.join(root, 'skills/chat2word/scripts/chat2word.mjs'), download);
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  delete env.ANTIGRAVITY_BRAIN;
  const run = (file, ...args) => spawnSync(process.execPath, [file, ...args], { env, encoding: 'utf8' });
  return { home, download, env, run, config: path.join(home, '.gemini', 'config', 'mcp_config.json') };
}

test('版本号一致', async () => {
  assert.equal(JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')).version, VERSION);
  assert.equal(execFileSync(process.execPath, [path.join(root, 'skills/chat2word/scripts/chat2word.mjs'), '--version'], { encoding: 'utf8' }).trim(), VERSION);
});

test('单文件：安装、按写好的配置启动并导出、更新、卸载', async (t) => {
  const m = await machine();
  assert.match(m.run(m.download, 'setup', '--skip-image-tool').stderr, /没有找到 Antigravity/);

  const before = '\uFEFF{ "mcpServers": { "别的工具": { "command": "x" } }, "other": 1 }';
  await mkdir(path.dirname(m.config), { recursive: true });
  await writeFile(m.config, before);
  const first = m.run(m.download, 'setup', '--skip-image-tool');
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /已装好/);
  const config = JSON.parse(await readFile(m.config, 'utf8'));
  assert.deepEqual([config.other, config.mcpServers['别的工具']], [1, { command: 'x' }], '别的配置不能动');
  assert.ok(existsSync(path.join(m.home, '.gemini', 'config', 'skills', 'chat2word', 'SKILL.md')));

  const logs = path.join(m.home, '.gemini', 'antigravity', 'brain', 'abcd-1', '.system_generated', 'logs');
  await mkdir(logs, { recursive: true });
  await writeFile(path.join(logs, 'transcript_full.jsonl'), [
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>什么是死锁</USER_REQUEST>' },
    { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', content: '互相等待，$P_1 \\to P_2$。' },
  ].map((x) => JSON.stringify(x)).join('\n'));
  const { command, args } = config.mcpServers.chat2word;
  const client = new Client({ name: 'test', version: '1' });
  await client.connect(new StdioClientTransport({ command, args, env: m.env }));
  t.after(() => client.close());
  const out = path.join(m.home, '导出.docx');
  const r = await client.callTool({ name: 'export_to_word', arguments: { conversation: 'latest', output_path: out } });
  assert.ok(!r.isError, r.content[0].text);
  assert.equal((await readFile(out)).subarray(0, 2).toString(), 'PK');
  await client.close();

  assert.match(m.run(args[0], 'setup', '--skip-image-tool').stdout, /已更新/);
  assert.match(m.run(args[0], 'uninstall').stdout, /已移除/);
  const after = JSON.parse(await readFile(m.config, 'utf8'));
  assert.deepEqual(after, JSON.parse(before.slice(1)), '卸载后配置和原来一样');
  assert.ok(!existsSync(path.join(m.home, '.chat2word')) && !existsSync(path.join(m.home, '.gemini', 'config', 'skills', 'chat2word')));
  assert.ok(existsSync(out), '导出过的文件不能删');
});

test('现有配置格式坏了：不碰它，也不装一半', async () => {
  const m = await machine();
  await mkdir(path.dirname(m.config), { recursive: true });
  await writeFile(m.config, '{ 坏的');
  const r = m.run(m.download, 'setup', '--skip-image-tool');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /看不懂现有的 MCP 配置/);
  assert.equal(await readFile(m.config, 'utf8'), '{ 坏的');
  assert.ok(!existsSync(path.join(m.home, '.chat2word')));
});
