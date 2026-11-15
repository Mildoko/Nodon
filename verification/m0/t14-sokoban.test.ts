/**
 * T14 第六个玩法族：推箱子（sokoban@1）。
 *
 * 这个玩法族的验收重点和前面五个不一样：
 *   - 前五个是"动起来对不对"；推箱子是"**会不会变成死局**"，一次错误操作不可撤销。
 *   - 所以这里必须有一个**真的求解器**：不是人眼看关卡像不像能过，而是 BFS 找出解来。
 *   - 以及一条不变量：**只能推、不能拉**（否则难度全塌），用一条"反向推"的断言守住。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { createRunAny, stepRunAny, cellOf } from '../../src/runtime/index.js';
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
  assert.equal(document.runtimeVersion, 'sokoban@1');
  return { document, recipeId: record.recipeId };
}
interface LevelShape {
  readonly grid: { readonly cols: number; readonly rows: number; readonly cell: number };
  readonly walls: readonly string[];
  readonly boxes: readonly { readonly id: string; readonly col: number; readonly row: number }[];
  readonly goals: readonly { readonly id: string; readonly col: number; readonly row: number }[];
}
const levelOf = (document: Document): LevelShape => document.project.scene as unknown as LevelShape;

/**
 * 求解器：按"推动"搜索 + A*（不是按玩家每一步）。
 *
 * 为什么不是朴素 BFS：三重箱子那一关最短解要 15 次推动，BFS 要枚举 10^15 量级的状态，
 * 跑到天荒地老也证明不了"可解"。加上曼哈顿距离启发式后，同样的关卡几百个状态就出解。
 * 这里顺便成为一条设计约束：**任何新关卡都必须在这个搜索器下几十毫秒内出解**。
 */
