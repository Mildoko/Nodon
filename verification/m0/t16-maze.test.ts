/**
 * T16 第八个玩法族：迷宫（maze@1）。
 *
 * 迷宫比推箱子简单（走错了退回来就行），但"看着像路其实走不到"是这类关卡最典型的坏味道。
 * 所以验收的核心是 **连通性**：出口必须真的走得到、钥匙必须真的拿得到——
 * 而且要用**走动**证明，不是用眼睛看，也不是只靠 materialize 的 flood fill。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { cellOf, createRunAny, mazeLevel, stepRunAny } from '../../src/runtime/index.js';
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
  assert.equal(document.runtimeVersion, 'maze@1');
  return { document, recipeId: record.recipeId };
}

/** 从起点做 BFS：返回可达格子集合（只用于和运行时行为对账，不替代真实走动） */
function reachable(document: Document): Set<string> {
  const level = mazeLevel(document);
  const player = document.project.scene.entities[0]!;
  const start = `${(player.x - 30) / 60},${(player.y - 30) / 60}`;
  const seen = new Set<string>([start]);
  const queue: string[] = [start];
  for (let head = 0; head < queue.length; head += 1) {
    const [col, row] = queue[head]!.split(',').map(Number) as [number, number];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nc = col + dx, nr = row + dy, cell = `${nc},${nr}`;
      if (nc < 0 || nc >= 16 || nr < 0 || nr >= 9) continue;
      if (level.walls.has(cell) || seen.has(cell)) continue;
      seen.add(cell); queue.push(cell);
    }
  }
  return seen;
}

/** 用真实按键把玩家从起点走到目标格（BFS 找路 + 逐格按住方向键） */
function walkTo(state: ReturnType<typeof createRunAny>['state'], target: { col: number; row: number }, moveTicks: number):
  { state: ReturnType<typeof createRunAny>['state']; events: string[] } {
  const level = mazeLevel(state.document);
  const current = cellOf([...state.positions.values()][0]!);
  const from = `${current.col},${current.row}`;
  const goal = `${target.col},${target.row}`;
  const previous = new Map<string, { cell: string; dir: { x: -1 | 0 | 1; y: -1 | 0 | 1 } }>();
  const queue = [from];
  const seen = new Set([from]);
  for (let head = 0; head < queue.length; head += 1) {
    const cell = queue[head]!;
    if (cell === goal) break;
    const [col, row] = cell.split(',').map(Number) as [number, number];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const nc = col + dx, nr = row + dy, next = `${nc},${nr}`;
      if (nc < 0 || nc >= 16 || nr < 0 || nr >= 9) continue;
      if (level.walls.has(next) || seen.has(next)) continue;
      seen.add(next);
      previous.set(next, { cell, dir: { x: dx, y: dy } });
      queue.push(next);
    }
  }
  assert.equal(seen.has(goal), true, `迷宫走不到 ${goal}`);
  const steps: { x: -1 | 0 | 1; y: -1 | 0 | 1 }[] = [];
  let cursor = goal;
  while (cursor !== from) {
    const back = previous.get(cursor);
    assert.ok(back !== undefined);
    steps.push(back.dir);
    cursor = back.cell;
  }
  const events: string[] = [];
  let next = state;
  for (const direction of steps.reverse()) {
    const before = `${cellOf([...next.positions.values()][0]!).col},${cellOf([...next.positions.values()][0]!).row}`;
    for (let tick = 0; tick < moveTicks * 4; tick += 1) {
      const result = stepRunAny(next, direction);
      next = result.state;
      for (const event of result.events) events.push(String(event.kind));
      if (`${cellOf([...next.positions.values()][0]!).col},${cellOf([...next.positions.values()][0]!).row}` !== before) break;
      if (next.status !== 'running') break;
    }
  }
  return { state: next, events };
}

test('T16-01 迷宫连通：出口可达，所有钥匙也可达', () => {
  for (const text of ['做一个迷宫游戏', '迷宫，要拿钥匙才能出去']) {
    const { document, recipeId } = build(text);
    const level = mazeLevel(document);
    const seen = reachable(document);
    assert.equal(seen.has(`${level.exitCell.col},${level.exitCell.row}`), true, `${recipeId} 出口走不到`);
    for (const key of level.keys) assert.equal(seen.has(`${key.col},${key.row}`), true, `${recipeId} 钥匙 ${key.id} 走不到`);
  }
});

test('T16-02 真的走进出口 ⇒ 判通关（不是靠 flood fill 推断）', () => {
  const { document } = build('做一个迷宫游戏');
  const level = mazeLevel(document);
  const moveTicks = (document as unknown as { project: { rules: { maze: { moveTicks: number } } } }).project.rules.maze.moveTicks;
  let state = createRunAny(document, runContext('t16-02')).state;
  const walked = walkTo(state, level.exitCell, moveTicks);
  state = walked.state;
  assert.equal(state.terminal?.reason, 'goal', `走进出口后必须判通关（实际 ${String(state.terminal?.reason)}）`);
  assert.equal(state.terminal?.goalReached, true);
  assert.ok(state.moves > 0, '步数必须被记录');
});

