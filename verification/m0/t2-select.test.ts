import assert from 'node:assert/strict';
import test from 'node:test';
import type { Catalogue } from '../../src/m0/catalogue.js';
import { canonicalSHA256 } from '../../src/domain/index.js';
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
  assert.equal(spec, 38, 'RM-CASE-17 随第二个玩法族上线改为派生用例');
  assert.equal(catalogue.cases.length - spec, 15);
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
  // 两个计时 base 必须被过滤；生存配方因玩法族不同也一并过滤
  const filtered = [...(decision02.hardFiltered ?? [])];
  for (const id of ['RCP-TIMED', 'RCP-TIMED-RISK']) assert.equal(filtered.includes(id), true, `未过滤 ${id}`);
  for (const id of ['RCP-EXPLORE', 'RCP-RISK', 'RCP-DODGE-COLLECT']) assert.equal(filtered.includes(id), false, `误过滤 ${id}`);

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

test('T2-03 生存胜利：路由到 survive 玩法族，不得偷换成限时收集', () => {
  const item = catalogue.cases.find(entry => entry.caseId === 'RM-CASE-17');
  assert.ok(item);
  const decision = decideCase(catalogue, item);
  assert.equal(decision.action, 'proceed');
  assert.equal(decision.recipeId, 'RCP-SURVIVE');
  assert.equal(decision.recipeId.startsWith('RCP-TIMED'), false, '不得偷换成限时收集');
  // 明确说"生存"时，不允许落到收集配方
  const surviveOnly = decideCase(catalogue, { ...item, input: { type: 'text', text: '生存模式，坚持20秒' } } as never);
  assert.equal(surviveOnly.recipeId, 'RCP-SURVIVE');
});

test('T2-04 平局按公开规则解，不随机、不看模型 confidence', () => {
  const item = catalogue.cases.find(entry => entry.caseId === 'RM-CASE-10');
  assert.ok(item);
  const decision = decideCase(catalogue, item);
  assert.equal(decision.recipeId, 'RCP-RISK');
  assert.equal(decision.softScores?.['RCP-RISK'], 0);
  assert.ok((decision.softScores?.['RCP-DODGE-COLLECT'] ?? -1) === 0, '平局时两者软分都为 0');
  // 同一输入重复调用必须完全一致（计划要求 canonicalSHA256，不是 JSON 字符串比较）
  assert.equal(canonicalSHA256(decideCase(catalogue, item) as never), canonicalSHA256(decision as never));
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

test('T2-09 verifier R1 发现的 4 类语义反转已修（回归锁）', () => {
  // 1) 否定 + 数量：不得反转成“要 N 个守卫”，也不得派生 MOD-COUNTS；
  //    语义含混时按“不确定就澄清、绝不反转”处理
  for (const text of ['不要2个守卫，不限时', '别要2个守卫，不限时', '不要加2个守卫，不限时', '不需要有2个守卫']) {
    const brief = parseBrief(text);
    assert.equal(brief.counts.guard, undefined, text);
    assert.equal(brief.exactGuard, 0, text);
    assert.ok(brief.ambiguities.includes('negated_guard_count'), text);
    const decision = select(catalogue, brief);
    assert.equal(decision.action, 'clarify', text);
    assert.equal(decision.reasonCode, 'ambiguous_input', text);
    assert.equal(decision.recipeId, undefined, text);
  }

  // 2) 追兵/追的否定同样要归零
  for (const text of ['不要追兵，轻松收集', '没有追兵，30秒收集', '不要追着我了']) {
    const brief = parseBrief(text);
    assert.equal(brief.requiresGuard, false, text);
    assert.equal(brief.exactGuard ?? 0, 0, text);
  }
  assert.equal(select(catalogue, parseBrief('不要追兵，轻松收集')).recipeId, 'RCP-EXPLORE');

  // 3) 「每个N分」不得无条件当特别奖励分值；类别被否定时不得误判
  const perUnitNormal = parseBrief('2个普通奖励，每个1分');
  assert.equal(perUnitNormal.normalValue, 1);
  assert.equal(perUnitNormal.highValue, undefined);
  assert.equal(perUnitNormal.invalid, undefined);
  assert.equal(parseBrief('要特别奖励，每个5分').highValue, 5);
  // 被否定的类别不能被当成必选类别，也不能阻止「普通奖励每个N分」正确归到 normalValue
  const negatedHigh = parseBrief('不要特别奖励，普通奖励每个3分');
  assert.equal(negatedHigh.requiredActiveKinds.includes('high'), false, '被否定的特别奖励不得派生成必选');
  assert.equal(negatedHigh.normalValue, 3);
  assert.equal(negatedHigh.highValue, undefined);
  const negatedHighDecision = select(catalogue, negatedHigh);
  assert.equal(negatedHighDecision.action, 'proceed');
  assert.equal(negatedHighDecision.recipeId, 'RCP-EXPLORE');
  assert.deepEqual(sorted(negatedHighDecision.modifiers), 'MOD-COUNTS,MOD-REWARDS');
  // 类别完全缺失时才澄清
  const noCategory = parseBrief('每个4分');
  assert.ok(noCategory.ambiguities.includes('per_unit_category'));
  assert.equal(select(catalogue, noCategory).reasonCode, 'ambiguous_input');

  // 4) 「不要计时 + 限时N秒」「不能失败 + 限时」必须合并澄清，而不是产出自相矛盾的决策
  for (const text of ['两个守卫，不要计时，但是限时45秒', '不能失败，限时45秒', '两个守卫，不能被抓住，限时45秒']) {
    const decision = select(catalogue, parseBrief(text));
    assert.equal(decision.action, 'clarify', text);
    assert.equal(decision.reasonCode, 'contradiction', text);
  }
  // 双重否定按语义走，不当作冲突
  assert.equal(select(catalogue, parseBrief('不能不限时，限时30秒')).recipeId, 'RCP-TIMED');
});

test('T2-10 未被 53 条覆盖的同义/换语序请求仍给出合理决策', () => {
  const cases: readonly [string, string][] = [
    ['时间不限制，想冒险', 'RCP-RISK'],
    ['没有追兵，30秒收集', 'RCP-TIMED'],
    ['做两个守卫的冒险，但是不要有难度', 'RCP-RISK'],
    ['想要高分但别限时', 'RCP-RISK'],
  ];
  for (const [text, expected] of cases) {
    const decision = select(catalogue, parseBrief(text));
    assert.equal(decision.action, 'proceed', text);
    assert.equal(decision.recipeId, expected, text);
  }
  // 「不要有难度」必须触发温和守卫补丁，而不是静默丢弃
  const gentle = select(catalogue, parseBrief('做两个守卫的冒险，但是不要有难度'));
  assert.deepEqual(sorted(gentle.modifiers), 'MOD-COUNTS,MOD-RELAXED-GUARDS');
});
