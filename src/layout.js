// 三种版式：transcript 记录式、qa 问答式、article 文章式。输入轮次，输出内容块。
// 原则：默认一个字都不删。想找最新改动，靠每轮的标题、目录和跳转链接。
import { looksPasted, parseMarkdown, plainText } from './markdown.js';
import { toDocumentStyle, withoutEmoji } from './style.js';

export const LAYOUTS = { transcript: '记录式', qa: '问答式', article: '文章式' };

/** 整体平移标题级别，让最高一级落在 base */
function shiftHeadings(blocks, base) {
  const min = Math.min(...blocks.filter((b) => b.type === 'heading').map((b) => b.level));
  return blocks.map((b) => (b.type === 'heading' ? { ...b, level: Math.min(6, b.level - min + base) } : b));
}

const OPENING = /^(好的|好[，,！!]|当然|没问题|明白|收到|可以[，,！!]|Sure\b|Of course|Certainly|Absolutely|Great question)/i;
const CLOSING = /^(需要我|要不要|如果(你|您)(还|想|需要|有)|希望(这|对|以上)|有(什么|任何)(问题|疑问)|随时|Let me know|Would you like|Hope this|If you (want|need|have|'d like))|(吗|呢)[？?]$/i;
const isSources = (b) => b.type === 'paragraph' && /^(Sources|参考来源|来源|参考资料)[：:]?$/i.test(plainText(b.inlines));

/** 用户明确要求时才去掉开头结尾的客套话，并记下删了什么 */
function stripChatter(blocks, removed, number) {
  const out = [...blocks];
  const text = (b) => (b?.type === 'paragraph' ? plainText(b.inlines) : '');
  const drop = (b) => { removed.push({ round: number, text: text(b) }); out.splice(out.indexOf(b), 1); };
  const last = text(out.at(-1));
  const asksReader = /你|您|\byou\b/i.test(last) && /[？?]/.test(last);
  if (out.length > 1 && last && last.length <= 120 && (CLOSING.test(last) || asksReader)) drop(out.at(-1));
  const first = text(out[0]);
  if (out.length > 1 && first && first.length <= 60 && OPENING.test(first)) drop(out[0]);
  return out;
}

/** 把回答末尾的“Sources: + 列表”拆出来，文章式里统一放到文末 */
function splitSources(blocks) {
  const i = blocks.findIndex((b, n) => isSources(b) && blocks[n + 1]?.type === 'list');
  return i < 0 ? { body: blocks, sources: [] } : { body: [...blocks.slice(0, i), ...blocks.slice(i + 2)], sources: blocks[i + 1].items };
}

const oneLine = (s) => s.replace(/@\[([^\]]*)\]/g, '').replace(/\s+/g, ' ').trim();
const trimEnd = (s) => s.replace(/[。，,；;：:、\s]+$/, '');
const ASKS = /[?？]|吗|呢$|怎么|如何|为什么|什么|哪[个些里种]|是否|能不能|可不可以|\b(how|what|why|which|when|where|can|should)\b/i;
const ORDERS = /^(请|帮|把|给我|写|解释|总结|翻译|改|画|列|please|write|explain|summari[sz]e|translate)/i;

/**
 * 给一轮对话起标题。人们常常贴一大段再提问，或者先提问再贴材料，
 * 所以只看首尾两行，挑真正在提问的那行；太长就取其中提问的那个分句。
 */
export function questionTitle(question) {
  const lines = question.split('\n').map(oneLine).filter(Boolean);
  if (!lines.length) return '';
  const [first, last] = [lines[0], lines.at(-1)];
  const line = ASKS.test(last) ? last : ASKS.test(first) || ORDERS.test(first) ? first : last.length <= 40 ? last : first;
  if (line.length <= 40) return trimEnd(line);
  const clause = line.split(/[，,。；;！!]|(?<=[？?])/).map((c) => c.trim().replace(/^(但是|不过|所以|然后|那么?|而且)/, '')).find((c) => c.length >= 6 && c.length <= 40 && ASKS.test(c));
  return trimEnd(clause ?? `${line.slice(0, 38)}…`);
}

/** “1.A 2.C”“继续”“这是结果”之类，单看问题不知道在讲什么 */
const vague = (title, question) => !title || title.endsWith('…') || [...title].length <= 4 || /^(\d+\s*[.、:：)）]|[（(]\d+[）)])/.test(title) || !/[\u3400-\u9fffA-Za-z]{2}/.test(question);

