/**
 * T34 解锁与复习：让"课程"真的成为课程。
 *
 * 之前五课全部可见可跳 —— 那不是课程，是五个页面。
 * 现在：第一课永远开放；之后每一课都要求"上一课学完"。
 *
 * 一并断言的还有"复习"的语义：复习第 N 课只清第 N 课，
 * 但因为课程是顺序的，第 N+1 课会重新变回未解锁——这是**故意的**，不是 bug。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  advanceCourse, courseMap, currentStep, goToUnit, initialCourseState, isCourseComplete,
  isUnitComplete, isUnitUnlocked, replayUnit, resetCourse, resumeStep, unitStepIds,
  type Course, type CourseState,
} from '../../src/m1/course.js';

const course = JSON.parse(readFileSync('config/course.json', 'utf8')) as Course;

/** 把某一课按"正确动作"推完 */
function finishUnit(state: CourseState, unitIndex: number): CourseState {
  let current = state;
  for (let guard = 0; guard < 100; guard += 1) {
    const step = currentStep(course, current);
    if (step === null || current.unitIndex !== unitIndex) break;
    const event = step.step.action === 'generate'
      ? { kind: 'generate' as const, ok: step.step.expectFailure !== true }
      : step.step.action === 'remix' ? { kind: 'remix' as const, ok: true }
        : step.step.action === 'audit' ? { kind: 'audit' as const }
          : step.step.action === 'play' ? { kind: 'play' as const }
            : { kind: 'click' as const };
    const next = advanceCourse(course, current, event, { auditAnswered: true });
    assert.notEqual(next, current, `${step.step.id} 推不动`);
    current = next;
  }
  return current;
}

test('T34-01 第一课永远开放，之后必须"上一课学完"才解锁', () => {
  const start = initialCourseState();
  assert.equal(isUnitUnlocked(course, start, 0), true);
  assert.equal(isUnitUnlocked(course, start, 1), false, '第二课一开始必须是锁着的');
  // 只完成一部分：仍然锁
  let partial: CourseState = { unitIndex: 0, stepIndex: 1, done: [unitStepIds(course.units[0]!)[0]!] };
  assert.equal(isUnitComplete(course, partial, 0), false);
  assert.equal(isUnitUnlocked(course, partial, 1), false, '学了一半不能解锁下一课');
  // 学完第一课：解锁第二课
  partial = finishUnit(start, 0);
  assert.equal(isUnitComplete(course, partial, 0), true);
  assert.equal(isUnitUnlocked(course, partial, 1), true);
  assert.equal(isUnitUnlocked(course, partial, 2), false, '不能连跳两课');
});

test('T34-02 跳课：锁着的课拒绝跳转（返回 null），不是默默跳过去', () => {
  const start = initialCourseState();
  assert.equal(goToUnit(course, start, 1), null, '锁着的课必须拒绝');
  assert.equal(goToUnit(course, start, 4), null);
  const first = goToUnit(course, start, 0);
  assert.ok(first !== null);
  assert.equal(first!.unitIndex, 0);
  // 学完第一课之后可以跳第二课，并且落在第一小步
  const after = finishUnit(start, 0);
  const second = goToUnit(course, after, 1);
  assert.ok(second !== null);
  assert.equal(second!.unitIndex, 1);
  assert.equal(second!.stepIndex, 0);
});

test('T34-03 课程地图的状态：done / current / unlocked / locked 各自正确', () => {
  const start = initialCourseState();
  const map = courseMap(course, start);
  assert.equal(map.length, course.units.length);
  assert.equal(map[0]!.status, 'current');
  for (const entry of map.slice(1)) assert.equal(entry.status, 'locked', `${entry.id} 应当是 locked`);
  // 每张卡的进度数字要对得上
  assert.equal(map[0]!.done, 0);
  assert.equal(map[0]!.total, course.units[0]!.steps.length);

  const after = finishUnit(start, 0);
  const map2 = courseMap(course, after);
  assert.equal(map2[0]!.status, 'done');
  assert.equal(map2[0]!.done, course.units[0]!.steps.length);
  assert.equal(map2[1]!.status, 'current');
  assert.equal(map2[2]!.status, 'locked');
});

