// 安装和卸载：把程序放到 ~/.chat2word，在 Antigravity 里登记 MCP 服务和技能说明。
// 只动自己的那一项，改配置前先备份；uninstall 能全部撤销。
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* global __SKILL__ */
const BUNDLED = typeof __SKILL__ !== 'undefined'; // 打包成单文件时由构建脚本注入
const self = fileURLToPath(import.meta.url);
const home = () => path.join(homedir(), '.chat2word');
const installed = () => path.join(home(), 'chat2word.mjs');
const gemini = () => path.join(homedir(), '.gemini');
const configFile = () => path.join(gemini(), 'config', 'mcp_config.json');
const skillDir = () => path.join(gemini(), 'config', 'skills', 'chat2word');

/** 图形界面程序找不到 nvm、Homebrew 里的 node，所以写完整路径；优先用升级后也不变的那个 */
function nodeCommand() {
  if (process.platform === 'win32') return 'node';
  const same = (p) => { try { return realpathSync(p) === realpathSync(process.execPath); } catch { return false; } };
  return ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node'].find(same) ?? process.execPath;
}

export function mcpEntry(program = existsSync(installed()) && BUNDLED ? installed() : self) {
  return { command: nodeCommand(), args: [BUNDLED ? program : path.resolve(path.dirname(self), '../bin/cli.js'), 'mcp'] };
}

async function readConfig(file) {
  const text = (await readFile(file, 'utf8').catch((err) => { if (err.code === 'ENOENT') return ''; throw err; })).replace(/^\uFEFF/, '');
  if (!text.trim()) return { text, config: {} };
  try {
    const config = JSON.parse(text);
    if (config && typeof config === 'object' && !Array.isArray(config)) return { text, config };
  } catch { /* 下面统一报错 */ }
  throw new Error(`看不懂现有的 MCP 配置，没有改动它：${file}\n请先修好这个文件的格式，或用 mcp-config 打印配置，自己加进去`);
}

async function saveConfig(file, before, config) {
  await mkdir(path.dirname(file), { recursive: true });
  if (before.trim()) await writeFile(`${file}.chat2word.bak`, before);
  await writeFile(file, `${JSON.stringify(config, null, 2)}\n`);
}

/** 压缩图片、转换 webp 用的组件带有原生代码，打不进单文件。装不上也不影响其他功能 */
export async function installImages() {
  if (existsSync(path.join(home(), 'node_modules', 'sharp'))) return true;
  await mkdir(home(), { recursive: true });
  await writeFile(path.join(home(), 'package.json'), '{ "private": true }\n');
  const r = spawnSync('npm', ['install', 'sharp@0.35.6', '--no-audit', '--no-fund', '--loglevel=error'], { cwd: home(), shell: process.platform === 'win32', stdio: 'ignore', timeout: 180000 });
  return r.status === 0;
}

export async function setup({ images = true } = {}) {
  if (!existsSync(gemini())) throw new Error('没有找到 Antigravity（用户目录下没有 .gemini 文件夹）。请先装好并打开过一次；其他 agent 请用 mcp-config');
  const { text, config } = await readConfig(configFile()); // 先确认配置能读懂，再动别的
  const out = [];
  if (BUNDLED) {
    await mkdir(home(), { recursive: true });
    if (await realpath(self) !== await realpath(installed()).catch(() => null)) await copyFile(self, installed());
    await writeFile(path.join(home(), 'package.json'), '{ "private": true }\n');
    out.push(`程序　　${installed()}`);
  }
  const updated = !!config.mcpServers?.chat2word;
  await saveConfig(configFile(), text, { ...config, mcpServers: { ...config.mcpServers, chat2word: mcpEntry(installed()) } });
  out.push(`MCP 配置　${configFile()}${text.trim() ? '（原文件已备份为 .chat2word.bak）' : ''}`);
  await mkdir(skillDir(), { recursive: true });
  await writeFile(path.join(skillDir(), 'SKILL.md'), BUNDLED ? __SKILL__ : await readFile(path.resolve(path.dirname(self), '../skills/chat2word/SKILL.md')));
  out.push(`技能说明　${path.join(skillDir(), 'SKILL.md')}`);
  if (BUNDLED && images) out.push(await installImages() ? '图片组件　已装好（压缩图片、转换 webp）' : '图片组件　没装上，暂时不能压缩图片和转换 webp，其他功能不受影响。想补装就再运行一次 setup');
  return [`${updated ? '已更新' : '已装好'}：`, ...out.map((l) => `  ${l}`), '', '接下来：', '  1. 重启 Antigravity', '  2. 新开一个对话，说：把上一个对话导成 Word，按任务分好组'].join('\n');
}

export async function uninstall() {
  const out = [];
  const { text, config } = await readConfig(configFile());
  if (config.mcpServers?.chat2word) {
    const { chat2word, ...rest } = config.mcpServers;
    await saveConfig(configFile(), text, { ...config, mcpServers: rest });
    out.push('MCP 配置里的 chat2word');
  }
  for (const [dir, name] of [[skillDir(), '技能说明'], [home(), '程序文件']]) {
    if (await stat(dir).catch(() => null)) { await rm(dir, { recursive: true, force: true }); out.push(name); }
  }
  return out.length ? `已移除：${out.join('、')}。\n导出过的 Word 都还在。重启 Antigravity 后生效。` : '没有发现安装过的痕迹。';
}