const NUMBERING = /^([一二三四五六七八九十]+、|\d+[.、)）])\s*/;
/** 回答里的第一个小标题，去掉“一、”“1.”这样的编号 */
function answerHeading(r) {
  const last = r.answers.filter((a) => !a.note).at(-1);
  const h = last && parseMarkdown(last.text.slice(0, 6000)).find((b) => b.type === 'heading');
  const text = h ? withoutEmoji(plainText(h.inlines)).replace(NUMBERING, '') : '';
  return [...text].length >= 4 ? (text.length > 32 ? `${text.slice(0, 30)}…` : text) : '';
}

/** 自动标题：优先用问题；问题看不出内容时，用回答的小标题 */
export function roundTitle(r, titles) {
  const given = titles?.[r.number]?.trim();
  if (given) return given;
  const asked = questionTitle(r.question);
  return (vague(asked, r.question) && answerHeading(r)) || asked || (r.images.length ? '（图片）' : r.files.length ? '（附件）' : '');
}

/** 这一问的回答讲了什么：取小标题，没有就取第一句。让 AI 不读全文也能起标题、分任务 */
export function answerGist(r) {
  const last = r.answers.filter((a) => !a.note).at(-1) ?? r.answers.at(-1);
  if (!last) return '';
  const blocks = parseMarkdown(last.text.slice(0, 6000));
  const text = (b) => withoutEmoji(plainText(b.inlines)).replace(/\s+/g, ' ');
  const clip = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
  const heads = blocks.filter((b) => b.type === 'heading').map(text).filter(Boolean).slice(0, 3).map((s) => clip(s, 24));
  if (heads.length) return heads.join(' / ');
  const first = blocks.find((b) => b.type === 'paragraph');
  return first ? clip(text(first), 48) : '';
}

const heading = (level, text, extra) => ({ type: 'heading', level, inlines: [{ type: 'text', text }], ...extra });
/** 用户手打的内容：保留换行，不当 Markdown 解析。@[文件] 去掉方括号 */
const plainBlocks = (text) => text.replace(/@\[([^\]\n]+)\]/g, '@$1').split(/\n{2,}/).map((p) => ({ type: 'paragraph', inlines: p.split('\n').flatMap((l, i) => [...(i ? [{ type: 'break' }] : []), { type: 'text', text: l }]) }));

/** 从别处粘来的 Markdown：去掉符号，但不改内容。列表写成带编号的段落，好放进提问的色块里 */
function pastedBlocks(text) {
  const flat = (blocks) => blocks.flatMap((b) => {
    if (b.type === 'heading') return [{ type: 'paragraph', inlines: b.inlines.map((i) => ({ ...i, bold: true })) }];
    if (b.type === 'quote') return flat(b.blocks);
    if (b.type !== 'list') return [b];
    return b.items.flatMap((item, n) => {
      const [first, ...rest] = flat(item);
      const mark = { type: 'text', text: b.ordered ? `${b.start + n}. ` : '• ' };
      return first?.type === 'paragraph' ? [{ ...first, inlines: [mark, ...first.inlines] }, ...rest] : [{ type: 'paragraph', inlines: [mark] }, ...(first ? [first] : []), ...rest];
    });
  });
  return flat(parseMarkdown(text.replace(/@\[([^\]\n]+)\]/g, '@$1'), { breaks: true }));
}

/** 用户这一次发的文字、图片和附件。label 是称呼和时间 */
function userBlocks(r, label, withText = true) {
  const text = [
    ...r.quotes.map((q) => ({ type: 'cited', blocks: plainBlocks(q) })),
    ...(withText && r.question ? (looksPasted(r.question) ? pastedBlocks(r.question) : plainBlocks(r.question)) : []), ...(r.files.length ? plainBlocks(`附件：${r.files.join('、')}`) : []),
  ];
  const length = r.question.length + r.quotes.join('').length;
  const short = length <= 400; // 不长的提问和回答的开头放在同一页，不拆开
  return [
    ...(text.length || label ? [{ type: 'user', label, blocks: text, keep: short, strong: r.question.length <= 120 }] : []),
    ...(r.images.length ? [{ type: 'images', items: r.images, uploaded: true, keep: short }] : []),
  ];
}

