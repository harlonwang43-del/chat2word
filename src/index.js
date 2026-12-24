// 核心入口：不碰文件系统，Node 和浏览器都能用。读图片的办法由调用方传入。
import { isUnfinished, parseConversation, selectRounds, toRounds } from './conversation.js';
import { LAYOUTS, answerGist, buildBlocks, imageSources, roundTitle } from './layout.js';
import { STYLES } from './style.js';
import { loadImages } from './image.js';
import { renderDocx } from './docx.js';

export { LAYOUTS, STYLES, parseConversation, toRounds };

const today = () => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
function choice(value, options, what) { if (!Object.hasOwn(options, value)) throw new Error(`没有“${value}”这种${what}，可选：${Object.keys(options).join('、')}`); return value; }

/** 列出每一轮的概要，方便挑选和起标题 */
export function listRounds(input, { finalOnly } = {}) {
  const { title, messages, missingStart } = parseConversation(input);
  return { title, missingStart, rounds: toRounds(messages, { finalOnly }).map((r) => ({
    number: r.number, title: roundTitle(r) || '（无提问）', answerChars: r.answers.reduce((n, a) => n + a.text.length, 0), images: r.images.length, unfinished: isUnfinished(r), gist: answerGist(r),
  })) };
}

/**
 * @param {string|object} input 对话内容，格式见 parseConversation
 * @param {object} [options]
 * @param {'transcript'|'qa'|'article'} [options.layout] 记录式（默认）、问答式、文章式
 * @param {'document'|'markdown'} [options.style] 文档风格（默认）、保留原格式
 * @param {string|number[]} [options.rounds] 只导出部分轮次
 * @param {string} [options.title]
 * @param {Record<number, string>} [options.titles] 自定义每次问答的标题
 * @param {Record<number, string>} [options.tasks] 任务划分：键是每个任务从第几次问答开始，值是任务名
 * @param {Record<number, 'question'|'offtopic'>} [options.side] 标出插进来的提问和与任务无关的题外话；只加标记，不挪动
 * @param {boolean} [options.toc] 目录和跳转链接，记录式、问答式默认有
 * @param {boolean} [options.pageBreaks] 每一问另起一页（很短的共用一页），默认开
 * @param {boolean} [options.images] 设为 false 则不放图片
 * @param {(src: string) => Promise<Uint8Array>} [options.readImage]
 * @param {(bytes: Uint8Array) => Promise<Uint8Array>} [options.convertImage]
 * @param {boolean} [options.finalOnly] 去掉 AI 的过程说明，只留正式回答
 * @param {boolean} [options.skipUnfinished] 去掉末尾还没回答完的一轮
 * @param {boolean} [options.stripChatter] 文章式里去掉客套话
 * @param {string} [options.userName] @param {string} [options.aiName] @param {string} [options.date]
 */
export async function chatToWord(input, options = {}) {
  const layout = choice(options.layout ?? 'transcript', LAYOUTS, '版式');
  const style = choice(options.style ?? 'document', STYLES, '格式');
  const parsed = parseConversation(input);
  let all = toRounds(parsed.messages, { finalOnly: options.finalOnly });
  let skipped = null;
  if (options.skipUnfinished && all.length > 1 && isUnfinished(all.at(-1))) { skipped = all.at(-1).number; all = all.slice(0, -1); }
  const rounds = selectRounds(all, options.rounds);
  const title = options.title ?? parsed.title;
  const missingStart = !!parsed.missingStart && rounds[0]?.number === 1;
  const { blocks, removed } = buildBlocks(rounds, layout, { ...options, style, title, missingStart, date: options.date ?? today() });
  const images = options.images === false
    ? new Map(imageSources(blocks).map((src) => [src, { error: '按要求没有放图片' }]))
    : await loadImages(imageSources(blocks), { read: options.readImage, convert: options.convertImage });
  const { bytes, ...report } = await renderDocx(blocks, { title, images });
  return { bytes, rounds: rounds.map((r) => r.number), removed, skipped, missingStart, title, ...report };
}
