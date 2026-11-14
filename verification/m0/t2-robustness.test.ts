/**
 * T2 契约边界：把「解析器必须怎样」变成可执行的冻结清单。
 *
 * M0 的确定性解析器只承诺三件事：
 *  A. 53 条设计预期逐条命中（t2-select.test.ts）；
 *  B. 已声明的否定/并列/单位语法不被**静默反转**（本文件的 MUST_NOT_INVERT）；
 *  C. 明确可执行的请求不被推去澄清（MUST_PROCEED），真正含混的请求必须澄清（MUST_CLARIFY）。
 *
 * 边界之外的自由口语由 M1 的模型 phase 承担解释（P03 §8），本解析器届时降级为兜底。
 * 任何想扩大 M0 承诺的改动，必须同时更新本文件的三张清单。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const sorted = (values: readonly string[] | undefined): string => [...(values ?? [])].sort().join(',');

/** C-1：明确、受支持、无歧义 ⇒ 必须直接出结果，不许推给用户澄清。 */
const MUST_PROCEED: readonly (readonly [string, string, string])[] = [
  ['一个守卫、不限时、目标10分', 'RCP-RISK', 'MOD-COUNTS,MOD-GOAL'],
  ['三个特别奖励每个4分', 'RCP-RISK', 'MOD-COUNTS,MOD-REWARDS'],
  ['特别奖励每个4分', 'RCP-RISK', 'MOD-REWARDS'],
  ['两个普通奖励每个1分', 'RCP-EXPLORE', 'MOD-COUNTS,MOD-REWARDS'],
  ['不要特别奖励，普通奖励3分', 'RCP-EXPLORE', 'MOD-COUNTS,MOD-REWARDS'],
  ['三个特别奖励，每个4分', 'RCP-RISK', 'MOD-COUNTS,MOD-REWARDS'],
  ['想冒险，把 n1 放到 (700,270)', 'RCP-RISK', 'MOD-LAYOUT'],
  ['轻松一点、不要守卫、30秒', 'RCP-TIMED', 'MOD-TIMER-LIMIT'],
  ['不是不限时，限时30秒', 'RCP-TIMED', 'MOD-TIMER-LIMIT'],
  ['限时1分钟', 'RCP-TIMED', 'MOD-TIMER-LIMIT'],
  ['限时1.5分钟', 'RCP-TIMED', 'MOD-TIMER-LIMIT'],
  ['不需要限时', 'RCP-EXPLORE', ''],
  ['不想要限时', 'RCP-EXPLORE', ''],
  ['不用计时', 'RCP-EXPLORE', ''],
  ['不需要限时30秒', 'RCP-EXPLORE', ''],
  ['不要限时1分钟', 'RCP-EXPLORE', ''],
  ['别限时30秒', 'RCP-EXPLORE', ''],
  ['不要倒计时', 'RCP-EXPLORE', ''],
  ['不要特别奖励，想冒险', 'RCP-RISK', 'MOD-COUNTS'],
  ['两个守卫，不要特别奖励', 'RCP-DODGE-COLLECT', 'MOD-COUNTS'],
  ['两个守卫，不要普通奖励', 'RCP-DODGE-COLLECT', 'MOD-COUNTS'],
  ['别太乱、守卫要警觉，不限时', 'RCP-RISK', ''],
  ['无敌的守卫追我，不限时', 'RCP-RISK', ''],
  ['帮我优化一下，两个守卫，速度80', 'RCP-DODGE-COLLECT', 'MOD-COUNTS,MOD-GUARD-TUNING'],
  ['不要2个守卫，要1个，不限时', 'RCP-RISK', 'MOD-COUNTS'],
  ['交换n1与n2的位置，再交换n3与n4的位置', 'RCP-EXPLORE', 'MOD-LAYOUT'],
];

