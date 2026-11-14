import assert from 'node:assert/strict';
import test from 'node:test';
import type { Catalogue } from '../../src/m0/catalogue.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief, parseChoice } from '../../src/m0/brief.js';
import { decideCase, scoreCeiling, select } from '../../src/m0/select.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const sorted = (values: readonly string[] | undefined): string => [...(values ?? [])].sort().join(',');
const expectModifiers = (item: { expect: { modifiers?: readonly { modifierId: string }[] } }): string =>
  sorted((item.expect.modifiers ?? []).map(modifier => modifier.modifierId));

function compare(item: Catalogue['cases'][number]): string[] {
  const decision = decideCase(catalogue, item);
  const problems: string[] = [];
  if (decision.action !== item.expect.action) problems.push(`action ${decision.action} != ${item.expect.action}`);
  if (item.expect.action === 'proceed') {
    if (decision.recipeId !== item.expect.recipeId) problems.push(`recipe ${String(decision.recipeId)} != ${String(item.expect.recipeId)}`);
    if (sorted(decision.modifiers) !== expectModifiers(item)) problems.push(`modifiers [${sorted(decision.modifiers)}] != [${expectModifiers(item)}]`);
    if (item.expect.presentation && JSON.stringify(decision.presentation) !== JSON.stringify(item.expect.presentation)) problems.push('presentation mismatch');
  } else if (item.expect.reasonCode !== undefined && decision.reasonCode !== item.expect.reasonCode) {
    problems.push(`reason ${String(decision.reasonCode)} != ${item.expect.reasonCode}`);
  }
  return problems;
}

test('T2-01 53 条设计预期逐条匹配（spec 与 derived 两组都必须 100%）', () => {
  const failures: string[] = [];
  for (const item of catalogue.cases) {
    const problems = compare(item);
    if (problems.length) failures.push(`${item.caseId}: ${problems.join(' | ')}`);
  }
  assert.deepEqual(failures, [], `未通过用例:\n${failures.join('\n')}`);
  const spec = catalogue.cases.filter(item => item.spec).length;
  assert.equal(spec, 39);
  assert.equal(catalogue.cases.length - spec, 14);
});

test('T2-02 P03 §4 三条手算算例的软分必须与表格一致', () => {
  // 算例 1：adventure + high_rewards + timer false → RISK 8+5=13 > DODGE 3+1=4 > EXPLORE 0
  const case02 = catalogue.cases.find(item => item.caseId === 'RM-CASE-02');
  assert.ok(case02);
  const decision02 = decideCase(catalogue, case02);
  assert.equal(decision02.recipeId, 'RCP-RISK');
  assert.equal(decision02.softScores?.['RCP-RISK'], 13);
  assert.equal(decision02.softScores?.['RCP-DODGE-COLLECT'], 4);
  assert.equal(decision02.softScores?.['RCP-EXPLORE'], 0);
  assert.deepEqual([...(decision02.hardFiltered ?? [])].sort(), ['RCP-TIMED', 'RCP-TIMED-RISK'], '计时 base 必须被硬过滤');

  // 算例 2：无守卫 30 秒 → 签名唯一满足 TIMED
  const case03 = catalogue.cases.find(item => item.caseId === 'RM-CASE-03');
  assert.ok(case03);
  assert.equal(decideCase(catalogue, case03).recipeId, 'RCP-TIMED');

  // 算例 3：冒险但别太难 ROM 不得给 EXPLORE 再加一份 relaxed 8
  const case51 = catalogue.cases.find(item => item.caseId === 'RM-CASE-51');
  assert.ok(case51);
  const decision51 = decideCase(catalogue, case51);
  assert.equal(decision51.recipeId, 'RCP-RISK');
  assert.deepEqual(sorted(decision51.modifiers), 'MOD-RELAXED-GUARDS');
  assert.equal(decision51.softScores?.['RCP-EXPLORE'], 0, 'gentle_pressure 不是 soft tag');
  assert.equal(decision51.softScores?.['RCP-RISK'], 8);
});

