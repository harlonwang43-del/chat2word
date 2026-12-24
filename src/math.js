// LaTeX → Word 原生公式（OMML）。先由 Temml 解析成 MathML 树，再逐节点映射。
// 用到 Temml 的内部接口 __renderToMathMLTree，所以 package.json 里锁定了 Temml 版本。
import temml from 'temml';

/** @typedef {{name:string, attrs?:Object<string,string>, children:(XmlNode|string)[]}} XmlNode */

const el = (name, attrs, ...children) => ({ name, attrs: attrs || undefined, children: children.flat().filter((c) => c != null) });
const val = (name, v) => el(name, { 'm:val': String(v) });

const NARY = new Set([...'∑∏∐∫∬∭∮∯∰⋂⋃⋁⋀⨁⨂⨀⨄⨆']);
const ACCENTS = { 'ˆ': '\u0302', '^': '\u0302', '˜': '\u0303', '~': '\u0303', '˙': '\u0307', '¨': '\u0308', 'ˇ': '\u030C', '˘': '\u0306', '´': '\u0301', '`': '\u0300', '˚': '\u030A', '→': '\u20D7', '⃗': '\u20D7', '.': '\u0307', '..': '\u0308' };
const BARS = new Set(['‾', '¯', '_', '―', '\u0305', '\u0332', '\u203E']);
const BRACES = new Set(['⏞', '⏟', '⎴', '⎵', '⏜', '⏝']);
const RELATIONS = new Set([...'=≠<>≤≥≈≡∼≃≅∝∈∉⊂⊆⊃⊇→←⇒⇐⇔↦⟹⟸⟺≪≫≔,;，；']);

const GROUPS = new Set(['mrow', 'mstyle', 'mpadded', 'math', 'semantics', 'menclose', 'DocumentFragment']);

const isText = (n) => n.text !== undefined && !n.type;
const attr = (n, k) => (n.attributes ? n.attributes[k] : undefined);
const kids = (n) => n.children || [];
const classes = (n) => n.classes || [];
const textOf = (n) => (isText(n) ? n.text : kids(n).map(textOf).join(''));
const typeOf = (n) => n.type || (isText(n) ? '#text' : 'DocumentFragment');
const isMo = (n) => typeOf(n) === 'mo';

// \left \right、矩阵外框和二项式括号；普通的 f(x) 标着 stretchy=false，按普通字符处理
const isFence = (n, form) => isMo(n) && attr(n, 'fence') === 'true' && (attr(n, 'form') ?? form) === form && attr(n, 'stretchy') !== 'false';
const isDelimited = (n) => typeOf(n) === 'mrow' && kids(n).length >= 2 && isFence(kids(n)[0], 'prefix') && isFence(kids(n).at(-1), 'postfix');

/** 去掉只起分组作用的外壳，返回并列的节点 */
function flatten(nodes) {
  return nodes.flatMap((n) => (GROUPS.has(typeOf(n)) && !isDelimited(n) ? flatten(kids(n)) : [n]));
}

/** 把“数学粗体”字符还原成普通字母，交给 Word 的粗体样式处理 */
function unbold(text) {
  let style = null;
  const out = [...text].map((ch) => {
    const c = ch.codePointAt(0);
    const letters = (start) => String.fromCharCode(c - start < 26 ? 65 + c - start : 71 + c - start);
    if (c >= 0x1d400 && c <= 0x1d433) { style = 'b'; return letters(0x1d400); }
    if (c >= 0x1d468 && c <= 0x1d49b) { style = 'bi'; return letters(0x1d468); }
    if (c >= 0x1d7ce && c <= 0x1d7d7) { style = 'b'; return String(c - 0x1d7ce); }
    const greek = (start) => (c - start < 25 ? 0x391 + c - start : 0x3b1 + c - start - 26);
    if (c >= 0x1d6a8 && c <= 0x1d6da && c !== 0x1d6b9 && c !== 0x1d6c1) { style = 'b'; return String.fromCharCode(greek(0x1d6a8)); }
    if (c >= 0x1d71c && c <= 0x1d74e && c !== 0x1d72d && c !== 0x1d735) { style = 'bi'; return String.fromCharCode(greek(0x1d71c)); }
    return ch;
  }).join('');
  return { text: out, style };
}

