import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strFromU8, unzipSync } from 'fflate';
import { chatToWord, listRounds, parseConversation, toRounds } from '../src/index.js';
import { selectRounds } from '../src/conversation.js';
import { questionTitle } from '../src/layout.js';
import { parseMarkdown, plainText } from '../src/markdown.js';
import { latexToOmml, toXml } from '../src/math.js';

const xmlOf = (r) => strFromU8(unzipSync(r.bytes)['word/document.xml']);
const textOf = (xml) => xml.replace(/<\/w:p>/g, '\n').replace(/<[^>]+>/g, '');
const omml = (s) => toXml(latexToOmml(s, { display: true })).replace(/<w:rPr>.*?<\/w:rPr>/g, '');
const CHAT = [
  { role: 'user', content: '什么是方差？' }, { role: 'assistant', content: '好的，下面我来解释。\n\n**定义**\n\n$$s^2=\\frac{1}{n}\\sum_i (x_i-\\bar x)^2$$\n\n需要我再举个例子吗？' },
  { role: 'user', content: '那标准差呢？' }, { role: 'assistant', content: '标准差是方差的平方根。\n\nSources:\n- [甲](https://a.example)' },
];

test('中文标点后的加粗能正确结束', () => {
  const bold = (s) => parseMarkdown(s)[0].inlines.filter((i) => i.bold).map((i) => i.text);
  assert.deepEqual(bold('关键：**先拆成数据。**再排版'), ['先拆成数据。']);
  assert.deepEqual(bold('标为**“待确认”**的条目'), ['“待确认”']);
  assert.deepEqual(bold('**甲**：**乙**和**丙（丁）**都行'), ['甲', '乙', '丙（丁）']);
  assert.deepEqual(bold('**a** and **b**, 2 * 3 * 4'), ['a', 'b']);
});

test('美元金额不当成公式', () => {
  const math = (s) => parseMarkdown(s).flatMap((b) => b.inlines || []).filter((i) => i.type === 'math').map((i) => i.latex);
  assert.deepEqual(math('每月 $400，另一个 $500'), []);
  assert.deepEqual(math('从$14到$19'), []);
  assert.deepEqual(math('给定 $x_i$ 和 \\(y\\)，花了 $5'), ['x_i', 'y']);
});

test('代码块里的 $ 和 ** 保持原样', () => {
  const [b] = parseMarkdown('```bash\necho $HOME **x** $y$\n```');
  assert.equal(b.type, 'code');
  assert.equal(b.text, 'echo $HOME **x** $y$');
});

test('公式转成 Word 原生结构', () => {
  assert.match(omml('\\frac{a}{b}'), /<m:f><m:num>.*a.*<m:den>.*b/);
  assert.match(omml('\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}'), /begChr m:val="\("\/><m:endChr m:val="\)".*<m:m>.*(<m:mr>.*){2}/);
  assert.match(omml('\\begin{cases}x&x>0\\\\0&\\text{其他}\\end{cases}'), /begChr m:val="{"\/><m:endChr m:val="".*其他/);
  assert.equal(omml('\\begin{aligned}a&=b\\\\c&=d\\end{aligned}').match(/&amp;/g).length, 2);
  assert.match(omml('\\sum_{i=1}^n x_i = 3'), /<m:nary>.*limLoc m:val="undOvr".*<\/m:nary><m:r><m:t xml:space="preserve">=/);
  assert.doesNotMatch(omml('\\sum_{i=1}^n'), /m:nary/, '没有被作用部分时不应出现占位框');
  assert.match(omml('A \\not\\implies B'), /⇏/);
  assert.match(omml('|E|\\ge 3'), /^<m:oMath><m:d><m:dPr><m:begChr m:val="\|"\/><m:endChr m:val="\|"\/><\/m:dPr><m:e>.*>E<.*<\/m:d>.*≥/);
  assert.match(omml('\\|x\\|_2'), /<m:sSub><m:e><m:d><m:dPr><m:begChr m:val="‖"/);
  assert.equal(omml('|a|+|b|^2').match(/<m:d>/g).length, 2);
  assert.doesNotMatch(omml('P(a|b)P(c|d)'), /<m:d>/, '条件概率的竖线不配对');
  assert.match(omml('\\mathbf{W}'), /m:sty m:val="b".*>W</);
});

