/**
 * T33 课程流程：把"一堆功能"变成"一步一步学"。
 *
 * 报障原话：所有内容都一股脑塞在同一个界面，缺少教案逻辑与逐步交互设计。
 *
 * 这里断言三件事：
 *   1. 课程数据是教案结构：每课有目标、每步有反馈、每课以"记住一句"收尾
 *   2. 门控是真的：没做完的动作推不动下一步（不是点一下就走）
 *   3. 课程里的每一句话都能真的落地（或真的落不了地，看这一步教的是什么）
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import {
  advanceCourse, courseSentences, currentStep, initialCourseState, isCourseComplete,
  progressText, stepSatisfied, validateCourse, type Course, type CourseState,
} from '../../src/m1/course.js';

const course = JSON.parse(readFileSync('config/course.json', 'utf8')) as Course;
const catalogue = loadCatalogue('config/recipe-catalogue.json');

test('T33-01 教案结构完整：每课有目标、每步有反馈、每课以"记住一句"收尾', () => {
  assert.deepEqual(validateCourse(course), [], '课程数据必须自洽');
  assert.equal(course.units.length >= 5, true, `至少 5 课，实际 ${course.units.length}`);
  for (const unit of course.units) {
    assert.ok(unit.goal.length > 0, `${unit.id} 缺目标`);
    assert.equal(unit.steps[0]!.type === 'read' || unit.steps[0]!.type === 'do', true, `${unit.id} 应该从讲解或动手开始`);
    assert.equal(unit.steps[unit.steps.length - 1]!.type, 'reflect', `${unit.id} 必须以"记住一句"收尾`);
    // 每课至少有一次"动手"
    assert.ok(unit.steps.some(step => step.type === 'do'), `${unit.id} 没有动手步骤`);
  }
  // 全部步骤 + 五课的结构能被一眼读出来
  assert.equal(progressText(course, initialCourseState()), `1 / ${course.units.reduce((sum, unit) => sum + unit.steps.length, 0)}`);
});

test('T33-02 门控是真的：动作没做完，推不动下一步', () => {
  const readStep = currentStep(course, initialCourseState())!;
  assert.equal(readStep.step.type, 'read');
  const start = initialCourseState();
  // read 步骤：点一下就走
  const afterClick = advanceCourse(course, start, { kind: 'click' });
  assert.notEqual(afterClick.stepIndex, start.stepIndex, '讲解步骤点一下应当前进');

  // 找到第一个 generate 步骤
  let state: CourseState = { unitIndex: 0, stepIndex: 0, done: [] };
  for (let guard = 0; guard < 40; guard += 1) {
    const current = currentStep(course, state);
    if (current === null || current.step.action === 'generate') break;
    state = advanceCourse(course, state, current.step.type === 'do' ? { kind: 'play' } : { kind: 'click' });
  }
  const generateStep = currentStep(course, state)!;
  assert.equal(generateStep.step.action, 'generate');
  // 生成失败/没生成/别的动作：都不能前进
  assert.equal(advanceCourse(course, state, { kind: 'click' }).stepIndex, state.stepIndex, '不生成就不能前进');
  if (generateStep.step.expectFailure !== true) {
    assert.equal(advanceCourse(course, state, { kind: 'generate', ok: false }).stepIndex, state.stepIndex, '生成失败不能前进');
    assert.notEqual(advanceCourse(course, state, { kind: 'generate', ok: true }).stepIndex, state.stepIndex, '生成成功才能前进');
  } else {
    // 教反例的那一步：必须真的失败才放行
    assert.equal(advanceCourse(course, state, { kind: 'generate', ok: true }).stepIndex, state.stepIndex, '预期失败的那步，成功反而不能前进');
    assert.notEqual(advanceCourse(course, state, { kind: 'generate', ok: false }).stepIndex, state.stepIndex);
  }
});

test('T33-03 审核步骤必须真的答了题（不是点一下就过）', () => {
  // 找到 audit 步骤
  let state: CourseState = { unitIndex: 0, stepIndex: 0, done: [] };
  let found = null as null | CourseState;
  for (let guard = 0; guard < 40; guard += 1) {
    const current = currentStep(course, state);
    if (current === null) break;
    if (current.step.action === 'audit') { found = state; break; }
    const next = advanceCourse(course, state,
      current.step.action === 'generate' ? { kind: 'generate', ok: current.step.expectFailure !== true }
        : current.step.type === 'do' ? { kind: 'play' } : { kind: 'click' });
    if (next === state) break;
    state = next;
  }
  assert.ok(found !== null, '课程里必须有一处"审核挑战"');
  assert.equal(stepSatisfied(currentStep(course, found!)!.step, { kind: 'audit' }), false, '没答题不能过');
  assert.equal(stepSatisfied(currentStep(course, found!)!.step, { kind: 'audit' }, { auditAnswered: true }), true, '答了才能过');
});

test('T33-04 课程里的句子都能真的落地（或真的落不了地）', () => {
  for (const item of courseSentences(course)) {
    const brief = parseBrief(item.text);
    const decision = select(catalogue, brief);
    if (item.expectFailure) {
      assert.notEqual(decision.action, 'proceed',
        `${item.stepId} 标了 expectFailure，但「${item.text}」居然能生成 —— 这一课就不成立了`);
    } else {
      assert.equal(decision.action, 'proceed', `${item.stepId}「${item.text}」→ ${decision.reasonCode ?? decision.action}`);
      assert.doesNotThrow(() => materialize(catalogue, brief, decision), `${item.stepId} 必须可物化`);
    }
  }
});

test('T33-05 走完全部步骤：课程能判定完成，且有一课以"单元三句话"收尾', () => {
  let state = initialCourseState();
  let guard = 0;
  while (guard < 200) {
    guard += 1;
    const current = currentStep(course, state);
    if (current === null) break;
    const event = current.step.action === 'generate'
      ? { kind: 'generate' as const, ok: current.step.expectFailure !== true }
      : current.step.action === 'remix' ? { kind: 'remix' as const, ok: true }
        : current.step.action === 'audit' ? { kind: 'audit' as const }
          : current.step.action === 'play' ? { kind: 'play' as const }
            : { kind: 'click' as const };
    const next = advanceCourse(course, state, event, { auditAnswered: true });
    if (next === state) { assert.fail(`第 ${guard} 步推不动：${current.step.id}`); }
    state = next;
  }
  assert.equal(isCourseComplete(course, state), true, '按正确动作推完全程应当判定完成');
  assert.equal(state.done.length, course.units.reduce((sum, unit) => sum + unit.steps.length, 0));
  // 单元收尾：每个单元的最后一课都要有一个"这一课/这个单元记住一句"的 reflect
  for (const unit of course.units) {
    assert.equal(unit.steps[unit.steps.length - 1]!.type, 'reflect', `${unit.id} 必须以 reflect 收尾`);
  }
  // 单元一的三句话（说具体 / 会瞎说 / 喂什么数据）必须真的在某一处出现
  const unit1Reflect = course.units[4]!.steps[course.units[4]!.steps.length - 1]!.body ?? '';
  assert.match(unit1Reflect, /说具体/);
  assert.match(unit1Reflect, /会瞎说/);
  assert.match(unit1Reflect, /喂什么数据/);
  // 课程已经扩到两个单元：至少 8 课
  assert.ok(course.units.length >= 8, `课程单元过少：${course.units.length}`);
  assert.ok(new Set(course.units.map(unit => unit.group ?? '')).size >= 2, '课程应当分成多个单元');
});

test('T33-06 外壳是"课程优先"：默认停在课程页，且带标签切换与本地进度', () => {
  const html = readFileSync('out/index.html', 'utf8');
  assert.equal(html.includes('id="tab-course"'), true, '缺少课程页');
  assert.equal(html.includes('id="tab-free"'), true, '缺少自由创作页');
  // 默认：课程页可见、自由创作隐藏
  assert.match(html, /<section id="tab-course">/);
  assert.match(html, /<section id="tab-free" hidden>/);
  // 进度与答题状态必须落到本地，刷新后能接着学
  assert.equal(html.includes("nodon.course.v1"), true, '课程进度要存本地');
  // 每课的标题都要出现在页面里（数据结构内联，孩子看得到全部课程）
  for (const unit of course.units) assert.equal(html.includes(unit.title), true, `外壳缺少 ${unit.id} 的标题`);
  assert.equal(/https?:\/\//.test(html), false, '外壳仍然零外链');
});