/** C-2：真的含混/冲突 ⇒ 必须澄清或拒绝，不许猜一个方向。 */
const MUST_CLARIFY: readonly (readonly [string, string])[] = [
  ['不要2个守卫，不限时', 'ambiguous_input'],
  ['别要2个守卫，不限时', 'ambiguous_input'],
  ['2个守卫不要了，不限时', 'ambiguous_input'],
  ['不要3个特别奖励', 'ambiguous_input'],
  ['不要20个普通奖励', 'ambiguous_input'],
  ['每个4分', 'ambiguous_input'],
  ['不要有追兵，2个守卫，目标20分', 'contradiction'],
  ['两个守卫，不要计时，但是限时45秒', 'contradiction'],
  ['不能失败，限时45秒', 'contradiction'],
  ['想要刺激，但不能失败', 'contradiction'],
  ['不要太难，也别太简单', 'degree_only'],
  ['完善计分规则', 'low_information'],
];

/** C-3：绝不静默反转——否定不得变成肯定。 */
const MUST_NOT_INVERT: readonly (readonly [string, string])[] = [
  ['不要2个守卫，不限时', 'guard'],
  ['不需要2个守卫，不限时', 'guard'],
  ['不想要2个守卫，不限时', 'guard'],
  ['不要追兵，轻松收集', 'guard'],
  ['不需要追兵，30秒收集', 'guard'],
  ['没有追兵，30秒收集', 'guard'],
];

test('T2-11 C-1 明确请求不得被推去澄清', () => {
  for (const [text, recipeId, modifiers] of MUST_PROCEED) {
    const decision = select(catalogue, parseBrief(text));
    assert.equal(decision.action, 'proceed', `${text} → ${decision.action}/${String(decision.reasonCode)}`);
    assert.equal(decision.recipeId, recipeId, text);
    assert.equal(sorted(decision.modifiers), modifiers, text);
  }
});

test('T2-12 C-2 含混/冲突必须澄清，且原因码可判定', () => {
  for (const [text, reasonCode] of MUST_CLARIFY) {
    const decision = select(catalogue, parseBrief(text));
    assert.equal(decision.action, 'clarify', `${text} → ${decision.action}/${String(decision.recipeId)}`);
    assert.equal(decision.reasonCode, reasonCode, text);
    assert.equal(decision.recipeId, undefined, `${text} 不得落到配方`);
  }
});

test('T2-13 C-3 否定语法不得被反转成肯定', () => {
  for (const [text, dimension] of MUST_NOT_INVERT) {
    const brief = parseBrief(text);
    if (dimension === 'guard') {
      assert.equal(brief.requiresGuard, false, `${text} 不得要求守卫`);
      assert.equal(brief.counts.guard, undefined, `${text} 不得派生出守卫数量`);
      assert.equal(brief.exactGuard ?? 0, 0, text);
      const decision = select(catalogue, brief);
      if (decision.action === 'proceed') {
        const recipe = catalogue.recipes.find(item => item.recipeId === decision.recipeId);
        assert.equal(recipe?.defaults.counts.guard ?? 0, brief.counts.guard ?? 0, `${text} 不得建出多余守卫`);
      }
    }
  }
});

test('T2-14 偏好未被满足时必须显式记录，不得静默丢弃', () => {
  const overridden = select(catalogue, parseBrief('轻松一点，速度100，发现180'));
  assert.equal(overridden.recipeId, 'RCP-DODGE-COLLECT');
  assert.deepEqual(overridden.modifiers, ['MOD-GUARD-TUNING']);
  assert.deepEqual(overridden.unsatisfied, ['relaxed_overridden_by_explicit_tuning']);
  const noGuard = select(catalogue, parseBrief('轻松一点，不要守卫'));
  assert.equal(noGuard.recipeId, 'RCP-EXPLORE');
  assert.deepEqual(noGuard.unsatisfied, ['relaxed_without_guard']);
});