test('公式写错时保留源码并报告', async () => {
  const r = await chatToWord('坏公式 $\\frac{a}{$ 与 $\\nosuch{x}$ 结束');
  assert.ok(r.badMath.includes('\\nosuch{x}'));
  assert.match(textOf(xmlOf(r)), /\\nosuch\{x\}/);
});

test('默认什么都不删；明确要求时才去客套话，并报告', async () => {
  for (const layout of ['transcript', 'qa', 'article']) {
    const kept = await chatToWord(CHAT, { layout });
    assert.match(textOf(xmlOf(kept)), /下面我来解释[\s\S]*需要我再举个例子吗/);
    assert.deepEqual(kept.removed, []);
  }
  const r = await chatToWord(CHAT, { layout: 'article', stripChatter: true });
  const text = textOf(xmlOf(r));
  assert.doesNotMatch(text, /什么是方差|下面我来|需要我/);
  assert.match(text, /定义[\s\S]*平方根[\s\S]*参考来源[\s\S]*甲/);
  assert.deepEqual(r.removed.map((x) => x.text), ['需要我再举个例子吗？', '好的，下面我来解释。']);
});

test('问答式把问题变成一级标题，记录式保留双方', async () => {
  assert.match(xmlOf(await chatToWord(CHAT, { layout: 'qa' })), /w:val="Heading1"\/>.*?什么是方差？/);
  const t = textOf(xmlOf(await chatToWord(CHAT, { layout: 'transcript', userName: '小明', aiName: 'Claude' })));
  assert.match(t, /1　什么是方差？\s*小明\s*返回目录　\|　下一问\s*什么是方差？\s*Claude\s*好的/);
});

test('轮次选择', () => {
  const rounds = toRounds(parseConversation(CHAT).messages);
  assert.deepEqual(selectRounds(rounds, '2').map((r) => r.number), [2]);
  assert.deepEqual(selectRounds(rounds, '1-2').map((r) => r.number), [1, 2]);
  assert.throws(() => selectRounds(rounds, '3'), /共 2 问/);
  assert.throws(() => selectRounds(rounds, 'abc'), /看不懂/);
});

test('问题标题：先贴材料再提问，或先提问再贴材料', () => {
  assert.equal(questionTitle('一大段引用。\n还有一段。\n这是什么意思？'), '这是什么意思？');
  assert.equal(questionTitle(`帮我翻译这段：\n${'很长的原文'.repeat(30)}`), '帮我翻译这段');
  assert.equal(questionTitle('这个听起来挺实用也很有意思，但是这个在 Word 上怎么实现呢，因为毕竟是对话而不是简单的文章'), '这个在 Word 上怎么实现呢');
});

test('识别各种输入', () => {
  const roles = (x) => parseConversation(x).messages.map((m) => m.role).join();
  assert.equal(roles(JSON.stringify({ title: 't', messages: CHAT })), 'user,assistant,user,assistant');
  assert.equal(roles('用户：你好\nAI：你好，有什么事？'), 'user,assistant');
  assert.equal(roles('## User\n你好\n\n## Assistant\n```\n用户：代码里的不算\n```'), 'user,assistant');
  assert.equal(roles('# 普通文档\n\n我：这里不是对话'), 'assistant');
  assert.throws(() => parseConversation('  '), /空/);
  assert.throws(() => parseConversation('{"a":1}'), /没有找到/);
});

test('Claude Code 自动压缩过的日志：摘要不算提问，缺开头要注明', () => {
  const log = (...rows) => rows.map((r, i) => JSON.stringify({ uuid: `u${i}`, ...r })).join('\n');
  const say = (role, content, extra) => ({ type: role, message: { role, content }, ...extra });
  const summary = say('user', 'This session is being continued from a previous conversation', { isCompactSummary: true });
  const whole = listRounds(log(say('user', '问一'), say('assistant', '答一'), summary, say('user', '问二'), say('assistant', '答二')));
  assert.deepEqual([whole.rounds.map((r) => r.title), !!whole.missingStart], [['问一', '问二'], false]);
  const cut = listRounds(log(summary, say('assistant', '接着答一'), say('user', '问二'), say('assistant', '答二')));
  assert.deepEqual([cut.rounds.length, cut.missingStart], [2, true]);
});

