// 找到各家 agent 存在本机的对话记录。只读，不改动任何文件。
import { open, readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { listRounds } from './index.js';
import { parseConversation } from './conversation.js';

const under = (...parts) => path.join(homedir(), ...parts);
const codexHome = () => process.env.CODEX_HOME || under('.codex');
export const dshHome = () => process.env.DSH_HOME || under('.dsh');

/**
 * roots 记录所在的文件夹，depth 往下找几层，pick 从相对路径认出记录文件和编号，不是就返回空。
 * mine 看开头第一行，排除 agent 自己派出去的子任务。
 */
const AGENTS = {
  antigravity: {
    name: 'Antigravity', roots: () => (process.env.ANTIGRAVITY_BRAIN ? [process.env.ANTIGRAVITY_BRAIN] : ['antigravity', 'antigravity-ide', 'antigravity-cli'].map((d) => under('.gemini', d, 'brain'))),
  },
  codex: {
    name: 'Codex', roots: () => [path.join(codexHome(), 'sessions'), path.join(codexHome(), 'archived_sessions')], depth: 4,
    pick: (p) => /rollout-.*?([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl(\.zst)?$/i.exec(p)?.[1],
    mine: ({ payload: p = {} }) => typeof p.source !== 'object' && !p.parent_thread_id,
  },
  claude: {
    name: 'Claude', roots: () => [path.join(process.env.CLAUDE_CONFIG_DIR || under('.claude'), 'projects')], depth: 2,
    pick: (p) => /^[^/]+\/([0-9a-f]{8}-[0-9a-f-]{27})\.jsonl$/i.exec(p)?.[1],
  },
  workbuddy: {
    name: 'WorkBuddy', roots: () => ['.workbuddy', '.workbuddy-ai', '.codebuddy'].map((d) => under(d, 'projects')), depth: 2,
    pick: (p) => /^[^/]+\/([0-9a-z-]{8,})\.jsonl$/i.exec(p)?.[1],
  },
  dsh: {
    name: 'DeepSeek', roots: () => [path.join(dshHome(), 'sessions')], depth: 3,
    pick: (p) => /^[^/]+\/([^/]+)\/session(\.v\d+)?\.jsonl(\.zstd)?$/.exec(p)?.[1],
    mine: (header) => header.origin !== 'subagent' && !header.delegationDepth,
  },
};
const ALIAS = { codebuddy: 'workbuddy', deepseek: 'dsh', 'claude-code': 'claude' };
export const AGENT_NAMES = Object.keys(AGENTS);

/** “codex:latest” → { agent: 'codex', which: 'latest' }；不是这种写法就返回 null */
export function parseSpec(spec) {
  const m = /^([a-z-]+)(?::(.+))?$/i.exec(spec);
  const agent = m && (ALIAS[m[1].toLowerCase()] ?? m[1].toLowerCase());
  return agent && Object.hasOwn(AGENTS, agent) ? { agent, which: m[2] } : null;
}

const isPacked = (file) => /\.zstd?$/i.test(file);
function needZstd() {
  if (!zlib.zstdDecompressSync) throw new Error(`这份记录是压缩过的，读它需要 Node.js 22.15 以上，现在是 ${process.versions.node}`);
}

/** 从 at 开始的这一段 zstd 帧到哪里结束。数据不完整（正在写入）就返回 null */
function frameEnd(data, at) {
  if (at + 9 > data.length) return null;
  const magic = data.readUInt32LE(at);
  if (magic >>> 4 === 0x184d2a5) return at + 8 + data.readUInt32LE(at + 4); // 可跳过的帧
  if (magic !== 0xfd2fb528) throw new Error('压缩的记录文件损坏');
  const flags = data[at + 4]; const single = (flags >> 5) & 1;
  let p = at + 5 + (single ? 0 : 1) + [0, 1, 2, 4][flags & 3] + [single ? 1 : 0, 2, 4, 8][flags >> 6];
  for (let last = false; !last;) {
    if (p + 3 > data.length) return null;
    const head = data.readUIntLE(p, 3); last = !!(head & 1);
    p += 3 + (((head >> 1) & 3) === 1 ? 1 : head >> 3);
  }
  p += (flags >> 2) & 1 ? 4 : 0;
  return p <= data.length ? p : null;
}

/** Node 自带的解压只解第一帧，而这类记录每次追加写入都会多一帧，得逐帧解开 */
export function unpack(data) {
  needZstd();
  const out = [];
  for (let at = 0; at < data.length;) {
    const end = frameEnd(data, at);
    if (end === null) break;
    if (data.readUInt32LE(at) === 0xfd2fb528) out.push(zlib.zstdDecompressSync(data.subarray(at, end)));
    at = end;
  }
  return Buffer.concat(out);
}

/** 读记录文件，压缩过的自动解开 */
export async function readLog(file) {
  const data = await readFile(file);
  return (isPacked(file) ? unpack(data) : data).toString('utf8');
}

/** 只读第一行，避免为了排除子任务把几十 MB 的记录都解开 */
async function firstLine(file) {
  const handle = await open(file);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(512 * 1024), 0, 512 * 1024, 0);
    let head = buffer.subarray(0, bytesRead);
    if (isPacked(file)) needZstd();
    if (isPacked(file)) head = await new Promise((resolve) => {
      const chunks = []; const z = zlib.createZstdDecompress();
      z.on('data', (c) => { chunks.push(c); if (c.includes(10)) { resolve(Buffer.concat(chunks)); z.destroy(); } });
      z.on('error', () => resolve(Buffer.concat(chunks))); z.on('end', () => resolve(Buffer.concat(chunks)));
      z.end(head);
    });
    return JSON.parse(head.toString('utf8').split('\n', 1)[0]);
  } finally { await handle.close(); }
}

async function walk(root, depth, rel = '') {
  const entries = await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
  const out = await Promise.all(entries.map((e) => {
    const p = rel ? `${rel}/${e.name}` : e.name;
    return e.isDirectory() ? (depth > 1 ? walk(root, depth - 1, p) : []) : [p];
  }));
  return out.flat();
}

/** Antigravity 每段对话一个文件夹。完整版记录优先；普通版会截断过长的内容 */
async function antigravityLogs(root) {
  const ids = await readdir(root).catch(() => []);
  return Promise.all(ids.map(async (id) => {
    for (const name of ['transcript_full.jsonl', 'transcript.jsonl']) {
      const file = path.join(root, id, '.system_generated', 'logs', name);
      const info = await stat(file).catch(() => null);
      if (info?.size) return { id, dir: path.join(root, id), file, time: info.mtime };
    }
    return null;
  }));
}

async function agentLogs(agent, root) {
  const { depth, pick } = AGENTS[agent];
  const hits = new Map();
  for (const p of await walk(root, depth)) {
    const id = pick(p);
    // 同一段对话升级格式后会留下旧文件，用文件名里版本号最大的
    if (id && (!hits.has(id) || p.localeCompare(hits.get(id), 'en', { numeric: true }) > 0)) hits.set(id, p);
  }
  return Promise.all([...hits].map(async ([id, p]) => {
    const file = path.join(root, p);
    const info = await stat(file).catch(() => null);
    return info?.size ? { id, file, time: info.mtime } : null;
  }));
}

async function logs(agent) {
  const roots = AGENTS[agent].roots();
  const found = await Promise.all(roots.map((root) => (agent === 'antigravity' ? antigravityLogs(root) : agentLogs(agent, root))));
  const list = found.flat().filter(Boolean).sort((a, b) => b.time - a.time);
  if (!list.length) throw new Error(`没有找到 ${AGENTS[agent].name} 的对话记录，找过：${roots.join('；')}`);
  return list;
}

/** AI 写的图片相对路径，是相对它当时的工作文件夹 */
function workingDir(text) {
  const m = /"cwd":("(?:[^"\\]|\\.)*")/.exec(text);
  try { return m ? JSON.parse(m[1]) : undefined; } catch { return undefined; }
}
const withDir = (log, text) => ({ ...log, text, dir: log.dir ?? workingDir(text) ?? path.dirname(log.file) });

