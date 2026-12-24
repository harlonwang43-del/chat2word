// Markdown → 内容块。AI 回答几乎都是 Markdown，公式用 $…$、$$…$$、\(…\)、\[…\] 四种写法。
import MarkdownIt from 'markdown-it';

const CJK = /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/;
/** 避免把“每月 $400，另一个 $500”当成公式 */
const looksLikeMath = (s) => s.trim() && !CJK.test(s.replace(/\\(text|mbox|textbf|textrm|operatorname)\s*\{[^{}]*\}/g, ''));

function mathInline(state, silent) {
  const { src, pos } = state;
  const push = (content, end, display) => {
    if (!silent) { const t = state.push('math_inline', 'math', 0); t.content = content; t.meta = { display }; }
    state.pos = end;
    return true;
  };
  if (src[pos] === '\\' && (src[pos + 1] === '(' || src[pos + 1] === '[')) {
    const display = src[pos + 1] === '[';
    const end = src.indexOf(display ? '\\]' : '\\)', pos + 2);
    if (end < 0 || !src.slice(pos + 2, end).trim()) return false;
    return push(src.slice(pos + 2, end), end + 2, display);
  }
  if (src[pos] !== '$') return false;
  if (src[pos + 1] === '$') {
    const end = src.indexOf('$$', pos + 2);
    if (end < 0 || !src.slice(pos + 2, end).trim()) return false;
    return push(src.slice(pos + 2, end), end + 2, true);
  }
  if (!src[pos + 1] || /\s/.test(src[pos + 1])) return false;
  let end = pos + 1;
  while ((end = src.indexOf('$', end)) > 0 && src[end - 1] === '\\') end++;
  if (end < 0) return false;
  const content = src.slice(pos + 1, end);
  if (/\s$/.test(content) || /\d/.test(src[end + 1] || '') || !looksLikeMath(content)) return false;
  return push(content, end + 1, false);
}

function mathBlock(state, startLine, endLine, silent) {
  const line = (n) => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n]);
  const first = line(startLine).trim();
  const open = first.startsWith('$$') ? '$$' : first.startsWith('\\[') ? '\\[' : null;
  if (!open) return false;
  const close = open === '$$' ? '$$' : '\\]';
  const rest = first.slice(2);
  let body; let next = startLine;
  if (rest.trimEnd().endsWith(close) && rest.trim().length > 2) body = rest.trimEnd().slice(0, -2);
  else {
    if (rest.includes(close)) return false;
    const lines = [rest];
    for (next = startLine + 1; next < endLine; next++) {
      const l = line(next).trimEnd();
      if (l.endsWith(close)) { lines.push(l.slice(0, -2)); break; }
      lines.push(l);
    }
    if (next >= endLine) return false;
    body = lines.join('\n');
  }
  if (!body.trim()) return false;
  if (silent) return true;
  const t = state.push('math_block', 'math', 0);
  t.block = true; t.content = body.trim(); t.map = [startLine, next + 1];
  state.line = next + 1;
  return true;
}

/**
 * 指向本地文件的图片。标准语法不允许路径里有空格，还会把 C:\\Users\\me\\.gemini 里的“\\.”吃掉一个字符，
 * 而 agent 写的图片路径经常就是这样，所以单独识别。
 */
const LOCAL_IMAGE = /!\[([^\]\n]*)\]\(\s*<?((?:file:\/\/|\/?[A-Za-z]:[\\/]|\.{0,2}[\\/])(?:[^()<>\n]|\([^()\n]*\))+?)>?(?:\s+"[^"\n]*")?\s*\)/y;
/** 指向本地文件的链接，路径里常有空格和括号。只留文字：路径带着用户名，别人也打不开 */
const LOCAL_LINK = /\[((?:[^[\]\n]|\[[^\]\n]*\])+)\]\(\s*<?(?:file:\/\/|\/?[A-Za-z]:[\\/])(?:[^()<>\n]|\([^()\n]*\))+>?\s*\)/y;
function localLink(state, silent) {
  LOCAL_LINK.lastIndex = state.pos;
  const m = state.src[state.pos] === '[' && LOCAL_LINK.exec(state.src);
  if (!m) return false;
  if (!silent) {
    const inner = [];
    state.md.inline.parse(m[1], state.md, state.env, inner);
    for (const t of inner) { const n = state.push(t.type, t.tag, 0); n.content = t.content; n.meta = t.meta; n.attrs = t.attrs; }
  }
  state.pos += m[0].length;
  return true;
}