function run(text, { style, normal } = {}) {
  if (!text) return null;
  const mathPr = normal ? el('m:rPr', null, el('m:nor')) : style ? el('m:rPr', null, val('m:sty', style)) : null;
  const fonts = normal
    ? el('w:rFonts', { 'w:ascii': 'Cambria Math', 'w:hAnsi': 'Cambria Math', 'w:eastAsia': '宋体' })
    : el('w:rFonts', { 'w:ascii': 'Cambria Math', 'w:hAnsi': 'Cambria Math' });
  return el('m:r', null, mathPr, el('w:rPr', null, fonts), el('m:t', { 'xml:space': 'preserve' }, text));
}

const e = (nodes) => el('m:e', null, convertList(nodes));
const sub = (node) => el('m:sub', null, convertList([node]));
const sup = (node) => el('m:sup', null, convertList([node]));

function space(width) {
  const em = parseFloat(width || '0');
  if (!(em > 0.1)) return null;
  if (em < 0.2) return run('\u2009');
  if (em < 0.5) return run('\u2005');
  return run('\u2003'.repeat(Math.min(4, Math.max(1, Math.round(em)))));
}

function naryParts(n) {
  const t = typeOf(n);
  const isBase = (x) => x && NARY.has(textOf(x).trim()) && flatten([x]).length === 1 && isMo(flatten([x])[0]);
  if (isMo(n) && NARY.has(textOf(n))) return { chr: textOf(n), loc: 'subSup' };
  if (!['munderover', 'munder', 'mover', 'msubsup', 'msub', 'msup'].includes(t)) return null;
  const [base, a, b] = kids(n);
  if (!isBase(base)) return null;
  const chr = textOf(base).trim();
  const loc = t.startsWith('mu') || t === 'mover' ? 'undOvr' : 'subSup';
  if (t === 'munderover' || t === 'msubsup') return { chr, loc, lower: a, upper: b };
  if (t === 'munder' || t === 'msub') return { chr, loc, lower: a };
  return { chr, loc, upper: a };
}

function nary(p, operand) {
  return el('m:nary', null,
    el('m:naryPr', null, val('m:chr', p.chr), val('m:limLoc', p.loc), p.lower ? null : val('m:subHide', 1), p.upper ? null : val('m:supHide', 1)),
    p.lower ? sub(p.lower) : el('m:sub'), p.upper ? sup(p.upper) : el('m:sup'), e(operand));
}

const BARS_PAIRED = { '|': '|', '‖': '‖', '∥': '‖' };
const barOf = (n) => (['mi', 'mo'].includes(typeOf(n)) ? BARS_PAIRED[textOf(n).trim()] : undefined);
/** |x|^2 里，后一条竖线带着上标 */
const closingBarOf = (n) => barOf(n) ?? (['msup', 'msub', 'msubsup'].includes(typeOf(n)) ? barOf(kids(n)[0]) : undefined);
/** 从 i 处的竖线往后找配对的另一条，中间括号要成对。P(a|b)P(c|d) 这种不会配错 */
function closingBar(list, i) {
  let depth = 0;
  for (let j = i + 1; j < list.length; j++) {
    if (depth === 0 && closingBarOf(list[j])) return j > i + 1 && closingBarOf(list[j]) === barOf(list[i]) ? j : -1;
    const t = isMo(list[j]) ? textOf(list[j]).trim() : '';
    if (/^[([{]$/.test(t)) depth++;
    if (/^[)\]}]$/.test(t) && --depth < 0) return -1;
  }
  return -1;
}
/** 绝对值、范数、集合大小：用 Word 自带的成对竖线，高度会跟着内容变 */
function barred(inner, mark, closing) {
  const d = el('m:d', null, el('m:dPr', null, val('m:begChr', mark), val('m:endChr', mark)), e(inner));
  const [, a, b] = kids(closing);
  switch (typeOf(closing)) {
    case 'msup': return el('m:sSup', null, el('m:e', null, d), sup(a));
    case 'msub': return el('m:sSub', null, el('m:e', null, d), sub(a));
    case 'msubsup': return el('m:sSubSup', null, el('m:e', null, d), sub(a), sup(b));
    default: return d;
  }
}

