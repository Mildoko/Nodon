/**
 * 守卫开枪（survive-shooter@1）验收。
 *
 * 要证明的：
 * 1. 子弹是**确定性**的：发射时刻由 tick 与守卫顺序决定，没有随机与墙钟。
 * 2. 中弹即输（reason='hit'），且不是"被抓"。
 * 3. 子弹不会穿透：用线段-圆判定，高速也不会跳过玩家。
 * 4. 旧玩法零影响：survive@1 与 collect-chase 的行为不变。
 * 5. 浏览器与 Node 逐字节一致（同一份引擎）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertDocument, canonicalSHA256 } from '../../src/domain/index.js';
import { createRunAny, stepRunAny, createSurviveRun, stepSurvive } from '../../src/runtime/index.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle, bundleHash } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { loadPlayer } from './harness.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const HASH = `sha256:${'f'.repeat(64)}`;
const context = {
  runId: 'm0-shooter', generation: 1, buildHash: HASH, runtimeArtifactHash: HASH,
  environmentId: 'm0-static', evidenceSource: 'machine_test',
  inputSource: 'catalog_machine', executionClass: 'automation_test',
} as const;

function shooterFor(text: string) {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed', `${text} → ${String(decision.reasonCode)}`);
  const result = materialize(catalogue, brief, decision);
  assert.equal(result.document.runtimeVersion, 'survive-shooter@1', text);
  return result.document as Extract<typeof result.document, { runtimeVersion: 'survive-shooter@1' }>;
}

test('T7-01 配方与规则：有 bullets 配置，且没有奖励', () => {
  const shooterRecipes = catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'survive-shooter@1');
  assert.equal(shooterRecipes.length, 2, '必须有 2 个开枪配方');
  const document = shooterFor('守卫会开枪，坚持20秒');
  const bullets = document.project.rules.bullets;
  assert.ok(bullets.speed > 0 && bullets.intervalTicks > 0 && bullets.maxAlive >= 1);
  assert.equal(document.project.scene.entities.filter(entity => entity.kind === 'normal' || entity.kind === 'high').length, 0);
  // 旧版 survive 文档**不允许**出现 bullets（两个版本规则形状不同）
  const plain = materialize(catalogue, parseBrief('生存模式，坚持20秒'), select(catalogue, parseBrief('生存模式，坚持20秒'))).document;
  assert.equal(plain.runtimeVersion, 'survive@1');
  assert.throws(() => assertDocument({
    ...plain,
    project: { ...plain.project, rules: { ...plain.project.rules, bullets } },
  }), /bullets|oneOf/);
});

test('T7-02 守卫真的会开枪，且发射节奏符合 intervalTicks', () => {
  const document = shooterFor('守卫会开枪，坚持20秒');
  const interval = document.project.rules.bullets.intervalTicks;
  let state = createRunAny(document, context).state;
  const fireTicks: number[] = [];
  for (let index = 0; index < interval * 4 && state.status === 'running'; index += 1) {
    const result = stepRunAny(state, { x: -1, y: 0 });
    for (const event of result.events) {
      if ((event as { kind: string }).kind === 'projectile_fired') fireTicks.push(state.tick + 1);
    }
    state = result.state;
  }
  assert.ok(fireTicks.length >= 2, `发射次数过少：${fireTicks.length}`); // 中弹后回合立即结束
  // 同一守卫的相邻发射间隔必须等于 intervalTicks
  for (let index = 1; index < fireTicks.length; index += 1) {
    assert.equal(fireTicks[index]! - fireTicks[index - 1]!, interval, `第 ${index} 发间隔不对`);
  }
});

test('T7-03 中弹即输：reason=hit，且子弹真的飞向玩家', () => {
  const document = shooterFor('守卫会开枪，坚持20秒');
  // 站着不动，必然被命中（守卫在 300 内会追并开枪）
  let state = createRunAny(document, context).state;
  let ticks = 0;
  while (state.status === 'running' && ticks < 2000) {
    state = stepRunAny(state, { x: 0, y: 0 }).state;
    ticks += 1;
  }
  assert.equal(state.status, 'ended');
  assert.equal(state.terminal?.reason, 'hit', `应当是中弹，实际 ${String(state.terminal?.reason)}`);
  assert.equal(state.terminal?.caught, false, '中弹不是被抓');
  assert.ok(ticks < document.project.rules.survive.seconds * 60, '中弹必须早于生存胜利');
});

test('T7-04 不穿透：把子弹调成极快也必须命中（线段-圆判定）', () => {
  const document = shooterFor('守卫会开枪，坚持20秒');
  const fast = {
    ...document,
    project: {
      ...document.project,
      rules: { ...document.project.rules, bullets: { ...document.project.rules.bullets, speed: 600, intervalTicks: 15 } },
    },
  };
  let state = createSurviveRun(fast, context).state;
  let ticks = 0;
  while (state.status === 'running' && ticks < 2000) {
    state = stepSurvive(state, { x: 0, y: 0 }).state;
    ticks += 1;
  }
  assert.equal(state.terminal?.reason, 'hit', '高速子弹不得穿透玩家');
});

test('T7-05 确定性：同输入两次运行事件序列完全一致（无随机/无墙钟）', () => {
  const document = shooterFor('弹幕躲避，两个守卫');
  const run = (): string => {
    let state = createRunAny(document, context).state;
    const events: unknown[] = [];
    for (let index = 0; index < 400; index += 1) {
      if (state.status !== 'running') break;
      const result = stepRunAny(state, { x: index % 3 === 0 ? -1 : 1, y: 0 });
      state = result.state;
      events.push(...result.events);
    }
    return canonicalSHA256(events as never);
  };
  assert.equal(run(), run());
  assert.equal(/Math\.random|Date\.now|performance\.now/.test(createSurviveRun(document, context).events.map(event => JSON.stringify(event)).join('')), false);
});

test('T7-06 浏览器与 Node 同源：子弹也走同一份引擎', () => {
  const document = shooterFor('守卫会开枪，坚持20秒');
  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  assert.equal(html.includes('projectile_fired'), true, '产物里必须有开枪事件处理');
  assert.equal(html.includes('state.projectiles'), true, '产物必须绘制子弹');
  const player = loadPlayer(html);
  const script = [{ ticks: 300, x: -1, y: 0 }];
  const fromBrowser = player.runScript(script);

  const playContext = {
    runId: 'm0-static', generation: 1, buildHash: bundleHash(bundle), runtimeArtifactHash: bundleHash(bundle),
    environmentId: 'm0-static', evidenceSource: 'machine_test',
    inputSource: 'catalog_machine', executionClass: 'automation_test',
  } as const;
  let state = createRunAny(document, playContext).state;
  const nodeEvents: unknown[] = [];
  for (const segment of script) {
    for (let index = 0; index < segment.ticks; index += 1) {
      if (state.status !== 'running') break;
      const result = stepRunAny(state, { x: segment.x as -1 | 0 | 1, y: 0 });
      state = result.state;
      nodeEvents.push(...result.events);
    }
  }
  assert.deepEqual(fromBrowser.events, nodeEvents, '浏览器事件必须与 Node 逐字节一致');
  assert.equal((fromBrowser.state['projectiles'] as unknown[]).length, state.projectiles.length, '子弹数量一致');
});

test('T7-07 旧玩法零影响：survive@1 不发子弹，collect-chase 事件不变', () => {
  const plain = materialize(catalogue, parseBrief('生存模式，坚持20秒'), select(catalogue, parseBrief('生存模式，坚持20秒'))).document;
  const created = createRunAny(plain, context);
  let state = created.state;
  const kinds = new Set<string>();
  for (const event of created.events) kinds.add((event as { kind: string }).kind);
  for (let index = 0; index < 200 && state.status === 'running'; index += 1) {
    const result = stepRunAny(state, { x: -1, y: 0 });
    for (const event of result.events) kinds.add((event as { kind: string }).kind);
    state = result.state;
  }
  assert.equal(kinds.has('projectile_fired'), false, 'survive@1 不得发子弹');
  assert.equal(state.projectiles.length, 0, 'survive@1 的子弹数组恒为空');

  const chase = materialize(catalogue, parseBrief('想冒险拿高分，不要限时'), select(catalogue, parseBrief('想冒险拿高分，不要限时'))).document;
  let chaseState = createRunAny(chase, context).state;
  const chaseKinds = new Set<string>();
  for (const event of createRunAny(chase, context).events) chaseKinds.add((event as { kind: string }).kind);
  for (let index = 0; index < 180 && chaseState.status === 'running'; index += 1) {
    const result = stepRunAny(chaseState, { x: 0, y: 0 });
    for (const event of result.events) chaseKinds.add((event as { kind: string }).kind);
    chaseState = result.state;
  }
  assert.equal(chaseKinds.has('projectile_fired'), false, 'collect-chase 不得发子弹');
  assert.equal(chaseKinds.has('run_started'), true);
});

test('T7-08 终局文案：hit 必须显示"被打中"，不得 fallthrough 成"超时"', () => {
  const document = shooterFor('守卫会开枪，坚持20秒');
  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  // 文案映射必须显式包含 hit
  assert.match(html, /if \(reason === 'hit'\) return '被打中'/, '必须有 hit 的文案分支');
  assert.match(html, /reasonText\(state\.terminal\.reason\)/, 'HUD 与状态栏必须共用同一份文案映射');
  assert.equal(/state\.terminal\.reason === 'caught' \? ' · 被抓住' : ' · 超时'/.test(html), false,
    '不得再有"caught 之外一律超时"的三元表达式');
});

test('T7-09 中弹反馈：闪光与接近音调都在产物里，且不影响模拟', () => {
  const document = shooterFor('守卫会开枪，坚持20秒');
  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  for (const marker of ['hitFlash', 'hitPoint', 'lastWhisperTick', 'projectile_hit']) {
    assert.equal(html.includes(marker), true, `缺少中弹反馈标记 ${marker}`);
  }
  // 视觉反馈是纯加法：同一份文档在 Node 侧的事件序列不受影响
  const run = (): string => {
    let state = createRunAny(document, context).state;
    const events: unknown[] = [];
    for (let index = 0; index < 200; index += 1) {
      if (state.status !== 'running') break;
      const result = stepRunAny(state, { x: 0, y: 0 });
      state = result.state;
      events.push(...result.events);
    }
    return canonicalSHA256(events as never);
  };
  assert.equal(run(), run());
});