/** 最近的 limit 段用户对话。子任务也有自己的记录，但里面没有用户说的话，跳过 */
async function recent(agent, limit) {
  const out = []; const { mine } = AGENTS[agent];
  for (const log of await logs(agent)) {
    if (out.length >= limit) break;
    if (mine) { const head = await firstLine(log.file).catch((err) => { if (/Node\.js/.test(err.message)) throw err; return null; }); if (!head || !mine(head)) continue; }
    const text = await readLog(log.file).catch(() => '');
    try { if (parseConversation(text).messages.some((m) => m.role === 'user')) out.push(withDir(log, text)); } catch { /* 空对话或读不懂 */ }
  }
  return out;
}

/** 附上第一个问题，方便认出是哪一段 */
export async function listConversations(agent = 'antigravity', limit = 10) {
  return (await recent(agent, limit)).map((t) => {
    const { rounds } = listRounds(t.text);
    return { id: t.id, time: t.time, rounds: rounds.length, first: rounds[0]?.title ?? '（空）' };
  });
}

/** 编号写到能区分就行；v7 编号的开头是时间，要多写几位 */
export const shortId = (id) => id.slice(0, id[14] === '7' ? 13 : 8);

export async function describeConversations(agent, limit) {
  return (await listConversations(agent, limit)).map((c) => `${shortId(c.id)}  ${c.time.toLocaleString('sv').slice(0, 16)}  ${String(c.rounds).padStart(3)} 问  ${c.first}`).join('\n') || '没有找到用户对话';
}

/** 只有一问、而且还没答完：说明是专门为了导出而新开的对话 */
const justOpened = (t) => { const { rounds } = listRounds(t.text); return rounds.length === 1 && rounds[0].unfinished; };

/**
 * @param {string} agent
 * @param {string} which latest 最近的一段；previous 它之前的那一段；或对话编号（可以只写开头几位）
 */
export async function openConversation(agent, which = 'latest') {
  const { name } = AGENTS[agent];
  if (which === 'latest' || which === 'previous') {
    const [current, before] = await recent(agent, 2);
    if (!current) throw new Error('没有找到用户对话');
    if (which === 'latest') {
      if (before && justOpened(current)) throw new Error('最近的一段是刚新开的对话，还没有内容。要导出之前那段，请用 previous，或先列出对话找到编号');
      return { ...current, name };
    }
    if (!before) throw new Error('只有一段对话，没有更早的');
    return { ...before, name };
  }
  const hits = (await logs(agent)).filter((t) => t.id.startsWith(which));
  if (!hits.length) throw new Error(`没有编号以 ${which} 开头的对话`);
  if (hits.length > 1) throw new Error(`有 ${hits.length} 段对话的编号以 ${which} 开头，请多写几位`);
  return { ...withDir(hits[0], await readLog(hits[0].file)), name };
}

/** 从文件路径认出是哪家的记录 */
export function agentOfFile(file) {
  const full = path.resolve(file);
  const agent = AGENT_NAMES.find((a) => a !== 'antigravity' && AGENTS[a].roots().some((r) => full.startsWith(r + path.sep)));
  return agent && AGENTS[agent].name;
}
export { workingDir };