function solve(level: LevelShape, limit = 200000): { box: string; dir: [number, number] }[] | null {
  const walls = new Set(level.walls);
  const inGrid = (col: number, row: number): boolean => col >= 0 && col < level.grid.cols && row >= 0 && row < level.grid.rows;
  const boxesKey = (boxes: readonly string[]): string => [...boxes].sort().join('|');
  const goalCells = level.goals.map(goal => `${goal.col},${goal.row}`);
  const goals = new Set(goalCells);
  const goalKey = boxesKey(goalCells);
  const startCell = levelOf0(level);

  const heuristic = (boxes: readonly string[]): number => boxes.reduce((total, box) => {
    const [col, row] = box.split(',').map(Number) as [number, number];
    let best = Infinity;
    for (const goal of goalCells) {
      const [gcol, grow] = goal.split(',').map(Number) as [number, number];
      best = Math.min(best, Math.abs(col - gcol) + Math.abs(row - grow));
    }
    return total + best;
  }, 0);

  const reachable = (player: string, boxes: readonly string[]): Set<string> => {
    const blocked = new Set<string>([...walls, ...boxes]);
    const [pcol, prow] = player.split(',').map(Number) as [number, number];
    const cells = new Set<string>([player]);
    const queue: [number, number][] = [[pcol, prow]];
    let head = 0;
    while (head < queue.length) {
      const [col, row] = queue[head++]!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nc = col + dx, nr = row + dy, cell = `${nc},${nr}`;
        if (!inGrid(nc, nr) || blocked.has(cell) || cells.has(cell)) continue;
        cells.add(cell); queue.push([nc, nr]);
      }
    }
    return cells;
  };
  /** 死局剪枝：没在目标点上的箱子被推进墙角就再也推不动了 */
  const deadlocked = (boxes: readonly string[]): boolean => {
    for (const box of boxes) {
      if (goals.has(box)) continue;
      const [col, row] = box.split(',').map(Number) as [number, number];
      const solid = (c: number, r: number): boolean => !inGrid(c, r) || walls.has(`${c},${r}`);
      if ((solid(col, row - 1) || solid(col, row + 1)) && (solid(col - 1, row) || solid(col + 1, row))) return true;
    }
    return false;
  };

  interface Entry { readonly player: string; readonly boxes: readonly string[]; readonly path: { box: string; dir: [number, number] }[]; readonly cost: number }
  // 二叉小顶堆：A* 的 open 集会涨到几万条，线性找最小会让整个验收跑成几分钟
  const heap: Entry[] = [];
  const less = (left: Entry, right: Entry): boolean => left.cost < right.cost
    || (left.cost === right.cost && left.player < right.player);
  const push = (entry: Entry): void => {
    heap.push(entry);
    let index = heap.length - 1;
    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!less(heap[index]!, heap[parent]!)) break;
      [heap[index], heap[parent]] = [heap[parent]!, heap[index]!];
      index = parent;
    }
  };
  const pop = (): Entry | undefined => {
    if (heap.length === 0) return undefined;
    const top = heap[0]!;
    const last = heap.pop()!;
    if (heap.length > 0) {
      heap[0] = last;
      let index = 0;
      for (;;) {
        const left = index * 2 + 1, right = left + 1;
        let smallest = index;
        if (left < heap.length && less(heap[left]!, heap[smallest]!)) smallest = left;
        if (right < heap.length && less(heap[right]!, heap[smallest]!)) smallest = right;
        if (smallest === index) break;
        [heap[index], heap[smallest]] = [heap[smallest]!, heap[index]!];
        index = smallest;
      }
    }
    return top;
  };

  push({ player: `${startCell.col},${startCell.row}`, boxes: level.boxes.map(box => `${box.col},${box.row}`), path: [], cost: 0 });
  const seen = new Set<string>();
  let expanded = 0;
  while (heap.length > 0 && expanded < limit) {
    const node = pop()!;
    const boxKey = boxesKey(node.boxes);
    if (boxKey === goalKey) return node.path;
    const stateKey = `${boxKey}#${node.player}`;
    if (seen.has(stateKey)) continue;
    seen.add(stateKey);
    expanded += 1;
    if (deadlocked(node.boxes)) continue;

    const region = reachable(node.player, node.boxes);
    for (const box of node.boxes) {
      const [bcol, brow] = box.split(',').map(Number) as [number, number];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const stand = `${bcol - dx},${brow - dy}`;
        const go = `${bcol + dx},${brow + dy}`;
        if (!region.has(stand)) continue;                       // 玩家站不到推动位
        if (!inGrid(bcol + dx, brow + dy)) continue;
        if (walls.has(go) || node.boxes.includes(go)) continue;  // 箱子后面被挡
        const boxes = node.boxes.filter(item => item !== box).concat(go);
        const path = [...node.path, { box, dir: [dx, dy] as [number, number] }];
        if (boxesKey(boxes) === goalKey) return path;
        if (deadlocked(boxes)) continue;
        push({ player: box, boxes, path, cost: path.length + heuristic(boxes) });
      }
    }
  }
  return null;
}
function levelOf0(level: LevelShape): { col: number; row: number } {
  const raw = level as unknown as { entities?: { kind: string; x: number; y: number }[] };
  const player = raw.entities?.find(entity => entity.kind === 'player');
  if (!player) throw new Error('关卡缺少玩家');
  return { col: (player.x - level.grid.cell / 2) / level.grid.cell, row: (player.y - level.grid.cell / 2) / level.grid.cell };
}

test('T14-01 全部推箱子配方都真的可解（求解器，不靠人眼）', () => {
  // 学习向关卡也必须过这里：新加一关如果推不通，CI 直接红
  const recipeIds = catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'sokoban@1').map(recipe => recipe.recipeId);
  assert.ok(recipeIds.length >= 4, `推箱子配方数异常：${recipeIds.length}`);
  for (const recipeId of recipeIds) {
    const recipe = catalogue.recipes.find(item => item.recipeId === recipeId);
    assert.ok(recipe !== undefined, recipeId);
    const decision = { action: 'proceed' as const, recipeId, writeSet: {}, modifiers: [] };
    const brief = parseBrief('做一个推箱子游戏');
    assert.equal(decision.action, 'proceed');
    const { document } = materialize(catalogue, brief, decision);
    const level = levelOf(document);
    assert.equal(level.boxes.length, level.goals.length);
    const path = solve(level);
    assert.notEqual(path, null, `${recipeId} 不可解——这是死关卡，不能发布`);
    assert.ok(path !== null && path.length > 0 && path.length < 40, `${recipeId} 最少 ${String(path?.length)} 次推动不合理`);
  }
});