test('T16-03 有钥匙的关：没拿齐钥匙走到出口不算通关', () => {
  const { document } = build('迷宫，要拿钥匙才能出去');
  const level = mazeLevel(document);
  assert.ok(level.keys.length >= 2, '钥匙关必须真的有多把钥匙');
  const moveTicks = (document as unknown as { project: { rules: { maze: { moveTicks: number } } } }).project.rules.maze.moveTicks;
  let state = createRunAny(document, runContext('t16-03')).state;
  // 先直接走到出口（不拿钥匙）
  const first = walkTo(state, level.exitCell, moveTicks);
  state = first.state;
  const atExit = cellOf([...state.positions.values()][0]!);
  const unlocked = state.terminal !== null && state.terminal.reason === 'goal';
  if (!unlocked) {
    assert.equal(atExit.col, level.exitCell.col, '玩家确实站在出口上');
    assert.equal(state.collectedIds.size < level.keys.length, true, '此时没拿齐钥匙');
    // 拿齐钥匙后再回来：必须能通关
    for (const key of level.keys) state = walkTo(state, key, moveTicks).state;
    assert.equal(state.collectedIds.size, level.keys.length, '钥匙应全部收下');
    state = walkTo(state, level.exitCell, moveTicks).state;
    assert.equal(state.terminal?.reason, 'goal', '拿齐钥匙后走到出口必须通关');
  } else {
    // 如果路上顺手全拿了，那也合法——但要确认钥匙确实齐了
    assert.equal(state.collectedIds.size, level.keys.length);
  }
});

test('T16-04 墙不可穿，且移动是离散的（一格一格）', () => {
  const { document } = build('做一个迷宫游戏');
  const level = mazeLevel(document);
  const moveTicks = (document as unknown as { project: { rules: { maze: { moveTicks: number } } } }).project.rules.maze.moveTicks;
  let state = createRunAny(document, runContext('t16-04')).state;
  const cells = new Set<string>();
  for (let tick = 0; tick < 400; tick += 1) {
    const before = [...state.positions.values()][0]!;
    state = stepRunAny(state, { x: 0, y: -1 }).state;
    const after = [...state.positions.values()][0]!;
    const delta = Math.abs(after.y - before.y);
    assert.ok(delta === 0 || delta === 60, `出现了 ${delta}px 的位移（格宽 60）`);
    const cell = cellOf(after);
    assert.equal(level.walls.has(`${cell.col},${cell.row}`), false, `走进了墙 ${cell.col},${cell.row}`);
    cells.add(`${cell.col},${cell.row}`);
  }
  void moveTicks;
  assert.ok(cells.size >= 1);
});

test('T16-05 单文件播放器：迷宫有出口/钥匙 HUD，浏览器与 Node 同源', () => {
  const { document } = build('迷宫，要拿钥匙才能出去');
  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  assert.equal(html.includes('drawMazeScene'), true, '缺少迷宫场景绘制');
  assert.equal(html.includes('走到绿门就赢'), true, '缺少玩法提示');
  assert.equal(html.includes('"runtimeVersion":"maze@1"'), true);
  const player = loadPlayer(html);
  const segments = [{ ticks: 240, x: 0, y: -1 }, { ticks: 240, x: 1, y: 0 }];
  const browserEvents = (player.runScript(segments).events as { kind: string; tick: number }[]).map(event => ({ kind: event.kind, tick: event.tick }));
  let state = createRunAny(document, runContext('t16-05')).state;
  const nodeEvents: { kind: string; tick: number }[] = [];
  for (const segment of segments) {
    for (let tick = 0; tick < segment.ticks; tick += 1) {
      if (state.status !== 'running') break;
      const result = stepRunAny(state, { x: segment.x as -1 | 0 | 1, y: segment.y as -1 | 0 | 1 });
      state = result.state;
      for (const event of result.events) nodeEvents.push({ kind: event.kind, tick: event.tick });
    }
  }
  assert.deepEqual(browserEvents, nodeEvents, '浏览器与 Node 的事件序列必须一致');
});

test('T16-06 迷宫静态层也缓存：稳态单帧绘图调用明显低于首帧', () => {
  const { document } = build('做一个迷宫游戏');
  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  const counts: Record<string, number> = {};
  const store: Record<string | symbol, unknown> = {};
  const counting = new Proxy(store, {
    get: (target, property) => {
      if (property in target) return target[property];
      return () => { const key = String(property); counts[key] = (counts[key] ?? 0) + 1; };
    },
    set: (target, property, value) => { target[property] = value; return true; },
  });
  const player = loadPlayer(html, { context: counting });
  player.start();
  const step = player.frame();
  assert.ok(step !== null);
  step(16);
  const firstFrame = Object.values(counts).reduce((total, value) => total + value, 0);
  for (const key of Object.keys(counts)) delete counts[key];
  for (let index = 2; index <= 11; index += 1) step(16 * index);
  const steady = Object.values(counts).reduce((total, value) => total + value, 0) / 10;
  assert.ok(firstFrame > 800, `首帧应烘出整个迷宫（实际 ${firstFrame}）`);
  assert.ok(steady < 400, `稳态单帧 ${Math.round(steady)} 次调用——迷宫静态层没被缓存`);
});