/** AI 偶尔直接写 HTML 标签；认得的当格式处理，不认得的原样保留 */
const TAG = /<(\/?)(b|strong|i|em|u|s|del|sub|sup|kbd|mark|small|span|font|center)(?:\s[^<>]*)?>/iy;
const TAG_MARKS = { b: 'strong', strong: 'strong', i: 'em', em: 'em', s: 's', del: 's', sub: 'sub', sup: 'sup' };
function htmlTag(state, silent) {
  TAG.lastIndex = state.pos;
  const m = state.src[state.pos] === '<' && TAG.exec(state.src);
  if (!m) return false;
  const mark = TAG_MARKS[m[2].toLowerCase()];
  if (!silent && mark) state.push(`${mark}_${m[1] ? 'close' : 'open'}`, mark, 0);
  state.pos += m[0].length;
  return true;
}

function localImage(state, silent) {
  LOCAL_IMAGE.lastIndex = state.pos;
  const m = state.src[state.pos] === '!' && LOCAL_IMAGE.exec(state.src);
  if (!m) return false;
  if (!silent) { const t = state.push('image', 'img', 0); t.attrs = [['src', m[2].replace(/\\/g, '/')]]; t.content = m[1]; t.children = []; }
  state.pos += m[0].length;
  return true;
}

const md = new MarkdownIt({ html: false, linkify: true, typographer: false });
md.validateLink = () => true; // 链接协议在写进 Word 时再把关，这里放行 file: 之类的图片地址
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
md.inline.ruler.before('escape', 'math_inline', mathInline);
md.inline.ruler.before('image', 'local_image', localImage);
md.inline.ruler.before('link', 'local_link', localLink);
md.inline.ruler.before('html_inline', 'html_tag', htmlTag);
md.block.ruler.before('fence', 'math_block', mathBlock, { alt: ['paragraph', 'blockquote', 'list'] });

/**
 * 标准 Markdown 规定：** 前面是标点、后面紧跟文字时不能算结束标记，
 * 于是“**先拆成数据。**再排版”会漏出星号。中文没有词间空格，这里把中日韩字符视同空格边界。
 */
const WIDE = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
const PUNCT = /[\p{P}\p{S}]/u;
const State = md.inline.State;
const scanDelims = State.prototype.scanDelims;
State.prototype.scanDelims = function (start, canSplitWord) {
  const r = scanDelims.call(this, start, canSplitWord);
  if (this.src[start] !== '*') return r;
  const prev = this.src[start - 1] ?? ' ';
  const next = this.src[start + r.length] ?? ' ';
  if (!WIDE.test(prev) && !WIDE.test(next)) return r;
  const gap = (c) => /\s/.test(c);
  const edge = (c) => gap(c) || PUNCT.test(c) || WIDE.test(c);
  return { ...r, can_open: !gap(next) && (!PUNCT.test(next) || edge(prev) || WIDE.test(next)), can_close: !gap(prev) && (!PUNCT.test(prev) || edge(next) || WIDE.test(prev)) };
};