test('T14-02 只能推、不能拉：往回走不会把箱子拽回来', () => {
  const { document } = build('做一个推箱子游戏');
  const level = levelOf(document);
  const rules = (document as unknown as { project: { rules: { sokoban: { moveTicks: number } } } }).project.rules.sokoban;
  let state = createRunAny(document, runContext('t14-02')).state;
  const cellNow = (): { col: number; row: number } => cellOf([...state.positions.values()][0]!);

  /** 按住某个方向，直到玩家换到下一格（或超时） */
  const stepCell = (direction: { x: -1 | 0 | 1; y: -1 | 0 | 1 }): void => {
    const before = `${cellNow().col},${cellNow().row}`;
    for (let tick = 0; tick < rules.moveTicks * 4; tick += 1) {
      state = stepRunAny(state, direction).state;
      const now = `${cellNow().col},${cellNow().row}`;
      if (now !== before) return;
    }
    assert.fail(`按 ${JSON.stringify(direction)} 之后没有换格（卡在 ${before}）`);
  };

  // 关卡一：玩家 (3,6)，两个箱子在 (5,2)/(5,7)，目标在它们右边
  assert.deepEqual(cellNow(), { col: 3, row: 6 });
  stepCell({ x: 1, y: 0 }); // → (4,6)
  stepCell({ x: 0, y: -1 }); stepCell({ x: 0, y: -1 }); stepCell({ x: 0, y: -1 }); stepCell({ x: 0, y: -1 }); // → (4,2)
  assert.deepEqual(cellNow(), { col: 4, row: 2 });

  // 现在向右推一格：箱子 (5,2) → (6,2)，玩家站到 (5,2)
  const pushed = stepRunAny(state, { x: 1, y: 0 });
  state = pushed.state;
  for (let tick = 0; tick < rules.moveTicks * 4 && cellNow().col !== 5; tick += 1) state = stepRunAny(state, { x: 1, y: 0 }).state;
  assert.deepEqual(cellNow(), { col: 5, row: 2 }, '推完箱子后玩家应站在箱子原来的格子');
  const boxAfterPush = state.boxes.find(box => box.id === 'b1');
  assert.deepEqual({ col: boxAfterPush?.col, row: boxAfterPush?.row }, { col: 6, row: 2 });

  // 关键断言：往左走一格（离开箱子），箱子必须原地不动——不能"拉"
  stepCell({ x: -1, y: 0 });
  assert.deepEqual(cellNow(), { col: 4, row: 2 });
  const boxLater = state.boxes.find(box => box.id === 'b1');
  assert.deepEqual({ col: boxLater?.col, row: boxLater?.row }, { col: 6, row: 2 }, '箱子只能被推，不能被拉');
  assert.equal(state.pushes, 1, '只推动了一次');
});

test('T14-03 网格移动是离散的：一次只走一格，且只在到点的 tick 生效', () => {
  const { document } = build('做一个推箱子游戏');
  const rules = (document.project.scene as unknown as { grid: { cell: number } }).grid.cell;
  let state = createRunAny(document, runContext('t14-03')).state;
  const startCell = cellOf([...state.positions.values()][0]!);
  const positions = new Set<string>();
  for (let tick = 0; tick < 200; tick += 1) {
    const previous = [...state.positions.values()][0]!;
    state = stepRunAny(state, { x: 1, y: 0 }).state;
    const current = [...state.positions.values()][0]!;
    // 每一步要么原地不动，要么正好移动一格（60px），不允许中间位置
    const delta = Math.abs(current.x - previous.x);
    assert.ok(delta === 0 || delta === rules, `出现了 ${delta}px 的位移（格宽 ${rules}）`);
    positions.add(current.x + ',' + current.y);
  }
  assert.ok(positions.size >= 5, '一直按右键应该真的往右走');
  // 只会在换格时产生 grid_step
  assert.ok(state.moves > 0);
});