test('T2-03 反例：只躲避坚持 30 秒就赢必须 unsupported，不得偷换成 TIMED', () => {
  const item = catalogue.cases.find(entry => entry.caseId === 'RM-CASE-17');
  assert.ok(item);
  const decision = decideCase(catalogue, item);
  assert.equal(decision.action, 'unsupported');
  assert.equal(decision.reasonCode, 'survival_win');
  assert.equal(decision.recipeId, undefined, '不得落到任何配方');
});

test('T2-04 平局按公开规则解，不随机、不看模型 confidence', () => {
  const item = catalogue.cases.find(entry => entry.caseId === 'RM-CASE-10');
  assert.ok(item);
  const decision = decideCase(catalogue, item);
  assert.equal(decision.recipeId, 'RCP-RISK');
  assert.equal(decision.softScores?.['RCP-RISK'], 0);
  assert.ok((decision.softScores?.['RCP-DODGE-COLLECT'] ?? -1) === 0, '平局时两者软分都为 0');
  // 同一输入重复调用必须完全一致
  assert.equal(JSON.stringify(decideCase(catalogue, item)), JSON.stringify(decision));
});

test('T2-05 结论不依赖目录数组顺序（打乱 recipes/layouts 后 53 条仍全过）', () => {
  const shuffled: Catalogue = {
    ...catalogue,
    recipes: [...catalogue.recipes].reverse(),
    layouts: [...catalogue.layouts].reverse(),
  };
  const failures: string[] = [];
  for (const item of catalogue.cases) {
    const expected = decideCase(catalogue, item);
    const actual = decideCase(shuffled, item);
    if (JSON.stringify(actual) !== JSON.stringify(expected)) failures.push(`${item.caseId}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`);
  }
  assert.deepEqual(failures, []);
});

test('T2-06 目标不可达的两种澄清必须区分（unreachable / locked_unreachable）', () => {
  assert.equal(scoreCeiling(catalogue, parseBrief('做游戏')), 63, '全未锁上界 = 12×3 + 3×9');
  const free = select(catalogue, parseBrief('做游戏，目标99分'));
  assert.equal(free.action, 'clarify');
  assert.equal(free.reasonCode, 'unreachable');
  const lockedHigh = select(catalogue, parseBrief('特别奖励固定2分，目标19分'));
  assert.equal(lockedHigh.reasonCode, 'locked_unreachable');
  assert.equal(scoreCeiling(catalogue, parseBrief('特别奖励固定2分')), 18);
});

test('T2-07 极性：否定/可选/描述性 patrol 分别落到禁止、可选、描述，且都不得声称巡逻', () => {
  const forbidden = parseBrief('不要巡逻，只要看见我追');
  assert.deepEqual([...forbidden.mechanisms.forbidden], ['patrol']);
  assert.equal(forbidden.unsupported, undefined);
  const optional = parseBrief('巡逻更好，没有也行');
  assert.deepEqual([...optional.mechanisms.optional], ['patrol']);
  assert.equal(optional.unsupported, undefined);
  const descriptive = parseBrief('守卫来回巡逻，我要绕过去');
  assert.deepEqual([...descriptive.mechanisms.descriptive], ['patrol']);
  assert.equal(descriptive.unsupported, undefined);
  const requested = parseBrief('守卫要巡逻');
  assert.equal(requested.unsupported, 'patrol');
});

test('T2-08 组合输入与同义文字走同一条链', () => {
  const viaChoice = select(catalogue, parseChoice({ mechanic: '躲避', mood: '轻松', timer: '不限时' }));
  const viaText = select(catalogue, parseBrief('两个守卫，轻松一点，不限时'));
  assert.equal(viaChoice.recipeId, 'RCP-DODGE-COLLECT');
  assert.equal(viaText.recipeId, 'RCP-DODGE-COLLECT');
  assert.deepEqual(sorted(viaChoice.modifiers), 'MOD-RELAXED-GUARDS');
});
