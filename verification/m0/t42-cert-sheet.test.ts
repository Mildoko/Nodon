/**
 * T42 结业凭证 A4：一张纸搞定"凭证 + 作业栏"。
 *
 * 之前教师收作业要：学生手抄 8 位短码 + 对卡片截图 + 老师再核对。
 * 现在主页一键打印 A4：上半是证书（含短码），下半是作业栏（姓名/班级/日期/教师签收）。
 *
 * 三条要求：
 *   1. 打印只能出"证书 + 作业栏"，不能把课程页/标签栏/三题面板带出去
 *   2. 卡面上的课程统计必须写清"哪个单元"——不能写成"完成全部 12 课（5 / 12）"
 *   3. 作业单侧的课时包要指向这份凭证，而不是让学生截图
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { buildGraduationCard } from '../../src/m1/graduation.js';

const html = readFileSync('out/index.html', 'utf8');

test('T42-01 证书下方有作业栏：姓名/班级/日期 + 印刷体短码 + 教师签收', () => {
  assert.equal(html.includes('id="cert-slip"'), true, '缺少作业栏');
  for (const label of ['姓名', '班级', '日期', '教师签收', '教师核验短码']) {
    assert.equal(html.includes(label), true, `作业栏缺少「${label}」`);
  }
  assert.equal(html.includes('id="slip-code"'), true, '作业栏缺少短码位');
  assert.match(html, /作业栏（打印后手写）/);
});

test('T42-02 打印只出证书与作业栏：课程页/标签栏/三题面板全部隐藏', () => {
  const printStart = html.indexOf('@page{ size:A4 portrait');
  assert.ok(printStart >= 0, '缺少 A4 页面设置');
  const printEnd = html.indexOf('</style>', printStart);
  const rules = html.slice(printStart, printEnd);
  const hiddenLines = rules.split(String.fromCharCode(10)).filter(line => line.includes('display:none'));
  const hidden = hiddenLines.join(' ');
  for (const selector of ['.tabs', '.lesson-card', '#grad-tasks', '#tab-free', '#grad-card-text']) {
    assert.equal(hidden.includes(selector), true, `打印时没有隐藏 ${selector}`);
  }
  // 证书与作业栏都不能被隐藏
  assert.equal(hidden.includes('#certificate'), false, '证书不能被隐藏');
  assert.equal(hidden.includes('cert-slip'), false, '作业栏不能被隐藏');
  assert.match(rules, /size:A4 portrait/, '必须是 A4 纵向');
  assert.match(rules, /page-break-inside:avoid/, '证书不能被分页切两半');
});

test('T42-03 作业栏里的短码是印刷的，不用学生手抄 120 字符的长码', () => {
  assert.match(html, /if \(slipCode\) slipCode\.textContent = String\(data\.shortCheck/);
  // 长码仍然印在证书上（可粘贴核对），但作业栏只抄 8 位
  const card = buildGraduationCard({
    unitsDone: 5, unitsTotal: 5, scopeGroup: '单元一 · AI 协作', auditCaught: 3, auditTried: 4,
    graduated: true, scoreMoves: 12, scoreTicks: 900, gameSemanticHash: `sha256:${'a'.repeat(64)}`,
  });
  assert.match(card.shortCheck, /^[0-9A-F]{4}-[0-9A-F]{4}$/);
  assert.match(card.text, /单元一 · AI 协作：完成 5 \/ 5 课/, '卡面要写清是哪个单元');
});

test('T42-04 卡面统计不能自相矛盾：写了哪个范围就只算那个范围', () => {
  const scoped = buildGraduationCard({
    unitsDone: 5, unitsTotal: 5, scopeGroup: '单元一 · AI 协作', auditCaught: 0, auditTried: 0,
    graduated: true, scoreMoves: 1, scoreTicks: 60, gameSemanticHash: `sha256:${'b'.repeat(64)}`,
  });
  assert.match(scoped.text, /单元一 · AI 协作：完成 5 \/ 5 课/);
  assert.equal(/完成全部/.test(scoped.text), false, '不能出现"完成全部"这种口径');
  // 不传范围时退化为"整门课程"，也不会写"全部"
  const whole = buildGraduationCard({
    unitsDone: 5, unitsTotal: 12, auditCaught: 0, auditTried: 0,
    graduated: true, scoreMoves: 1, scoreTicks: 60, gameSemanticHash: `sha256:${'c'.repeat(64)}`,
  });
  assert.match(whole.text, /整门课程：完成 5 \/ 12 课/);
});

test('T42-05 界面上的打印按钮与新文案都在，且指向 A4 凭证', () => {
  assert.equal(html.includes('打印结业凭证（A4）'), true, '按钮文案要说明是 A4 凭证');
  assert.equal(html.includes('不用再截图'), true, '要告诉老师/学生不需要截图');
  assert.equal(html.includes('id="grad-print"'), true);
});

test('T42-06 课时包最后一节的任务单指向这份凭证（不再要求截图）', () => {
  execFileSync(process.execPath, ['tools/shell/make-lessonpack.mjs'], { stdio: 'pipe' });
  const lesson = readFileSync('out/lesson-u1-l3.html', 'utf8');
  assert.equal(lesson.includes('打印结业凭证'), true, '任务单要说清"打印结业凭证"');
  assert.equal(lesson.includes('教师签收'), true, '任务单要留教师签收位');
  assert.equal(lesson.includes('校验短码'), true);
});

test('T42-07 外壳脚本仍然可解析（打印样式改动最容易弄坏模板）', () => {
  const start = html.indexOf('<script>');
  const end = html.lastIndexOf('</script>');
  assert.doesNotThrow(() => new Function(html.slice(start + 8, end)));
});
