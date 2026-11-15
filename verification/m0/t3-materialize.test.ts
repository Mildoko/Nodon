import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalSHA256, validateDocument, validatePlayability, type Document, type Entity } from '../../src/domain/index.js';
import { collectRules } from './rules-helper.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief, parseChoice } from '../../src/m0/brief.js';
import { decideCase, select } from '../../src/m0/select.js';
import { MaterializeError, assertNoWriteConflict, materialize, requiredDistance } from '../../src/m0/materialize.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const materializeText = (text: string, options = {}) => {
  const brief = parseBrief(text);
  return materialize(catalogue, brief, select(catalogue, brief), options);
};
const coordsOf = (document: Document): Record<string, [string, number, number]> =>
  Object.fromEntries([...document.project.scene.entities]
    .sort((left, right) => (left.id < right.id ? -1 : 1))
    .map(entity => [entity.id, [entity.kind, entity.x, entity.y] as [string, number, number]]));

test('T3-01 K-G01 复现（P03 §2 精确坐标与规则）', () => {
  const { document, record } = materializeText('想冒险拿高分，不要限时');
  assert.equal(record.recipeId, 'RCP-RISK');
  assert.deepEqual(coordsOf(document), {
    p: ['player', 80, 270],
    g1: ['guard', 700, 270],
    h1: ['high', 660, 220],
    h2: ['high', 750, 320],
    n1: ['normal', 150, 100],
    n2: ['normal', 280, 100],
    n3: ['normal', 410, 100],
    n4: ['normal', 540, 100],
    n5: ['normal', 150, 440],
    n6: ['normal', 280, 440],
    n7: ['normal', 410, 440],
    n8: ['normal', 540, 440],
  });
  assert.equal(collectRules(document).goal.targetScore, 6);
  assert.deepEqual(collectRules(document).rewards, { normalValue: 1, highValue: 5 });
  assert.deepEqual(collectRules(document).guards, { speed: 100, detectRadius: 180 });
  assert.equal(collectRules(document).timer.enabled, false);
  assert.equal(collectRules(document).timer.limit, 45);
  assert.equal(record.goal.requested, null);
  assert.equal(record.goal.changedCounts, false);
});

test('T3-02 RM-CASE-50 布局退让：锁点不动，默认守卫退到 680,250', () => {
  const { document, record } = materializeText('想冒险，把n1放在(700,270)');
  const entity = (id: string): Entity => {
    const found = document.project.scene.entities.find(item => item.id === id);
    assert.ok(found, `missing ${id}`);
    return found;
  };
  assert.deepEqual([entity('n1').x, entity('n1').y], [700, 270], '作者锁点不得被移动');
  assert.deepEqual([entity('g1').x, entity('g1').y], [680, 250], 'g1 必须退到最近合法网格点');
  const retreat = record.layout.find(item => item.entityId === 'g1');
  assert.equal(retreat?.reason, 'grid_search');
  assert.deepEqual(retreat?.slotAnchor, [700, 270]);
  // 退让点必须是 10 网格且满足间距
  assert.equal(entity('g1').x % 10, 0);
  const minimum = requiredDistance(catalogue, 'guard', 'normal');
  assert.ok((entity('g1').x - 700) ** 2 + (entity('g1').y - 270) ** 2 >= minimum ** 2);
});

test('T3-03 goal 补足：EXPLORE goal20 → 12 普通 + 3 特别 = 21', () => {
  const { document, record } = materializeText('把目标改成20分');
  assert.equal(record.recipeId, 'RCP-EXPLORE');
  assert.equal(collectRules(document).goal.targetScore, 20);
  const counts = { player: 0, guard: 0, normal: 0, high: 0 } as Record<string, number>;
  for (const entity of document.project.scene.entities) counts[entity.kind] = (counts[entity.kind] ?? 0) + 1;
  assert.equal(counts.normal, 12);
  assert.equal(counts.high, 3);
  assert.equal(record.goal.totalScore, 21);
  assert.equal(record.goal.changedCounts, true);
  assert.equal(validatePlayability(document).playable, true);
});