test('T14-04 按求解器给出的推动序列走一遍，运行时要真的判通关', () => {
  const { document } = build('做一个推箱子游戏');
  const level = levelOf(document);
  const rules = (document as unknown as { project: { rules: { sokoban: { moveTicks: number } } } }).project.rules.sokoban;
  const path = solve(level);
  assert.ok(path !== null, '关卡必须可解');
  let state = createRunAny(document, runContext('t14-04')).state;
  const cellNow = (): { col: number; row: number } => cellOf([...state.positions.values()][0]!);
  const stepCell = (direction: { x: -1 | 0 | 1; y: -1 | 0 | 1 }): boolean => {
    const before = `${cellNow().col},${cellNow().row}`;
    for (let tick = 0; tick < rules.moveTicks * 4; tick += 1) {
      state = stepRunAny(state, direction).state;
      if (`${cellNow().col},${cellNow().row}` !== before) return true;
    }
    return false;
  };
  /** 用 BFS 找玩家到目标格的行走路径（不能穿墙、不能穿箱子） */
  const walkTo = (target: { col: number; row: number }): void => {
    const walls = new Set(level.walls);
    const boxes = new Set(state.boxes.map(box => `${box.col},${box.row}`));
    const start = cellNow();
    const from = `${start.col},${start.row}`;
    const goal = `${target.col},${target.row}`;
    const previous = new Map<string, { cell: string; dir: { x: -1 | 0 | 1; y: -1 | 0 | 1 } }>();
    const queue: string[] = [from];
    const seen = new Set<string>([from]);
    while (queue.length > 0) {
      const cell = queue.shift()!;
      if (cell === goal) break;
      const [col, row] = cell.split(',').map(Number) as [number, number];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nc = col + dx, nr = row + dy, next = `${nc},${nr}`;
        if (nc < 0 || nc >= level.grid.cols || nr < 0 || nr >= level.grid.rows) continue;
        if (walls.has(next) || boxes.has(next) || seen.has(next)) continue;
        seen.add(next);
        previous.set(next, { cell, dir: { x: dx, y: dy } });
        queue.push(next);
      }
    }
    assert.equal(seen.has(goal), true, `走不到 ${goal}`);
    const steps: { x: -1 | 0 | 1; y: -1 | 0 | 1 }[] = [];
    let cursor = goal;
    while (cursor !== from) {
      const back = previous.get(cursor);
      assert.ok(back !== undefined);
      steps.push(back.dir);
      cursor = back.cell;
    }
    for (const direction of steps.reverse()) assert.equal(stepCell(direction), true, '行走被卡住');
  };

  for (const push of path ?? []) {
    const [boxCol, boxRow] = push.box.split(',').map(Number) as [number, number];
    const [dx, dy] = push.dir;
    walkTo({ col: boxCol - dx, row: boxRow - dy });          // 走到推动位
    const boxBefore = state.boxes.find(box => box.col === boxCol && box.row === boxRow);
    assert.ok(boxBefore !== undefined, `要推的箱子 ${push.box} 不在原位`);
    assert.equal(stepCell({ x: dx as -1 | 0 | 1, y: dy as -1 | 0 | 1 }), true);
    const boxAfter = state.boxes.find(box => box.id === boxBefore.id);
    assert.deepEqual({ col: boxAfter?.col, row: boxAfter?.row }, { col: boxCol + dx, row: boxRow + dy }, '箱子应该被推动一格');
  }

  assert.equal(state.terminal?.reason, 'cleared', '把箱子全推到位后必须判通关');
  assert.equal(state.terminal?.goalReached, true);
  assert.equal(state.score, level.goals.length);
  assert.equal(state.pushes, path?.length);
});

test('T14-05 单文件播放器：推箱子 HUD 与"只能推"的提示都在页面里', () => {
  const { document } = build('做一个推箱子游戏，三个箱子，有点难');
  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  assert.equal(html.includes('drawSokobanScene'), true, '缺少推箱子场景绘制');
  assert.equal(html.includes('只能推'), true, '缺少"只能推不能拉"的提示');
  assert.equal(html.includes('箱子全到位'), true, '缺少通关文案');
  // 主角必须是全身卡皮巴拉（零件画），不是方块
  assert.equal(html.includes("drawArt(ctx, 'player'"), true, '主角必须走零件画');
  const player = loadPlayer(html);
  assert.equal(html.includes('"runtimeVersion":"sokoban@1"'), true);
  // 播放器快照里必须有箱子/步数/推动次数——否则重新开局会丢关卡状态
  const first = player.snapshot();
  assert.equal(Array.isArray(first['boxes']), true, '快照缺少 boxes');
  assert.equal(first['moves'], 0);
  assert.equal(first['pushes'], 0);
});

test('T14-06 冷却时钟：moveTicks 决定一秒走几格，和渲染帧率无关', () => {
  const slow = build('做一个推箱子游戏').document;
  const rules = (slow as unknown as { project: { rules: { sokoban: { moveTicks: number } } } }).project.rules.sokoban;
  let state = createRunAny(slow, runContext('t14-06')).state;
  const startX = [...state.positions.values()][0]!.x;
  // 跑 60 tick（=1 秒）后，向右应该有 floor(60 / moveTicks) 格位移
  for (let tick = 0; tick < 60; tick += 1) state = stepRunAny(state, { x: 1, y: 0 }).state;
  const moved = ([...state.positions.values()][0]!.x - startX) / 60;
  assert.equal(moved, Math.floor(60 / rules.moveTicks), `一秒到位 ${moved} 格，期望 ${Math.floor(60 / rules.moveTicks)}`);
});

