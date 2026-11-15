/**
 * T26 数轴跳跃（jumpcount@1）：K12 数学最基础的表征。
 *
 * 加法是往右跳、减法是往左跳、乘法是"跳几次"、除法是"跳几次能到"——
 * 所以这个族的验收全在**算术的正确性**上，而不是画面：
 *   1. 步长整除关系必须成立（走不到目标就是坏关卡，直接拒绝材料化）
 *   2. 站对了确认才通关；站错了确认必须失败（不能靠乱按试出来）
 *   3. 跳满次数还没站对也失败（教"次数用完了"）
 *   4. 跳出线外不算数，也不扣次数
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertDocument, validateDocument } from '../../src/domain/index.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { createRunAny, jumpcountLine, stepRunAny } from '../../src/runtime/index.js';
import { loadPlayer } from './harness.js';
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
  assert.equal(document.runtimeVersion, 'jumpcount@1');
  return { document, recipeId: record.recipeId };
}
/** 按 jumpTicks 节流：一直按同一个方向直到真的跳一格 */
function jump(state: ReturnType<typeof createRunAny>['state'], direction: -1 | 1) {
  let next = state;
  const kinds: string[] = [];
  const before = next.score;
  for (let tick = 0; tick < 200; tick += 1) {
    const result = stepRunAny(next, { x: direction, y: 0 });
    next = result.state;
    for (const event of result.events) kinds.push(event.kind);
    if (next.score !== before || next.status !== 'running') break;
  }
  return { state: next, kinds };
}
const confirm = (state: ReturnType<typeof createRunAny>['state']) => stepRunAny(state, { x: 0, y: -1 });

test('T26-01 关卡必须算术成立：步长整除、不平凡、走得到', () => {
  for (const item of [{ text: '数轴跳跃，每次跳3格', step: 3 }, { text: '数轴跳跃，每次跳4格，跳到16', step: 4 }]) {
    const { document } = build(item.text);
    const line = jumpcountLine(document);
    assert.equal(line.step, item.step, `${item.text} 的步长不对`);
    assert.equal((line.target - line.start) % line.step, 0, '目标必须能被步长整除');
    assert.notEqual(line.target, line.start, '目标不能等于起点');
    assert.equal((document.project.scene as unknown as { line: { max: number } }).line.max >= line.target, true, '目标必须在线内');
  }
});

test('T26-02 走不到的关卡会被拒绝（4 格一跳永远到不了 5）', () => {
  const { document } = build('数轴跳跃，每次跳4格，跳到16');
  const broken = JSON.parse(JSON.stringify(document)) as {
    project: { scene: { target: number }; semanticHash: string };
  };
  broken.project.scene.target = 5;
  const result = validateDocument(broken);
  assert.equal(result.valid, false);
  assert.equal(result.errors.some(error => error.code === 'E_JUMPCOUNT_UNREACHABLE'), true,
    `应当报 E_JUMPCOUNT_UNREACHABLE，实际 ${JSON.stringify(result.errors.map(error => error.code))}`);
  // 起点=目标也要拒（一次都不用跳，这关没意义）
  const trivial = JSON.parse(JSON.stringify(document)) as { project: { scene: { target: number }; semanticHash: string } };
  trivial.project.scene.target = 0;
  assert.equal(validateDocument(trivial).errors.some(error => error.code === 'E_JUMPCOUNT_TRIVIAL'), true);
});

test('T26-03 跳到目标后确认 ⇒ 通关；跳过头确认 ⇒ 失败', () => {
  const { document } = build('数轴跳跃，每次跳3格');
  const line = jumpcountLine(document);
  assert.equal(line.start, 0);
  assert.equal(line.target, 12);

  // 正确：跳 4 次（3+3+3+3）
  let state = createRunAny(document, ctx('t26-03')).state;
  for (let index = 0; index < 4; index += 1) state = jump(state, 1).state;
  assert.equal(state.score, 12, `4 次应当到 12（实际 ${state.score}）`);
  const done = confirm(state);
  state = done.state;
  assert.equal(state.terminal?.reason, 'cleared', '站对确认必须通关');
  assert.equal(done.events.some(event => event.kind === 'jump_confirmed'), true);

  // 错误：只跳 3 次就到 9 确认
  let short = createRunAny(document, ctx('t26-03b')).state;
  for (let index = 0; index < 3; index += 1) short = jump(short, 1).state;
  assert.equal(short.score, 9);
  const wrong = confirm(short);
  short = wrong.state;
  assert.equal(short.terminal?.reason, 'defeated', '站错确认必须失败（不能靠乱按试出来）');
});

test('T26-04 跳满次数还没站对 ⇒ 失败（"次数用完了"）', () => {
  // 默认关卡的可跳次数比"到达目标所需"多，所以在默认关里试不出"次数用完"；
  // 造一份把上限压到 2 次的文档，才真的能验证这条规则。
  const { document } = build('数轴跳跃，每次跳3格');
  const copy = JSON.parse(JSON.stringify(document)) as {
    project: { rules: { jumpcount: { maxJumps: number } }; scene: { target: number }; semanticHash: string };
  };
  copy.project.rules.jumpcount.maxJumps = 2;
  assert.equal(copy.project.scene.target, 12, '这一关的目标仍然是 12（2 次只能到 6）');
  const strict = assertDocument(copy as unknown);
  let state = createRunAny(strict, ctx('t26-04')).state;
  state = jump(state, 1).state;   // 3
  state = jump(state, 1).state;   // 6，第 2 次跳完仍不在 12
  assert.equal(state.moves, 2, `应当跳了 2 次（实际 ${state.moves}）`);
  assert.equal(state.score, 6);
  assert.equal(state.terminal?.reason, 'defeated', '次数用完且不在目标上必须失败');
});

test('T26-05 跳出线外不算数，也不消耗跳跃次数', () => {
  const { document } = build('数轴跳跃，每次跳3格');
  const line = jumpcountLine(document);
  // 从 0 往左跳：会到 -3，越界
  let state = createRunAny(document, ctx('t26-05')).state;
  const blocked = jump(state, -1);
  state = blocked.state;
  assert.equal(state.score, 0, '越界跳跃不改变位置');
  assert.equal(state.moves, 0, '越界跳跃不消耗次数');
  assert.equal(blocked.kinds.includes('jump_blocked'), true, '越界要有 jump_blocked 事件');
  assert.equal(line.start, 0);
});

test('T26-06 网页与 Node 同源：数字线与题面都内联，且方向键行为一致', () => {
  const { document } = build('数轴跳跃，每次跳4格，跳到16');
  const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  assert.equal(html.includes('drawJumpcountScene'), true, '缺少数轴场景');
  assert.equal(html.includes('"runtimeVersion":"jumpcount@1"'), true);
  assert.equal(/https?:\/\//.test(html), false);
  const player = loadPlayer(html);
  const segments = [{ ticks: 200, x: 1, y: 0 }, { ticks: 100, x: 0, y: -1 }];
  const browserEvents = (player.runScript(segments).events as { kind: string; tick: number }[]).map(event => ({ kind: event.kind, tick: event.tick }));
  let state = createRunAny(document, ctx('t26-06')).state;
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
  // 文档本身合法
  assert.doesNotThrow(() => assertDocument(JSON.parse(JSON.stringify(document))));
});