const LINES_PER_PAGE = 32;
const wide = (s) => [...s].reduce((n, ch) => n + (ch > '\u2e7f' ? 2 : 1), 0);
/** 粗略估计内容占几行，用来决定分页。估得不准也只影响留白，不影响内容 */
function estimateLines(blocks) {
  return blocks.reduce((n, b) => {
    switch (b.type) {
      case 'heading': return n + 2.2;
      case 'paragraph': return n + Math.max(1, Math.ceil(wide(plainText(b.inlines)) / 80)) + 0.4;
      case 'math': return n + 2.5;
      case 'code': return n + b.text.split('\n').reduce((k, l) => k + Math.max(1, Math.ceil(l.length / 84)), 0) * 0.8 + 1;
      case 'table': return n + 1 + b.rows.reduce((k, r) => k + Math.max(1, ...r.map((c) => Math.ceil(wide(plainText(c)) / (72 / r.length)))) + 0.3, 0);
      case 'images': return n + (b.uploaded ? 11 : 20 * b.items.length);
      case 'list': return n + b.items.reduce((k, i) => k + estimateLines(i), 0);
      default: return n + (b.blocks ? estimateLines(b.blocks) : 1);
    }
  }, 0);
}

export const SIDE = { question: '提问', offtopic: '题外' };

/**
 * 把问答归到任务里。tasks 的键是每个任务从第几次问答开始，一直到下一个任务之前，
 * 所以不会漏掉或重复，也不改变先后顺序。没有给 tasks 时不分组。
 */
function groupByTask(rounds, tasks) {
  const starts = Object.entries(tasks ?? {}).map(([n, title]) => ({ from: Number(n), title: String(title).trim() })).sort((a, b) => a.from - b.from);
  if (!starts.length) return [{ rounds }];
  if (starts.some((t) => !Number.isInteger(t.from) || t.from < 1 || !t.title)) throw new Error('tasks 的写法应为 {"1":"任务名","5":"任务名"}，键是该任务从第几次问答开始');
  if (starts[0].from > rounds[0].number) starts.unshift({ from: 1, title: '开始之前' });
  return starts.map((t, i) => ({ title: t.title, rounds: rounds.filter((r) => r.number >= t.from && r.number < (starts[i + 1]?.from ?? Infinity)) })).filter((t) => t.rounds.length);
}

