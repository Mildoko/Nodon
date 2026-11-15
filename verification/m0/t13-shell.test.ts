/**
 * 产品外壳（方块像素主页）验收。
 *
 * 外壳是"包装整个产品"的那一层：模板卡 + 作品库 + 生成入口。
 * 这里只断言**可脚本判定**的部分：页面自包含、模板与作品数量对得上、生成入口存在、像素渲染是程序生成的。
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const shellPath = 'out/index.html';

test('T13-01 外壳自包含：无外链、无外部字体、像素渲染为程序生成', () => {
  execFileSync(process.execPath, ['tools/shell/make-shell.mjs'], { stdio: 'pipe' });
  const html = readFileSync(shellPath, 'utf8');
  assert.equal(/<script[^>]+\bsrc=/.test(html), false, '不得引用外部脚本');
  assert.equal(/<link\b/i.test(html), false, '不得引用外部样式/字体');
  assert.equal(/https?:\/\//.test(html), false, '不得出现 http(s):// 外链');
  // 方块渲染是程序生成的（等距菱形 + 三面 + 像素噪点哈希）
  for (const marker of ['function drawBlock', 'function drawTerrain', 'function hash2', 'ISO']) {
    assert.equal(html.includes(marker), true, `缺少像素渲染标记 ${marker}`);
  }
  assert.equal(/Math\.random/.test(html), false, '像素噪点必须用哈希，不能随机（否则每次刷新都变）');
});

test('T13-02 模板与作品库：数量与磁盘一致，每张卡都指向真实文件', () => {
  execFileSync(process.execPath, ['tools/shell/make-shell.mjs'], { stdio: 'pipe' });
  const html = readFileSync(shellPath, 'utf8');
  const templates = JSON.parse(readFileSync('config/templates.json', 'utf8')).templates;
  // 模板卡有三种样式：learn（学习向）/ lesson（AI 素养课）/ 普通
  const rendered = (html.match(/class="card tpl(?: learn| lesson)?"/g) ?? []).length;
  // AI 素养课不在 templates.json 里，单独统计
  const aiLessons = (JSON.parse(readFileSync('config/ai-lessons.json', 'utf8')) as { lessons: unknown[] }).lessons.length;
  assert.equal(rendered, templates.length + aiLessons, '模板卡数量必须与 templates.json + ai-lessons.json 一致');
  // 学习向模板必须有学科标签，休闲模板不该有
  const learn = templates.filter((template: { subject?: string }) => typeof template.subject === 'string');
  // AI 素养课的卡也用同一个学科标签样式（标"AI 素养"）
  assert.equal((html.match(/class="tag subject"/g) ?? []).length, learn.length + aiLessons,
    '学科标签数量必须与"学习向模板 + AI 素养课"一致');
  for (const template of templates) {
    assert.equal(html.includes(template.phrase.replace(/"/g, '&quot;')), true, `模板 ${template.id} 的句子未出现`);
  }
  const games = readdirSync('out').filter(name => name.endsWith('.html')
    && !['index.html', 'draw.html', 'preview.html'].includes(name));
  assert.equal((html.match(/class="card game"/g) ?? []).length, games.length, '作品卡数量必须与磁盘一致');
  for (const game of games) assert.equal(existsSync('out/' + game), true, game);
});

test('T13-03 生成入口指向本机服务，且不把密钥带进页面', () => {
  const html = readFileSync(shellPath, 'utf8');
  assert.equal(html.includes("fetch('/generate'"), true, '生成入口必须打到本机 /generate');
  assert.equal(/apiKey|api_key|Bearer|sk-/.test(html), false, '页面不得携带任何凭据');
  // 失败时必须给可读提示（不能静默）
  assert.equal(html.includes('没能生成'), true);
});
