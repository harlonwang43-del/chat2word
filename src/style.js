// 文档风格：去掉一眼就能看出是 Markdown 的痕迹，文字一个不改。
//   零散的加粗、斜体、代码底色 → 普通文字；标题首尾的表情 → 去掉
//   圆点列表 → 普通段落；编号列表 → 首行缩进的编号段落
//   引用竖线 → 左右缩进；分隔线 → 去掉；表格 → 三线表
export const STYLES = { document: '文档风格', markdown: '保留原格式' };

/** 表情符号（含肤色、组合表情）；© ® ™ 这类当普通文字 */
export const EMOJI = /(?![©®™])\p{Extended_Pictographic}(?:\uFE0F|[\u{1F3FB}-\u{1F3FF}]|\u200D\p{Extended_Pictographic})*/gu;
export const withoutEmoji = (s) => s.replace(EMOJI, '').replace(/ {2,}/g, ' ').replace(/　 /g, '　').trim();

/** 标题首尾的 🔴 ✅ 之类是装饰，去掉；整个标题只有表情时不动 */
function plainHeading(items) {
  const out = plain(items);
  const cut = (i, pattern) => { if (out[i]?.type === 'text') out[i] = { ...out[i], text: out[i].text.replace(new RegExp(pattern, 'u'), '') }; };
  cut(0, `^(?:\\s*${EMOJI.source})+\\s*`);
  cut(out.length - 1, `(?:\\s*${EMOJI.source})+\\s*$`);
  return out.some((i) => i.type !== 'text' || i.text.trim()) ? out : plain(items);
}

const plain = (items) => items.map(({ bold, italic, code, ...rest }) => rest); // 上下标有含义，保留

const markNested = (item) => item.map((x) => (x.type === 'list' ? { ...x, nested: true } : x));

/** depth：圆点子列表多缩进几层；level：编号列表的级别（1. 之下用（1）） */
export function toDocumentStyle(blocks, depth = 0, level = 0) {
  return blocks.flatMap((b) => {
    switch (b.type) {
      case 'paragraph': return [{ ...b, inlines: plain(b.inlines), body: true, depth }];
      case 'heading': return [{ ...b, inlines: plainHeading(b.inlines) }];
      case 'list': {
        const inner = depth + (b.nested ? 1 : 0);
        if (!b.ordered) return b.items.flatMap((item) => toDocumentStyle(markNested(item), inner, level));
        return [{ ...b, body: true, depth: inner, level, items: b.items.map((item) => toDocumentStyle(markNested(item), inner, level + 1)) }];
      }
      case 'quote': return [{ type: 'indent', blocks: toDocumentStyle(b.blocks, 0, level) }];
      case 'table': return [{ ...b, threeLine: true, rows: b.rows.map((r) => r.map(plain)) }];
      case 'rule': return [];
      default: return [b];
    }
  });
}