let keepBreaks = false; // 用户粘贴的内容保留换行
function inlines(tokens) {
  const out = [];
  const st = { bold: 0, italic: 0, strike: 0, sub: 0, sup: 0, link: null };
  const marks = () => ({ ...(st.bold > 0 && { bold: true }), ...(st.italic > 0 && { italic: true }), ...(st.strike > 0 && { strike: true }), ...(st.sub > 0 && { sub: true }), ...(st.sup > 0 && { sup: true }), ...(st.link && { link: st.link }) });
  const text = (s, extra) => {
    s.split(/<br\s*\/?>/i).forEach((part, i) => { if (i) out.push({ type: 'break' }); if (part) out.push({ type: 'text', text: part, ...marks(), ...extra }); });
  };
  for (const t of tokens || []) {
    switch (t.type) {
      case 'text': text(t.content); break;
      case 'code_inline': out.push({ type: 'text', text: t.content, code: true, ...marks() }); break;
      case 'math_inline': out.push({ type: 'math', latex: t.content, display: !!t.meta.display }); break;
      case 'softbreak': out.push(keepBreaks ? { type: 'break' } : { type: 'text', text: ' ', soft: true, ...marks() }); break;
      case 'hardbreak': out.push({ type: 'break' }); break;
      case 'strong_open': st.bold++; break;
      case 'strong_close': st.bold--; break;
      case 'em_open': st.italic++; break;
      case 'em_close': st.italic--; break;
      case 's_open': st.strike++; break;
      case 's_close': st.strike--; break;
      case 'sub_open': st.sub++; break;
      case 'sub_close': st.sub--; break;
      case 'sup_open': st.sup++; break;
      case 'sup_close': st.sup--; break;
      case 'link_open': st.link = t.attrGet('href'); break;
      case 'link_close': st.link = null; break;
      case 'image': out.push({ type: 'image', src: t.attrGet('src') || '', alt: t.content || '' }); break;
      default: if (t.content) text(t.content);
    }
  }
  // 中文之间的软换行不应变成空格
  return out.filter((x, i) => !(x.soft && (CJK.test((out[i - 1]?.text || '').slice(-1)) || CJK.test((out[i + 1]?.text || '')[0] || ''))));
}

export const plainText = (items) => items.map((i) => (i.type === 'math' ? i.latex : i.type === 'break' ? ' ' : i.type === 'image' ? '' : i.text)).join('').trim();

/** 整段只有一句短的加粗文字，通常是 AI 当小标题用的 */
function isBoldHeading(items) {
  const s = plainText(items).replace(/[：:]$/, '');
  return items.length > 0 && items.every((i) => i.type === 'text' && i.bold && !i.link) && s.length > 0 && s.length <= 30 && !/[。！？!?.;；]$/.test(s);
}

/** 段落里夹着独立公式或图片时拆成几块；紧挨着的几张图放在一起 */
function paragraph(items) {
  const blocks = []; let cur = [];
  const flush = () => { if (plainText(cur)) blocks.push({ type: 'paragraph', inlines: cur }); cur = []; };
  for (const i of items) {
    if (i.type === 'math' && i.display) { flush(); blocks.push({ type: 'math', latex: i.latex }); }
    else if (i.type === 'image') {
      flush();
      if (blocks.at(-1)?.type === 'images') blocks.at(-1).items.push(i); else blocks.push({ type: 'images', items: [i] });
    } else cur.push(i);
  }
  flush();
  return blocks;
}

/** “- [x] 事项” → ☑ 事项 */
function taskItem(blocks) {
  const [first, ...rest] = blocks;
  const m = first?.type === 'paragraph' && /^\[([ xX])\]\s+/.exec(first.inlines[0]?.text || '');
  if (!m) return blocks;
  const [head, ...tail] = first.inlines;
  return [{ ...first, task: true, inlines: [{ ...head, text: (m[1] === ' ' ? '☐ ' : '☑ ') + head.text.slice(m[0].length) }, ...tail] }, ...rest];
}