test('JSONL 会话记录：跳过工具调用和系统标签', () => {
  const log = [
    { type: 'summary', summary: 'x' },
    { type: 'user', message: { role: 'user', content: '<system-reminder>内部</system-reminder>改一下代码' } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'thinking', thinking: '想' }, { type: 'text', text: '我先看看。' }, { type: 'tool_use', name: 'Read', input: {} }] } },
    { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: '文件内容' }] } },
    { type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '改好了。' }] } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '谢谢' }] } },
  ].map((x) => JSON.stringify(x)).join('\n');
  const { messages } = parseConversation(log);
  assert.deepEqual(messages.map((m) => m.text), ['改一下代码', '我先看看。', '改好了。', '谢谢']);
  assert.equal(toRounds(messages, { finalOnly: true })[0].answers.map((a) => a.text).join(), '改好了。');
  assert.deepEqual(messages.map((m) => !!m.note), [false, true, false, false], '调用工具之前的话是过程说明');
  assert.equal(listRounds(log).rounds.length, 2);
});

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const media = (r) => Object.keys(unzipSync(r.bytes)).filter((n) => n.startsWith('word/media/'));

test('Antigravity 记录：重新排序、取出用户原话和图片、区分过程说明', () => {
  const log = [
    { step_index: 3, source: 'MODEL', type: 'PLANNER_RESPONSE', content: '画好了。\n\n![结果 图](/C:/Users/me/.gemini/antigravity/brain/abc/结果 图.png)' },
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', created_at: '2026-11-17T09:00:18Z', content: '<USER_REQUEST>\n照这个画一张\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: x\n</ADDITIONAL_METADATA>', media: [{ mime_type: 'image/png', uri: 'C:/x/.user_uploaded/media_1.jpg' }, { mime_type: 'application/pdf', uri: 'C:/x/.user_uploaded/论文.pdf' }] },
    { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', content: '我先看看原图。', tool_calls: [{ name: 'read_file' }] },
    { step_index: 2, source: 'MODEL', type: 'GENERIC', content: '工具结果', media: [{ mime_type: 'image/png', uri: 'C:/tool.png' }] },
  ].map((x) => JSON.stringify(x)).join('\n');
  const { messages } = parseConversation(log);
  assert.deepEqual(messages.map((m) => [m.role, !!m.note]), [['user', false], ['assistant', true], ['assistant', false]]);
  assert.equal(messages[0].text, '照这个画一张');
  assert.deepEqual([messages[0].images[0].src, messages[0].files[0]], ['C:/x/.user_uploaded/media_1.jpg', '论文.pdf']);
  assert.equal(parseMarkdown(messages[2].text)[1].items[0].src, '/C:/Users/me/.gemini/antigravity/brain/abc/结果 图.png');
});

test('图片：内嵌、各家消息格式、扩展名不对、读不到时留说明', async () => {
  const uri = `data:image/png;base64,${PNG}`;
  const bytes = Uint8Array.from(Buffer.from(PNG, 'base64'));
  const chat = [
    { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }, { type: 'image_url', image_url: { url: 'wrong-name.jpg' } }, { type: 'text', text: '看图' }] },
    { role: 'assistant', content: `![小图](${uri})\n\n![丢了](gone.png)\n\n| 图 |\n|---|\n| ![格内](${uri}) |` },
  ];
  const readImage = async (src) => { if (src === 'wrong-name.jpg') return bytes; throw new Error('找不到文件'); };
  const r = await chatToWord(chat, { readImage });
  assert.ok(media(r).length >= 1 && media(r).every((n) => n.endsWith('.png')));
  assert.equal(r.imageCount, 2);
  assert.deepEqual(r.missingImages, [{ src: 'gone.png', reason: '找不到文件' }]);
  assert.match(textOf(xmlOf(r)), /图片未能放入：丢了，gone\.png/);
  assert.equal(media(await chatToWord(chat, { images: false })).length, 0);
});

