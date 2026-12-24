// Node 端读图片：本地文件、file:// 地址、网络图片；转换 Word 放不了的格式。
import { readFile, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import path from 'node:path';
import { inspectImage, WORD_TYPES } from './image.js';
import { dshHome } from './sessions.js';

const MAX_BYTES = 40 * 1024 * 1024;
const PRIVATE_HOST = /^(localhost|.*\.local|0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i;

function decode(s) { try { return decodeURIComponent(s); } catch { return s; } }

/** file:///C:/a.png、/C:/a.png、C:\a.png、./a.png → 可能的本地路径 */
function candidates(src, baseDir) {
  const strip = (s) => s.replace(/^file:\/\/(localhost)?/i, '').replace(/^\/(?=[A-Za-z]:)/, '').replace(/\\/g, '/');
  const list = [...new Set([strip(src), strip(decode(src))])];
  // 记录里写的是绝对路径；整个对话文件夹被挪走或在别的系统里打开时，按 brain/<对话编号>/ 之后的部分再找一次
  const moved = list.map((p) => /\/brain\/[^/]+\/(.+)$/.exec(p)?.[1]).filter(Boolean);
  return [...list.map((p) => path.resolve(baseDir, p)), ...moved.map((p) => path.resolve(baseDir, p))];
}

async function download(src) {
  const url = new URL(src);
  if (PRIVATE_HOST.test(url.hostname)) throw new Error('不读取内网地址的图片');
  const res = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { accept: 'image/*' } });
  if (!res.ok) throw new Error(`下载失败（${res.status}），链接可能已过期`);
  if (+res.headers.get('content-length') > MAX_BYTES) throw new Error('图片超过 40 MB');
  const data = new Uint8Array(await res.arrayBuffer());
  if (data.length > MAX_BYTES) throw new Error('图片超过 40 MB');
  return data;
}

export function createImageReader({ baseDir = process.cwd(), remote = true } = {}) {
  return async (src) => {
    if (/^https?:/i.test(src)) {
      if (!remote) throw new Error('没有下载网络图片');
      return download(src).catch((err) => { throw new Error(err.name === 'TimeoutError' ? '下载超时' : err.message === 'fetch failed' ? '连不上图片所在的网站' : err.message); });
    }
    const stored = /^dsh:sha256:([0-9a-f]{64})$/.exec(src); // DeepSeek Harness 按内容的哈希存图片
    for (const file of stored ? [path.join(dshHome(), 'attachments', 'v1', 'objects', stored[1].slice(0, 2), stored[1])] : candidates(src, baseDir)) {
      const info = await stat(file).catch(() => null);
      if (!info?.isFile()) continue;
      if (info.size > MAX_BYTES) throw new Error('图片超过 40 MB');
      return new Uint8Array(await readFile(file));
    }
    throw new Error('找不到文件');
  };
}

/** 图片组件带原生代码，打不进单文件：先找旁边的，再找 ~/.chat2word 里补装的 */
async function loadSharp() {
  try { return (await import('sharp')).default; } catch { /* 旁边没有 */ }
  try { return createRequire(path.join(homedir(), '.chat2word', 'package.json'))('sharp'); } catch { return null; }
}

/** mode：original 尽量放原图；compact 缩到长边 1600 像素以内，文件小很多 */
export function createImageConverter(mode = 'original') {
  return async (bytes) => {
    const { type, orientation = 1 } = inspectImage(bytes);
    const mustConvert = !WORD_TYPES.has(type);
    if (!mustConvert && orientation === 1 && (mode !== 'compact' || type === 'gif' || bytes.length < 200 * 1024)) return bytes;
    const sharp = await loadSharp();
    if (!sharp) { if (mustConvert) throw new Error(`${type} 格式要先转换，但没有装图片组件（用 image-tool 命令补装后再导出）`); return bytes; }
    let img = sharp(bytes, type === 'svg' ? { density: 192 } : {}).rotate();
    if (mode === 'compact') img = img.resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true });
    const out = new Uint8Array(await (type === 'jpg' || type === 'heic' ? img.jpeg({ quality: mode === 'compact' ? 82 : 95 }) : img.png({ compressionLevel: 9, palette: mode === 'compact' })).toBuffer());
    return mustConvert || orientation !== 1 || out.length < bytes.length ? out : bytes;
  };
}
