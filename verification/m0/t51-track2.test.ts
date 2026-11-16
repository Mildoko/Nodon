/**
 * T51 第二门课「用 AI 练一练」：把剩下 9 条能力排成课。
 *
 * 为什么单独测：
 *   1. 这是**新的一条产品线**（独立于 AI 素养主线），最容易变成"复制一份教案改改字"；
 *   2. 它声称覆盖 9 条能力，而这 9 条正是第一门课的缺口——
 *      如果这里的卡片对不上能力，覆盖表会假装 100%，其实一格没练。
 *
 * 所以核心断言是：**每节课的卡片，必须真的实现它声称练的能力**（与 T49 同源的背书逻辑），
 * 以及两门课合起来必须覆盖全部 23 条（否则"开第二门课"这件事没意义）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { buildCoverage, coverageLine, type UnitRef } from '../../src/m1/coverage.js';

interface Lesson {
  readonly id: string; readonly title: string; readonly duration: number; readonly goal: string;
  readonly cardRef: string; readonly extraCards?: readonly string[];
  readonly trains: readonly string[]; readonly worksheet: { title: string; prompt: string; lines: number }[];
  readonly segments: { minutes: number; title: string; teacherSays: string; studentDoes: string; observe: string }[];
}
const track = JSON.parse(readFileSync('config/curriculum2.json', 'utf8')) as {
  track: { id: string; title: string; note: string };
  units: { unit: { id: string; title: string; periods: number; minutesEach: number }; lessons: Lesson[] }[];
};
const templates = JSON.parse(readFileSync('config/templates.json', 'utf8')) as {
  templates: { id: string; name: string; recipeId: string; trains: string; phrase: string }[];
};
const skills = JSON.parse(readFileSync('config/skills.json', 'utf8')) as { skills: { id: string; name: string }[] };
const templateById = new Map(templates.templates.map(template => [template.id, template]));
const skillName = (id: string): string => skills.skills.find(skill => skill.id === id)?.name ?? id;

test('T51-01 结构自洽：课时数、分钟数、任务单、段落文案都得齐', () => {
  assert.equal(track.track.id, 'TRACK-2');
  for (const entry of track.units) {
    assert.equal(entry.unit.periods, entry.lessons.length, `${entry.unit.id} 课时数与课节数不符`);
    for (const lesson of entry.lessons) {
      const total = lesson.segments.reduce((sum, segment) => sum + segment.minutes, 0);
      assert.equal(total, lesson.duration, `${lesson.id} 各段合计 ${total} ≠ ${lesson.duration}`);
      assert.equal(lesson.duration, entry.unit.minutesEach, `${lesson.id} 与单元统一时长不符`);
      assert.ok(lesson.worksheet.length >= 3, `${lesson.id} 任务单至少 3 题`);
      for (const item of lesson.worksheet) {
        assert.ok(item.title.trim() !== '' && item.prompt.trim() !== '', `${lesson.id} 任务单缺标题或提示`);
        assert.ok(item.lines >= 2, `${lesson.id}「${item.title}」书写行太少`);
      }
      for (const segment of lesson.segments) {
        for (const field of ['teacherSays', 'studentDoes', 'observe'] as const) {
          assert.ok(segment[field].trim() !== '', `${lesson.id}「${segment.title}」缺少 ${field}`);
        }
      }
    }
  }
});

test('T51-02 每节课的卡片都真的实现它声称练的能力（否则覆盖表是假的）', () => {
  for (const entry of track.units) {
    for (const lesson of entry.lessons) {
      const cards = [lesson.cardRef, ...(lesson.extraCards ?? [])].map(id => {
        const card = templateById.get(id);
        assert.ok(card !== undefined, `${lesson.id} 的卡片不存在：${id}`);
        return card!;
      });
      const implemented = new Set(cards.map(card => card.trains));
      for (const claim of lesson.trains) {
        assert.ok(skills.skills.some(skill => skill.id === claim), `${lesson.id} 的能力不存在：${claim}`);
        assert.equal(implemented.has(claim), true,
          `${lesson.id} 声称练「${skillName(claim)}」，但用的卡片（${cards.map(card => card.trains).join('/')}）实现不了`);
      }
    }
  }
});

test('T51-03 两门课合起来覆盖全部 23 条能力（这是开第二门课的唯一理由）', () => {
  const track1 = JSON.parse(readFileSync('config/curriculum.json', 'utf8')) as { units: UnitRef[] };
  const track2Units: UnitRef[] = track.units.map(entry => ({
    unit: { id: entry.unit.id, title: entry.unit.title },
    lessons: entry.lessons.map(lesson => ({ id: lesson.id, title: lesson.title, trains: lesson.trains })),
  }));
  const columns = skills.skills.map(skill => skill.id);
  const m1 = buildCoverage(track1.units, columns, 'trains');
  const m2 = buildCoverage(track2Units, columns, 'trains');
  const union = new Set<string>([...m1.columns.filter(id => !m1.uncovered.includes(id)), ...m2.columns.filter(id => !m2.uncovered.includes(id))]);
  const missing = columns.filter(id => !union.has(id));
  assert.deepEqual(missing.map(skillName), [], `两门课合起来仍缺：${missing.map(skillName).join('、')}`);
  // 两条覆盖线各自汇报，不合并成一个数（教师看的是"这门课练什么"）
  assert.match(coverageLine(m2, '第二门课'), /第二门课：\d+\/23 条被课程覆盖/);
  // 第二门课自己也要覆盖它声称的那 9 条
  assert.equal(m2.uncovered.length, columns.length - 9, `第二门课覆盖了 ${columns.length - m2.uncovered.length} 条，应为 9`);
});

test('T51-04 页面真的生成了：总表、三个单元、七节课，且打印只出任务单', () => {
  execFileSync(process.execPath, ['tools/shell/make-lessonpack2.mjs'], { stdio: 'pipe' });
  for (const file of ['out/curriculum2.html', 'out/t2-unit-1.html', 'out/t2-unit-2.html', 'out/t2-unit-3.html']) {
    assert.equal(existsSync(file), true, `缺少 ${file}`);
  }
  const lessons = track.units.flatMap(entry => entry.lessons);
  assert.equal(lessons.length, 7);
  const index = readFileSync('out/curriculum2.html', 'utf8');
  assert.equal(/https?:\/\//.test(index), false, '总表有外链');
  assert.equal(index.includes('AI 素养主线（第一门课）'), true, '总表没有回到第一门课的入口');
  for (const lesson of lessons) assert.ok(index.includes(lesson.title), `总表缺少「${lesson.title}」`);

  const first = readFileSync('out/t2-lesson-1-1.html', 'utf8');
  assert.equal(/https?:\/\//.test(first), false, '课时包有外链');
  assert.equal(first.includes('@media print'), true, '缺少打印样式');
  assert.equal(first.includes('学生任务单'), true, '缺少任务单');
  // 打印时只留任务单与标题，正文段落必须被隐藏
  assert.match(first, /\.seg[^{]*\{\s*display:none/, '打印样式没有隐藏教案段落');
  // 第一门课的总表要能跳到第二门课，否则老师根本发现不了
  const track1 = readFileSync('out/curriculum.html', 'utf8');
  assert.equal(track1.includes('curriculum2.html'), true, '第一门课总表没有第二门课入口');
});

test('T51-05 第二门课不冒充 AI 素养：文档里必须说清它是独立的一条线', () => {
  const note = track.track.note;
  assert.match(note, /独立|不进|按需/, `note 没说清定位：${note}`);
  // 课间单元必须明说"练的是反应，不是 AI 素养"
  const body = readFileSync('config/curriculum2.json', 'utf8');
  assert.match(body, /不是 AI 素养|练的是反应/, '课间单元没有区分「反应」与「AI 素养」');
});