test('T34-04 复习：只清这一课，其它课的记录保留；后面的课会重新锁上（故意）', () => {
  // 学到第二课中间
  let state = finishUnit(initialCourseState(), 0);
  state = finishUnit(state, 1);
  assert.equal(isUnitComplete(course, state, 0), true);
  assert.equal(isUnitComplete(course, state, 1), true);
  assert.equal(isUnitUnlocked(course, state, 2), true);

  // 复习第一课
  const replayed = replayUnit(course, state, 0);
  assert.equal(replayed.unitIndex, 0);
  assert.equal(replayed.stepIndex, 0);
  assert.equal(isUnitComplete(course, replayed, 0), false, '这一课要重新学');
  assert.equal(isUnitComplete(course, replayed, 1), true, '别课的记录要保留');
  // 顺序课程：第一课重学中，第二课重新变回未解锁
  assert.equal(isUnitUnlocked(course, replayed, 1), false, '复习前一课时，后面的课要重新锁上（顺序语义）');
});

test('T34-05 从头开始 & 断点续学', () => {
  const state = finishUnit(finishUnit(initialCourseState(), 0), 1);
  // 从头开始：done 清空、回到第一课
  const reset = resetCourse();
  assert.deepEqual(reset, { unitIndex: 0, stepIndex: 0, done: [] });
  assert.equal(isUnitUnlocked(course, reset, 1), false);
  // 断点续学：给定 done，能找回"第一个没做完的步骤"
  const resume = resumeStep(course, state);
  assert.equal(resume.unitIndex, 2, `应当回到第三课，实际第 ${resume.unitIndex + 1} 课`);
  assert.equal(resume.stepIndex, 0);
  // 全部完成后，续学停在最后一课的最后一个步骤
  let all = initialCourseState();
  for (let index = 0; index < course.units.length; index += 1) all = finishUnit(all, index);
  assert.equal(isCourseComplete(course, all), true);
  const tail = resumeStep(course, all);
  assert.equal(tail.unitIndex, course.units.length - 1);
});

test('T34-06 外壳里有课程地图、复习与重来，且进度仍然存本地', () => {
  const html = readFileSync('out/index.html', 'utf8');
  assert.equal(html.includes('id="coursemap"'), true, '缺少课程地图');
  assert.equal(html.includes('function renderCourseMap'), true);
  assert.equal(html.includes('id="replay-unit"'), true, '缺少"再学一遍"');
  assert.equal(html.includes('id="reset-course"'), true, '缺少"从头开始"');
  assert.equal(html.includes('再学一遍这一课'), true);
  assert.equal(html.includes("nodon.course.v1"), true);
  assert.equal(/https?:\/\//.test(html), false);
  // 锁着的课在界面上点不动（代码里明确 return）
  assert.equal(html.includes("function goToUnitState(index)"), true);
  assert.match(html, /if \(!isUnitUnlocked\(index\)\) return courseState;/);
});

test('T34-07 外壳的内联脚本必须能解析（页面 JS 语法错 = 整个页面死掉）', () => {
  const html = readFileSync('out/index.html', 'utf8');
  const start = html.indexOf('<script>');
  const end = html.lastIndexOf('</script>');
  assert.ok(start >= 0 && end > start, '外壳必须有内联脚本');
  const code = html.slice(start + 8, end);
  // 真解析一遍：未闭合字符串或字面换行会在这里抛
  assert.doesNotThrow(() => new Function(code), '外壳脚本有语法错误：整页 JS 都不会执行，孩子看到的是死页面');
  // 明确的坑：往页面 JS 里塞字符串时混进了真换行（用 includes 而不是正则，避免二次转义）
  const badPattern = "join('" + String.fromCharCode(10);
  assert.equal(code.includes(badPattern), false, '字符串里出现了字面换行');
});