test('只有图片没有文字的提问不会丢', async () => {
  const r = await chatToWord([{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }] }, { role: 'assistant', content: '这是一个红点。' }]);
  assert.equal(r.imageCount, 1);
  assert.match(textOf(xmlOf(r)), /1　（图片）/);
});

const marksOf = (xml) => [...xml.matchAll(/<w:bookmarkStart[^>]*w:name="([^"]+)"/g)].map((m) => m[1]);
const linksOf = (xml) => [...xml.matchAll(/<w:hyperlink[^>]*w:anchor="([^"]+)"/g)].map((m) => m[1]);
const headingsOf = (xml) => [...xml.matchAll(/<w:p>(?:(?!<\/w:p>).)*?<w:pStyle w:val="Heading(\d)"\/>(?:(?!<\/w:p>).)*<\/w:p>/g)].map((m) => [+m[1], textOf(m[0]).trim(), /w:pageBreakBefore/.test(m[0])]);

test('目录：链接都有对应书签、书签不重名、写法与 Word 自己生成的一致', async () => {
  for (const layout of ['transcript', 'qa']) {
    const xml = xmlOf(await chatToWord(CHAT, { layout, titles: { 2: '标准差' } }));
    const marks = marksOf(xml); const links = linksOf(xml);
    assert.equal(new Set(marks).size, marks.length);
    assert.equal(links.filter((a) => a === 'toc_top').length, 2);
    assert.ok(links.length >= 2 + 2 + 2);
    for (const a of links) assert.ok(marks.includes(a), `书签不存在：${a}`);
    assert.ok(marks.filter((m) => m !== 'toc_top').every((m) => /^_Toc\d{9}$/.test(m)));
    const kinds = [...xml.matchAll(/w:fldCharType="(\w+)"/g)].map((m) => m[1]);
    assert.deepEqual(kinds, ['begin', 'separate', 'end']);
    assert.doesNotMatch(xml, /<w:fldChar[^>]*\/><w:instrText/, '域的各部分要分开放，WPS 才认');
    assert.match(textOf(xml), /标准差/);
  }
  assert.equal(linksOf(xmlOf(await chatToWord(CHAT, { toc: false }))).length, 0);
});

test('标题写明大纲级别，侧边导航才能识别', async () => {
  const styles = strFromU8(unzipSync((await chatToWord(CHAT)).bytes)['word/styles.xml']);
  for (let n = 1; n <= 6; n++) assert.match(styles, new RegExp(`w:styleId="Heading${n}"(?:(?!</w:style>).)*w:name w:val="heading ${n}"(?:(?!</w:style>).)*<w:outlineLvl w:val="${n - 1}"/>`));
});

const LONG = Array.from({ length: 5 }, (_, i) => [{ role: 'user', content: `问题${i + 1}` }, { role: 'assistant', content: `## 小节\n\n回答${i + 1}` }]).flat();

test('按任务分组：两层编号、顺序不变、一问不少；插进来的提问原位标记并单独列出', async () => {
  const r = await chatToWord(LONG, { tasks: { 1: '第一件事', 4: '第二件事' }, side: { 3: 'question', 5: 'offtopic' }, pageBreaks: false });
  const xml = xmlOf(r);
  const heads = headingsOf(xml).filter(([l]) => l <= 2);
  assert.deepEqual(heads.map(([l, t]) => `${l} ${t}`), ['1 任务 1　第一件事', '2 1.1　问题1', '2 1.2　问题2', '2 1.3　〔提问〕问题3', '1 任务 2　第二件事', '2 2.1　问题4', '2 2.2　〔题外〕问题5']);
  assert.deepEqual(heads.map((h) => h[2]), [true, false, false, false, true, false, false], '每个任务另起一页');
  assert.match(textOf(xml), /2 个任务 · 5 次问答[\s\S]*穿插的提问和题外话\s*1\.3　〔提问〕问题3\s*2\.2　〔题外〕问题5/);
  assert.match(textOf(xmlOf(await chatToWord(LONG, { tasks: { 3: '后来的事' } }))), /任务 1　开始之前[\s\S]*任务 2　后来的事/);
  await assert.rejects(chatToWord(LONG, { tasks: { a: 'x' } }), /tasks 的写法/);
  await assert.rejects(chatToWord(LONG, { side: { 1: 'x' } }), /side 里没有/);
});

