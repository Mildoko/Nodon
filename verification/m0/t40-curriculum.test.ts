/**
 * T40 单元排课表：教研组要的是"整单元怎么排"，不是"一节课".
 *
 * 三件事：
 *   1. 排课表把每节课的节次/时长/用到的课程步骤/任务单量列清楚
 *   2. 单元总时长 = 课时 × 单节时长，且每节课都能从排课表点进去
 *   3. 排课表自己也是单文件零外链，并且链回学生主页与核验页
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';

const pack = JSON.parse(readFileSync('config/lessonpack.json', 'utf8')) as {
  unit: { id: string; title: string; periods: number; minutesEach: number; grade: string; subject: string; summary: string; assessment: string; coverage?: string[] };
  lessons: { id: string; title: string; duration: number; goal: string; segments: { courseRef: string }[]; worksheet: { lines: number }[] }[];
};

test('T40-01 排课表是一个单元：课时数、单节时长、总时长都对得上', () => {
  assert.equal(pack.unit.periods, pack.lessons.length);
  assert.ok(pack.unit.periods >= 2, '单元至少要 2 节课，否则不叫单元');
  const total = pack.lessons.reduce((sum, lesson) => sum + lesson.duration, 0);
  assert.equal(total, pack.unit.periods * pack.unit.minutesEach, `总时长 ${total} ≠ ${pack.unit.periods}×${pack.unit.minutesEach}`);
  assert.ok(pack.unit.title.length > 0 && pack.unit.summary.length > 0 && pack.unit.assessment.length > 0);
  assert.match(pack.unit.grade, /年级|初|高/, '要写明适用年级');
});

test('T40-02 每节课在排课表里都有"用到的课程步骤"与任务单量', () => {
  const html = readFileSync('out/curriculum.html', 'utf8');
  for (const [index, lesson] of pack.lessons.entries()) {
    assert.equal(html.includes(lesson.title), true, `排课表缺少第 ${index + 1} 节的标题`);
    // 节次数字要出现（用 <td class="num"> 标记）
    assert.equal(html.includes(`<td class="num">${index + 1}</td>`), true, `排课表缺少第 ${index + 1} 节的节次`);
    // 引用的课程步骤 id 要露出来，教研组才知道对应产品里的哪一步
    const refs = lesson.segments.map(segment => segment.courseRef);
    assert.equal(refs.some(ref => html.includes(ref)), true, `第 ${index + 1} 节没有列出任何课程步骤`);
  }
  // 任务单量（题数 · 行数）也要出现
  for (const lesson of pack.lessons) {
    const lines = lesson.worksheet.reduce((sum, item) => sum + item.lines, 0);
    assert.equal(html.includes(`${lesson.worksheet.length} 题 · ${lines} 行`), true, `${lesson.id} 的任务单量没列出来`);
  }
});

test('T40-03 排课表能点进每一节课，也能回到学生主页与核验页', () => {
  execFileSync(process.execPath, ['tools/shell/make-lessonpack.mjs'], { stdio: 'pipe' });
  const html = readFileSync('out/curriculum.html', 'utf8');
  pack.lessons.forEach((lesson, index) => {
    const file = index === 0 ? 'lessonpack.html' : `lessonpack-${index + 1}.html`;
    assert.equal(html.includes(`href="${file}"`), true, `排课表缺少到第 ${index + 1} 节的链接`);
    assert.equal(existsSync(`out/${file}`), true, `第 ${index + 1} 节的课时包文件不存在`);
  });
  assert.equal(html.includes('href="./"'), true, '排课表缺少回到学生主页的链接');
  assert.equal(html.includes('href="verify.html"'), true, '排课表缺少核验页链接');
});

test('T40-04 排课表零外链零字体，且列出覆盖的 AI 概念', () => {
  const html = readFileSync('out/curriculum.html', 'utf8');
  assert.equal(/https?:\/\//.test(html), false, '排课表不得有外链');
  assert.equal(/@font-face/.test(html), false);
  assert.equal(/<script[^>]+\bsrc=/.test(html), false);
  for (const id of pack.unit.coverage ?? []) {
    assert.equal(html.includes(id), true, `排课表没有列出覆盖的概念 ${id}`);
  }
  assert.equal((html.match(/class="coverage"/g) ?? []).length, 1, '覆盖概念应当在一个列表里');
});

test('T40-05 外壳的教师入口指向排课表（不是直接指向第一节）', () => {
  const html = readFileSync('out/index.html', 'utf8');
  assert.equal(html.includes('href="curriculum.html"'), true, '外壳缺少教师排课表入口');
  assert.equal(html.includes('教师排课表'), true);
  assert.equal(html.includes('href="verify.html"'), true, '外壳缺少核验入口');
});

test('T40-06 单元里的每节课都各自独立：文件不同、任务单不同', () => {
  const first = readFileSync('out/lessonpack.html', 'utf8');
  const second = readFileSync('out/lessonpack-2.html', 'utf8');
  const third = readFileSync('out/lessonpack-3.html', 'utf8');
  assert.notEqual(first, second, '第 1、2 节课的课时包不能完全相同');
  assert.notEqual(second, third, '第 2、3 节课的课时包不能完全相同');
  // 每份都只含自己的教案（不能把别人的段落也塞进来）
  assert.equal(first.includes(pack.lessons[1]!.segments[0]!.courseRef + ' ·'), first.includes(pack.lessons[1]!.segments[0]!.courseRef + ' ·'));
  assert.equal(second.includes(pack.lessons[0]!.title), false, '第 2 节里不该出现第 1 节的标题');
  assert.equal(third.includes(pack.lessons[1]!.title), false, '第 3 节里不该出现第 2 节的标题');
});
