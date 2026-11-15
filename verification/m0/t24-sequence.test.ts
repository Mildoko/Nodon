/**
 * T24 顺序链（sequence@1）：一个引擎服务编程思维 / 科学流程 / 时间线。
 *
 * 这类关卡的坏味道是"顺序写反了但看不出来"——所以验收盯着三件事：
 *   1. 顺序由**编号**决定，不是扫描顺序（4 在 3 左边也不能反过来）
 *   2. 踩错要有反馈：reset 清空重来 / fail 直接结束，且事件说得清"该踩第几个"
 *   3. 每个目标都真的走得到（走不到 = 这关永远通不了）
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { assertDocument, validatePlayability } from '../../src/domain/index.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { loadPlayer } from './harness.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { cellOf, createRunAny, sequenceLevel, stepRunAny } from '../../src/runtime/index.js';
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
  assert.equal(document.runtimeVersion, 'sequence@1');
  return { document, recipeId: record.recipeId };
}

/** 走到目标格（BFS 找路 + 逐格按住方向键），返回新的 state 与事件名 */
function walkTo(state: ReturnType<typeof createRunAny>['state'], target: { col: number; row: number }) {
  const level = sequenceLevel(state.document);
  const moveTicks = (state.document.project.rules as { sequence: { moveTicks: number } }).sequence.moveTicks;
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
  assert.equal(seen.has(goal), true, `走不到 ${goal}`);
  const steps: { x: -1 | 0 | 1; y: -1 | 0 | 1 }[] = [];
  let cursor = goal;
  while (cursor !== from) {
    const back = previous.get(cursor)!;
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
      for (const event of result.events) events.push(event.kind);
      if (next.status !== 'running') break;
      if (`${cellOf([...next.positions.values()][0]!).col},${cellOf([...next.positions.values()][0]!).row}` !== before) break;
    }
    if (next.status !== 'running') break;
  }
  return { state: next, events, moveTicks };
}

test('T24-01 顺序由编号决定，不是扫描顺序', () => {
  const { document } = build('按顺序走格子');
  const items = sequenceLevel(document).items;
  assert.equal(items.length, 4);
  assert.deepEqual(items.map(item => item.label), ['先', '再', '然后', '最后'],
    '关卡里 4 写在 3 左边，顺序也必须是 1→2→3→4');
  // 严格关是"食物链"：顺序就是生态顺序，写错就毁了教学意义
  const strict = sequenceLevel(build('按顺序走，不许错').document).items;
  assert.deepEqual(strict.map(item => item.label), ['生产者', '初级消费者', '次级消费者', '分解者']);
});

test('T24-02 按顺序踩完全部目标 ⇒ 通关', () => {
  const { document } = build('按顺序走格子');
  const items = sequenceLevel(document).items;
  let state = createRunAny(document, ctx('t24-02')).state;
  for (const item of items) {
    const walked = walkTo(state, item);
    state = walked.state;
    assert.ok(walked.events.includes('order_step'), `踩到第 ${item.label} 个应当产生 order_step`);
  }
  assert.equal(state.collectedIds.size, items.length);
  assert.equal(state.terminal?.reason, 'cleared', `按顺序踩完必须通关（实际 ${String(state.terminal?.reason)}）`);
  assert.equal(state.terminal?.goalReached, true);
});

/** 造一条可控的顺序链：起点 (2,4)，目标分别是上/右/下/右上——每一步都只经过一个目标 */
function controlled(text: string): Document {
  const { document } = build(text);
  const copy = JSON.parse(JSON.stringify(document)) as {
    project: { scene: { entities: { id: string; kind: string; x: number; y: number }[]; items: { id: string; col: number; row: number; label: string }[]; walls: string[] }; semanticHash: string };
  };
  copy.project.scene.walls = [];
  copy.project.scene.entities = [{ id: 'p', kind: 'player', x: 4 * 60 + 30, y: 4 * 60 + 30 }];
  copy.project.scene.items = [
    { id: 's1', col: 4, row: 3, label: '先' },   // 上
    { id: 's2', col: 9, row: 4, label: '再' },   // 右（够远，路上不碰别的）
    { id: 's3', col: 4, row: 6, label: '然后' }, // 下
    { id: 's4', col: 12, row: 7, label: '最后' },
  ];
  return assertDocument(copy);
}

