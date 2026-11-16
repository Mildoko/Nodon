/**
 * T52 学年排期：两门课合排。
 *
 * 合排才会暴露的错法，这条测试专门盯：
 *   - 同一节课排两次（看起来周周满，实际内容重复）
 *   - 学期周次没铺满（有空档却没人知道）
 *   - 放假周被算成"弹性周"（把假期当资源，等于粉饰）
 *   - 一节都不少，但有一节的课时包不存在（老师点进去 404）
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { buildYearPlan, termEndDate, weekBreakdown, weekLookup, yearLine, type YearPlanConfig } from '../../src/m1/yearplan.js';
import { lessonsFromCurriculum, parseDate } from '../../src/m1/schedule.js';

const config = JSON.parse(readFileSync('config/year-plan.json', 'utf8')) as YearPlanConfig;
const curriculum = JSON.parse(readFileSync('config/curriculum.json', 'utf8')) as Parameters<typeof lessonsFromCurriculum>[0];
const curriculum2 = JSON.parse(readFileSync('config/curriculum2.json', 'utf8')) as Parameters<typeof lessonsFromCurriculum>[0];
const lessons1 = lessonsFromCurriculum(curriculum);
const lessons2 = lessonsFromCurriculum(curriculum2);
const plan = buildYearPlan(config, { curriculum: lessons1, curriculum2: lessons2 });

test('T52-01 一节课只排一次：两门课 22 节全出现，且不重复', () => {
  assert.deepEqual(plan.problems, [], plan.problems.join('；'));
  assert.equal(plan.terms.length, 2);
  const ids = plan.terms.flatMap(term => term.schedule.entries.map(entry => entry.lessonId));
  assert.equal(ids.length, lessons1.length + lessons2.length, `排了 ${ids.length} 节，课程共 ${lessons1.length + lessons2.length} 节`);
  assert.equal(new Set(ids).size, ids.length, '有课被排了两次');
  // 同一个学期里不能重复引用同一门课
  const courses = plan.terms.map(term => term.spec.courseId);
  assert.equal(new Set(courses).size, courses.length, '同一门课被两个学期引用');
  // 重复引用必须报错而不是默默合并
  const duplicate = buildYearPlan({ ...config, terms: [config.terms[0]!, config.terms[0]!] }, { curriculum: lessons1, curriculum2: lessons2 });
  assert.equal(duplicate.problems.some(problem => problem.includes('重复引用')), true);
});

test('T52-02 每个学期的周次必须被"排课 / 放假 / 弹性"三类刚好铺满', () => {
  for (const term of plan.terms) {
    const breakdown = weekBreakdown(term);
    assert.equal(breakdown.complete, true,
      `${term.spec.id} 周次没铺满：排课 ${breakdown.used.length} / 放假 ${breakdown.holiday.length} / 弹性 ${breakdown.flex.length}，学期 ${term.spec.termWeeks} 周`);
    // 放假周不能被算成弹性周（把假期当资源等于粉饰）
    for (const week of breakdown.holiday) {
      assert.equal(breakdown.flex.includes(week), false, `${term.spec.id} 第 ${week} 周是放假周，却出现在弹性周里`);
    }
    // 排课周必须真的有课
    for (const week of breakdown.used) {
      assert.ok(weekLookup(plan, term.spec.id, week) !== undefined, `${term.spec.id} 第 ${week} 周说有课但查不到`);
    }
  }
});

test('T52-03 日期与学期边界：每周递增、学期不重叠、放假那一周真的没课', () => {
  for (const term of plan.terms) {
    const entries = term.schedule.entries;
    for (let index = 1; index < entries.length; index += 1) {
      assert.ok(parseDate(entries[index]!.date) > parseDate(entries[index - 1]!.date), `${term.spec.id} 日期没有递增`);
      // 周次只会因为"放假/考试"而跳，跳过的每一周都必须有记录
      const skippedWeeks = new Set(term.schedule.skipped.map(item => item.week));
      const gap = entries[index]!.week - entries[index - 1]!.week;
      if (gap > 1) {
        for (let week = entries[index - 1]!.week + 1; week < entries[index]!.week; week += 1) {
          assert.equal(skippedWeeks.has(week), true, `${term.spec.id} 第 ${week} 周没课，却没记成放假`);
        }
      }
    }
    for (const holiday of term.holidayWeeks) {
      assert.equal(entries.some(entry => entry.week === holiday.week), false, `${term.spec.id} 第 ${holiday.week} 周写了放假却有课`);
    }
    // 课程结束后学期的假期仍要标出来（否则期中考周会被误读成"还有空"）
    assert.ok(term.holidayWeeks.length >= (term.spec.skipWeeks ?? []).length, `${term.spec.id} 放假周被丢掉了`);
    // 学期最后一天必须落在学期周数之内
    assert.ok(parseDate(term.schedule.endDate) <= parseDate(termEndDate(term.spec)), `${term.spec.id} 最后一节课超出学期`);
  }
  const [first, second] = plan.terms;
  assert.ok(parseDate(second!.spec.startDate) > parseDate(termEndDate(first!.spec)), '两个学期的日期重叠了');
  // 重叠必须报错
  const overlap = buildYearPlan({ ...config, terms: [config.terms[0]!, { ...config.terms[1]!, startDate: '2025-09-15' }] }, { curriculum: lessons1, curriculum2: lessons2 });
  assert.equal(overlap.problems.some(problem => problem.includes('重叠')), true);
});

test('T52-04 总数对得上：22 节 / 880 分钟 / 25 周有课 / 10 周弹性', () => {
  assert.equal(plan.lessons, 22);
  assert.equal(plan.minutes, 880);
  assert.equal(plan.scheduledWeeks, 25);
  assert.equal(plan.flexWeeks, 10);
  // 两个学期的分钟数分别等于各自课程的分钟合计
  const minutes1 = lessons1.reduce((sum, lesson) => sum + lesson.minutes, 0);
  const minutes2 = lessons2.reduce((sum, lesson) => sum + lesson.minutes, 0);
  const term1 = plan.terms.find(term => term.spec.courseId === 'curriculum')!;
  const term2 = plan.terms.find(term => term.spec.courseId === 'curriculum2')!;
  assert.equal(term1.minutes, minutes1);
  assert.equal(term2.minutes, minutes2);
  const line = yearLine(plan);
  assert.match(line, /22 节课/);
  assert.match(line, /10 周弹性/);
  assert.equal(/良好|优秀|合理/.test(line), false, '结论句里出现了评语');
});

test('T52-05 页面真的能用：每节课都能点进去，放假与弹性都有行，零外链', () => {
  execFileSync(process.execPath, ['tools/shell/make-yearplan.mjs'], { stdio: 'pipe' });
  const html = readFileSync('out/year-plan.html', 'utf8');
  assert.equal(/https?:\/\//.test(html), false, '学年排期页有外链');
  assert.equal((html.match(/<h2>/g) ?? []).length >= 2, true, '缺少学期分区');
  // 每一节课的标题都要出现（老师要能一屏看完）
  for (const term of plan.terms) {
    for (const entry of term.schedule.entries) assert.ok(html.includes(entry.title), `缺少「${entry.title}」`);
  }
  // 放假行与弹性行都要有，而且数量对得上
  // 放假行按配置算（不是"排课时碰到的"）：期中考/期末周即便课程提前上完也要照实标出来
  assert.equal((html.match(/class="holiday"/g) ?? []).length, plan.terms.reduce((sum, term) => sum + term.holidayWeeks.length, 0));
  assert.equal((html.match(/class="flex"/g) ?? []).length, plan.flexWeeks);
  // 链接必须指向真实存在的文件
  const hrefs = [...html.matchAll(/href="((?:lesson|lessonpack|t2-lesson)[^"]*)"/g)].map(match => match[1]!);
  assert.ok(hrefs.length >= 20, `链接太少：${hrefs.length}`);
  for (const href of hrefs) assert.equal(existsSync(`out/${href}`), true, `链接指向不存在的文件：${href}`);
  // 两个课程总表都要能回到学年页，否则老师发现不了
  for (const file of ['out/curriculum.html', 'out/curriculum2.html']) {
    assert.equal(readFileSync(file, 'utf8').includes('year-plan.html'), true, `${file} 没有学年排期入口`);
  }
});
