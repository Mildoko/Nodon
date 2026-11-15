/**
 * T36 结业证书：孩子唯一能拿给别人看的东西。
 *
 * 三条要求：
 *   1. 能截图 / 能打印 —— 固定尺寸、纯 CSS + canvas，**零外链零位图**
 *   2. 只印真实发生过的事（课程数、审核次数、结业三题），不吹牛
 *   3. 可核对的部分（成绩码）与自述的部分（统计）在卡面上分开写
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const html = readFileSync('out/index.html', 'utf8');

test('T36-01 证书是纯 DOM/CSS：没有图片、没有外链、没有网络字体', () => {
  assert.equal(html.includes('id="certificate"'), true, '缺少证书容器');
  assert.equal(/<img\b/i.test(html), false, '证书不能用图片');
  assert.equal(/data:image\//.test(html), false, '证书不能用位图');
  assert.equal(/@font-face/.test(html), false, '不能用网络字体（离线也渲染不一致）');
  assert.equal(/https?:\/\//.test(html), false, '仍然零外链');
  // 固定宽度 + 硬边框，截图才好看
  assert.match(html, /\.certificate\{[^}]*width:640px/);
  assert.match(html, /\.certificate\{[^}]*border:6px solid/);
});

test('T36-02 卡面只印真实发生过的事，且每项都有对应字段', () => {
  for (const id of ['cert-line-units', 'cert-line-audit', 'cert-line-grad', 'cert-code', 'cert-date']) {
    assert.equal(html.includes(`id="${id}"`), true, `缺少 ${id}`);
  }
  // 文案必须点明"3/3 三道题"，不能只说"已结业"
  assert.match(html, /通过结业挑战 3 \/ 3/);
  assert.match(html, /说清楚/);
  assert.match(html, /抓幻觉/);
  assert.match(html, /会改/);
});

test('T36-03 可核对与自述分开：卡面自己说明哪部分能被验证', () => {
  assert.match(html, /成绩码（可粘贴核对）/, '码旁边要写明它能被核对');
  assert.match(html, /课程统计为本地记录/, '统计旁边要写明它是本地记录');
});

test('T36-04 名字可编辑且只存本地（默认不采集任何信息）', () => {
  assert.equal(html.includes('id="cert-name"'), true, '缺少名字输入');
  assert.match(html, /value="一位小小创作者"/, '默认值不能是真实姓名');
  assert.equal(html.includes("nodon.name.v1"), true, '名字只存本地');
  assert.match(html, /maxlength="12"/, '名字要有长度上限（卡面放不下更长的）');
});

test('T36-05 印章是程序画的方块图，不用随机数（每次打开一样）', () => {
  assert.equal(html.includes('function drawSeal'), true, '缺少印章绘制');
  assert.equal(html.includes('function certHash'), true, '印章噪点要用哈希');
  const sealPart = html.slice(html.indexOf('function drawSeal'), html.indexOf('function renderCertificate'));
  assert.equal(/Math\.random/.test(sealPart), false, '印章不能用随机数，否则每次截图都不一样');
  assert.equal(sealPart.includes('fillRect'), true, '印章必须是方块画出来的');
});

test('T36-06 能打印：@media print 只留证书，并且有打印按钮', () => {
  assert.match(html, /@media print/, '缺少打印样式');
  const printBlock = html.slice(html.indexOf('@media print'), html.indexOf('@media print') + 400);
  assert.match(printBlock, /\.lesson-card/, '打印时要把课程卡隐藏');
  assert.match(printBlock, /#grad-tasks/, '打印时要把题目隐藏');
  assert.equal(html.includes('id="grad-print"'), true, '缺少打印按钮');
});

test('T36-07 外壳脚本仍然能解析（这类改动最容易把整页弄死）', () => {
  const start = html.indexOf('<script>');
  const end = html.lastIndexOf('</script>');
  assert.ok(start >= 0 && end > start);
  assert.doesNotThrow(() => new Function(html.slice(start + 8, end)));
});