test('T3-04 目标未指定时取 min(base, 总分) 且不低于 1', () => {
  const { document } = materializeText('做个收集游戏');
  assert.equal(collectRules(document).goal.targetScore, 4);
  const timed = materializeText('无守卫30秒收集').document;
  assert.equal(collectRules(timed).goal.targetScore, 6);
  assert.equal(collectRules(timed).timer.limit, 30);
});

test('T3-05 被否定的奖励类别必须清零，且 high>normal 仍然成立', () => {
  const { document, record } = materializeText('不要特别奖励，普通奖励3分');
  const highs = document.project.scene.entities.filter(entity => entity.kind === 'high').length;
  assert.equal(highs, 0);
  assert.deepEqual(record.forbiddenKinds, ['high']);
  assert.equal(collectRules(document).rewards.normalValue, 3);
  assert.ok(collectRules(document).rewards.highValue > 3, 'inactive highValue 仍须 > normalValue');
  assert.equal(validatePlayability(document).playable, true);
});

test('T3-06 全部 proceed 用例都必须材料化成功且可玩', () => {
  const failures: string[] = [];
  let count = 0;
  for (const item of catalogue.cases) {
    const decision = decideCase(catalogue, item);
    if (decision.action !== 'proceed') continue;
    count++;
    try {
      const brief = item.input.type === 'text' ? parseBrief(item.input.text) : parseChoice(item.input.choice);
      const { document, record } = materialize(catalogue, brief, decision);
      if (!validateDocument(document).valid) failures.push(`${item.caseId}: document invalid`);
      if (!validatePlayability(document).playable) failures.push(`${item.caseId}: not playable`);
      if (record.recipeId !== decision.recipeId) failures.push(`${item.caseId}: recipe drift`);
      if (document.project.semanticHash !== record.semanticHash) failures.push(`${item.caseId}: hash drift`);
      if (document.runtimeVersion === 'collect-chase@1') {
        if (document.project.rules.goal.targetScore > record.goal.totalScore) failures.push(`${item.caseId}: goal > total`);
      } else if (!['parkour@1', 'defense@1', 'sokoban@1', 'breakout@1', 'maze@1'].includes(document.runtimeVersion)
        && (document.project.rules as { survive: { seconds: number } }).survive.seconds < 10) {
        failures.push(`${item.caseId}: survive seconds`);
      }
    } catch (error) {
      failures.push(`${item.caseId}: ${(error as Error).message}`);
    }
  }
  // 53 条里的 proceed 数会随"新玩法族上线"增加：
  // RM-CASE-17 随 survive 上线（+1）→ 32；RM-CASE-16（"像迷宫一样"）随 maze@1 上线（+1）→ 33
  assert.equal(count, 33, `proceed 用例数应为 33，实际 ${count}`);
  assert.deepEqual(failures, []);
});

test('T3-07 同输入两次材料化必须字节级一致（semanticHash 由 Node 重算）', () => {
  const first = materializeText('想冒险，但别太难，不要限时');
  const second = materializeText('想冒险，但别太难，不要限时');
  assert.equal(canonicalSHA256(first.document as never), canonicalSHA256(second.document as never));
  assert.match(first.document.project.semanticHash, /^sha256:[0-9a-f]{64}$/);
  assert.notEqual(first.document.project.semanticHash, `sha256:${'0'.repeat(64)}`);
  // 修改 revision / projectId 不影响 semanticHash（不入摘要）
  const other = materializeText('想冒险，但别太难，不要限时', { projectId: 'another', revision: 7 });
  assert.equal(other.document.project.semanticHash, first.document.project.semanticHash);
  assert.equal(other.document.project.revision, 7);
});

test('T3-08 写集冲突必须拒绝，不得后写覆盖', () => {
  assert.throws(() => assertNoWriteConflict({
    'MOD-A': ['rules.guards.speed'],
    'MOD-B': ['rules.guards.speed'],
  }), (error: unknown) => error instanceof MaterializeError && error.code === 'E_MODIFIER_WRITE_CONFLICT');
  // 真实决策里不得出现冲突
  for (const item of catalogue.cases) {
    const decision = decideCase(catalogue, item);
    if (decision.action !== 'proceed') continue;
    assert.doesNotThrow(() => assertNoWriteConflict(decision.writeSet ?? {}), item.caseId);
  }
});

