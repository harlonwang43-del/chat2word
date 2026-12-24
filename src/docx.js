// 内容块 → .docx。只用 Word 原生的标题、目录、列表、表格、公式和图片，导出后都能继续编辑。
import {
  AlignmentType, Bookmark, BorderStyle, Document, ExternalHyperlink, Footer, HeadingLevel, ImageRun, ImportedXmlComponent, InternalHyperlink, LevelFormat,
  LevelSuffix, LineRuleType, Packer, PageNumber, Paragraph, ShadingType, Tab, Table, TableCell, TableRow, TabStopType, TextRun, VerticalAlign, WidthType,
} from 'docx';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { latexToOmml } from './math.js';
import { plainText } from './markdown.js';
import { EMOJI } from './style.js';

const PAGE_WIDTH = 9026; // A4 去掉左右各 2.54 cm 页边距，单位 twip
const TWIP_PER_PX = 15;
const BODY = { ascii: 'Times New Roman', hAnsi: 'Times New Roman', cs: 'Times New Roman', eastAsia: '宋体' };
const HEAD = { ascii: 'Arial', hAnsi: 'Arial', cs: 'Arial', eastAsia: '黑体' };
const MONO = { ascii: 'Consolas', hAnsi: 'Consolas', cs: 'Consolas', eastAsia: '宋体' };
const HAN = /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/;
const AUTO = LineRuleType.AUTO;
const LINE = { line: 340, lineRule: AUTO };
const INDENT = 420;
const TWO_CHARS = 440; // 11 磅字的两个字宽
const LINK = '1F5FBF';
const GREY = '6B7280';

function toComponent(node) {
  const c = new ImportedXmlComponent(node.name, node.attrs);
  for (const child of node.children) c.push(typeof child === 'string' ? child : toComponent(child));
  return c;
}

const everywhere = (name) => ({ ascii: name, hAnsi: name, eastAsia: name, cs: name });
const EMOJI_FONT = everywhere('Segoe UI Emoji');
const SYMBOL_FONT = everywhere('Segoe UI Symbol');
/** 宋体里没有表情符号，不指定字体的话，WPS 会显示成方框 */
function textRuns({ text, ...opts }) {
  const parts = []; let at = 0;
  for (const m of text.matchAll(new RegExp(`${EMOJI.source}|[☐☑]`, 'gu'))) {
    if (m.index > at) parts.push([text.slice(at, m.index)]);
    parts.push([m[0], /[☐☑]/.test(m[0]) ? SYMBOL_FONT : EMOJI_FONT]);
    at = m.index + m[0].length;
  }
  if (at < text.length || !parts.length) parts.push([text.slice(at)]);
  // hint 让中文段落里的引号、破折号、省略号用中文字体，不变成半角样式
  return parts.map(([t, font], i) => new TextRun({ ...opts, ...(i && { break: undefined }), text: t, ...(font ? { font } : !opts.font && HAN.test(t) ? { font: { hint: 'eastAsia' } } : {}) }));
}

const field = (type) => toComponent({ name: 'w:r', children: [{ name: 'w:fldChar', attrs: { 'w:fldCharType': type }, children: [] }] });
const instruction = (code) => toComponent({ name: 'w:r', children: [{ name: 'w:instrText', attrs: { 'xml:space': 'preserve' }, children: [code] }] });
/** Word 自己生成目录时用的书签名就是 _Toc 加数字 */
const anchor = (id) => (id === 'toc' ? 'toc_top' : `_Toc${[...id].reduce((n, c) => (n * 131 + c.charCodeAt(0)) % 900000007, 7) + 100000000}`);

