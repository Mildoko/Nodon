/**
 * 第四个玩法族：跑酷（parkour@1）验收。
 *
 * 与前三个的根本差别：**重力 + 跳跃 + 矩形平台碰撞**（俯视圆碰圆 → 侧视 AABB）。
 * 要证明：落地稳、跳得起来、不穿墙、能到终点、掉下去算输、确定性、浏览器同源、旧玩法不受影响。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertDocument, canonicalSHA256, validatePlayability } from '../../src/domain/index.js';
import { createRunAny, stepRunAny, createParkourRun, stepParkour, parkourPlatforms } from '../../src/runtime/index.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle, bundleHash } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { loadPlayer } from './harness.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const HASH = `sha256:${'9'.repeat(64)}`;
const context = {
  runId: 'm0-parkour', generation: 1, buildHash: HASH, runtimeArtifactHash: HASH,
  environmentId: 'm0-static', evidenceSource: 'machine_test',
  inputSource: 'catalog_machine', executionClass: 'automation_test',
} as const;

function parkourFor(text: string) {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed', `${text} → ${String(decision.reasonCode)}`);
  const { document } = materialize(catalogue, brief, decision);
  assert.equal(document.runtimeVersion, 'parkour@1', text);
  return document as Extract<typeof document, { runtimeVersion: 'parkour@1' }>;
}
/** 确定性策略：站在平台右端附近就起跳（不依赖随机） */
function play(document: ReturnType<typeof parkourFor>, maxTicks = 1500) {
  const platforms = parkourPlatforms(document);
  let state = createRunAny(document, context).state;
  let ticks = 0;
  const events: unknown[] = [];
  while (state.status === 'running' && ticks < maxTicks) {
    const point = state.positions.get('p');
    assert.ok(point);
    const standing = platforms.find(platform => Math.abs(point.y + 12 - platform.y) < 2
      && point.x >= platform.x - 2 && point.x <= platform.x + platform.w + 2);
    const jump = state.onGround && standing !== undefined && (standing.x + standing.w - point.x) < 45 ? -1 : 0;
    const result = stepRunAny(state, { x: 1, y: jump as -1 | 0 });
    state = result.state;
    events.push(...result.events);
    ticks += 1;
  }
  return { state, ticks, events };
}

test('T8-01 平台与规则：至少 1 块平台、只有玩家、目标在界内', () => {
  const recipes = catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'parkour@1');
  assert.equal(recipes.length, 2, '必须有 2 个跑酷配方');
  const document = parkourFor('跑酷，跳过去到达终点');
  const platforms = parkourPlatforms(document);
  assert.ok(platforms.length >= 3, '至少 3 块平台');
  assert.equal(document.project.scene.entities.length, 1, '跑酷只允许玩家');
  assert.equal(document.project.scene.entities[0]!.kind, 'player');
  const rules = document.project.rules.parkour;
  assert.ok(rules.goalX > 0 && rules.goalX <= 940);
  assert.equal(validatePlayability(document).playable, true);
  // 平台必须落在世界里
  for (const platform of platforms) {
    assert.ok(platform.x >= 0 && platform.x + platform.w <= 960, '平台不得超出世界');
    assert.ok(platform.y >= 0 && platform.y + platform.h <= 540, '平台不得超出世界');
  }
});

test('T8-02 重力：静止会落到平台上并稳住（onGround=true，y 不再变化）', () => {
  const document = parkourFor('跑酷，跳过去到达终点');
  let state = createParkourRun(document, context).state;
  assert.equal(state.onGround, false, '出生时在空中');
  for (let index = 0; index < 40; index += 1) state = stepParkour(state, { x: 0, y: 0 }).state;
  assert.equal(state.onGround, true, '必须落到平台上');
  const settledY = state.positions.get('p')!.y;
  for (let index = 0; index < 30; index += 1) state = stepParkour(state, { x: 0, y: 0 }).state;
  assert.equal(state.positions.get('p')!.y, settledY, '落地后不得继续下沉');
  assert.equal(state.velocityY, 0);
});