test('T2-15 两个 modifier 的实际写路径不得重叠（T3 不能撞 E_MODIFIER_WRITE_CONFLICT）', () => {
  // 单维 tuning：RELAXED 只能写另一个字段
  const single = select(catalogue, parseBrief('轻松一点，速度100'));
  assert.deepEqual(sorted(single.modifiers), 'MOD-GUARD-TUNING,MOD-RELAXED-GUARDS');
  const writeSet = single.writeSet ?? {};
  assert.deepEqual(writeSet['MOD-GUARD-TUNING'], ['rules.guards.speed']);
  assert.deepEqual(writeSet['MOD-RELAXED-GUARDS'], ['rules.guards.detectRadius']);
  const paths: string[] = [];
  for (const list of Object.values(writeSet)) for (const path of list) {
    assert.equal(paths.includes(path), false, `写路径重复：${path}`);
    paths.push(path);
  }
  // 双维都显式给出 ⇒ 不 emit RELAXED，并记录未满足
  const both = select(catalogue, parseBrief('轻松一点，速度100，发现180'));
  assert.deepEqual(sorted(both.modifiers), 'MOD-GUARD-TUNING');
  assert.deepEqual(both.unsatisfied, ['relaxed_overridden_by_explicit_tuning']);
});

test('T2-16 additive 指标：小数分钟按秒换算且仍受步长约束', () => {
  const half = parseBrief('限时1.5分钟');
  assert.equal(half.timerLimit, 90);
  assert.equal(select(catalogue, half).recipeId, 'RCP-TIMED');
  // 1.4 分钟 = 84 秒，不满足 5 秒步长 ⇒ 拒绝而不是静默取整
  const offGrid = select(catalogue, parseBrief('限时1.4分钟'));
  assert.equal(offGrid.action, 'invalid');
  assert.equal(offGrid.reasonCode, 'timer_step');
});

test('T2-17 计时维度的否定与丢弃时长（verifier R6 N-1/N-2）', () => {
  for (const text of ['不需要限时', '不想要限时', '不用计时', '不需要计时', '不要倒计时', '别给我限时']) {
    const brief = parseBrief(text);
    assert.equal(brief.timerEnabled, false, text);
    assert.equal(brief.timerLimit, undefined, `${text} 不得留下被丢弃的时长`);
    assert.equal(select(catalogue, brief).recipeId, 'RCP-EXPLORE', text);
  }
  // 双重否定是「要限时」，不是冲突
  const doubleNegated = parseBrief('不是不限时，限时30秒');
  assert.equal(doubleNegated.timerEnabled, true);
  assert.equal(doubleNegated.timerLimit, 30);
  assert.equal(select(catalogue, doubleNegated).recipeId, 'RCP-TIMED');
});

test('T2-18 奖励类别被否定时必须显式清零，不得沿用配方默认（verifier R6 N-3）', () => {
  const high = parseBrief('不要特别奖励，想冒险');
  assert.deepEqual([...high.forbiddenKinds], ['high']);
  const decision = select(catalogue, high);
  assert.equal(decision.recipeId, 'RCP-RISK');
  assert.equal((decision.modifiers ?? []).includes('MOD-COUNTS'), true, '禁止某类奖励时必须写 counts');
  const normal = parseBrief('两个守卫，不要普通奖励');
  assert.deepEqual([...normal.forbiddenKinds], ['normal']);
  assert.equal((select(catalogue, normal).modifiers ?? []).includes('MOD-COUNTS'), true);
});

test('T2-19 引用不存在的实体槽位必须拒绝，不得静默产出布局写', () => {
  for (const text of ['把 n13 放到 (700,270)', '把 h4 放到 (700,270)', '把 g3 放到 (700,270)']) {
    const decision = select(catalogue, parseBrief(text));
    assert.equal(decision.action, 'invalid', text);
    assert.equal(decision.reasonCode, 'entity_not_found', text);
  }
  assert.equal(select(catalogue, parseBrief('把 n12 放到 (700,270)')).action, 'proceed');
  assert.equal(select(catalogue, parseBrief('把 n9 放到 (700,270)')).action, 'proceed');
});