const pad = (n) => String(n).padStart(2, '0');
function localTime(time) {
  const d = new Date(time ?? NaN);
  return Number.isNaN(+d) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

class Renderer {
  constructor(images) { this.images = images; this.starts = new Set(); this.lists = 0; this.badMath = []; this.used = new Set(); this.missing = new Map(); }

  math(latex, display) {
    try {
      const omml = latexToOmml(latex, { display });
      return toComponent(display ? { name: 'm:oMathPara', children: [omml] } : omml);
    } catch {
      this.badMath.push(latex); // 转不了就保留源码，不丢内容
      return new TextRun({ text: latex, font: MONO, size: 20 });
    }
  }

  image({ src, alt }, maxWidth, maxHeight) {
    const img = this.images.get(src);
    if (!img?.data) {
      const reason = img?.error ?? '没有读取';
      const shown = /^data:/i.test(src) ? '内嵌图片' : decodeURISafe(src);
      this.missing.set(src, { src: shown.slice(0, 200), reason });
      return new TextRun({ text: `[图片未能放入：${[alt, shown.length > 120 ? `…${shown.slice(-100)}` : shown].filter(Boolean).join('，')}]`, color: GREY, size: 20, font: { hint: 'eastAsia' } });
    }
    this.used.add(src);
    const scale = Math.min(1, maxWidth / img.width, maxHeight / img.height);
    const name = alt || (/^data:/i.test(src) ? '图片' : decodeURISafe(src).split(/[\\/]/).pop().split('?')[0]);
    return new ImageRun({ type: img.type, data: img.data, transformation: { width: Math.max(1, Math.round(img.width * scale)), height: Math.max(1, Math.round(img.height * scale)) }, altText: { name, description: name, title: name } });
  }

  images_(b, ctx) {
    const width = (PAGE_WIDTH - (ctx.indent || 0)) / TWIP_PER_PX;
    const indent = ctx.indent ? { indent: { left: ctx.indent } } : {};
    const tight = { spacing: { before: 60, after: 120, line: 240, lineRule: AUTO } };
    if (b.uploaded && b.items.length > 1) {
      // 用户一次发多张：缩略图并排。放进去的仍是原图，在 Word 里拉大就清楚
      const each = Math.floor(width / 3) - 8;
      return new Paragraph({ ...tight, ...indent, keepNext: b.keep && b.items.length <= 6, children: b.items.flatMap((i, n) => [...(n ? [new TextRun({ text: ' ' })] : []), this.image(i, each, 180)]) });
    }
    return b.items.flatMap((i) => {
      const caption = i.alt && !/^(image|img|图片|picture|screenshot)$/i.test(i.alt) && this.images.get(i.src)?.data;
      return [
        new Paragraph({ ...tight, ...indent, alignment: b.uploaded ? AlignmentType.LEFT : AlignmentType.CENTER, keepNext: !!caption || (b.keep && b.items.length === 1), children: [this.image(i, b.uploaded ? Math.min(width, 380) : width, b.uploaded ? 230 : 600)] }),
        ...(caption ? [new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 0, after: 160 }, children: [new TextRun({ text: i.alt, size: 19, color: '4B5563', font: { hint: 'eastAsia' } })] })] : []),
      ];
    });
  }

  runs(items, base = {}) {
    return items.flatMap((i) => {
      if (i.type === 'break') return new TextRun({ break: 1 });
      if (i.type === 'math') return this.math(i.latex, false);
      if (i.type === 'image') return this.image(i, base.imageWidth ?? 200, 200);
      const opts = {
        text: i.text, bold: i.bold || base.bold, italics: i.italic, strike: i.strike, subScript: i.sub, superScript: i.sup, color: base.color, size: base.size,
        ...(i.code && { font: MONO, size: 20, shading: { type: ShadingType.CLEAR, fill: 'F1F2F4', color: 'auto' } }),
      };
      if (!i.link || !/^(https?|mailto):/i.test(i.link)) return textRuns(opts);
      return new ExternalHyperlink({ link: i.link, children: textRuns({ ...opts, color: LINK, underline: {} }) });
    });
  }

  tone(ctx) { return { color: ctx.quote ? '4B5563' : ctx.note ? GREY : undefined, size: ctx.note ? 20 : undefined }; }

  /** 左侧竖线（引用和用户发言）、左右缩进等段落外框 */
  frame(ctx) {
    const left = (ctx.indent || 0) + (ctx.quote ? 240 : 0);
    const right = ctx.right || 0;
    return {
      ...((left || right) && { indent: { left, right } }),
      ...(ctx.quote && { border: { left: { style: BorderStyle.SINGLE, size: 18, space: 10, color: 'CBD2DA' } } }),
    };
  }

  blocks(list, ctx = {}) { return list.flatMap((b) => this.block(b, ctx)); }

  block(b, ctx) {
    switch (b.type) {
      case 'title': return new Paragraph({ heading: HeadingLevel.TITLE, children: this.runs([{ type: 'text', text: b.text }]) });
      case 'meta': return new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 240 }, children: this.runs([{ type: 'text', text: b.text }], { color: GREY }) });
      case 'toc': return this.toc(b);
      case 'nav': return this.nav(b);
      case 'speaker': return new Paragraph({ keepNext: true, spacing: { before: 200, after: 60 }, children: this.speaker(b, '9A4B12') });
      case 'heading': {
        const children = this.runs(b.inlines);
        return new Paragraph({ heading: HeadingLevel[`HEADING_${b.level}`], pageBreakBefore: b.newPage || undefined, children: b.id ? [new Bookmark({ id: anchor(b.id), children })] : children, ...(b.rule && { border: { bottom: { style: BorderStyle.SINGLE, size: 4, space: 4, color: 'D1D5DB' } } }) });
      }
      case 'paragraph': return this.paragraph(b, ctx);
      case 'math': return new Paragraph({ ...this.frame(ctx), alignment: AlignmentType.CENTER, children: [this.math(b.latex, true)] });
      case 'images': return this.images_(b, ctx);
      case 'user': return this.user(b);
      case 'quote': return this.blocks(b.blocks, { ...ctx, quote: true });
      case 'indent': return this.blocks(b.blocks, { ...ctx, indent: (ctx.indent || 0) + TWO_CHARS, right: TWO_CHARS, noFirstLine: true });
      case 'note': return this.blocks(b.blocks, { ...ctx, note: true });
      case 'rule': return new Paragraph({ spacing: { before: 0, after: 160 }, border: { bottom: { style: BorderStyle.SINGLE, size: 4, space: 1, color: 'D1D5DB' } }, children: [] });
      case 'code': return this.code(b, ctx);
      case 'list': return b.body ? this.numbered(b, ctx) : this.list(b, ctx);
      case 'table': return this.table(b, ctx);
      default: throw new Error(`未知内容块：${b.type}`);
    }
  }

  /** 正文两端对齐；但含长路径、长网址时，对齐会把同一行的字拉得很开，改为左对齐 */
  align(items) { return /[!-~]{16,}/.test(plainText(items)) ? AlignmentType.LEFT : AlignmentType.BOTH; }

  /** 文档风格的正文首行缩进两个字；紧接着公式的“其中……”之类仍按正文处理 */
  paragraph(b, ctx) {
    const children = this.runs(b.inlines, this.tone(ctx));
    if (!b.body || ctx.noFirstLine) return new Paragraph({ ...this.frame(ctx), keepNext: b.keep, children });
    const left = (ctx.indent || 0) + (b.depth || 0) * TWO_CHARS;
    return new Paragraph({ keepNext: b.keep, alignment: this.align(b.inlines), spacing: { after: 80 }, indent: { ...(left && { left }), firstLine: TWO_CHARS }, children });
  }

  speaker({ text, time }, color) {
    const when = localTime(time);
    return [...textRuns({ text, bold: true, color }), ...(when ? [new TextRun({ text: `　${when}`, size: 18, color: '8A93A1' })] : [])];
  }

  /** 用户的话放在浅蓝底色块里，翻页时一眼能找到 */
  user(b) {
    const edge = { style: BorderStyle.SINGLE, size: 4, space: 4, color: 'E8F0FB' }; // 与底色同色，撑出上下留白
    const box = {
      keepNext: b.keep, keepLines: b.keep, indent: { left: 200, right: 100 },
      border: { top: edge, bottom: edge, left: { style: BorderStyle.SINGLE, size: 36, space: 8, color: '2F6DB5' } }, shading: { type: ShadingType.CLEAR, fill: 'E8F0FB', color: 'auto' },
    };
    const label = b.label && [...this.speaker(b.label, LINK), ...(b.nav ? [new TextRun({ children: [new Tab()] }), ...this.links(b.nav)] : [])];
    const parts = label ? [label] : [];
    for (const p of b.blocks) {
      if (p.type === 'cited') { // 引用的原文：灰色小字，和提问分得开
        const cited = p.blocks.map((q) => this.runs(q.inlines, { color: '5B6675', size: 19 }));
        cited[0]?.unshift(...textRuns({ text: '引用：', color: '5B6675', size: 19, bold: true }));
        parts.push(...cited);
      } else if (p.type === 'paragraph') parts.push(this.runs(p.inlines, { color: '111827', size: 23, bold: b.strong }));
      else parts.push({ outside: p }); // 粘贴进来的表格、代码、公式放在色块外面
    }
    return parts.flatMap((children, i) => {
      if (children.outside) return this.blocks([children.outside]);
      const ends = i === parts.length - 1 || parts[i + 1].outside;
      return new Paragraph({ ...box, ...(b.nav && !i && { tabStops: [{ type: TabStopType.RIGHT, position: PAGE_WIDTH - 160 }] }), spacing: { before: i && !parts[i - 1].outside ? 0 : 120, after: ends ? 200 : 0, line: 340, lineRule: AUTO }, children });
    });
  }

  /** 按 Word 自己生成目录的写法来写：点条目能跳转，也能右键“更新域”补上页码 */
  toc(b) {
    const entry = (e, before = [], after = []) => new Paragraph({ style: `TOC${e.level}`, children: [...before, new InternalHyperlink({ anchor: anchor(e.id), children: textRuns({ text: e.text }) }), ...after] });
    const label = (children) => new Paragraph({ keepNext: true, spacing: { before: 160, after: 80 }, children });
    const last = b.entries.length - 1;
    return [
      label([new Bookmark({ id: anchor('toc'), children: [new TextRun({ text: '目录', bold: true, size: 26, font: HEAD })] }), new TextRun({ text: '　按住 Ctrl 单击可跳转；侧边目录在“视图”里的“导航窗格”', size: 17, color: '9CA3AF', font: { hint: 'eastAsia' } })]),
      ...b.entries.map((e, i) => entry(e, i ? [] : [field('begin'), instruction(` TOC \\o "1-${b.levels}" \\h \\z \\u `), field('separate')], i === last ? [field('end')] : [])),
      ...(b.side.length ? [label([new TextRun({ text: '穿插的提问和题外话', bold: true, size: 22, font: HEAD, color: '4B5563' })]), ...b.side.map((e) => entry({ ...e, level: 2 }))] : []),
    ];
  }

  links(b) {
    const link = ([text, id]) => new InternalHyperlink({ anchor: anchor(id), children: [new TextRun({ text, size: 18, color: LINK, underline: {} })] });
    return b.links.flatMap((l, i) => (i ? [new TextRun({ text: '　|　', size: 18, color: 'A9B4C4' }), link(l)] : [link(l)]));
  }

  nav(b) { return new Paragraph({ keepNext: b.top, alignment: AlignmentType.RIGHT, spacing: { before: 60, after: 100 }, children: this.links(b) }); }

  code(b, ctx) {
    const side = { style: BorderStyle.SINGLE, size: 4, space: 6, color: 'E1E4E8' };
    return new Paragraph({
      style: 'Code', indent: { left: (ctx.indent || 0) + 120, right: 120 },
      border: { top: side, bottom: side, left: side, right: side },
      shading: { type: ShadingType.CLEAR, fill: 'F6F7F9', color: 'auto' },
      children: b.text.split('\n').flatMap((line, i) => textRuns({ text: line.replace(/\t/g, '    '), font: undefined, ...(i && { break: 1 }) })),
    });
  }

  /** 文档风格的编号段落：首行缩进，1. 之下是（1） */
  numbered(b, ctx) {
    this.starts.add(b.start);
    const instance = ++this.lists;
    const left = (ctx.indent || 0) + (b.depth || 0) * TWO_CHARS;
    const numbering = { reference: `doc-${b.start}`, level: Math.min(b.level, 2), instance };
    return b.items.flatMap((blocks) => {
      const [first, ...rest] = blocks;
      const own = first?.type === 'paragraph';
      return [new Paragraph({ numbering, alignment: own ? this.align(first.inlines) : AlignmentType.LEFT, spacing: { after: 80 }, indent: { left, firstLine: TWO_CHARS }, children: own ? this.runs(first.inlines, this.tone(ctx)) : [] }), ...this.blocks(own ? rest : blocks, ctx)];
    });
  }

  list(b, ctx) {
    const level = Math.min(ctx.level ?? 0, 8);
    if (b.ordered) this.starts.add(b.start);
    const numbering = { reference: b.ordered ? `ol-${b.start}` : 'ul', level, instance: ++this.lists };
    const inner = { ...ctx, level: level + 1, indent: INDENT * (level + 1) };
    return b.items.flatMap((blocks, n) => {
      const [first, ...rest] = blocks;
      if (first?.type !== 'paragraph') return [new Paragraph({ numbering, children: [] }), ...this.blocks(blocks, inner)];
      const marker = first.task ? { indent: { left: INDENT * (level + 1), hanging: 280 } } : { numbering };
      return [new Paragraph({ ...marker, spacing: { after: n === b.items.length - 1 && !rest.length ? 120 : 60 }, children: this.runs(first.inlines, this.tone(ctx)) }), ...this.blocks(rest, inner)];
    });
  }

  table(b, ctx) {
    const cols = b.align.length;
    const width = PAGE_WIDTH - (ctx.indent || 0);
    const visual = (items) => (items.some((i) => i.type === 'image') ? 24 : 0) + [...plainText(items)].reduce((n, ch) => n + (HAN.test(ch) ? 2 : 1), 0);
    const weights = b.align.map((_, c) => Math.min(44, Math.max(8, ...b.rows.map((r) => visual(r[c] || [])))));
    const total = weights.reduce((x, y) => x + y, 0);
    const widths = weights.map((w) => Math.floor((w / total) * width));
    widths[cols - 1] += width - widths.reduce((x, y) => x + y, 0);
    const none = { style: BorderStyle.NONE, size: 0, color: 'auto' };
    const thin = { style: BorderStyle.SINGLE, size: 4, color: b.threeLine ? '000000' : 'BFC5CD' };
    const thick = { style: BorderStyle.SINGLE, size: 12, color: '000000' };
    const borders = b.threeLine
      ? { top: thick, bottom: thick, left: none, right: none, insideHorizontal: none, insideVertical: none }
      : { top: thin, bottom: thin, left: thin, right: thin, insideHorizontal: thin, insideVertical: thin };
    // 小表格整体放在一页；大一点的允许在行与行之间分页，免得留下大片空白
    const lines = b.rows.reduce((n, r) => n + Math.max(1, ...widths.map((w, c) => Math.ceil((visual(r[c] || []) * 112) / (w - 220)))), 0);
    const together = lines <= 10;
    const rows = b.rows.map((r, ri) => new TableRow({
      tableHeader: ri === 0, cantSplit: true,
      children: widths.map((w, c) => new TableCell({
        width: { size: w, type: WidthType.DXA }, verticalAlign: VerticalAlign.CENTER,
        margins: { top: 60, bottom: 60, left: cols >= 6 ? 60 : 110, right: cols >= 6 ? 60 : 110 }, // 列多时缩小字号和边距
        ...(ri === 0 && (b.threeLine ? { borders: { bottom: thin } } : { shading: { type: ShadingType.CLEAR, fill: 'EEF1F5', color: 'auto' } })),
        children: [new Paragraph({ keepNext: together && ri < b.rows.length - 1, alignment: AlignmentType[b.align[c].toUpperCase()] || AlignmentType.LEFT, spacing: { before: 0, after: 0, line: 300, lineRule: AUTO }, children: this.runs(r[c] || [], { bold: ri === 0, size: cols >= 8 ? 16 : cols >= 6 ? 18 : undefined, imageWidth: (w - 220) / TWIP_PER_PX }) })],
      })),
    }));
    return [
      new Table({ columnWidths: widths, width: { size: width, type: WidthType.DXA }, ...(ctx.indent && { indent: { size: ctx.indent, type: WidthType.DXA } }), borders, rows }),
      new Paragraph({ spacing: { before: 0, after: 80, line: 200, lineRule: AUTO }, children: [] }),
    ];
  }

  numbering() {
    const levels = (make) => Array.from({ length: 9 }, (_, level) => ({ level, alignment: AlignmentType.LEFT, ...make(level), style: { paragraph: { indent: { left: INDENT * (level + 1), hanging: 360 } }, ...(make(level).run && { run: make(level).run }) } }));
    const body = (level, text, start) => ({ level, alignment: AlignmentType.LEFT, format: LevelFormat.DECIMAL, text, start, suffix: level ? LevelSuffix.NOTHING : LevelSuffix.SPACE, style: { paragraph: { indent: { left: 0, firstLine: TWO_CHARS } } } });
    const starts = [...this.starts];
    return { config: [
      { reference: 'ul', levels: levels((l) => ({ format: LevelFormat.BULLET, text: ['•', '◦', '▪'][l % 3], run: { font: 'Arial' } })) },
      ...starts.map((start) => ({ reference: `ol-${start}`, levels: levels((l) => ({ format: LevelFormat.DECIMAL, text: `%${l + 1}.`, start })) })),
      ...starts.map((start) => ({ reference: `doc-${start}`, levels: [body(0, '%1.', start), body(1, '（%2）', start), body(2, '%3）', start)] })),
    ] };
  }
}

