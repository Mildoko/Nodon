/**
 * T43 学期周历：把 14 节课排到具体周次与日期。
 *
 * 为什么必须脚本算：14 节课 + 3 个假周，手填一次就会错一格；改一次起始日期全表都要重排。
 *
 * 三条硬规则（都写成断言）：
 *   1. 日期只由「起始日 + 每周课次」推算，用 UTC，跨时区不差一天
 *   2. 放假/考试周整体跳过——内容不压缩，只往后推
 *   3. 排不进去就报错，绝不静默丢课
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { buildSchedule, describeWeek, formatDate, lessonsFromCurriculum, parseDate, weekdayOf, type ScheduleConfig } from '../../src/m1/schedule.js';

const curriculum = JSON.parse(readFileSync('config/curriculum.json', 'utf8')) as Parameters<typeof lessonsFromCurriculum>[0];
const config = JSON.parse(readFileSync('config/schedule.json', 'utf8')) as ScheduleConfig;
const lessons = lessonsFromCurriculum(curriculum);
const result = buildSchedule(config, lessons);

test('T43-01 日期算术：解析/格式化/周几都对，且不做时区换算', () => {
  assert.equal(formatDate(parseDate('2026-03-02')), '2026-03-02');
  assert.equal(weekdayOf(parseDate('2026-03-02')), 1, '2026-03-02 是周一');
  assert.equal(weekdayOf(parseDate('2026-03-08')), 7, '2026-03-08 是周日');
  // 跨月/闰年
  assert.equal(formatDate(parseDate('2024-02-29')), '2024-02-29');
  assert.throws(() => parseDate('2024-02-30'), /E_SCHEDULE_DATE/, '不存在的日期要拒绝');
  assert.throws(() => parseDate('2026-3-2'), /E_SCHEDULE_DATE/, '格式必须 YYYY-MM-DD');
});

test('T43-02 起始日期必须真的是配置的周几（错一天就整表错）', () => {
  assert.equal(result.problems.length, 0, JSON.stringify(result.problems));
  const wrong = buildSchedule({ ...config, startDate: '2026-03-03' }, lessons);
  assert.equal(wrong.problems.some(problem => problem.includes('与配置的周')), true, '起始日与周几不符必须报错');
});

test('T43-03 全部课都排进去了，且一节不丢、不重复', () => {
  assert.equal(result.entries.length, lessons.length, `排了 ${result.entries.length} 节，课程有 ${lessons.length} 节`);
  const ids = result.entries.map(entry => entry.lessonId);
  assert.equal(new Set(ids).size, ids.length, '同一节不能被排两次');
  assert.deepEqual(ids, lessons.map(lesson => lesson.lessonId), '顺序必须与课程顺序一致');
});

test('T43-04 放假周与考试周整体跳过：那几周没有课，内容只是往后推', () => {
  const skipWeeks = (config.skipWeeks ?? []).map(item => item.week);
  assert.ok(skipWeeks.length > 0, '配置里应当有假周');
  for (const week of skipWeeks) {
    assert.equal(result.entries.some(entry => entry.week === week), false, `第 ${week} 周不该有课`);
    // 只有真正走到过的周才会出现在 skipped 里（学期提前结束时，靠后的假周不会出现）
    if (week <= result.weeks) {
      assert.equal(result.skipped.some(item => item.week === week), true, `第 ${week} 周应当被记录为跳过`);
    }
  }
  // 跳过不压缩内容：总课数不变
  assert.equal(result.entries.length, lessons.length);
  // 日期严格递增
  for (let index = 1; index < result.entries.length; index += 1) {
    assert.ok(parseDate(result.entries[index]!.date) > parseDate(result.entries[index - 1]!.date), '日期必须递增');
  }
});

test('T43-05 每周多节课时排在**不同天**，不会撞同一天', () => {
  const twice = buildSchedule({ ...config, lessonsPerWeek: 2 }, lessons);
  assert.equal(twice.problems.length, 0, JSON.stringify(twice.problems));
  const dates = twice.entries.map(entry => entry.date);
  assert.equal(new Set(dates).size, dates.length, '两节课不能排在同一天');
  // 同一周内的两节相差 2 天
  const first = twice.entries[0]!;
  const second = twice.entries[1]!;
  assert.equal(second.week, first.week);
  assert.equal((parseDate(second.date) - parseDate(first.date)) / (24 * 60 * 60 * 1000), 2);
});

test('T43-06 排不下就报错，不静默丢课', () => {
  const many = Array.from({ length: 40 }, (_, index) => ({
    unitId: 'U', unitTitle: '单元', lessonId: `L${index}`, title: `第 ${index} 节`, minutes: 40,
  }));
  // 把所有可能用到的周都跳过 → 一节也排不进去，必须报错而不是返回空表装作成功
  const allSkipped = Array.from({ length: 30 }, (_, index) => ({ week: index + 1, reason: '测试' }));
  const overflow = buildSchedule({ ...config, maxWeeks: 24, skipWeeks: allSkipped }, many);
  assert.equal(overflow.problems.some(problem => problem.includes('排不下')), true, '所有周都跳过时必须报错');
  assert.equal(overflow.entries.length, 0);
  const tooMany = buildSchedule({ ...config, maxWeeks: 8 }, lessons);
  assert.equal(tooMany.problems.some(problem => problem.includes('排不下')), true, '学期只有 8 周却要排 14 节，必须报错');
  const brokenWeekday = buildSchedule({ ...config, weekday: 9 }, lessons);
  assert.equal(brokenWeekday.problems.some(problem => problem.includes('weekday')), true);
});

test('T43-07 学期总表里有周历：日期、周次、节次、单元都在，且零外链', () => {
  execFileSync(process.execPath, ['tools/shell/make-lessonpack.mjs'], { stdio: 'pipe' });
  const html = readFileSync('out/curriculum.html', 'utf8');
  assert.equal(html.includes('学期周历'), true, '总表缺周历区块');
  assert.equal(html.includes('table class="schedule weeks"'), true, '缺周历表');
  for (const entry of result.entries) {
    assert.equal(html.includes(entry.date), true, `周历缺少日期 ${entry.date}`);
    assert.equal(html.includes(`第 ${entry.week} 周`), true, `周历缺少周次 ${entry.week}`);
  }
  assert.equal(html.includes(result.startDate), true);
  assert.equal(html.includes(result.endDate), true);
  assert.equal(/https?:\/\//.test(html), false, '周历页仍零外链');
  // 每节课都能从周历点进去
  for (const entry of result.entries) {
    assert.equal(html.includes('>' + entry.title + '<'), true, `周历里的 ${entry.lessonId} 应当是指向课时包的链接`);
  }
  assert.equal(describeWeek(result.entries[0]!).includes(result.entries[0]!.date), true);
});