export function buildBlocks(rounds, layout, opts) {
  const { title, titles, tasks, side = {}, userName = '我', aiName = 'AI', style = 'document', stripChatter: strip = false, toc = layout !== 'article', pageBreaks = true, missingStart, date } = opts;
  for (const kind of Object.values(side)) if (!Object.hasOwn(SIDE, kind)) throw new Error(`side 里没有“${kind}”，可选：${Object.keys(SIDE).join('、')}`);
  const removed = [];
  const restyle = (blocks) => (style === 'document' ? toDocumentStyle(blocks) : blocks);
  // 用户贴的表格跟着整篇的表格样式走
  const tidy = (blocks) => (style === 'document' ? blocks.map((b) => (b.type === 'user' ? { ...b, blocks: b.blocks.map((x) => (x.type === 'table' ? toDocumentStyle([x])[0] : x)) } : b)) : blocks);
  const answer = (r, base) => r.answers.flatMap((a) => {
    const blocks = restyle(shiftHeadings(parseMarkdown(a.text), base));
    const own = a.images?.length ? [{ type: 'images', items: a.images }] : [];
    return a.note ? [{ type: 'note', blocks: [...blocks.map((b) => (b.type === 'heading' ? { type: 'paragraph', inlines: b.inlines } : b)), ...own] }] : [...blocks, ...own];
  });

  const body = [];
  const meta = [];
  let sideIds = [];
  if (layout === 'article') {
    const sources = new Map();
    for (const r of rounds) for (const a of r.answers) {
      const { body: text, sources: found } = splitSources(parseMarkdown(a.text));
      for (const item of found) sources.set(JSON.stringify(item), item);
      body.push(...restyle(shiftHeadings(strip ? stripChatter(text, removed, r.number) : text, 1)), ...(a.images?.length ? [{ type: 'images', items: a.images }] : []));
    }
    if (sources.size) body.push(heading(1, '参考来源'), ...restyle([{ type: 'list', ordered: false, start: 1, items: [...sources.values()] }]));
  } else {
    const groups = groupByTask(rounds, tasks);
    const grouped = !!groups[0].title;
    const level = grouped ? 2 : 1;
    const id = (r) => `qa_${r.number}`;
    let used = 0; // 当前这一页大约用了几行
    groups.forEach((g, gi) => {
      used = 0;
      if (grouped) body.push(heading(1, `任务 ${gi + 1}　${g.title}`, { id: `task_${gi + 1}`, newPage: true, rule: true }));
      g.rounds.forEach((r, ri) => {
        const i = rounds.indexOf(r);
        const name = roundTitle(r, titles);
        const tag = side[r.number] && `〔${SIDE[side[r.number]]}〕`;
        if (tag) sideIds.push(id(r));
        const content = [];
        const top = toc && { type: 'nav', top: true, links: [['返回目录', 'toc'], rounds[i - 1] && ['上一问', id(rounds[i - 1])], rounds[i + 1] && ['下一问', id(rounds[i + 1])]].filter(Boolean) };
        const own = tidy(layout === 'qa' ? userBlocks(r, null, name !== trimEnd(oneLine(r.question))) : r.question || r.images.length || r.files.length ? userBlocks(r, { text: userName, time: r.time }) : []);
        // 跳转链接放在开头：点“下一问”能跳过整段回答。有称呼那一行就放在它右边，不另占一行
        if (top && own[0]?.label) own[0] = { ...own[0], nav: top };
        else if (top) content.push(top);
        content.push(...own);
        if (layout !== 'qa' && r.answers.length) content.push({ type: 'speaker', text: aiName, time: r.answers.at(-1).time });
        content.push(...answer(r, level + 1));
        const lines = estimateLines(content) + 3;
        if (toc && lines > LINES_PER_PAGE) {
          if (content.at(-1).type === 'paragraph') content.push({ ...content.pop(), keep: true }); // 别让链接单独掉到下一页
          content.push({ type: 'nav', links: [['返回目录', 'toc'], ['回到本问开头', id(r)]] });
        }
        // 每一问另起一页；连着几个很短的，放得下就共用一页
        const newPage = pageBreaks && ri > 0 && used + lines > LINES_PER_PAGE;
        used = newPage || !ri ? lines : used + lines;
        body.push(heading(level, [grouped ? `${gi + 1}.${ri + 1}` : r.number, `${tag || ''}${name}`].filter(Boolean).join('　'), { id: id(r), rule: !grouped, side: !!tag, newPage }), ...content);
      });
    });
    meta.push([grouped && `${groups.length} 个任务`, `${rounds.length} 次问答`, date && `导出于 ${date}`].filter(Boolean).join(' · '));
  }
  if (missingStart) meta.push('原始记录缺少开头，更早的对话没有包含在内');

  const head = [...(title ? [{ type: 'title', text: title }] : []), ...meta.map((text) => ({ type: 'meta', text }))];
  if (toc) {
    // 目录列任务和问答；条目不多时，再带上回答里的小标题
    const headings = body.filter((b) => b.type === 'heading');
    headings.forEach((h, n) => { h.id ??= `h_${n + 1}`; });
    const base = tasks && layout !== 'article' ? 2 : 1;
    const sideLines = sideIds.length ? sideIds.length + 2 : 0;
    const levels = headings.filter((h) => h.level <= base + 1).length + sideLines <= 26 ? base + 1 : base; // 再多就超过一页了
    const sameAsParent = new Set(); // 标题取自回答的小标题时，目录里不重复列
    headings.forEach((h, n) => { const up = headings[n - 1]; if (up?.id.startsWith('qa_') && h.level > up.level && plainText(up.inlines).endsWith(plainText(h.inlines).replace(NUMBERING, ''))) sameAsParent.add(h.id); });
    const entries = headings.filter((h) => h.level <= levels && !sameAsParent.has(h.id)).map((h) => ({ id: h.id, level: h.level, side: h.side, text: withoutEmoji(plainText(h.inlines)) || plainText(h.inlines) }));
    head.push({ type: 'toc', levels, entries, side: entries.filter((e) => sideIds.includes(e.id)) });
    // 目录够长就独占一页，正文从新的一页开始
    if (entries.length >= 8 && headings[0]) headings[0].newPage = true;
    else if (headings[0]) headings[0].newPage = false;
  }
  return { blocks: [...head, ...body], removed };
}

/** 找出内容块里引用的所有图片 */
export function imageSources(blocks) {
  const found = [];
  const walk = (x) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') {
      if (x.type === 'images') found.push(...x.items.map((i) => i.src));
      else if (x.type === 'image') found.push(x.src);
      else Object.values(x).forEach(walk);
    }
  };
  walk(blocks);
  return found;
}