function decodeURISafe(s) { try { return decodeURIComponent(s); } catch { return s; } }

const headingStyle = (size, before, after, extra = {}) => ({ run: { font: HEAD, size, bold: true, color: '111827', ...extra.run }, paragraph: { spacing: { before, after }, keepNext: true, ...extra.paragraph } });
// 大纲级别要写明，WPS 的导航窗格靠它认标题
const outline = (outlineLevel, size, before, after) => headingStyle(size, before, after, { paragraph: { outlineLevel } });
const tocStyle = (level) => ({ id: `TOC${level}`, name: `toc ${level}`, basedOn: 'Normal', next: 'Normal', run: { size: level === 1 ? 23 : 21, bold: level === 1, color: level === 3 ? '6B86B3' : LINK }, paragraph: { spacing: { before: level === 1 ? 100 : 0, after: 30, line: 300, lineRule: AUTO }, indent: { left: (level - 1) * 440 } } });

/** @param {Map<string, object>} images loadImages 的结果 */
export async function renderDocx(blocks, { title, images = new Map() } = {}) {
  const r = new Renderer(images);
  const children = r.blocks(blocks);
  const doc = new Document({
    title: title || undefined, creator: 'chat2word',
    numbering: r.numbering(),
    styles: {
      default: {
        document: { run: { font: BODY, size: 22 }, paragraph: { spacing: { ...LINE, before: 0, after: 120 } } },
        title: headingStyle(36, 0, 160, { paragraph: { alignment: AlignmentType.CENTER } }),
        heading1: outline(0, 32, 360, 160), heading2: outline(1, 27, 300, 120), heading3: outline(2, 24, 220, 100),
        heading4: outline(3, 22, 160, 80), heading5: outline(4, 22, 140, 70), heading6: outline(5, 22, 120, 60),
      },
      paragraphStyles: [
        { id: 'Code', name: 'Code', basedOn: 'Normal', quickFormat: true, run: { font: MONO, size: 19 }, paragraph: { alignment: AlignmentType.LEFT, spacing: { before: 100, after: 180, line: 276, lineRule: AUTO } } },
        tocStyle(1), tocStyle(2), tocStyle(3),
      ],
    },
    sections: [{
      properties: { page: { margin: { top: 1440, bottom: 1440, left: 1440, right: 1440 } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ children: [PageNumber.CURRENT], size: 18, color: GREY })] })] }) },
      children,
    }],
  });
  const zipped = unzipSync(new Uint8Array(await Packer.toArrayBuffer(doc)));
  // Word 自带标题样式的名字是小写的 heading 1
  const styles = 'word/styles.xml';
  zipped[styles] = strToU8(strFromU8(zipped[styles]).replace(/(<w:name w:val=")Heading (?=\d")/g, '$1heading '));
  // 压缩包里的空文件夹条目会让部分云端 Word 拒绝打开，去掉；图片本身已压缩，不再重复压
  const files = Object.fromEntries(Object.entries(zipped).filter(([name]) => !name.endsWith('/')).map(([name, data]) => [name, /\.(png|jpe?g|gif)$/i.test(name) ? [data, { level: 0 }] : data]));
  return { bytes: zipSync(files), badMath: r.badMath, imageCount: r.used.size, missingImages: [...r.missing.values()] };
}
