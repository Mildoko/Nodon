/**
 * T37 教师课时包（单元版）：每节课的节奏 + 可打印任务单。
 *
 * 一个单元 = 3 节课，每节 40 分钟。三条硬要求：
 *   1. 教案必须对得上课程：每段时间 + 对应的课程步骤 id 都必须真的存在
 *   2. 每节课的分钟数必须自洽（段合计 = 本节时长 = 单元统一时长）
 *   3. 打印只能出任务单（教师不能把自己的教案发给学生）
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

interface Lesson {
  id: string; title: string; duration: number; goal: string;
  segments: { minutes: number; title: string; teacherSays: string; studentDoes: string; observe: string; courseRef: string }[];
  worksheet: { title: string; prompt: string; lines: number; fields?: string[] }[];
}
interface UnitMeta {
  id: string; title: string; subject: string; grade: string; periods: number; minutesEach: number;
  summary: string; assessment: string; coverage?: string[];
}
const curriculum = JSON.parse(readFileSync('config/curriculum.json', 'utf8')) as {
  version: string;
  units: { unit: UnitMeta; lessons: Lesson[] }[];
};
const allUnits = curriculum.units;
const allLessons = allUnits.flatMap(entry => entry.lessons.map(lesson => ({ unit: entry.unit, lesson })));
const course = JSON.parse(readFileSync('config/course.json', 'utf8')) as {
  units: { id: string; title: string; steps: { id: string; title?: string }[] }[];
};
const aiLessons = JSON.parse(readFileSync('config/ai-lessons.json', 'utf8')) as { lessons: { id: string; title: string }[] };
const stepIds = new Set(course.units.flatMap(unit => unit.steps.map(step => step.id)));
const aiIds = new Set(aiLessons.lessons.map(item => item.id));
const fileOf = (unitIndex: number, lessonIndex: number): string =>
  (unitIndex === 0 && lessonIndex === 0 ? 'out/lessonpack.html' : `out/lesson-u${unitIndex + 1}-l${lessonIndex + 1}.html`);

test('T37-01 时间对得上：每段加起来正好是本节的时长，也与单元统一时长一致', () => {
  for (const entry of allUnits) {
    assert.equal(entry.unit.periods, entry.lessons.length, `${entry.unit.id} 写 ${entry.unit.periods} 课时，实际 ${entry.lessons.length} 节`);
  }
  for (const { lesson, unit } of allLessons) {
    const total = lesson.segments.reduce((sum, segment) => sum + segment.minutes, 0);
    assert.equal(total, lesson.duration, `${lesson.id}：段合计 ${total} ≠ 本节 ${lesson.duration}`);
    assert.equal(lesson.duration, unit.minutesEach, `${lesson.id}：本节时长与单元统一时长不一致`);
    assert.ok(lesson.segments.length >= 3 && lesson.segments.length <= 7, `${lesson.id} 段数不合理`);
    for (const segment of lesson.segments) {
      assert.ok(Number.isInteger(segment.minutes) && segment.minutes > 0, `${lesson.id}/${segment.title} 分钟数不合法`);
      assert.ok(segment.minutes <= 20, `${lesson.id}「${segment.title}」单段过长`);
    }
  }
});

test('T37-02 教案对得上课程：每段引用的步骤 id 都必须真的存在', () => {
  for (const { lesson } of allLessons) {
    for (const segment of lesson.segments) {
      assert.equal(stepIds.has(segment.courseRef), true, `${lesson.id}「${segment.title}」引用了不存在的步骤 ${segment.courseRef}`);
      for (const field of ['teacherSays', 'studentDoes', 'observe'] as const) {
        assert.ok(segment[field].trim().length > 0, `${lesson.id}「${segment.title}」缺少 ${field}`);
      }
    }
    // 单元一的课是"串起来讲"，单元二的课是"专攻一课"：只要求至少引用 1 课，
    // 但必须引用真实存在的步骤（上面已断言）。这里额外要求每节课至少 2 个不同步骤。
    const steps = new Set(lesson.segments.map(segment => segment.courseRef));
    assert.ok(steps.size >= 2, `${lesson.id} 只引用了 ${steps.size} 个课程步骤`);
  }
});

test('T37-03 单元覆盖的 AI 概念都必须真的存在', () => {
  const covered = new Set<string>();
  for (const entry of allUnits) {
    for (const id of entry.unit.coverage ?? []) {
      assert.equal(aiIds.has(id), true, `${entry.unit.id} 覆盖了不存在的 AI 概念 ${id}`);
      covered.add(id);
    }
  }
  assert.ok(covered.size >= 6, `整个课程至少覆盖 6 个 AI 概念，实际 ${covered.size}`);
});

test('T37-04 任务单：每题都有提示与书写行，且至少有一题要求写 AI 的错', () => {
  for (const { lesson } of allLessons) {
    assert.ok(lesson.worksheet.length >= 3, `${lesson.id} 任务单至少 3 题`);
    for (const item of lesson.worksheet) {
      assert.ok(item.title.trim().length > 0 && item.prompt.trim().length > 0, `${lesson.id} 任务单每题都要有标题与提示`);
      assert.ok(item.lines >= 2, `${lesson.id}「${item.title}」书写行太少`);
    }
  }
  // 第二节课的核心是"抓编造"，任务单必须有这一题
  const second = allLessons[1]!.lesson;
  const text = second.worksheet.map(item => item.title + item.prompt).join('');
  assert.match(text, /编造|编的|编了/, '第二节课的任务单缺少"抓 AI 编造"');
});

test('T37-05 生成器会拒绝不自洽的教案（不能静默出一份错的课时包）', () => {
  const source = readFileSync('tools/shell/make-lessonpack.mjs', 'utf8');
  assert.match(source, /各段合计/, '生成器必须校验每节课的时间合计');
  assert.match(source, /引用了不存在的课程步骤/, '生成器必须校验步骤引用');
  assert.match(source, /覆盖的 AI 概念/, '生成器必须校验 AI 概念引用');
  assert.match(source, /process\.exit\(1\)/, '校验不过必须退出码非零');
});

test('T37-06 产物：每节课一个文件 + 零外链 + 内容对得上', () => {
  execFileSync(process.execPath, ['tools/shell/make-lessonpack.mjs'], { stdio: 'pipe' });
  allUnits.forEach((entry, unitIndex) => entry.lessons.forEach((lesson, lessonIndex) => {
    const html = readFileSync(fileOf(unitIndex, lessonIndex), 'utf8');
    assert.equal(/https?:\/\//.test(html), false, `${lesson.id}: 课时包不得有外链`);
    assert.equal(/<script[^>]+\bsrc=/.test(html), false);
    assert.equal(/@font-face/.test(html), false, '不用网络字体');
    for (const segment of lesson.segments) {
      assert.equal(html.includes(segment.title), true, `${lesson.id} 缺少段落 ${segment.title}`);
      assert.equal(html.includes(`${segment.minutes} 分钟`), true, `${lesson.id} 缺少 ${segment.title} 的时长`);
    }
    for (const item of lesson.worksheet) assert.equal(html.includes(item.prompt), true, `${lesson.id} 缺少任务单题目 ${item.title}`);
    assert.equal((html.match(/class="wline"/g) ?? []).length, lesson.worksheet.reduce((sum, item) => sum + item.lines, 0));
    // 每节课都能跳去别的节次
    assert.equal(html.includes('curriculum.html'), true, `${lesson.id} 缺少"回到学期总表"`);
  }));
});

test('T37-07 打印只出任务单：教案与工具条必须被 @media print 隐藏', () => {
  const html = readFileSync(fileOf(0, 0), 'utf8');
  const printStart = html.indexOf('@media print{');
  const printEnd = html.indexOf('</style>', printStart);
  assert.ok(printStart >= 0, '缺少打印样式');
  const rules = html.slice(printStart, printEnd + 1);
  for (const selector of ['.seg', '.toolbar', '.goal', '.meta']) {
    assert.equal(rules.includes(selector), true, `打印时没有隐藏 ${selector}（会把教案发给学生）`);
  }
  const hiddenLines = rules.split(String.fromCharCode(10)).filter(line => line.includes('display:none'));
  assert.ok(hiddenLines.length > 0, '打印样式里应当有被隐藏的元素');
  for (const line of hiddenLines) {
    assert.equal(line.includes('.sheet'), false, '任务单不能被 display:none 隐藏');
    assert.equal(line.includes('.wq'), false);
    assert.equal(line.includes('.wline'), false);
  }
});