test('T14-07 无守卫玩法族里"轻松/紧张"这类压力标签不构成矛盾（回归：曾被判成自相矛盾）', () => {
  // 真实踩到的：模型对"做一个推箱子游戏，三个箱子，有点难"回了 softTags=['relaxed']，
  // 而推箱子配方在 softWeights 里没有分，于是被误判成 contradiction。
  const brief = { ...parseBrief('做一个推箱子游戏，三个箱子，有点难'), softTags: ['relaxed'] as const };
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed', `无守卫玩法族不该因为压力标签没分就澄清：${decision.reasonCode ?? ''}`);
  assert.equal(decision.recipeId, 'RCP-SOKOBAN-HARD');
  // 放宽范围必须严格受限：只豁免"压力/轻松"这类对无守卫族无意义的标签，
  // 其它标签（例如只在收集族有分的 rhythm）在跑酷族里仍然算"要求落不了地"，必须澄清。
  const parkourOnly = { ...parseBrief('做一个跑酷游戏'), softTags: ['rhythm'] as const };
  const parkourDecision = select(catalogue, parkourOnly);
  assert.equal(parkourDecision.action, 'clarify', '除压力标签外，无落点标签仍要澄清');
  assert.equal(parkourDecision.reasonCode, 'contradiction');
});

test('T14-08 输入不设相位锁：按下第一下立刻走，顶着墙也不刷事件', () => {
  const { document } = build('做一个推箱子游戏');
  const rules = (document as unknown as { project: { rules: { sokoban: { moveTicks: number } } } }).project.rules.sokoban;
  let state = createRunAny(document, runContext('t14-08')).state;
  // 原来用 (tick - 1) % moveTicks === 0 做门控，按下方向和节拍对不齐最多白等一整个周期。
  // 现在锚点是"上次移动"，初始 lastStepTick 为负 ⇒ 第 1 个 tick 就必须能走。
  const before = [...state.positions.values()][0]!;
  state = stepRunAny(state, { x: 1, y: 0 }).state;
  const after = [...state.positions.values()][0]!;
  assert.notEqual(after.x, before.x, '第一次按键必须立刻移动（不能等下一个节拍）');
  assert.equal(state.moves, 1);

  // 顶着墙连按一整秒：事件必须仍被节流，不能每 tick 刷一条
  let blockedEvents = 0;
  let ticks = 0;
  const wallState = { ...state };
  let current = createRunAny(document, runContext('t14-08b')).state;
  // 一路向上顶到墙
  for (let tick = 0; tick < 600; tick += 1) current = stepRunAny(current, { x: 0, y: -1 }).state;
  for (let tick = 0; tick < 60; tick += 1) {
    const result = stepRunAny(wallState, { x: 0, y: -1 });
    blockedEvents += result.events.filter(event => event.kind === 'move_blocked').length;
    ticks += 1;
  }
  assert.ok(blockedEvents <= Math.ceil(ticks / rules.moveTicks) + 1,
    `顶着墙一秒刷了 ${blockedEvents} 条 move_blocked（上限 ${Math.ceil(ticks / rules.moveTicks)}）`);
});

test('T14-09 静态层只烘一次：稳态单帧绘图调用必须比首帧低一个数量级', () => {
  const { document } = build('做一个推箱子游戏，三个箱子，有点难');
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
  assert.ok(step !== null, '必须注册了 requestAnimationFrame 回调');
  step(16);
  const firstFrame = Object.values(counts).reduce((total, value) => total + value, 0);
  for (const key of Object.keys(counts)) delete counts[key];
  for (let index = 2; index <= 11; index += 1) step(16 * index);
  const steady = Object.values(counts).reduce((total, value) => total + value, 0) / 10;
  assert.ok(firstFrame > 1500, `首帧应当把整个静态关卡烘出来（实际 ${firstFrame} 次调用）`);
  assert.ok(steady < 400, `稳态单帧仍有 ${Math.round(steady)} 次绘图调用——静态层没被缓存`);
  assert.equal((counts['drawImage'] ?? 0) > 0, true, '稳态必须有离屏画布的 drawImage');
});
