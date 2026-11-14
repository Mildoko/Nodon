import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalSHA256, validateDocument, validatePlayability, type Document, type Entity } from '../../src/domain/index.js';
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
  assert.equal(document.project.rules.goal.targetScore, 6);
  assert.deepEqual(document.project.rules.rewards, { normalValue: 1, highValue: 5 });
  assert.deepEqual(document.project.rules.guards, { speed: 100, detectRadius: 180 });
  assert.equal(document.project.rules.timer.enabled, false);
  assert.equal(document.project.rules.timer.limit, 45);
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
  assert.equal(document.project.rules.goal.targetScore, 20);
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
  assert.equal(document.project.rules.goal.targetScore, 4);
  const timed = materializeText('无守卫30秒收集').document;
  assert.equal(timed.project.rules.goal.targetScore, 6);
  assert.equal(timed.project.rules.timer.limit, 30);
});

test('T3-05 被否定的奖励类别必须清零，且 high>normal 仍然成立', () => {
  const { document, record } = materializeText('不要特别奖励，普通奖励3分');
  const highs = document.project.scene.entities.filter(entity => entity.kind === 'high').length;
  assert.equal(highs, 0);
  assert.deepEqual(record.forbiddenKinds, ['high']);
  assert.equal(document.project.rules.rewards.normalValue, 3);
  assert.ok(document.project.rules.rewards.highValue > 3, 'inactive highValue 仍须 > normalValue');
  assert.equal(validatePlayability(document).playable, true);
});

test('T3-06 全部 31 条 proceed 用例都必须材料化成功且可玩', () => {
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
      if (document.project.rules.goal.targetScore > record.goal.totalScore) failures.push(`${item.caseId}: goal > total`);
    } catch (error) {
      failures.push(`${item.caseId}: ${(error as Error).message}`);
    }
  }
  assert.equal(count, 31, `proceed 用例数应固定为 31，实际 ${count}`);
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