function convertList(nodes) {
  const list = flatten(nodes);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const close = barOf(list[i]) ? closingBar(list, i) : -1;
    if (close > 0) { out.push(barred(list.slice(i + 1, close), barOf(list[i]), list[close])); i = close; continue; }
    const p = naryParts(list[i]);
    if (p) {
      // 求和、积分的被作用部分取到下一个关系符为止；没有则按普通上下标处理，避免 Word 显示虚线占位框
      let j = i + 1;
      while (j < list.length && !(isMo(list[j]) && RELATIONS.has(textOf(list[j])))) j++;
      const operand = list.slice(i + 1, j);
      if (operand.some((n) => textOf(n).trim())) { out.push(nary(p, operand)); i = j - 1; continue; }
    }
    const c = convert(list[i]);
    if (c) out.push(...[c].flat());
  }
  return out;
}

function delimited(n) {
  const all = kids(n);
  const [open, close] = [all[0], all.at(-1)];
  return el('m:d', null,
    el('m:dPr', null, val('m:begChr', textOf(open)), val('m:endChr', textOf(close)), val('m:grow', 1)),
    e(all.slice(1, -1)));
}

function table(n) {
  const rows = kids(n).filter((r) => typeOf(r) === 'mtr').map((r) => kids(r).filter((c) => typeOf(c) === 'mtd'));
  const width = Math.max(1, ...rows.map((r) => r.length));
  const cls = (c) => classes(c || {}).join(' ');
  const firstRow = rows[0] || [];
  if (attr(n, 'displaystyle') === 'true' && (width > 1 || rows.length > 1)) {
    // 对齐的多行公式：Word 用 & 标记对齐点，规则与 LaTeX 相同
    return el('m:eqArr', null, rows.map((r) => el('m:e', null, r.flatMap((c, i) => [i ? run('&') : null, ...convertList(kids(c))]))));
  }
  const jc = (i) => (/left/.test(cls(firstRow[i])) ? 'left' : /right/.test(cls(firstRow[i])) ? 'right' : 'center');
  const cols = Array.from({ length: width }, (_, i) => el('m:mc', null, el('m:mcPr', null, val('m:count', 1), val('m:mcJc', jc(i)))));
  return el('m:m', null,
    el('m:mPr', null, el('m:mcs', null, cols)),
    rows.map((r) => el('m:mr', null, Array.from({ length: width }, (_, i) => (r[i] ? e(kids(r[i])) : el('m:e'))))));
}

function overUnder(n) {
  const t = typeOf(n);
  const [base, a, b] = kids(n);
  if (t === 'munderover') return el('m:limUpp', null, el('m:e', null, el('m:limLow', null, e([base]), el('m:lim', null, convertList([a])))), el('m:lim', null, convertList([b])));
  const mark = textOf(a).trim();
  const isMark = flatten([a]).length === 1 && isMo(flatten([a])[0]);
  if (isMark && BARS.has(mark)) return el('m:bar', null, el('m:barPr', null, val('m:pos', t === 'mover' ? 'top' : 'bot')), e([base]));
  if (isMark && BRACES.has(mark)) return el('m:groupChr', null, el('m:groupChrPr', null, val('m:chr', mark), val('m:pos', t === 'mover' ? 'top' : 'bot'), val('m:vertJc', t === 'mover' ? 'bot' : 'top')), e([base]));
  if (t === 'mover' && isMark && ACCENTS[mark] && !isMo(flatten([base])[0] || base)) return el('m:acc', null, el('m:accPr', null, val('m:chr', ACCENTS[mark])), e([base]));
  return el(t === 'mover' ? 'm:limUpp' : 'm:limLow', null, e([base]), el('m:lim', null, convertList([a])));
}

