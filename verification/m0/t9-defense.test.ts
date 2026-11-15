/**
 * 第五个玩法族：守卫战（defense@1）验收。
 *
 * 新轴：作者布置的炮塔（作品内容）自动索敌开火 + 敌人波次 + 英雄血量。
 * 要证明：波次按规则产生、炮塔真的击杀、血掉光算输、全清算赢、确定性、浏览器同源、旧玩法不受影响。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertDocument, canonicalSHA256, validatePlayability } from '../../src/domain/index.js';
import { createRunAny, stepRunAny, createDefenseRun, stepDefense, defenseTowers, defenseRules } from '../../src/runtime/index.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle, bundleHash } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { loadPlayer } from './harness.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const HASH = `sha256:${'7'.repeat(64)}`;
const context = {
  runId: 'm0-defense', generation: 1, buildHash: HASH, runtimeArtifactHash: HASH,
  environmentId: 'm0-static', evidenceSource: 'machine_test',
  inputSource: 'catalog_machine', executionClass: 'automation_test',
} as const;

function defenseFor(text: string) {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed', `${text} → ${String(decision.reasonCode)}`);
  const { document } = materialize(catalogue, brief, decision);
  assert.equal(document.runtimeVersion, 'defense@1', text);
  return document as Extract<typeof document, { runtimeVersion: 'defense@1' }>;
}
function play(document: ReturnType<typeof defenseFor>, maxTicks = 4000) {
  let state = createDefenseRun(document, context).state;
  const events: any[] = [];
  let ticks = 0;
  while (state.status === 'running' && ticks < maxTicks) {
    const result = stepDefense(state, { x: 0, y: 0 });
    state = result.state;
    events.push(...result.events);
    ticks += 1;
  }
  return { state, ticks, events };
}

test('T9-01 配方与结构：至少一座炮塔、只有玩家实体、血量合规', () => {
  const recipes = catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'defense@1');
  assert.equal(recipes.length, 2, '必须有 2 个守卫战配方');
  const document = defenseFor('做一个塔防守卫战');
  assert.ok(defenseTowers(document).length >= 3, '至少 3 座炮塔');
  assert.equal(document.project.scene.entities.length, 1, '只允许玩家实体');
  const rules = defenseRules(document);
  assert.ok(rules.waves >= 1 && rules.hp >= 1 && rules.tower.damage >= 1);
  assert.equal(validatePlayability(document).playable, true);
});

test('T9-02 波次：敌人按规则数量出现，每波开头有 wave_started', () => {
  const document = defenseFor('做一个塔防守卫战');
  const rules = defenseRules(document);
  const { events, state } = play(document);
  const spawned = events.filter(event => event.kind === 'enemy_spawned').length;
  const waves = events.filter(event => event.kind === 'wave_started').length;
  assert.equal(spawned, rules.waves * rules.enemiesPerWave, `应刷出 ${rules.waves * rules.enemiesPerWave} 个敌人`);
  assert.equal(waves, rules.waves, `应有 ${rules.waves} 波`);
  assert.equal(state.terminal?.reason, 'cleared', '炮塔够强时应当全清通关');
  assert.equal(state.hp, rules.hp, '没被碰到就不掉血');
});

test('T9-03 炮塔真的开火并造成伤害：fired / hit / killed 三种事件都有', () => {
  const document = defenseFor('做一个塔防守卫战');
  const { events, state } = play(document);
  const fired = events.filter(event => event.kind === 'tower_fired').length;
  const hit = events.filter(event => event.kind === 'tower_hit').length;
  const killed = events.filter(event => event.kind === 'enemy_killed').length;
  assert.ok(fired > 0, '炮塔必须开火');
  assert.ok(hit > 0, '子弹必须命中');
  assert.equal(killed, state.killedEnemies);
  assert.ok(killed > 0, '必须有敌人被击杀');
});

test('T9-04 血掉光算输：把炮塔挪远、敌人贴脸，应当 defeated', () => {
  const document = defenseFor('做一个塔防守卫战');
  const weak = {
    ...document,
    project: {
      ...document.project,
      // 炮塔挪到角落（打不到），敌人更快、血更少
      scene: { ...document.project.scene, towers: [{ id: 't1', x: 40, y: 40 }] },
      rules: { defend: { ...defenseRules(document), hp: 1, enemySpeed: 200, tower: { ...defenseRules(document).tower, range: 80 } } },
    },
  };
  let state = createDefenseRun(assertDocument(weak), context).state;
  let ticks = 0;
  while (state.status === 'running' && ticks < 3000) {
    state = stepDefense(state, { x: 0, y: 0 }).state;
    ticks += 1;
  }
  assert.equal(state.status, 'ended');
  assert.equal(state.terminal?.reason, 'defeated', `应当被打死，实际 ${String(state.terminal?.reason)}`);
  assert.ok(state.hp <= 0);
});

test('T9-05 确定性：同输入两次运行事件序列完全一致', () => {
  const document = defenseFor('做一个塔防守卫战');
  const run = (): string => {
    let state = createRunAny(document, context).state;
    const events: unknown[] = [];
    for (let index = 0; index < 600; index += 1) {
      if (state.status !== 'running') break;
      const result = stepRunAny(state, { x: index % 40 < 20 ? 1 : -1, y: 0 });
      state = result.state;
      events.push(...result.events);
    }
    return canonicalSHA256(events as never);
  };
  assert.equal(run(), run());
});

test('T9-06 浏览器与 Node 同源：炮塔/敌人也走同一份引擎', () => {
  const document = defenseFor('做一个塔防守卫战');
  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  for (const marker of ['function stepDefense', 'for (const tower of TOWERS)', 'state.enemies']) {
    assert.equal(html.includes(marker), true, `产物缺少 ${marker}`);
  }
  const player = loadPlayer(html);
  const script = [{ ticks: 600, x: 0, y: 0 }];
  const fromBrowser = player.runScript(script);
  let state = createRunAny(document, {
    runId: 'm0-static', generation: 1, buildHash: bundleHash(bundle), runtimeArtifactHash: bundleHash(bundle),
    environmentId: 'm0-static', evidenceSource: 'machine_test',
    inputSource: 'catalog_machine', executionClass: 'automation_test',
  }).state;
  const nodeEvents: unknown[] = [];
  for (const segment of script) {
    for (let index = 0; index < segment.ticks; index += 1) {
      if (state.status !== 'running') break;
      const result = stepRunAny(state, { x: 0, y: 0 });
      state = result.state;
      nodeEvents.push(...result.events);
    }
  }
  assert.deepEqual(fromBrowser.events, nodeEvents, '浏览器事件必须与 Node 逐字节一致');
});

test('T9-07 旧玩法不受影响：其它四族仍然各跑各的引擎', () => {
  for (const [text, runtime] of [
    ['想冒险拿高分，不要限时', 'collect-chase@1'],
    ['生存模式，坚持20秒', 'survive@1'],
    ['守卫会开枪，坚持20秒', 'survive-shooter@1'],
    ['跑酷，跳过去到达终点', 'parkour@1'],
  ] as const) {
    const brief = parseBrief(text);
    const decision = select(catalogue, brief);
    assert.equal(decision.action, 'proceed', text);
    const { document } = materialize(catalogue, brief, decision);
    assert.equal(document.runtimeVersion, runtime, text);
    let state = createRunAny(document, context).state;
    for (let index = 0; index < 60 && state.status === 'running'; index += 1) state = stepRunAny(state, { x: 1, y: 0 }).state;
    assert.equal(state.enemies.length, 0, `${text}: 其它玩法不应有敌人`);
  }
});

test('T9-08 非法输入：没有炮塔 / 带守卫实体 必须被拒', () => {
  const document = defenseFor('做一个塔防守卫战');
  const noTower = { ...document, project: { ...document.project, scene: { ...document.project.scene, towers: [] } } };
  assert.throws(() => assertDocument(noTower), /towers|NO_TOWER/);
  const withGuard = {
    ...document,
    project: { ...document.project, scene: { ...document.project.scene, entities: [...document.project.scene.entities, { id: 'g1', kind: 'guard' as const, x: 300, y: 400 }] } },
  };
  assert.throws(() => assertDocument(withGuard), /只允许玩家/);
});

test('T9-09 难度选择：说"虫潮/很多"时选更难的守卫战配方', () => {
  const normal = select(catalogue, parseBrief('做一个塔防守卫战'));
  const harder = select(catalogue, parseBrief('塔防，敌人很多的虫潮'));
  assert.equal(normal.recipeId, 'RCP-DEFENSE');
  assert.equal(harder.recipeId, 'RCP-DEFENSE-HARD');
  const a = defenseRules(materialize(catalogue, parseBrief('做一个塔防守卫战'), normal).document);
  const b = defenseRules(materialize(catalogue, parseBrief('塔防，敌人很多的虫潮'), harder).document);
  assert.notEqual(a.waves, b.waves, '两份配方的波数必须不同');
});
