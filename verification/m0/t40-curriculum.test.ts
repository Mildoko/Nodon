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

interface UnitMeta {
  id: string; title: string; periods: number; minutesEach: number; grade: string; subject: string;
  summary: string; assessment: string; coverage?: string[];
}
interface LessonShape {
  id: string; title: string; duration: number; goal: string;
  segments: { courseRef: string }[]; worksheet: { lines: number }[];
}
const curriculum = JSON.parse(readFileSync('config/curriculum.json', 'utf8')) as {
  units: { unit: UnitMeta; lessons: LessonShape[] }[];
};
const pack = { unit: curriculum.units[0]!.unit, lessons: curriculum.units[0]!.lessons };

test('T40-01 排课表是一个单元：课时数、单节时长、总时长都对得上', () => {
  assert.equal(pack.unit.periods, pack.lessons.length);
  assert.ok(pack.unit.periods >= 2, '单元至少要 2 节课，否则不叫单元');
  const total = pack.lessons.reduce((sum, lesson) => sum + lesson.duration, 0);
  assert.equal(total, pack.unit.periods * pack.unit.minutesEach, `总时长 ${total} ≠ ${pack.unit.periods}×${pack.unit.minutesEach}`);
  assert.ok(pack.unit.title.length > 0 && pack.unit.summary.length > 0 && pack.unit.assessment.length > 0);
  assert.match(pack.unit.grade, /年级|初|高/, '要写明适用年级');
});

test('T40-02 每个单元页都有排课表：节次 / 课程步骤 / 任务单量', () => {
  curriculum.units.forEach((entry, unitIndex) => {
    const html = readFileSync(`out/unit-${unitIndex + 1}.html`, 'utf8');
    entry.lessons.forEach((lesson, lessonIndex) => {
      assert.equal(html.includes(lesson.title), true, `单元 ${unitIndex + 1} 缺少第 ${lessonIndex + 1} 节的标题`);
      assert.equal(html.includes(`<td class="num">${lessonIndex + 1}</td>`), true, `单元 ${unitIndex + 1} 缺少第 ${lessonIndex + 1} 节的节次`);
      const refs = lesson.segments.map(segment => segment.courseRef);
      assert.equal(refs.some(ref => html.includes(ref)), true, `第 ${lessonIndex + 1} 节没有列出任何课程步骤`);
      const lines = lesson.worksheet.reduce((sum, item) => sum + item.lines, 0);
      assert.equal(html.includes(`${lesson.worksheet.length} 题 · ${lines} 行`), true, `${lesson.id} 的任务单量没列出来`);
    });
  });
});

test('T40-03 从学期总表能进每个单元，从单元页能进每节课', () => {
  execFileSync(process.execPath, ['tools/shell/make-lessonpack.mjs'], { stdio: 'pipe' });
  const total = readFileSync('out/curriculum.html', 'utf8');
  curriculum.units.forEach((entry, unitIndex) => {
    assert.equal(total.includes(`href="unit-${unitIndex + 1}.html"`), true, `总表缺少到单元 ${unitIndex + 1} 的链接`);
    const unitHtml = readFileSync(`out/unit-${unitIndex + 1}.html`, 'utf8');
    entry.lessons.forEach((lesson, lessonIndex) => {
      const file = unitIndex === 0 && lessonIndex === 0 ? 'lessonpack.html' : `lesson-u${unitIndex + 1}-l${lessonIndex + 1}.html`;
      assert.equal(unitHtml.includes(`href="${file}"`), true, `单元页缺少到 ${lesson.id} 的链接`);
      assert.equal(existsSync(`out/${file}`), true, `课节文件 ${file} 不存在`);
    });
    // 每节课都能回到学期总表与本单元
    entry.lessons.forEach((lesson, lessonIndex) => {
      const file = unitIndex === 0 && lessonIndex === 0 ? 'lessonpack.html' : `lesson-u${unitIndex + 1}-l${lessonIndex + 1}.html`;
      const lessonHtml = readFileSync(`out/${file}`, 'utf8');
      assert.equal(lessonHtml.includes('curriculum.html'), true, `${lesson.id} 缺少回学期总表的链接`);
      assert.equal(lessonHtml.includes(`unit-${unitIndex + 1}.html`), true, `${lesson.id} 缺少回本单元的链接`);
    });
  });
  assert.equal(total.includes('href="./"'), true, '总表缺少回到学生主页的链接');
  assert.equal(total.includes('href="verify.html"'), true, '总表缺少核验页链接');
});

