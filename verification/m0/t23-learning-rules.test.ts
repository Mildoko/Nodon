/**
 * T23 学习向的"规则机制"两张：凑十收集（goalMode=exactly）与质数砖块（match=prime）。
 *
 * 这两张和前 6 张不同：它们改的不是关卡，而是**规则**。所以验收要盯三件事：
 *   1. 新规则只在孩子明确要它时才生效（不然会把历史选择抢走——RM-CASE-22/29 当场就红过）
 *   2. 新规则真的改变了输赢（超一分就爆 / 打错砖扣命），不是文案
 *   3. 旧行为的字节不变（atLeast 的事件里不能多出字段，否则冻结向量失效）
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { assertDocument, validateDocument } from '../../src/domain/index.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { createRunAny, isPrime, stepRunAny } from '../../src/runtime/index.js';
import { applyChipEditsSafe, intentChips, levelSnapshotOf } from '../../src/m1/intent-view.js';
import type { Document } from '../../src/domain/index.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const HASH = `sha256:${'9'.repeat(64)}`;
const ctx = (runId: string): Parameters<typeof createRunAny>[1] => ({
  runId, generation: 1, buildHash: HASH, runtimeArtifactHash: HASH,
  environmentId: 'm0-static', evidenceSource: 'machine_test',
  inputSource: 'catalog_machine', executionClass: 'automation_test',
});

function build(text: string): { document: Document; recipeId: string } {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed', `${text} → ${decision.action}/${decision.reasonCode ?? ''}`);
  const { document, record } = materialize(catalogue, brief, decision);
  return { document, recipeId: record.recipeId };
}

/** 朝目标点走的输入（俯视无墙布局够用）：逐 tick 逼近，命中靠半径 */
function stepToward(state: ReturnType<typeof createRunAny>['state'], playerId: string, target: { x: number; y: number }) {
  const point = state.positions.get(playerId)!;
  const dx = target.x - point.x;
  const dy = target.y - point.y;
  const direction = Math.abs(dx) > 4
    ? { x: Math.sign(dx) as -1 | 0 | 1, y: 0 as const }
    : { x: 0 as const, y: Math.abs(dy) > 4 ? Math.sign(dy) as -1 | 0 | 1 : 0 as const };
  return stepRunAny(state, direction);
}

test('T23-01 质数判定：边界与常见坑都要对', () => {
  const primes = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47];
  const composites = [1, 0, -7, 4, 6, 9, 15, 21, 25, 27, 33, 35, 39, 45, 49, 51];
  for (const value of primes) assert.equal(isPrime(value), true, `${value} 是质数`);
  for (const value of composites) assert.equal(isPrime(value), false, `${value} 不是质数`);
  assert.equal(isPrime(2.5), false, '非整数不是质数');
});

test('T23-02 凑十：正好达到才赢，多拿一个就爆', () => {
  const { document } = build('做一个收集游戏，要凑十');
  const rules = (document.project.rules as { goal: { targetScore: number; mode?: string }; rewards: { normalValue: number; highValue: number } });
  assert.equal(rules.goal.mode, 'exactly');
  assert.equal(rules.goal.targetScore, 10);
  assert.equal(rules.rewards.normalValue, 3);
  assert.equal(rules.rewards.highValue, 4);

  /** 造一条直线关卡：奖励按顺序排在一条水平线上，保证"吃到第几个"完全可控 */
  const line = (kinds: readonly ('normal' | 'high')[]) => {
    const copy = JSON.parse(JSON.stringify(document)) as {
      project: { scene: { entities: { id: string; kind: string; x: number; y: number }[] }; semanticHash: string };
    };
    const entities = [{ id: 'p', kind: 'player', x: 60, y: 270 }];
    kinds.forEach((kind, index) => entities.push({ id: `r${index + 1}`, kind, x: 180 + index * 150, y: 270 }));
    copy.project.scene.entities = entities;
    return assertDocument(copy);
  };
  const collectSome = (kinds: readonly ('normal' | 'high')[], stopAt?: number) => {
    const doc = line(kinds);
    let state = createRunAny(doc, ctx('t23-02')).state;
    for (let tick = 0; tick < 2000 && state.status === 'running'; tick += 1) {
      if (stopAt !== undefined && state.collectedIds.size >= stopAt) break;
      state = stepRunAny(state, { x: 1, y: 0 }).state;
    }
    return state;
  };

  // 3 + 3 + 4 = 10：正好通关
  const exact = collectSome(['normal', 'normal', 'high']);
  assert.equal(exact.score, 10, `正好凑到 10 分（实际 ${exact.score}）`);
  assert.equal(exact.terminal?.reason, 'win', '正好达到必须判通关');

  // 一条线是 3,3,3,4（能凑出 10，所以文档合法）：吃到第三个时只有 9 分，不该结束
  const notYet = collectSome(['normal', 'normal', 'normal', 'high'], 3);
  assert.equal(notYet.score, 9);
  assert.equal(notYet.status, 'running', '9 分没到目标，不该提前结束');

  // 继续吃到第四个：3+3+3+4 = 13 > 10，超过即判负（"多拿一个就爆"）
  const bust = collectSome(['normal', 'normal', 'normal', 'high']);
  assert.equal(bust.score > 10, true, `应当超过 10（实际 ${bust.score}）`);
  assert.equal(bust.terminal?.reason, 'defeated', '超过目标必须判负');
  assert.equal(bust.terminal?.goalReached, false, '爆掉不算达成目标');
});