/** GitHub 式提示框 > [!WARNING] */
const ALERTS = { NOTE: ['说明：', 'Note: '], TIP: ['提示：', 'Tip: '], IMPORTANT: ['重要：', 'Important: '], WARNING: ['警告：', 'Warning: '], CAUTION: ['注意：', 'Caution: '] };
function alert(blocks) {
  const [first, ...rest] = blocks;
  const m = first?.type === 'paragraph' && first.inlines[0]?.type === 'text' && /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i.exec(first.inlines[0].text);
  if (!m) return blocks;
  const label = { type: 'text', text: ALERTS[m[1].toUpperCase()][CJK.test(JSON.stringify(blocks)) ? 0 : 1], bold: true };
  const [head, ...tail] = first.inlines;
  const left = [{ ...head, text: head.text.slice(m[0].length) }, ...tail].filter((i, n) => n || i.text);
  if (left[0]?.soft || left[0]?.type === 'break') left.shift();
  if (left.length) return [{ ...first, inlines: [label, ...left] }, ...rest];
  return rest[0]?.type === 'paragraph' ? [{ ...rest[0], inlines: [label, ...rest[0].inlines] }, ...rest.slice(1)] : [{ ...first, inlines: [label] }, ...rest];
}

function parseTokens(tokens) {
  let i = 0;
  const until = (close) => {
    const blocks = [];
    while (i < tokens.length && tokens[i].type !== close) {
      const t = tokens[i];
      switch (t.type) {
        case 'heading_open': blocks.push({ type: 'heading', level: +t.tag[1], inlines: inlines(tokens[i + 1].children) }); i += 3; break;
        case 'paragraph_open': blocks.push(...paragraph(inlines(tokens[i + 1].children))); i += 3; break;
        case 'bullet_list_open': case 'ordered_list_open': {
          const ordered = t.type[0] === 'o';
          const items = []; i++;
          while (tokens[i].type !== t.type.replace('open', 'close')) { i++; items.push(taskItem(until('list_item_close'))); i++; }
          i++;
          blocks.push({ type: 'list', ordered, start: ordered ? +(t.attrGet('start') ?? 1) : 1, items });
          break;
        }
        case 'blockquote_open': i++; blocks.push({ type: 'quote', blocks: alert(until('blockquote_close')) }); i++; break;
        case 'table_open': {
          const rows = []; let align = [];
          for (i++; tokens[i].type !== 'table_close'; i++) {
            if (tokens[i].type === 'tr_open') rows.push([]);
            if (/^t[hd]_open$/.test(tokens[i].type)) {
              rows.at(-1).push(inlines(tokens[i + 1].children));
              if (rows.length === 1) align.push((/text-align:(\w+)/.exec(tokens[i].attrGet('style') || '') || [])[1] || 'left');
            }
          }
          i++;
          blocks.push({ type: 'table', align, rows });
          break;
        }
        case 'fence': case 'code_block': {
          const lang = (t.info || '').trim().split(/\s+/)[0];
          if (lang === 'carousel') blocks.push(...parseMarkdown(t.content)); // Antigravity 的图片轮播，按顺序排开
          else if (/^(latex|math|tex)$/i.test(lang) && !/\\(documentclass|usepackage|begin\{document\})/.test(t.content)) blocks.push({ type: 'math', latex: t.content.trim().replace(/^(\$\$|\\\[)|(\$\$|\\\])$/g, ''), source: t.content });
          else blocks.push({ type: 'code', lang, text: t.content.replace(/\n$/, '') });
          i++; break;
        }
        case 'math_block': blocks.push({ type: 'math', latex: t.content }); i++; break;
        case 'hr': blocks.push({ type: 'rule' }); i++; break;
        default: i++;
      }
    }
    return blocks;
  };
  return until(null);
}