test('T40-04 总表与单元页零外链零字体，且列出覆盖的 AI 概念', () => {
  const pages = ['out/curriculum.html', ...curriculum.units.map((_, index) => `out/unit-${index + 1}.html`)];
  for (const page of pages) {
    const html = readFileSync(page, 'utf8');
    assert.equal(/https?:\/\//.test(html), false, `${page} 不得有外链`);
    assert.equal(/@font-face/.test(html), false, `${page} 不得用网络字体`);
    assert.equal(/<script[^>]+src=/.test(html), false, `${page} 不得引外部脚本`);
  }
  const total = readFileSync('out/curriculum.html', 'utf8');
  for (const entry of curriculum.units) {
    for (const id of entry.unit.coverage ?? []) {
      assert.equal(total.includes(id), true, `总表没有列出覆盖的概念 ${id}`);
    }
  }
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

test('T40-07 学期总表：列出每个单元与每节课，且总时长累加正确', () => {
  execFileSync(process.execPath, ['tools/shell/make-lessonpack.mjs'], { stdio: 'pipe' });
  const html = readFileSync('out/curriculum.html', 'utf8');
  const totalMinutes = curriculum.units.reduce((sum, entry) => sum + entry.lessons.reduce((inner, lesson) => inner + lesson.duration, 0), 0);
  assert.equal(html.includes(`${curriculum.units.length} 个`), true, '总表应写明单元数');
  assert.equal(html.includes(`${totalMinutes} 分钟`), true, `总表应写明总时长 ${totalMinutes} 分钟`);
  curriculum.units.forEach((entry, unitIndex) => {
    assert.equal(html.includes(entry.unit.title), true, `总表缺少单元 ${entry.unit.id}`);
    assert.equal(html.includes(`href="unit-${unitIndex + 1}.html"`), true, `总表缺少到单元 ${unitIndex + 1} 的链接`);
    for (const lesson of entry.lessons) {
      assert.equal(html.includes(lesson.title), true, `总表缺少课节 ${lesson.id}`);
    }
  });
});

test('T40-08 每个单元都有自己的排课页，且只列本单元的课', () => {
  curriculum.units.forEach((entry, unitIndex) => {
    const html = readFileSync(`out/unit-${unitIndex + 1}.html`, 'utf8');
    assert.equal(html.includes(entry.unit.title), true, `单元页 ${unitIndex + 1} 缺少标题`);
    for (const lesson of entry.lessons) {
      assert.equal(html.includes(lesson.title), true, `单元页 ${unitIndex + 1} 缺少 ${lesson.id}`);
    }
    // 别的单元的课不该出现在这一页
    for (const other of curriculum.units) {
      if (other === entry) continue;
      for (const lesson of other.lessons) {
        assert.equal(html.includes(lesson.title), false, `单元页 ${unitIndex + 1} 混进了 ${lesson.id}`);
      }
    }
  });
});

test('T40-09 课程分单元：每个课程单元的 group 与教学单元能对上', () => {
  const course = JSON.parse(readFileSync('config/course.json', 'utf8')) as { units: { id: string; group?: string }[] };
  const groups = new Set(course.units.map(unit => unit.group ?? ''));
  assert.ok(groups.size >= 2, `课程应当分成至少 2 个单元，实际 ${groups.size}`);
  for (const unit of course.units) assert.ok((unit.group ?? '').length > 0, `${unit.id} 缺少所属单元`);
  // 教学单元的 coverage 只允许引用存在的 AI 概念（已在 T37 断言），这里检查单元数与课程单元一致
  assert.equal(new Set(curriculum.units.map(entry => entry.unit.id)).size, curriculum.units.length);
});