function convert(n) {
  const c = kids(n);
  switch (typeOf(n)) {
    case '#text': return run(n.text);
    case 'mi': {
      const { text, style } = unbold(textOf(n));
      const upright = attr(n, 'mathvariant') === 'normal' || [...text].length > 1;
      return run(text, { style: style || (upright ? 'p' : undefined) });
    }
    case 'mn': case 'ms': { const { text, style } = unbold(textOf(n)); return run(text, { style }); }
    case 'mo': return run(textOf(n).replace(/[\u2061-\u2064]/g, ''));
    case 'mtext': return run(textOf(n).replace(/\u00a0/g, ' '), { normal: true });
    case 'mspace': return space(attr(n, 'width'));
    case 'mfrac': {
      const noBar = /^0/.test(attr(n, 'linethickness') || '');
      return el('m:f', null, noBar ? el('m:fPr', null, val('m:type', 'noBar')) : null, el('m:num', null, convertList([c[0]])), el('m:den', null, convertList([c[1]])));
    }
    case 'msqrt': return el('m:rad', null, el('m:radPr', null, val('m:degHide', 1)), el('m:deg'), e(c));
    case 'mroot': return el('m:rad', null, el('m:deg', null, convertList([c[1]])), e([c[0]]));
    case 'msup': return el('m:sSup', null, e([c[0]]), sup(c[1]));
    case 'msub': return el('m:sSub', null, e([c[0]]), sub(c[1]));
    case 'msubsup': return el('m:sSubSup', null, e([c[0]]), sub(c[1]), sup(c[2]));
    case 'mover': case 'munder': case 'munderover': return overUnder(n);
    case 'mtable': return table(n);
    case 'mphantom': return null;
    case 'merror': throw new Error(textOf(n));
    case 'mrow': return isDelimited(n) ? delimited(n) : convertList(c);
    default: return convertList(c);
  }
}

/** \tag{1} 会被 Temml 包成三列表格，拆出公式本体和编号 */
function splitTag(tree) {
  const only = kids(tree);
  if (only.length !== 1 || typeOf(only[0]) !== 'mtable') return { nodes: only };
  const rows = kids(only[0]);
  const cells = rows.length === 1 ? kids(rows[0]) : [];
  if (cells.length === 3 && !textOf(cells[0]) && /^\(.*\)$/.test(textOf(cells[2]).trim())) return { nodes: kids(cells[1]), tag: textOf(cells[2]).trim() };
  return { nodes: only };
}

/**
 * @param {string} latex
 * @param {{display?: boolean}} [opts]
 * @returns {XmlNode} m:oMath 节点；LaTeX 有误时抛出异常，由调用方保留源码
 */
export function latexToOmml(latex, { display = false } = {}) {
  // Temml 不支持给这两个组合符号加否定，换成等价的现成符号
  const source = latex.trim().replace(/\\not\s*\\implies(?![a-zA-Z])/g, '\\nRightarrow ').replace(/\\not\s*\\iff(?![a-zA-Z])/g, '\\nLeftrightarrow ');
  const tree = temml.__renderToMathMLTree(source, { displayMode: display, throwOnError: true, strict: false, trust: false });
  const { nodes, tag } = splitTag(tree);
  const body = convertList(nodes);
  if (tag) body.push(run('\u2003\u2003'), run(tag, { style: 'p' }));
  if (!body.length) throw new Error('公式为空');
  return el('m:oMath', null, body);
}

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** 仅供测试和调试查看 */
export function toXml(n) {
  if (typeof n === 'string') return esc(n);
  const a = Object.entries(n.attrs || {}).map(([k, v]) => ` ${k}="${esc(v)}"`).join('');
  return n.children.length ? `<${n.name}${a}>${n.children.map(toXml).join('')}</${n.name}>` : `<${n.name}${a}/>`;
}
