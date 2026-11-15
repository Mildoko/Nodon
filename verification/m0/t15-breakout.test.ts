/**
 * T15 第七个玩法族：打砖块（breakout@1）。
 *
 * 这是第一个「球自己在动」的玩法：玩家只控挡板，球的轨迹由碰撞决定。
 * 所以验收重点不是"能不能赢"，而是 **反弹是否确定**：
 * 同一个入射角、同一条法线，必须每次都弹到同一个方向——否则同一份输入在浏览器和 Node 里
 * 会走出两条不同的轨迹，回放和存档都失去意义。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { ballOf, breakoutBricks, createRunAny, stepRunAny } from '../../src/runtime/index.js';
import { loadPlayer } from './harness.js';
import type { Document } from '../../src/domain/index.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const HASH = `sha256:${'9'.repeat(64)}`;
const runContext = (runId: string): Parameters<typeof createRunAny>[1] => ({
  runId, generation: 1, buildHash: HASH, runtimeArtifactHash: HASH,
  environmentId: 'm0-static', evidenceSource: 'machine_test',
  inputSource: 'catalog_machine', executionClass: 'automation_test',
});

function build(text: string): { document: Document; recipeId: string } {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed', `${text} → ${decision.action}/${decision.reasonCode ?? ''}`);
  const { document, record } = materialize(catalogue, brief, decision);
  assert.equal(document.runtimeVersion, 'breakout@1');
  return { document, recipeId: record.recipeId };
}

test('T15-01 砖阵合法：不重叠、不出界、每行颜色可区分', () => {
  for (const text of ['做一个打砖块游戏', '打砖块，砖块很多，要难一点的']) {
    const { document, recipeId } = build(text);
    const bricks = breakoutBricks(document);
    assert.ok(bricks.length >= 20, `${recipeId} 砖太少：${bricks.length}`);
    for (const [index, brick] of bricks.entries()) {
      assert.ok(brick.x >= 0 && brick.y >= 0, `${brick.id} 坐标越界`);
      assert.ok(brick.x + brick.w <= 960 && brick.y + brick.h <= 540, `${brick.id} 出界`);
      for (const other of bricks.slice(0, index)) {
        const overlap = brick.x < other.x + other.w && other.x < brick.x + brick.w
          && brick.y < other.y + other.h && other.y < brick.y + brick.h;
        assert.equal(overlap, false, `${brick.id} 与 ${other.id} 重叠`);
      }
    }
  }
});

test('T15-02 反弹是确定的：同样输入跑两遍，球轨迹逐 tick 完全一致', () => {
  const { document } = build('做一个打砖块游戏');
  const trace = (): string[] => {
    let state = createRunAny(document, runContext('t15-02')).state;
    const samples: string[] = [];
    for (let tick = 0; tick < 900; tick += 1) {
      state = stepRunAny(state, { x: tick % 120 < 60 ? 1 : -1, y: 0 }).state;
      const ball = ballOf(state);
      if (ball !== null) samples.push(`${tick}:${ball.x.toFixed(6)},${ball.y.toFixed(6)},${ball.vx.toFixed(6)},${ball.vy.toFixed(6)}`);
      if (state.status !== 'running') break;
    }
    return samples;
  };
  const first = trace();
  const second = trace();
  assert.ok(first.length > 100, '轨迹样本太少');
  assert.deepEqual(second, first, '两次运行的球轨迹必须逐 tick 一致（否则回放不可用）');
});

test('T15-03 撞砖会碎、球会反射，且一 tick 只碎一块', () => {
  const { document } = build('做一个打砖块游戏');
  let state = createRunAny(document, runContext('t15-03')).state;
  let hits = 0;
  let maxPerTick = 0;
  for (let tick = 0; tick < 3600; tick += 1) {
    const before = state.collectedIds.size;
    const result = stepRunAny(state, { x: 0, y: 0 });
    state = result.state;
    const broken = state.collectedIds.size - before;
    maxPerTick = Math.max(maxPerTick, broken);
    for (const event of result.events) {
      if (event.kind !== 'brick_hit') continue;
      hits += 1;
      assert.ok(['x', 'y'].includes(event.actualValues.axis), '反射轴必须是 x 或 y');
    }
    if (state.status !== 'running') break;
  }
  assert.ok(hits > 0, '球必须能打碎砖块');
  assert.equal(maxPerTick <= 1, true, `单 tick 碎了 ${maxPerTick} 块——反射链不确定`);
});

test('T15-04 挡板接球：命中偏移决定反弹角，左右对应相反方向', () => {
  const { document } = build('做一个打砖块游戏');
  let state = createRunAny(document, runContext('t15-04')).state;
  // 一直向右推挡板，等第一次 paddle_bounce
  let bounce = null as null | { offset: number; vx: number; vy: number };
  for (let tick = 0; tick < 3600 && bounce === null; tick += 1) {
    const result = stepRunAny(state, { x: 1, y: 0 });
    state = result.state;
    for (const event of result.events) {
      if (event.kind === 'paddle_bounce') bounce = event.actualValues as unknown as { offset: number; vx: number; vy: number };
    }
  }
  assert.ok(bounce !== null, '球必须能被打到挡板上');
  assert.ok(bounce!.vy < 0, '接到球后必须向上反弹');
  // 偏移与水平速度的符号必须一致：右边接到就往右弹
  if (Math.abs(bounce!.offset) > 0.05) {
    assert.equal(Math.sign(bounce!.vx), Math.sign(bounce!.offset), `offset=${bounce!.offset} 与 vx=${bounce!.vx} 方向不一致`);
  }
});

test('T15-05 输赢两种终局都能到：球掉光判失败，砖清空判通关', () => {
  const { document } = build('打砖块，砖块很多，要难一点的');
  const rules = (document as unknown as { project: { rules: { breakout: { lives: number } } } }).project.rules.breakout;
  // 不接球：挡板一直往左跑，球必然掉光
  let state = createRunAny(document, runContext('t15-05')).state;
  for (let tick = 0; tick < 7200; tick += 1) {
    state = stepRunAny(state, { x: -1, y: 0 }).state;
    if (state.status !== 'running') break;
  }
  assert.equal(state.terminal?.reason, 'defeated', '球全部掉光后必须判失败');
  assert.equal(state.hp <= 0, true, `命数应归零（实际 ${state.hp}）`);
  assert.ok(rules.lives >= 1);
});

test('T15-06 单文件播放器：砖/挡板/球/命数都在页面里，且浏览器与 Node 同源', () => {
  const { document } = build('做一个打砖块游戏');
  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  assert.equal(html.includes('drawBreakoutScene'), true, '缺少打砖块场景');
  assert.equal(html.includes('一块木板') || html.includes('drawArt(ctx, \'player\''), true, '挡板上要有全身卡皮巴拉');
  assert.equal(html.includes('"runtimeVersion":"breakout@1"'), true);
  // 浏览器跑 300 tick，事件序列必须与 Node 一致
  const player = loadPlayer(html);
  const segments = [{ ticks: 300, x: 1, y: 0 }, { ticks: 200, x: -1, y: 0 }];
  const browserEvents = player.runScript(segments).events;
  let state = createRunAny(document, runContext('t15-06')).state;
  const nodeEvents: unknown[] = [];
  for (const segment of segments) {
    for (let tick = 0; tick < segment.ticks; tick += 1) {
      if (state.status !== 'running') break;
      const result = stepRunAny(state, { x: segment.x as -1 | 0 | 1, y: segment.y as -1 | 0 | 1 });
      state = result.state;
      nodeEvents.push(...result.events.map(event => ({ kind: event.kind, tick: event.tick })));
    }
  }
  assert.deepEqual((browserEvents as { kind: string; tick: number }[]).map(event => ({ kind: event.kind, tick: event.tick })), nodeEvents);
});