test('T3-09 交换位置：n1/n2 对调，其余不变', () => {
  const { document } = materializeText('交换n1与n2的位置');
  const entity = (id: string): Entity => {
    const found = document.project.scene.entities.find(item => item.id === id);
    assert.ok(found);
    return found;
  };
  assert.deepEqual([entity('n1').x, entity('n1').y], [280, 100]);
  assert.deepEqual([entity('n2').x, entity('n2').y], [150, 100]);
});

test('T3-10 越界/冲突输入由上游拦住，材料化只接受合法决策', () => {
  const brief = parseBrief('目标设为0分');
  assert.throws(() => materialize(catalogue, brief, { action: 'invalid', reasonCode: 'goal_range' }),
    (error: unknown) => error instanceof MaterializeError && error.code === 'E_NOT_PROCEED');
  // 硬塞一个自相矛盾的 Brief（锁点重叠）必须被拒
  const overlapping = {
    ...parseBrief('想冒险'),
    positions: [{ id: 'n1', x: 700, y: 270 }, { id: 'n2', x: 700, y: 270 }],
  };
  assert.throws(() => materialize(catalogue, overlapping, select(catalogue, overlapping)),
    (error: unknown) => error instanceof MaterializeError && error.code === 'E_LOCKED_POSITION_CONFLICT');
});

test('T3-11 锁点与交换同时出现必须拒绝，不得移动作者锁点（verifier T3-R1 N1）', () => {
  const brief = { ...parseBrief('想冒险，把n1放在(700,270)'), swaps: [['n1', 'n2'] as const] };
  assert.throws(() => materialize(catalogue, brief, select(catalogue, brief)),
    (error: unknown) => error instanceof MaterializeError && error.code === 'E_SWAP_LOCKED');
  // 未锁的交换仍然允许
  const ok = materializeText('交换p与g1的位置');
  const entity = (id: string): Entity => {
    const found = ok.document.project.scene.entities.find(item => item.id === id);
    assert.ok(found);
    return found;
  };
  assert.deepEqual([entity('p').x, entity('p').y], [700, 270]);
  assert.deepEqual([entity('g1').x, entity('g1').y], [80, 270]);
});

test('T3-12 goal 补足必须完备：锁量 12/3 时靠分值达到 60（verifier T3-R1 N5）', () => {
  const { document, record } = materializeText('2个守卫，12个普通，3个特别，目标60分');
  assert.equal(record.goal.totalScore, 60);
  assert.equal(collectRules(document).goal.targetScore, 60);
  assert.equal(record.goal.changedValues, true);
  assert.equal(validatePlayability(document).playable, true);
});

test('T3-13 可达性上界必须扣除被禁止类别（verifier T3-R1 N4）', () => {
  const brief = parseBrief('不要特别奖励，目标60分');
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'clarify');
  assert.equal(decision.reasonCode, 'unreachable');
  // 要求某类又禁止同类 ⇒ 直接澄清
  const both = select(catalogue, parseBrief('想要特别奖励，但不要特别奖励'));
  assert.equal(both.action, 'clarify');
  assert.equal(both.reasonCode, 'contradiction');
});

test('T3-14 goal 补足不得把被禁止的类别加回来（verifier T3-R2 N1）', () => {
  const high = materializeText('不要特别奖励，目标20分');
  assert.equal(high.document.project.scene.entities.filter(entity => entity.kind === 'high').length, 0);
  assert.ok(collectRules(high.document).goal.targetScore <= high.record.goal.totalScore);
  const normal = materializeText('目标20分，不要普通奖励');
  assert.equal(normal.document.project.scene.entities.filter(entity => entity.kind === 'normal').length, 0);
  assert.ok(normal.record.goal.totalScore >= 20);
  // 全量扫：任何含 forbiddenKinds 的 proceed 用例，材料化后该类数量必须为 0
  const failures: string[] = [];
  for (const item of catalogue.cases) {
    const decision = decideCase(catalogue, item);
    if (decision.action !== 'proceed') continue;
    const brief = item.input.type === 'text' ? parseBrief(item.input.text) : parseChoice(item.input.choice);
    const { document } = materialize(catalogue, brief, decision);
    for (const kind of brief.forbiddenKinds) {
      if (kind === 'guard') continue;
      if (document.project.scene.entities.some(entity => entity.kind === kind)) failures.push(`${item.caseId}: ${kind}`);
    }
  }
  assert.deepEqual(failures, []);
});

