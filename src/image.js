// 图片识别：只看文件内容，不信扩展名（有些工具会把 PNG 存成 .jpg）
const ascii = (b, from, to) => String.fromCharCode(...b.subarray(from, to));

/** @returns {{type: string, width?: number, height?: number, orientation?: number} | null} */
export function inspectImage(b) {
  if (!b || b.length < 12) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b[0] === 0x89 && ascii(b, 1, 4) === 'PNG' && b.length >= 24) return { type: 'png', width: v.getUint32(16), height: v.getUint32(20) };
  if (ascii(b, 0, 3) === 'GIF') return { type: 'gif', width: v.getUint16(6, true), height: v.getUint16(8, true) };
  if (ascii(b, 0, 2) === 'BM' && b.length >= 26) return { type: 'bmp', width: v.getInt32(18, true), height: Math.abs(v.getInt32(22, true)) };
  if (b[0] === 0xff && b[1] === 0xd8) return jpeg(b, v);
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'WEBP') return { type: 'webp' };
  if (ascii(b, 4, 8) === 'ftyp') return { type: /avi[fs]/.test(ascii(b, 8, 12)) ? 'avif' : 'heic' };
  if (/^(II\*\0|MM\0\*)/.test(ascii(b, 0, 4))) return { type: 'tiff' };
  if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(new TextDecoder().decode(b.subarray(0, 1024)))) return { type: 'svg' };
  return null;
}

function jpeg(b, v) {
  let orientation = 1;
  for (let i = 2; i + 9 < b.length;) {
    if (b[i] !== 0xff) { i++; continue; }
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) { i += 2; continue; }
    const size = v.getUint16(i + 2);
    if (marker === 0xe1 && ascii(b, i + 4, i + 8) === 'Exif') orientation = exifOrientation(v, i + 10, i + 2 + size);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { type: 'jpg', height: v.getUint16(i + 5), width: v.getUint16(i + 7), orientation };
    i += 2 + size;
  }
  return null;
}

/** 手机照片常靠这个字段标明方向，Word 不看它，需要先把像素转正 */
function exifOrientation(v, start, end) {
  try {
    const little = v.getUint16(start) === 0x4949;
    const dir = start + v.getUint32(start + 4, little);
    for (let n = v.getUint16(dir, little), p = dir + 2; n > 0 && p + 12 <= end; n--, p += 12) if (v.getUint16(p, little) === 0x0112) return v.getUint16(p + 8, little);
  } catch { /* 损坏的 EXIF 当作没有 */ }
  return 1;
}

export function decodeDataUri(src) {
  const m = /^data:([^;,]*)((?:;[^;,]*)*),([\s\S]*)$/.exec(src);
  if (!m) throw new Error('内嵌图片格式不对');
  if (!/;base64/i.test(m[2])) return new TextEncoder().encode(decodeURIComponent(m[3]));
  return Uint8Array.from(atob(m[3].replace(/\s+/g, '')), (c) => c.charCodeAt(0));
}

/** Word 能直接放的格式；其余需要转换 */
export const WORD_TYPES = new Set(['png', 'jpg', 'gif', 'bmp']);

/**
 * 把文档里用到的图片都读进来。读不到不报错，记下原因，正文里留说明。
 * @param {string[]} sources
 * @param {(src: string) => Promise<Uint8Array>} [read] 读取非内嵌图片
 * @param {(bytes: Uint8Array) => Promise<Uint8Array>} [convert] 转换格式、转正、压缩
 */
export async function loadImages(sources, { read, convert } = {}) {
  const images = new Map();
  for (const { src, fallback } of sources) {
    if (images.has(src)) continue;
    try {
      const open = async (from) => (/^data:/i.test(from) ? decodeDataUri(from) : read ? read(from) : Promise.reject(new Error('这里没有读取图片的途径')));
      let data = await open(src).catch((err) => { if (!fallback) throw err; return open(fallback); }); // 原图没了就用日志里内嵌的那份
      if (!inspectImage(data)) throw new Error('不是图片文件');
      if (convert) data = await convert(data);
      const info = inspectImage(data);
      if (!WORD_TYPES.has(info?.type)) throw new Error(`Word 放不了 ${info?.type ?? '这种'} 格式`);
      if (!(info.width > 0 && info.height > 0)) throw new Error('读不出图片尺寸');
      images.set(src, { data, ...info });
    } catch (err) {
      images.set(src, { error: err.message });
    }
  }
  return images;
}