test('T8-03 跳跃：上升高度符合 v²/2g，且会落回同一高度', () => {
  const document = parkourFor('跑酷，跳过去到达终点');
  const { jumpVelocity, gravity } = document.project.rules.parkour;
  let state = createParkourRun(document, context).state;
  for (let index = 0; index < 40; index += 1) state = stepParkour(state, { x: 0, y: 0 }).state;
  const groundY = state.positions.get('p')!.y;
  let apex = groundY;
  state = stepParkour(state, { x: 0, y: -1 }).state;
  assert.equal(state.onGround, false, '起跳后离地');
  let ticks = 0;
  while (!state.onGround && ticks < 200) {
    state = stepParkour(state, { x: 0, y: 0 }).state;
    apex = Math.min(apex, state.positions.get('p')!.y);
    ticks += 1;
  }
  const expected = (jumpVelocity * jumpVelocity) / (2 * gravity);
  const actual = groundY - apex;
  assert.ok(Math.abs(actual - expected) <= 6, `跳跃高度 ${actual.toFixed(1)} 应接近 ${expected.toFixed(1)}`);
  assert.equal(Math.abs(state.positions.get('p')!.y - groundY) < 1, true, '必须落回地面');
});

test('T8-04 不穿墙：从下方顶到平台下沿会被挡住（速度归零）', () => {
  const document = parkourFor('跑酷，跳过去到达终点');
  const platforms = parkourPlatforms(document);
  // 找一块平台，把玩家放到它正下方，然后向上跳
  const target = platforms.find(platform => platform.y > 300 && platform.h <= 24);
  assert.ok(target);
  const below = {
    ...document,
    project: {
      ...document.project,
      scene: { ...document.project.scene, entities: [{ id: 'p', kind: 'player' as const, x: target.x + target.w / 2, y: target.y + target.h + 40 }] },
    },
  };
  let state = createParkourRun(assertDocument(below), context).state;
  let insidePlatform = false;
  for (let index = 0; index < 60; index += 1) {
    state = stepParkour(state, { x: 0, y: index === 0 ? -1 : 0 }).state;
    const point = state.positions.get('p')!;
    if (point.y > target.y + 1 && point.y < target.y + target.h - 1) insidePlatform = true;
  }
  assert.equal(insidePlatform, false, '玩家不得停留在平台内部（必须被推出）');
});

test('T8-05 到终点算赢、跳空掉出去算输', () => {
  const document = parkourFor('跑酷，跳过去到达终点');
  const win = play(document);
  assert.equal(win.state.status, 'ended');
  assert.equal(win.state.terminal?.reason, 'goal', '跑到终点应当获胜');
  assert.ok(win.state.positions.get('p')!.x >= document.project.rules.parkour.goalX);

  // 把地面平台挪走 → 玩家直接掉出世界
  const noFloor = {
    ...document,
    project: {
      ...document.project,
      scene: { ...document.project.scene, platforms: [{ id: 'p_only', x: 0, y: 520, w: 40, h: 20 }] },
    },
  };
  let state = createParkourRun(assertDocument(noFloor), context).state;
  for (let index = 0; index < 200 && state.status === 'running'; index += 1) state = stepParkour(state, { x: 1, y: 0 }).state;
  assert.equal(state.terminal?.reason, 'fell', '掉出世界必须判负');
});

test('T8-06 确定性：同策略两次运行事件序列一致；浏览器与 Node 同源', () => {
  const document = parkourFor('断桥跳跃');
  const run = (): string => {
    let state = createRunAny(document, context).state;
    const events: unknown[] = [];
    for (let index = 0; index < 240; index += 1) {
      if (state.status !== 'running') break;
      const result = stepRunAny(state, { x: 1, y: index % 30 === 0 ? -1 : 0 });
      state = result.state;
      events.push(...result.events);
    }
    return canonicalSHA256(events as never);
  };
  assert.equal(run(), run());

  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  assert.equal(html.includes('function stepParkour'), true, '产物必须内联跑酷引擎');
  assert.equal(html.includes('for (const platform of PLATFORMS)'), true, '产物必须绘制平台');
  const player = loadPlayer(html);
  const script = [{ ticks: 240, x: 1, y: 0 }];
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
      const result = stepRunAny(state, { x: 1, y: 0 });
      state = result.state;
      nodeEvents.push(...result.events);
    }
  }
  assert.deepEqual(fromBrowser.events, nodeEvents, '浏览器事件必须与 Node 逐字节一致');
});

