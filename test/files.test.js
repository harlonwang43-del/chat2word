import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { inspectImage } from '../src/image.js';
import { createImageConverter, createImageReader } from '../src/node-images.js';

const picture = (w, h) => sharp({ create: { width: w, height: h, channels: 3, background: '#c33' } });

test('本地图片：相对路径、file 地址、空格中文、对话文件夹挪过位置', async () => {
  const dir = path.join(await mkdtemp(path.join(tmpdir(), 'c2w-')), 'brain', 'abc');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, '图 1.png'), await picture(4, 3).png().toBuffer());
  const read = createImageReader({ baseDir: dir, remote: false });
  for (const src of ['图 1.png', './图 1.png', pathToFileURL(path.join(dir, '图 1.png')).href, '/C:/Users/me/.gemini/antigravity/brain/abc/图 1.png', 'C:\\Users\\me\\.gemini\\antigravity\\brain\\abc\\图 1.png']) {
    assert.deepEqual(inspectImage(await read(src)), { type: 'png', width: 4, height: 3 }, src);
  }
  await assert.rejects(read('没有.png'), /找不到文件/);
  await assert.rejects(read('https://a.com/x.png'), /没有下载网络图片/);
  await assert.rejects(createImageReader({ baseDir: dir })('http://127.0.0.1/x.png'), /内网/);
});

test('转换：webp 变 png，手机照片转正，压缩模式缩小', async () => {
  const keep = createImageConverter(); const compact = createImageConverter('compact');
  const bytes = async (img) => new Uint8Array(await img.toBuffer());
  assert.equal(inspectImage(await keep(await bytes(picture(8, 4).webp()))).type, 'png');
  const phone = await bytes(picture(80, 40).jpeg().withMetadata({ orientation: 6 }));
  assert.equal(inspectImage(phone).orientation, 6);
  const upright = inspectImage(await keep(phone));
  assert.deepEqual([upright.width, upright.height, upright.orientation], [40, 80, 1]);
  const noise = sharp(Buffer.from(Array.from({ length: 2400 * 1200 * 3 }, (_, i) => (i * 7919) % 251)), { raw: { width: 2400, height: 1200, channels: 3 } });
  const big = await bytes(noise.jpeg({ quality: 95 }));
  assert.equal(await keep(big), big, '原图模式不动文件');
  const small = await compact(big);
  assert.equal(inspectImage(small).width, 1600);
  assert.ok(small.length < big.length);
});
