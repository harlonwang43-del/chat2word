#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { describeRounds, exportDocx, openSource } from '../src/save.js';
import { describeConversations, parseSpec } from '../src/sessions.js';
import { installImages, mcpEntry, setup, uninstall } from '../src/setup.js';
import { VERSION } from '../src/version.js';

const HELP = `成章 chat2word：把 AI 对话导出成 Word

用法：
  chat2word <对话> [选项]           导出
  chat2word list <对话>             列出每一次问答
  chat2word <agent>                 列出它最近的对话，<agent> 是 antigravity、codex、claude、workbuddy 或 dsh
  chat2word setup                   装进 Antigravity（再运行一次就是更新）
  chat2word uninstall               撤销 setup 做过的改动
  chat2word mcp-config              打印 MCP 配置，给其他 agent 用
  chat2word image-tool              补装图片组件，用来压缩图片和转换 webp
  chat2word mcp                     启动 MCP 服务，由 agent 调用

<对话> 可以是：文件路径 | - 从标准输入读 | <agent>:latest 当前这段 | <agent>:previous 上一段 | <agent>:<编号开头几位>

选项：
  -o, --output <文件>    输出位置，默认与输入同名的 .docx
  -l, --layout <版式>    transcript 记录式（默认）| qa 问答式 | article 文章式
  -s, --style <格式>     document 文档风格（默认，去掉 Markdown 痕迹）| markdown 保留原格式
  -r, --rounds <轮次>    只导出其中几问，如 2,4-6
  -t, --title <标题>     文档标题
      --outline <文件>   标题和任务划分的 JSON，写法见 SKILL.md
  -i, --images <方式>    original 原图（默认）| compact 压缩 | none 不放
      --no-remote-images 不下载网络图片
      --no-toc           不要目录和跳转链接
      --no-page-breaks   每一问接着排，不另起一页，省纸
      --user-name <名>   记录式里你的称呼，默认“我”
      --ai-name <名>     记录式里 AI 的称呼
      --final-only       去掉 AI 边做边说的过程说明，只留正式回答
      --strip-chatter    文章式里去掉“好的，下面我来…”这类客套话
      --force            覆盖已有文件
  -v, --version          显示版本
  -h, --help             显示帮助

默认不删任何内容。`;

async function stdin() { const chunks = []; for await (const c of process.stdin) chunks.push(c); return Buffer.concat(chunks).toString('utf8'); }
/** PowerShell 写出的文件可能带 BOM 或是 UTF-16 */
const decodeText = (b) => (b[0] === 0xff && b[1] === 0xfe ? b.toString('utf16le') : b.toString('utf8')).replace(/^\uFEFF/, '');
const outline = ({ titles, tasks, side }) => ({ titles, tasks, side });
const text = { type: 'string' }; const flag = { type: 'boolean' };

try {
  const { values: v, positionals } = parseArgs({ allowPositionals: true, options: {
    output: { ...text, short: 'o' }, layout: { ...text, short: 'l' }, style: { ...text, short: 's' }, rounds: { ...text, short: 'r' }, title: { ...text, short: 't' }, outline: text, images: { ...text, short: 'i' },
    'user-name': text, 'ai-name': text, 'no-remote-images': flag, 'no-toc': flag, 'no-page-breaks': flag, 'final-only': flag, 'strip-chatter': flag, force: flag, 'skip-image-tool': flag, version: { ...flag, short: 'v' }, help: { ...flag, short: 'h' },
  } });
  const [first, second] = positionals;
  if (v.version) { console.log(VERSION); process.exit(0); }
  if (v.help || !first) { console.log(HELP); process.exit(v.help ? 0 : 1); }
  if (first === 'mcp') {
    const { startServer } = await import('../src/mcp.js');
    await startServer();
  } else if (first === 'setup') console.log(await setup({ images: !v['skip-image-tool'] }));
  else if (first === 'uninstall') console.log(await uninstall());
  else if (first === 'image-tool') console.log(await installImages() ? '图片组件已装好' : '没装上，可能是网络问题，稍后再试');
  else if (first === 'mcp-config') {
    console.log(JSON.stringify({ mcpServers: { chat2word: mcpEntry() } }, null, 2));
  } else if (parseSpec(first) && !first.includes(':') && !v.output) {
    console.log(await describeConversations(parseSpec(first).agent));
  } else {
    const input = first === 'list' && second ? second : first;
    const source = input === '-' ? { text: await stdin(), baseDir: process.cwd() } : await openSource(input);
    if (input !== first) {
      console.log(describeRounds(source.text, { finalOnly: v['final-only'] }));
    } else {
      const output = v.output ?? (input === '-' || parseSpec(input) ? 'chat.docx' : `${input.replace(/\.[^./\\]+$/, '')}.docx`);
      console.log(await exportDocx(source, output, {
        layout: v.layout, style: v.style, rounds: v.rounds, title: v.title, ...(v.outline ? outline(JSON.parse(decodeText(await readFile(v.outline)))) : {}), images: v.images, remoteImages: !v['no-remote-images'],
        toc: v['no-toc'] ? false : undefined, pageBreaks: !v['no-page-breaks'], userName: v['user-name'], aiName: v['ai-name'], finalOnly: v['final-only'], stripChatter: v['strip-chatter'], overwrite: v.force, skipUnfinished: !!source.live,
      }));
    }
  }
} catch (err) {
  console.error(`出错了：${err.message}`);
  process.exit(1);
}