test('T3-15 禁止全部奖励类别必须上游澄清，不得走到材料化抛错（verifier T3-R2 N2）', () => {
  const brief = parseBrief('不要普通奖励，也不要特别奖励');
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'clarify');
  // 只禁止一类时，必须选到仍含另一类奖励的配方
  const single = select(catalogue, parseBrief('不要普通奖励'));
  assert.equal(single.action, 'proceed');
  const materialized = materialize(catalogue, parseBrief('不要普通奖励'), single);
  assert.ok(materialized.document.project.scene.entities.some(entity => entity.kind === 'high'));
});

test('T3-16 决策未覆盖 brief 的显式约束时必须拒绝（verifier T3-R2 N3）', () => {
  const brief = parseBrief('特别奖励固定2分，目标19分');
  assert.throws(() => materialize(catalogue, brief, {
    action: 'proceed', recipeId: 'RCP-EXPLORE', modifiers: [], writeSet: {},
  }), (error: unknown) => error instanceof MaterializeError && error.code === 'E_DECISION_BRIEF_MISMATCH');
});

test('T3-17 引用未达槽位必须派生计数，锁点不得被静默丢弃（verifier T3-R3 N-1）', () => {
  const n9 = materializeText('想冒险，把n9放在(700,270)');
  assert.equal(n9.document.project.scene.entities.filter(entity => entity.kind === 'normal').length, 9);
  const lockedN9 = n9.document.project.scene.entities.find(entity => entity.id === 'n9');
  assert.deepEqual([lockedN9?.x, lockedN9?.y], [700, 270]);
  const h3 = materializeText('把h3放在(760,270)');
  assert.equal(h3.document.project.scene.entities.filter(entity => entity.kind === 'high').length, 3);
  assert.deepEqual([h3.document.project.scene.entities.find(e => e.id === 'h3')?.x,
    h3.document.project.scene.entities.find(e => e.id === 'h3')?.y], [760, 270]);
  // 禁止某类又要引用该类 ⇒ 上游矛盾澄清
  for (const text of ['不要普通奖励，把n1放在(500,120)', '不要普通奖励，交换n1与n2的位置']) {
    assert.equal(select(catalogue, parseBrief(text)).reasonCode, 'contradiction', text);
  }
  // 无守卫却要守卫参数 ⇒ 澄清，不得 proceed 后抛错
  for (const text of ['无守卫，速度80', '速度80，无守卫']) {
    const decision = select(catalogue, parseBrief(text));
    assert.equal(decision.action, 'clarify', text);
    assert.equal(decision.reasonCode, 'contradiction', text);
  }
});

test('T3-18 伪造决策（writeSet 含未应用 modifier）必须被一致性检查拦住（verifier T3-R3 N-2）', () => {
  const brief = parseBrief('3个普通，想冒险');
  assert.throws(() => materialize(catalogue, brief, {
    action: 'proceed', recipeId: 'RCP-RISK', modifiers: [],
    writeSet: { 'MOD-COUNTS': ['counts.normal', 'counts.high', 'counts.guard'] },
  }), (error: unknown) => error instanceof MaterializeError && error.code === 'E_DECISION_BRIEF_MISMATCH');
  // 正常路径不受影响且真的应用了作者数量
  const ok = materializeText('3个普通，想冒险');
  assert.equal(ok.document.project.scene.entities.filter(entity => entity.kind === 'normal').length, 3);
});