test('T8-07 旧玩法不受影响：收集/生存/开枪仍然只跑各自的引擎', () => {
  for (const [text, runtime] of [
    ['想冒险拿高分，不要限时', 'collect-chase@1'],
    ['生存模式，坚持20秒', 'survive@1'],
    ['守卫会开枪，坚持20秒', 'survive-shooter@1'],
  ] as const) {
    const brief = parseBrief(text);
    const decision = select(catalogue, brief);
    assert.equal(decision.action, 'proceed', text);
    const { document } = materialize(catalogue, brief, decision);
    assert.equal(document.runtimeVersion, runtime, text);
    let state = createRunAny(document, context).state;
    for (let index = 0; index < 60 && state.status === 'running'; index += 1) state = stepRunAny(state, { x: 1, y: 0 }).state;
    // 俯视玩法不应出现 parkour 的物理字段变化
    assert.equal(state.onGround, true, `${text}: 俯视玩法的 onGround 恒为 true`);
    assert.equal(state.velocityY, 0, `${text}: 俯视玩法没有竖直速度`);
  }
});

test('T8-08 非法输入：没有平台 / 带守卫 / 带目标分必须被拒', () => {
  const document = parkourFor('跑酷，跳过去到达终点');
  const noPlatform = {
    ...document,
    project: { ...document.project, scene: { ...document.project.scene, platforms: [] } },
  };
  assert.throws(() => assertDocument(noPlatform), /platforms|NO_PLATFORM/);
  const withGuard = {
    ...document,
    project: {
      ...document.project,
      scene: {
        ...document.project.scene,
        entities: [...document.project.scene.entities, { id: 'g1', kind: 'guard' as const, x: 300, y: 400 }],
      },
    },
  };
  assert.throws(() => assertDocument(withGuard), /只允许玩家/);
  const mixed = select(catalogue, parseBrief('跑酷，目标10分'));
  // 跑酷没有"目标分"概念：要么被拒，要么按跑酷生成（忽略目标分），但绝不能落到收集配方
  assert.equal(mixed.action !== 'proceed' || mixed.recipeId === 'RCP-PARKOUR', true, `实际 ${String(mixed.recipeId)}`);
});

test('T8-09 难度选择：说"断桥/悬空"时选更难的跑酷配方', () => {
  const normal = select(catalogue, parseBrief('跑酷，跳过去到达终点'));
  const harder = select(catalogue, parseBrief('断桥桥，跳过去'));
  assert.equal(normal.recipeId, 'RCP-PARKOUR');
  assert.equal(harder.recipeId, 'RCP-PARKOUR-GAP');
  const normalDoc = materialize(catalogue, parseBrief('跑酷，跳过去到达终点'), normal).document as unknown as { project: { rules: { parkour: { timeLimitTicks: number } } } };
  const hardDoc = materialize(catalogue, parseBrief('断桥桥，跳过去'), harder).document as unknown as { project: { rules: { parkour: { timeLimitTicks: number } } } };
  assert.notEqual(normalDoc.project.rules.parkour.timeLimitTicks, hardDoc.project.rules.parkour.timeLimitTicks, '两份配方的规则必须不同');
});

test('T8-10 终点必须可见：世界里有立柱/横幅/格子线，且有「终点」字样', () => {
  const document = parkourFor('跑酷，跳过去到达终点');
  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  assert.match(html, /ctx\.fillText\('终点'/, '必须画出「终点」标识');
  assert.match(html, /DOC\.project\.rules\.parkour\.goalX/, '终点位置必须来自规则，不是写死的');
  // 终点线由若干竖直块组成（立柱 + 格子）
  assert.ok((html.match(/fillRect\(goalX/g) ?? []).length >= 3, '终点至少要有立柱与格子块');
});