test('跳转链接在每一问开头；长回答末尾另有“回到本问开头”；长的另起一页，短的共用', async () => {
  const long = Array.from({ length: 60 }, (_, i) => `第 ${i} 段，这里是一些内容。`).join('\n\n');
  const chat = [['长一', long], ['短二', '好'], ['短三', '行'], ['长四', long]].flatMap(([q, a]) => [{ role: 'user', content: q }, { role: 'assistant', content: a }]);
  for (const layout of ['transcript', 'qa']) {
    const xml = xmlOf(await chatToWord(chat, { layout }));
    assert.deepEqual(headingsOf(xml).map((h) => h[2]), [false, true, false, true], layout);
    const text = textOf(xml);
    assert.equal(text.match(/回到本问开头/g).length, 2);
    assert.match(text, /1　长一\s*(我)?\s*返回目录　\|　下一问/);
    assert.match(text, /3　短三\s*(我)?\s*返回目录　\|　上一问　\|　下一问/);
    assert.ok(linksOf(xml).every((a) => marksOf(xml).includes(a)));
  }
  assert.ok(headingsOf(xmlOf(await chatToWord(chat, { pageBreaks: false }))).every((h) => !h[2]));
});

test('提问和回答的开头不拆到两页', async () => {
  const xml = xmlOf(await chatToWord(CHAT));
  const paras = xml.split('<w:p>');
  for (const text of ['小结', '什么是方差？']) for (const p of paras.filter((x) => x.includes(`>${text}<`) && x.includes('E8F0FB'))) assert.match(p, /<w:keepNext\/>/);
  assert.ok(paras.some((x) => x.includes('>什么是方差？<') && x.includes('E8F0FB')), '提问有底色');
});

test('表情：目录里不放，正文指定字体；文档风格去掉标题首尾的', async () => {
  const chat = [{ role: 'user', content: '看看' }, { role: 'assistant', content: '## 🔴 一、紧急 ✅\n\n状态 🟡 正常 ⚠️ 注意 ©\n\n## 👍' }];
  const xml = xmlOf(await chatToWord(chat));
  assert.deepEqual(headingsOf(xml).map((h) => h[1]), ['1　看看', '一、紧急', '👍']);
  for (const e of ['🟡', '⚠️']) assert.match(xml, new RegExp(`<w:rFonts [^>]*w:ascii="Segoe UI Emoji"[^>]*/>(?:(?!</w:r>).)*>${e}<`));
  assert.doesNotMatch(xml, /Segoe UI Emoji(?:(?!<\/w:r>).)*>©/);
  const kept = xmlOf(await chatToWord(chat, { style: 'markdown' }));
  assert.match(textOf(kept), /🔴 一、紧急 ✅/);
  assert.equal((textOf(kept).match(/🔴/g) || []).length, 1, '目录里没有表情');
});

test('文档风格去掉 Markdown 痕迹但不丢字，保留原格式则照旧', async () => {
  const md = '**重点**是 `代码`\n\n- 甲**乙**\n  - 丙\n\n1. 一\n   1. 一之一\n\n> 引用\n\n---\n\n| 表 |\n|---|\n| **格** |\n\n- [x] 做完';
  const words = (x) => textOf(x).replace(/\s+/g, '');
  const doc = xmlOf(await chatToWord(md, { layout: 'article' }));
  const raw = xmlOf(await chatToWord(md, { layout: 'article', style: 'markdown' }));
  assert.equal(words(doc), words(raw), '文字必须完全一致');
  assert.equal((doc.match(/<w:b\/>/g) || []).length, 1, '只剩表头加粗');
  assert.ok((raw.match(/<w:b\/>/g) || []).length > 1);
  assert.match(doc, /w:firstLine="440"/);
  assert.match(textOf(doc), /☑ 做完/);
  await assert.rejects(chatToWord(md, { style: 'x' }), /没有“x”这种格式/);
});

test('含长路径的段落左对齐，其余两端对齐', async () => {
  const xml = xmlOf(await chatToWord('普通的一段话。\n\n文件在 C:\\Users\\someone\\AppData\\Local 里。', { layout: 'article' }));
  const jc = (text) => /<w:jc w:val="(\w+)"/.exec(xml.split('<w:p>').find((p) => p.includes(text)))?.[1];
  assert.deepEqual([jc('普通的一段话'), jc('文件在')], ['both', 'left']);
});