test('T3-19 brief 的计时开关与守卫数量必须真的落地（verifier T3-R4 N1/N2）', () => {
  // 合法路径：签名筛选保证一致
  const untimed = materializeText('做个收集游戏，不计时');
  assert.equal(collectRules(untimed.document).timer.enabled, false);
  // 伪造决策：brief 说不计时，决策却给 TIMED ⇒ 必须拒绝
  const brief = parseBrief('做个收集游戏，不计时');
  assert.throws(() => materialize(catalogue, brief, { action: 'proceed', recipeId: 'RCP-TIMED', modifiers: [], writeSet: {} }),
    (error: unknown) => error instanceof MaterializeError && error.code === 'E_TIMER_MISMATCH');
  // 伪造决策：brief 说无守卫，决策却给 DODGE ⇒ 必须拒绝
  const noGuard = parseBrief('无守卫，不限时');
  assert.throws(() => materialize(catalogue, noGuard, { action: 'proceed', recipeId: 'RCP-DODGE-COLLECT', modifiers: [], writeSet: {} }),
    (error: unknown) => error instanceof MaterializeError && error.code === 'E_GUARD_MISMATCH');
});

test('T3-20 题目内自冲突（重复锁点/同坐标/锁点与交换重叠）必须上游澄清（verifier T3-R4 N4）', () => {
  for (const text of ['把n1放在(700,270)，把n2放在(700,270)', '把n2放在(300,300)，交换n1与n2的位置']) {
    const decision = select(catalogue, parseBrief(text));
    assert.equal(decision.action, 'clarify', text);
    assert.equal(decision.reasonCode, 'contradiction', text);
  }
});

test('T3-21 槽位派生计数不得突破 forbiddenKinds（verifier T3-R4 N3）', () => {
  const brief = { ...parseBrief('做游戏'), forbiddenKinds: ['normal'] as const, minCounts: { normal: 3 } };
  assert.throws(() => materialize(catalogue, brief, {
    action: 'proceed', recipeId: 'RCP-RISK', modifiers: ['MOD-LAYOUT'], writeSet: { 'MOD-LAYOUT': ['scene.entities'] },
  }), (error: unknown) => error instanceof MaterializeError
    && ['E_FORBIDDEN_VIOLATION', 'E_LOCKED_TARGET_MISSING'].includes(error.code));
});

test('T3-22 第三个 goal 算例（high=3 且 normal=2、goal34 不可达）', () => {
  const decision = select(catalogue, parseBrief('特别奖励固定3分，普通奖励固定2分，目标34分'));
  assert.equal(decision.action, 'clarify');
  assert.equal(decision.reasonCode, 'locked_unreachable');
});

test('T3-23 显式 0 个与槽位引用互斥，不得静默抬高作者数量（verifier T3-R5 F-1/F-2）', () => {
  for (const text of ['0个普通，把n1放在(700,270)', '0个特别，把h3放在(760,300)',
    '0个普通，交换n1与n2的位置', '0个普通，把n12放在(900,500)']) {
    const decision = select(catalogue, parseBrief(text));
    assert.equal(decision.action, 'clarify', text);
    assert.equal(decision.reasonCode, 'contradiction', text);
  }
  // 只写 0 个普通、不引用槽位 ⇒ 换到仍有奖励的配方，且数量真的是 0
  const zeroNormal = materializeText('0个普通');
  assert.equal(zeroNormal.record.recipeId, 'RCP-RISK');
  assert.equal(zeroNormal.document.project.scene.entities.filter(entity => entity.kind === 'normal').length, 0);
  // 两类都写 0 ⇒ 没有任何奖励来源，澄清
  assert.equal(select(catalogue, parseBrief('0个普通，0个特别')).reasonCode, 'no_base');
  // 后置不变量：显式数量与产物不一致必须报错
  const brief = parseBrief('3个普通，想冒险');
  assert.throws(() => materialize(catalogue, brief, {
    action: 'proceed', recipeId: 'RCP-RISK', modifiers: [], writeSet: {},
  }), (error: unknown) => error instanceof MaterializeError);
});
