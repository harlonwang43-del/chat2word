// 命令行和 MCP 共用：读对话、导出、写文件、报告结果
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { chatToWord, listRounds } from './index.js';
import { openConversation } from './antigravity.js';
import { createImageConverter, createImageReader } from './node-images.js';

/** 给 AI 拟标题、分任务用的清单：每问一行，带回答要点 */
export function describeRounds(input, opts) {
  const { rounds, missingStart } = listRounds(input, opts);
  const lines = rounds.map((r) => `${r.number}. ${r.title}${r.images ? `（${r.images} 张图）` : ''}${r.unfinished ? '（未完成）' : ''}${r.gist ? ` → ${r.gist}` : ''}`);
  return [...lines, ...(missingStart ? ['（日志本身缺少开头，更早的内容读不到，导出时会注明）'] : [])].join('\n');
}

/** “antigravity:latest”“antigravity:编号”或普通文件路径 → { text, baseDir } */
export async function openSource(spec) {
  const m = /^antigravity(?::(.+))?$/i.exec(spec);
  if (m) { const c = await openConversation(m[1] ?? 'latest'); return { text: c.text, baseDir: c.dir, live: true, aiName: 'Antigravity' }; }
  // Claude Code、Codex 的日志如果刚写过，就是正在进行的对话，末尾没答完的一问不算
  const agent = /[\\/]\.(claude|codex)[\\/].*\.jsonl$/i.exec(path.resolve(spec))?.[1].toLowerCase();
  const live = !!agent && Date.now() - (await stat(spec)).mtimeMs < 10 * 60 * 1000;
  return { text: await readFile(spec, 'utf8'), baseDir: path.dirname(path.resolve(spec)), live, ...(agent && { aiName: agent === 'claude' ? 'Claude' : 'Codex' }) };
}

/** images：original 原图 | compact 压缩 | none 不放 */
export async function exportDocx({ text, baseDir, aiName }, output, { images = 'original', remoteImages = true, overwrite = false, ...options }) {
  if (!['original', 'compact', 'none'].includes(images)) throw new Error('图片选项应为 original、compact 或 none');
  const r = await chatToWord(text, {
    ...options, aiName: options.aiName ?? aiName, images: images !== 'none',
    readImage: createImageReader({ baseDir, remote: remoteImages }), convertImage: createImageConverter(images),
  });
  const file = path.resolve(/\.docx$/i.test(output) ? output : `${output}.docx`);
  await mkdir(path.dirname(file), { recursive: true });
  try {
    await writeFile(file, r.bytes, { flag: overwrite ? 'w' : 'wx' });
  } catch (err) {
    if (err.code === 'EEXIST') throw new Error(`文件已存在，没有覆盖：${file}`);
    if (err.code === 'EBUSY' || err.code === 'EPERM') throw new Error(`写不进去，文件可能正在 Word 里打开：${file}`);
    throw err;
  }
  return summary(file, r);
}

function ranges(numbers) {
  const out = [];
  for (const n of numbers) { const last = out.at(-1); if (last && last[1] === n - 1) last[1] = n; else out.push([n, n]); }
  return out.map(([a, b]) => (a === b ? a : `${a}-${b}`)).join('、');
}

export function summary(file, r) {
  const mb = r.bytes.length / 1024 / 1024;
  return [
    `已导出：${file}（${mb < 0.1 ? `${Math.round(r.bytes.length / 1024)} KB` : `${mb.toFixed(1)} MB`}）`,
    `包含第 ${ranges(r.rounds)} 问，共 ${r.rounds.length} 次问答${r.imageCount ? `，${r.imageCount} 张图片` : ''}`,
    ...(r.skipped ? [`第 ${r.skipped} 问还没回答完，没有放入`] : []),
    ...(r.missingStart ? ['注意：这段对话的日志本身缺少开头，更早的内容读不到，文档里已注明'] : []),
    ...(mb > 30 && r.imageCount ? ['文件比较大，主要是图片原图。想要小一点，图片选 compact（压缩）再导一次'] : []),
    ...(r.missingImages.length ? [`有 ${r.missingImages.length} 张图片没能放入，正文里留了说明：`, ...r.missingImages.map((x) => `  ${x.src}（${x.reason}）`)] : []),
    ...(r.removed.length ? ['按要求去掉的客套话：', ...r.removed.map((x) => `  第 ${x.round} 问 “${x.text}”`)] : []),
    ...(r.badMath.length ? [`有 ${r.badMath.length} 个公式转换失败，已保留 LaTeX 源码：`, ...r.badMath.map((x) => `  ${x}`)] : []),
  ].join('\n');
}