test('T23-03 凑不出来的目标分必须被挡在门外（子集和校验）', () => {
  const { document } = build('做一个收集游戏，要凑十');
  const broken = JSON.parse(JSON.stringify(document)) as {
    project: { rules: { goal: { targetScore: number; mode?: string } }; semanticHash: string };
  };
  // 分值只有 3 和 4，凑不出 11（3/4 的组合：3,4,6,7,8,9,10,... 11 = 3+4+4 其实可以）
  // 用 5 分目标测试：3 和 4 都凑不出 5
  broken.project.rules.goal.targetScore = 5;
  const result = validateDocument(broken);
  assert.equal(result.valid, false);
  assert.equal(result.errors.some(error => error.code === 'E_EXACT_UNREACHABLE'), true,
    `应当报 E_EXACT_UNREACHABLE，实际 ${JSON.stringify(result.errors.map(error => error.code))}`);
});

test('T23-04 质数砖块：打错砖扣命且砖不碎，事件说得清', () => {
  const { document, recipeId } = build('打砖块，只打质数，砖上有数字');
  assert.equal(recipeId, 'RCP-PRIME-BRICKS');
  assert.equal((document.project.rules as { breakout: { match?: string } }).breakout.match, 'prime');
  const bricks = (document.project.scene as unknown as { bricks: { id: string; label?: number }[] }).bricks;
  assert.equal(bricks.every(brick => typeof brick.label === 'number'), true, '质数模式每块砖都要有编号');
  assert.equal(bricks.some(brick => brick.label !== undefined && isPrime(brick.label)), true, '至少要有一块质数砖');

  let state = createRunAny(document, ctx('t23-04')).state;
  const livesStart = state.hp;
  let rejected = 0;
  let hits = 0;
  let livesAfterReject = livesStart;
  for (let tick = 0; tick < 6000 && state.status === 'running'; tick += 1) {
    const result = stepRunAny(state, { x: tick % 80 < 40 ? 1 : -1, y: 0 });
    state = result.state;
    for (const event of result.events) {
      if (event.kind === 'brick_rejected') {
        rejected += 1;
        livesAfterReject = event.actualValues.livesLeft;
        assert.equal(isPrime(event.actualValues.label), false, '被拒的砖必须不是质数');
      }
      if (event.kind === 'brick_hit') {
        hits += 1;
        const hit = bricks.find(brick => brick.id === (event.actualValues as { brickId: string }).brickId);
        assert.equal(isPrime(hit?.label ?? -1), true, `打碎的砖必须是质数，实际 ${String(hit?.label)}`);
      }
    }
  }
  assert.ok(rejected > 0, '质数模式下必须真的出现过"打错砖"');
  assert.equal(livesAfterReject < livesStart, true, '打错砖必须扣命');
  assert.ok(hits + rejected > 0);
});

test('T23-05 质数模式的关卡错误要被挡在门外（没编号 / 没质数砖）', () => {
  const { document } = build('打砖块，只打质数，砖上有数字');
  const strip = (mutate: (scene: { bricks: { label?: number }[] }) => void): string[] => {
    const copy = JSON.parse(JSON.stringify(document)) as {
      project: { scene: { bricks: { label?: number }[] }; semanticHash: string };
    };
    mutate(copy.project.scene);
    const result = validateDocument(copy);
    return result.valid ? [] : result.errors.map(error => error.code);
  };
  assert.equal(strip(scene => { for (const brick of scene.bricks) delete brick.label; }).includes('E_NO_LABEL'), true);
  // 全部换成合数编号 → 没有质数砖
  const compositeLabels = [4, 6, 8, 9, 10, 12];
  assert.equal(strip(scene => { scene.bricks.forEach((brick, index) => { brick.label = compositeLabels[index % compositeLabels.length]!; }); })
    .includes('E_NO_PRIME_BRICK'), true);
});