/** 加粗小标题升级为真正的标题，级别比它上面最近的标题低一级 */
function promote(blocks) {
  let level = 0;
  return blocks.map((b) => {
    if (b.type === 'heading') { level = b.level; return b; }
    if (b.type === 'paragraph' && b.inlines[0]?.text?.startsWith(FOLD)) {
      const items = b.inlines.map(({ bold, ...rest }) => rest);
      return { type: 'heading', level: level + 1, inlines: [{ ...items[0], text: items[0].text.slice(1) }, ...items.slice(1)] };
    }
    if (b.type === 'paragraph' && isBoldHeading(b.inlines)) {
      const items = b.inlines.map(({ bold, ...rest }) => rest);
      items.at(-1).text = items.at(-1).text.replace(/[：:]$/, '');
      return { type: 'heading', level: level + 1, inlines: items };
    }
    return b;
  });
}

const FOLD = '\uE000'; // 折叠标题的内部记号，不会出现在成品里

/** 表格里公式和代码中的竖线会被当成分列符，后面的内容就丢了。公式里换成等价的 \vert，代码里转义 */
function protectPipes(line) {
  return line
    .replace(/(`+)(?!`)(.+?)(?<!`)\1(?!`)/g, (m) => m.replace(/(?<!\\)\|/g, '\\|'))
    .replace(/(?<![\\$\w])\$(?![\s$])([^$\n]*?[^\s\\$])\$(?![\d$])|\\\((.+?)\\\)/g, (m, a, b) => (looksLikeMath(a ?? b) ? m.replace(/\\\|/g, '\\Vert{}').replace(/\|/g, '\\vert{}') : m));
}

/** 逐行预处理，代码块内不动：折叠块展开、去掉注释和纯排版用的标签、保护表格里的竖线 */
function prepare(src) {
  let fence = null;
  return src.split('\n').map((line) => {
    const f = /^\s*(?:>\s*)*(`{3,}|~{3,})/.exec(line)?.[1];
    if (f && !fence) { fence = f; return line; }
    if (fence) { if (f && f[0] === fence[0] && f.length >= fence.length && /^[\s>]*[`~]+\s*$/.test(line)) fence = null; return line; }
    if (/^\s*\|/.test(line)) return protectPipes(line);
    if (!/<[!/a-z]/i.test(line)) return line;
    // 反引号里的标签是在讲代码，不动
    return line.split(/(`+[^`]+`+)/).map((part, i) => (i % 2 ? part : part
      .replace(/<!--.*?-->/g, '')
      .replace(/<agent-embed\s[^<>]*?src="([^"]*)"[^<>]*>(?:\s*<\/agent-embed>)?/gi, (_, src) => (/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(src) ? `\n\n![](${src})\n\n` : `〔交互内容：${src.split(/[\\/]/).pop()}，Word 里放不了，请到原对话查看〕`))
      .replace(/<\/agent-embed>/gi, '')
      .replace(/<summary[^>]*>(.*?)<\/summary>/gi, (_, t) => `\n\n${FOLD}${t.replace(/<[^>]+>|\*\*/g, '').trim()}\n\n`)
      .replace(/<\/?(details|summary|div|p|section)(\s[^<>]*)?>/gi, '\n\n'))).join('');
  }).join('\n');
}

/** @param {{breaks?: boolean}} [opts] breaks：单个换行也当换行，用于用户粘贴的内容 */
export function parseMarkdown(src, { breaks = false } = {}) {
  const before = keepBreaks;
  keepBreaks = breaks;
  try { return promote(parseTokens(md.parse(prepare(src.replace(/\r\n?/g, '\n').replaceAll(FOLD, '')), {}))); } finally { keepBreaks = before; }
}

/** 用户的话一般按原样放；带表格、标题、多处加粗或链接的，是从别处粘来的 Markdown */
export function looksPasted(text) {
  return /\$\$[^$]+\$\$/.test(text) || /^\s*\|.*\n\s*\|\s*:?-{2,}/m.test(text) || /^#{1,6}\s+\S/m.test(text) || (text.match(/\*\*[^*\n]+\*\*/g) || []).length >= 2 || /\[[^\]\n]+\]\(https?:[^)\s]+\)/.test(text);
}
