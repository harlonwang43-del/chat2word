// 找到 Antigravity 存在本机的对话记录。只读，不改动任何文件。
import { readFile, readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { listRounds } from './index.js';

const roots = () => (process.env.ANTIGRAVITY_BRAIN ? [process.env.ANTIGRAVITY_BRAIN] : ['antigravity', 'antigravity-ide', 'antigravity-cli'].map((d) => path.join(homedir(), '.gemini', d, 'brain')));

/** 完整版记录优先；普通版会截断过长的内容 */
async function transcripts() {
  const found = await Promise.all(roots().map(async (root) => {
    const ids = await readdir(root).catch(() => []);
    return Promise.all(ids.map(async (id) => {
      for (const name of ['transcript_full.jsonl', 'transcript.jsonl']) {
        const file = path.join(root, id, '.system_generated', 'logs', name);
        const info = await stat(file).catch(() => null);
        if (info?.size) return { id, dir: path.join(root, id), file, time: info.mtime };
      }
      return null;
    }));
  }));
  const list = found.flat().filter(Boolean).sort((a, b) => b.time - a.time);
  if (!list.length) throw new Error(`没有找到 Antigravity 的对话记录，找过：${roots().join('；')}`);
  return list;
}

/** 最近的 limit 段用户对话。子任务也有自己的记录，但里面没有用户消息，跳过 */
async function recent(limit) {
  const out = [];
  for (const t of await transcripts()) {
    if (out.length >= limit) break;
    const text = await readFile(t.file, 'utf8').catch(() => '');
    if (/"type":\s*"USER_INPUT"/.test(text)) out.push({ ...t, text });
  }
  return out;
}

/** 附上第一个问题，方便认出是哪一段 */
export async function listConversations(limit = 10) {
  return (await recent(limit)).map((t) => {
    let rounds = [];
    try { rounds = listRounds(t.text).rounds; } catch { /* 空对话 */ }
    return { id: t.id, time: t.time, rounds: rounds.length, first: rounds[0]?.title ?? '（空）' };
  });
}

/** 只有一问、而且还没答完：说明是专门为了导出而新开的对话 */
const justOpened = (t) => { try { const { rounds } = listRounds(t.text); return rounds.length === 1 && rounds[0].unfinished; } catch { return true; } };

/** @param {string} which latest 最近的一段；previous 它之前的那一段；或对话编号（可以只写开头几位） */
export async function openConversation(which = 'latest') {
  if (which === 'latest' || which === 'previous') {
    const [current, before] = await recent(2);
    if (!current) throw new Error('没有找到用户对话');
    if (which === 'latest') {
      if (before && justOpened(current)) throw new Error('最近的一段是刚新开的对话，还没有内容。要导出之前那段，conversation 请填 previous，或用 list_conversations 找到编号');
      return current;
    }
    if (!before) throw new Error('只有一段对话，没有更早的');
    return before;
  }
  const hits = (await transcripts()).filter((t) => t.id.startsWith(which));
  if (!hits.length) throw new Error(`没有编号以 ${which} 开头的对话`);
  if (hits.length > 1) throw new Error(`有 ${hits.length} 段对话的编号以 ${which} 开头，请多写几位`);
  return { ...hits[0], text: await readFile(hits[0].file, 'utf8') };
}