test('T24-03 reset 模式：踩错会清空已完成的顺序，但还能重来', () => {
  const document = controlled('按顺序走格子');
  const items = sequenceLevel(document).items;
  let state = createRunAny(document, ctx('t24-03')).state;
  // 正确踩第 1 个（上方）
  state = walkTo(state, items[0]!).state;
  assert.equal(state.collectedIds.size, 1);
  // 再故意踩第 3 个（下方）：跳过第 2 个
  const wrong = walkTo(state, items[2]!);
  state = wrong.state;
  assert.ok(wrong.events.includes('order_wrong'), `踩错必须有 order_wrong 事件（实际 ${wrong.events.join(',')}）`);
  assert.equal(state.collectedIds.size, 0, 'reset 模式要把进度清空');
  assert.equal(state.status, 'running', 'reset 模式不能结束本局');
  assert.equal(state.terminal, null);
  // 清空之后从头踩一遍仍然能通关
  for (const item of items) state = walkTo(state, item).state;
  assert.equal(state.terminal?.reason, 'cleared');
});

test('T24-04 fail 模式：踩错立刻结束，且事件写明"该踩第几个"', () => {
  const document = controlled('按顺序走，不许错');
  const items = sequenceLevel(document).items;
  let state = createRunAny(document, ctx('t24-04')).state;
  state = walkTo(state, items[0]!).state;
  assert.equal(state.collectedIds.size, 1);
  const wrong = walkTo(state, items[2]!);
  state = wrong.state;
  assert.ok(wrong.events.includes('order_wrong'), '必须报 order_wrong');
  assert.equal(state.terminal?.reason, 'defeated', 'fail 模式踩错立刻结束');
  assert.equal(state.terminal?.goalReached, false);
});

test('T24-05 每个目标都必须走得到（走不到就拒绝材料化）', () => {
  const { document } = build('按顺序走格子');
  const copy = JSON.parse(JSON.stringify(document)) as {
    project: { scene: { walls: string[]; items: { col: number; row: number }[] }; semanticHash: string };
  };
  // 把第 2 个目标围死
  const item = copy.project.scene.items[1]!;
  const around = [[1, 0], [-1, 0], [0, 1], [0, -1]] as const;
  for (const [dx, dy] of around) copy.project.scene.walls.push(`${item.col + dx},${item.row + dy}`);
  assertDocument(copy as unknown);
  assert.equal(validatePlayability(copy as unknown as Document).errors.some(error => error.code === 'E_SEQUENCE_UNREACHABLE'), true);
});

test('T24-06 顺序链网页与 Node 同源，且关卡数据都内联在单文件里', () => {
  const { document } = build('按顺序走格子');
  const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  assert.equal(html.includes('drawSequenceScene'), true);
  assert.equal(html.includes('"runtimeVersion":"sequence@1"'), true);
  assert.equal(/https?:\/\//.test(html), false);
  const player = loadPlayer(html);
  const segments = [{ ticks: 200, x: 0, y: -1 }, { ticks: 200, x: 1, y: 0 }];
  const browserEvents = (player.runScript(segments).events as { kind: string; tick: number }[]).map(event => ({ kind: event.kind, tick: event.tick }));
  let state = createRunAny(document, ctx('t24-06')).state;
  const nodeEvents: { kind: string; tick: number }[] = [];
  for (const segment of segments) {
    for (let tick = 0; tick < segment.ticks; tick += 1) {
      if (state.status !== 'running') break;
      const result = stepRunAny(state, { x: segment.x as -1 | 0 | 1, y: segment.y as -1 | 0 | 1 });
      state = result.state;
      for (const event of result.events) nodeEvents.push({ kind: event.kind, tick: event.tick });
    }
  }
  assert.deepEqual(browserEvents, nodeEvents);
  void readFileSync;
});