test('正在进行的一轮可以不放进去', async () => {
  const chat = [...CHAT, { role: 'user', content: '导成 Word' }, { role: 'assistant', content: '我来导出。', note: true }];
  const r = await chatToWord(chat, { skipUnfinished: true });
  assert.equal(r.skipped, 3);
  assert.deepEqual(r.rounds, [1, 2]);
  assert.equal((await chatToWord(chat)).rounds.length, 3);
});

test('Antigravity：语音里说的话保留，系统附注不混进来，日志缺开头要说明', async () => {
  const log = [
    { step_index: 40, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>\n<voice_instructions>\n看 <talker_agent_context> 里的内容\n</voice_instructions>\n<talker_agent_context>\n[2026-11-17T09:00:18+08:00] talker: "你好。"\n[2026-11-17T09:00:20+08:00] user: "帮我看下数据。"\n</talker_agent_context>\n</USER_REQUEST>\n[file "C:/x/.user_uploaded/media_9.docx" (uploaded as "初稿.docx") was omitted because its type "x" is unsupported by the model; read it from that path if needed]', media: [{ mime_type: 'application/msword', uri: 'C:/x/.user_uploaded/media_9.docx' }, { mime_type: 'audio/wav', uri: 'C:/x/a.wav' }] },
    { step_index: 41, source: 'MODEL', type: 'PLANNER_RESPONSE', content: '看完了。' },
  ].map((x) => JSON.stringify(x)).join('\n');
  const { messages } = parseConversation(log);
  assert.equal(messages[0].text, '语音助手：你好。\n我（语音）：帮我看下数据。');
  assert.deepEqual(messages[0].files, ['初稿.docx', '语音']);
  const r = await chatToWord(log);
  assert.equal(r.missingStart, true);
  assert.match(textOf(xmlOf(r)), /原始记录缺少开头/);
});

test('每一问的要点：优先小标题，没有就取第一句', () => {
  const gist = (text) => listRounds([{ role: 'user', content: 'q' }, { role: 'assistant', content: text }]).rounds[0].gist;
  assert.equal(gist('好。\n\n## 🔴 一、原因\n\nx\n\n## 二、办法'), '一、原因 / 二、办法');
  assert.equal(gist('就是**这样**。\n\n第二段'), '就是这样。');
  assert.ok(gist('长'.repeat(500)).length < 60);
});

test('表格里公式和代码带竖线时不丢内容', async () => {
  const table = '| 量 | 值 |\n|---|---|\n| $|r|=0.8$ 相关 | `a|b` 与 $\\|x\\|$ 末尾 |';
  const [b] = parseMarkdown(table);
  assert.equal(b.rows[1].length, 2);
  assert.deepEqual(b.rows[1].flat().filter((i) => i.type === 'math').length, 2);
  assert.equal(b.rows[1][1][0].text, 'a|b');
  const r = await chatToWord(table, { layout: 'article' });
  assert.deepEqual(r.badMath, []);
  assert.match(textOf(xmlOf(r)), /相关[\s\S]*a\|b[\s\S]*末尾/);
});

test('本地文件链接只留文字，路径带空格和括号也不漏出来', () => {
  const [b] = parseMarkdown('见 [报告 v1 (2).pdf](file:///C:/Users/me/课 题/报告 v1 (2).pdf) 和 [`a.py`](C:\\x\\a.py)，以及 [网页](https://a.example)。');
  assert.equal(plainText(b.inlines), '见 报告 v1 (2).pdf 和 a.py，以及 网页。');
  assert.deepEqual(b.inlines.filter((i) => i.link).map((i) => i.link), ['https://a.example']);
});

test('折叠块展开成小标题，提示框加上中文标签，代码里的标签不动', () => {
  const blocks = parseMarkdown('<details open>\n<summary><b>📝 参考答案</b></summary>\n\n选 A\n\n</details>\n\n> [!WARNING]\n> 温度过高\n\n用 `<div>` 包住 H<sub>2</sub>O，a < b\n\n```html\n<details>\n```');
  assert.deepEqual(blocks.map((b) => b.type), ['heading', 'paragraph', 'quote', 'paragraph', 'code']);
  assert.equal(plainText(blocks[0].inlines), '📝 参考答案');
  assert.equal(plainText(blocks[2].blocks[0].inlines), '警告：温度过高');
  assert.equal(plainText(blocks[3].inlines), '用 <div> 包住 H2O，a < b');
  assert.ok(blocks[3].inlines.some((i) => i.sub && i.text === '2'));
  assert.equal(blocks[4].text, '<details>');
});

test('Antigravity：引用原文再提问时，把原文补出来', async () => {
  const log = [
    { step_index: 0, source: 'USER_EXPLICIT', type: 'USER_INPUT', content: '<USER_REQUEST>\n@[Quote] 这句我不懂，看 @[课题/说明.md]\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: x.\n\nThe user has mentioned some items in the form @[ITEM]. Here is extra information:\n\n@[Quote] is a [Text Block]:\n原文第一行\n原文第二行\n\nThe user has uploaded 1 image(s):\n- C:/x.png\n</ADDITIONAL_METADATA>' },
    { step_index: 1, source: 'MODEL', type: 'PLANNER_RESPONSE', content: '解释。' },
  ].map((x) => JSON.stringify(x)).join('\n');
  const [m] = parseConversation(log).messages;
  assert.deepEqual(m.quotes, ['原文第一行\n原文第二行']);
  assert.equal(m.text, '这句我不懂，看 @[课题/说明.md]');
  const text = textOf(xmlOf(await chatToWord(log)));
  assert.match(text, /引用：原文第一行原文第二行\s*这句我不懂，看 @课题\/说明\.md/);
  assert.doesNotMatch(text, /uploaded|@\[/);
});

test('用户粘贴进来的 Markdown 去掉符号；随手写的星号照原样', async () => {
  const ask = (content) => chatToWord([{ role: 'user', content }, { role: 'assistant', content: '好' }]).then((r) => textOf(xmlOf(r)));
  const pasted = await ask('### 对比\n- **甲**：快\n- **乙**：慢\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n哪个好？');
  assert.doesNotMatch(pasted, /\*\*|###|\|---/);
  assert.match(pasted, /对比\s*• 甲：快\s*• 乙：慢[\s\S]*哪个好？/);
  assert.match(await ask('算一下 2 * 3 ** 2，变量 a_b_c'), /算一下 2 \* 3 \*\* 2，变量 a_b_c/);
});

test('自动标题：看不出内容的问题，改用回答的小标题', () => {
  const title = (q, a) => listRounds([{ role: 'user', content: q }, { role: 'assistant', content: a }]).rounds[0].title;
  assert.equal(title('1.A 2.C 3.B', '## 一、第 3 讲测验批改\n\n全对'), '第 3 讲测验批改');
  assert.equal(title('继续', '## 死锁的四个条件'), '死锁的四个条件');
  assert.equal(title('继续', '没有小标题'), '继续');
  assert.equal(title('什么是死锁？', '## 定义与条件'), '什么是死锁？');
});

test('嵌入的交互网页写成说明，嵌入的图片照常放', () => {
  const [a, b] = parseMarkdown('<agent-embed src="file:///C:/x/demo.html"></agent-embed>\n\n<agent-embed src="file:///C:/x/图.png"></agent-embed>');
  assert.match(plainText(a.inlines), /交互内容：demo\.html/);
  assert.equal(b.items[0].src, 'file:///C:/x/图.png');
});

test('标题取自回答的小标题时，目录里不重复', async () => {
  const xml = xmlOf(await chatToWord([{ role: 'user', content: '1.A 2.B' }, { role: 'assistant', content: '## 一、第 4 讲批改\n\n对\n\n## 二、订正\n\n改' }]));
  const toc = [...xml.matchAll(/<w:p>(?:(?!<\/w:p>).)*<w:pStyle w:val="TOC\d"\/>(?:(?!<\/w:p>).)*<\/w:p>/g)].map((m) => textOf(m[0].replace(/<w:instrText.*?<\/w:instrText>/g, '')).trim());
  assert.deepEqual(toc, ['1　第 4 讲批改', '二、订正']);
});