test('T23-06 新规则是"点单式"的：不说就不会被选中，历史用例的语义不变', () => {
  // 不说"正好"→ 绝不会选 exactly 的关
  assert.equal(select(catalogue, parseBrief('做一个收集游戏')).recipeId !== 'RCP-EXACT-TEN', true);
  assert.equal(select(catalogue, parseBrief('要特别奖励，每个5分')).recipeId, 'RCP-RISK', 'RM-CASE-22 的语义不能被新配方抢走');
  assert.equal(select(catalogue, parseBrief('把h1移动到(600,200)')).recipeId, 'RCP-RISK');
  // 不说"质数"→ 绝不会选质数砖块
  for (const text of ['做一个打砖块游戏', '打砖块，砖很多', '打砖块，5行砖']) {
    assert.notEqual(select(catalogue, parseBrief(text)).recipeId, 'RCP-PRIME-BRICKS', text);
  }
});

test('T23-07 旧行为的字节不变：atLeast 的事件里没有 goalMode/overshot 字段', () => {
  const { document } = build('想冒险拿高分，不要限时');
  assert.equal((document.project.rules as { goal: { mode?: string } }).goal.mode, undefined, '历史配方不该被写入 mode');
  const started = createRunAny(document, ctx('t23-07'));
  let state = started.state;
  const events = started.events.map(event => ({ kind: event.kind, actualValues: event.actualValues as Record<string, unknown> }));
  for (let tick = 0; tick < 3000 && state.status === 'running'; tick += 1) {
    const result = stepRunAny(state, { x: tick % 120 < 60 ? 1 : -1, y: 0 });
    state = result.state;
    for (const event of result.events) events.push({ kind: event.kind, actualValues: event.actualValues as Record<string, unknown> });
  }
  const runStarted = events.find(event => event.kind === 'run_started')!;
  assert.ok(runStarted !== undefined, '必须有 run_started');
  assert.equal('goalMode' in runStarted.actualValues, false, 'atLeast 的 run_started 不能多字段（否则冻结向量失效）');
  const ended = events.find(event => event.kind === 'round_ended');
  if (ended !== undefined) {
    assert.equal('goalMode' in ended.actualValues, false);
    assert.equal('overshot' in ended.actualValues, false);
  }
});

test('T23-08 两张模板卡都在，且 phrase 能落到对应配方；标签能改目标模式', () => {
  const templates = JSON.parse(readFileSync('config/templates.json', 'utf8')) as {
    templates: { id: string; phrase: string; mode: string; subject?: string }[];
  };
  const exact = templates.templates.find(card => card.id === 'T-LEARN-EXACT');
  const prime = templates.templates.find(card => card.id === 'T-LEARN-PRIME');
  assert.ok(exact !== undefined && prime !== undefined, '两张学习向模板必须在');
  assert.equal(select(catalogue, parseBrief(exact!.phrase)).recipeId, 'RCP-EXACT-TEN');
  assert.equal(select(catalogue, parseBrief(prime!.phrase)).recipeId, 'RCP-PRIME-BRICKS');
  assert.match(exact!.subject!, /^数学·/);
  assert.match(prime!.subject!, /^数学·/);

  // 目标模式是可编辑标签：从"必须正好"切回"达到即可"
  const brief = parseBrief('做一个收集游戏，要凑十');
  assert.equal(brief.goalMode, 'exactly');
  const snapshot = levelSnapshotOf(catalogue, 'RCP-EXACT-TEN');
  const chips = intentChips(brief, snapshot);
  assert.equal(chips.some(chip => chip.key === 'goalMode'), true, '收集类必须有"目标"标签');
  const relaxed = applyChipEditsSafe(brief, { goalMode: 'atLeast' }, snapshot);
  assert.deepEqual([...relaxed.ignored], []);
  const decision = select(catalogue, relaxed.brief);
  assert.equal(decision.action, 'proceed');
  assert.notEqual(decision.recipeId, 'RCP-EXACT-TEN', '切成"达到即可"后不该还停在凑十关');
  assert.doesNotThrow(() => materialize(catalogue, relaxed.brief, decision));
});

test('T23-09 凑十关的文档本身是合法的（含 exactly 规则）', () => {
  const { document } = build('做一个收集游戏，要凑十');
  assert.doesNotThrow(() => assertDocument(JSON.parse(JSON.stringify(document))));
  const playability = validateDocument(JSON.parse(JSON.stringify(document)));
  assert.equal(playability.valid, true);
});
