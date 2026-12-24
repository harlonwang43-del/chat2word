// 打包成一个文件，放进技能文件夹，拿到就能用，不需要 npm install。
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const skill = (await readFile(path.join(root, 'skills/chat2word/SKILL.md'), 'utf8')).replace(/\r\n/g, '\n');
const { metafile } = await build({
  absWorkingDir: root, entryPoints: ['bin/cli.js'], outfile: 'skills/chat2word/scripts/chat2word.mjs',
  bundle: true, minify: true, platform: 'node', format: 'esm', target: 'node20', charset: 'utf8', legalComments: 'none', metafile: true,
  external: ['sharp'], define: { __SKILL__: JSON.stringify(skill) },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});

// 打包进来的第三方代码要附上各自的许可证
const names = new Set(Object.keys(metafile.inputs).map((f) => /^node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(f)?.[1]).filter(Boolean));
const notices = [];
for (const name of [...names].sort()) {
  const dir = path.join(root, 'node_modules', name);
  const pkg = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
  const file = (await readdir(dir)).find((f) => /^(licen[cs]e|copying)/i.test(f));
  notices.push(`${name} ${pkg.version} (${pkg.license})\n\n${file ? (await readFile(path.join(dir, file), 'utf8')).replace(/\r\n/g, '\n').trim() : '（该包没有附带许可证文件，协议见上）'}`);
}
await writeFile(path.join(root, 'skills/chat2word/scripts/THIRD-PARTY-NOTICES.txt'), `chat2word.mjs 包含以下第三方代码：\n\n${notices.join(`\n\n${'-'.repeat(72)}\n\n`)}\n`);
console.log(`skills/chat2word/scripts/chat2word.mjs，包含 ${names.size} 个第三方包`);
