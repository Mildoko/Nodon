import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { dirOf, loadPlayer as load, nodeRun, type Segment } from './harness.js';
import { canonicalJson, canonicalSHA256, type Document } from '../../src/domain/index.js';
import { createRun, stepRun, snapshotRun, type RunContext } from '../../src/runtime/index.js';
import { collectRules } from './rules-helper.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle, bundleHash } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const bundle = buildBrowserBundle();
const SMOKE = JSON.parse(readFileSync('verification/inputs/smoke.json', 'utf8')) as {
  scriptId: string; segments: { ticks: number; x: number; y: number }[]; maxTicks: number;
};
interface FrozenVector {
  readonly id: string; readonly brief: string; readonly script: readonly { ticks: number; x: number; y: number }[];
  readonly eventSha256: string; readonly eventCount: number;
  readonly terminal: string | null; readonly score: number; readonly tick: number;
}
const FROZEN = JSON.parse(readFileSync('verification/m0/frozen-event-vector.json', 'utf8')) as {
  scriptId: string; vectors: FrozenVector[];
};

function documentFor(text: string): Document {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  return materialize(catalogue, brief, decision).document;
}

/** 与播放器完全同构的 Node 侧驱动：按段输入，终局即停。 */
const dir = dirOf;
function runScript(document: Document, context: RunContext, segments: readonly Segment[]) {
  return nodeRun(document, context, segments);
}

test('T4-01 浏览器包自包含：无 import/export、无外链、符号齐全', () => {
  assert.ok(bundle.script.length > 10_000, '包体过小，可能缺模块');
  assert.equal(/https?:\/\//.test(bundle.script), false);
  assert.equal(/^\s*import\s/m.test(bundle.script), false);
  assert.equal(/^\s*export\s/m.test(bundle.script), false);
  for (const symbol of ['stepRun', 'snapshotRun', 'FrozenMap', 'FrozenSet', 'RuntimeFault', 'relativeSegmentContact']) {
    assert.match(bundle.script, new RegExp(`(function|class|const)\\s+${symbol}\\b`), symbol);
  }
  assert.match(bundleHash(bundle), /^sha256:[0-9a-f]{64}$/);
});

test('T4-02 HTML 字节级可复现，且零外链', () => {
  const document = documentFor('想冒险拿高分，不要限时');
  const playable = preparePlayableRun(document, bundle);
  const render = () => renderHtml({ document, bundle, playable });
  const first = render();
  // 人为跨越毫秒边界，避免"同一毫秒内两次渲染"掩盖时间戳类不确定性
  const spin = Date.now();
  while (Date.now() - spin < 3) { /* busy wait 3ms */ }
  const second = render();
  assert.equal(first, second, '同一输入两次生成必须完全相同');
  assert.equal(/https?:\/\//.test(first), false, '不得出现 http(s)://');
  assert.equal(/<script[^>]+\bsrc=/.test(first), false, '不得有外部脚本');
  assert.equal(/<link\b/i.test(first), false, '不得有外部样式/资源');
  assert.equal(/\bfetch\s*\(/.test(first), false, '不得使用 fetch');
  assert.equal(/XMLHttpRequest/.test(first), false, '不得使用 XHR');
  assert.equal(first.includes(bundle.script), true, '必须内联 runtime');
});

test('T4-03 浏览器与 Node 同源，且三终局（win/caught/timeout）与冻结向量一致', () => {
  assert.equal(FROZEN.vectors.length, 4, '冻结向量必须覆盖三种终局 + CC-SMOKE-01');
  assert.ok(FROZEN.vectors.some(vector => vector.id === 'smoke'), '必须包含 CC-SMOKE-01 的 180 tick 锚点');
  for (const vector of FROZEN.vectors) {
    const document = documentFor(vector.brief);
    const playable = preparePlayableRun(document, bundle);
    const harness = load(renderHtml({ document, bundle, playable, title: vector.id }));
    const fromBrowser = harness.runScript(vector.script);
    const fromNode = runScript(document, playable.context, vector.script);

    assert.deepEqual(fromBrowser.events, fromNode.events, `${vector.id}: 浏览器事件必须与 Node 逐字节一致`);
    assert.equal(canonicalJson(fromBrowser.state), canonicalJson(fromNode.state), `${vector.id}: 终局快照必须一致`);
    assert.equal(canonicalSHA256(fromNode.events as never), vector.eventSha256, `${vector.id}: 事件序列与冻结向量不一致`);
    assert.equal(fromNode.events.length, vector.eventCount, vector.id);
    const terminal = (fromNode.state as { terminal: { reason: string } | null }).terminal;
    assert.equal(terminal?.reason ?? null, vector.terminal, `${vector.id}: 终局原因`);
    assert.equal((fromNode.state as { score: number }).score, vector.score, vector.id);
    assert.equal((fromNode.state as { tick: number }).tick, vector.tick, vector.id);
    // 浏览器侧也必须真的到达同一终局（不是只跑完脚本）
    assert.equal((fromBrowser.state['terminal'] as { reason: string } | null)?.reason ?? null, vector.terminal, `${vector.id}: 浏览器终局`);
  }
});

test('T4-04 多个配方都能渲染并跑完 180 tick，无异常', () => {
  for (const text of ['做个轻松收集游戏，不计时', '无守卫30秒收集', '两个守卫追我，收集奖励，不限时']) {
    const document = documentFor(text);
    const playable = preparePlayableRun(document, bundle);
    const harness = load(renderHtml({ document, bundle, playable }));
    const result = harness.runScript(SMOKE.segments);
    const node = runScript(document, playable.context, SMOKE.segments);
    assert.deepEqual(result.events, node.events, text);
    assert.equal(result.state['tick'], node.state.tick, text);
    // 事件数取决于该配方布局与固定输入是否真发生接触，这里只要求与 Node 一致
    assert.equal(result.events.length, node.events.length, text);
  }
});

test('T4-05 键盘轴向合并与失焦暂停在播放器里真的生效', () => {
  const document = documentFor('想冒险拿高分，不要限时');
  const harness = load(renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) }));
  assert.equal(harness.constants().STEP, 1 / 60, '固定步长必须是 1/60');
  assert.deepEqual(harness.held(), { x: 0, y: 0 });
  harness.press('ArrowLeft');
  assert.deepEqual(harness.held(), { x: -1, y: 0 });
  harness.press('ArrowRight');
  assert.deepEqual(harness.held(), { x: 0, y: 0 }, '相反方向必须抵消');
  harness.release('ArrowLeft');
  assert.deepEqual(harness.held(), { x: 1, y: 0 });
  harness.press('d');
  assert.deepEqual(harness.held(), { x: 1, y: 0 }, '同向重复按键不得叠加');
  harness.press('ArrowUp');
  harness.press('s');
  assert.deepEqual(harness.held(), { x: 1, y: 0 }, '上下抵消');
  harness.release('s');
  assert.deepEqual(harness.held(), { x: 1, y: -1 });
  // 失焦：清键 + 暂停
  harness.blur();
  assert.deepEqual(harness.held(), { x: 0, y: 0 });
  assert.equal(harness.paused(), true, '失焦必须暂停');
});

test('T4-06 固定输入驱动不依赖墙钟：同一脚本重复执行结果一致', () => {
  const document = documentFor('无守卫30秒收集');
  const playable = preparePlayableRun(document, bundle);
  const harness = load(renderHtml({ document, bundle, playable }));
  const first = harness.runScript(SMOKE.segments);
  harness.reset();
  const second = harness.runScript(SMOKE.segments);
  assert.equal(canonicalSHA256(first.events as never), canonicalSHA256(second.events as never));
  assert.equal(canonicalJson(first.state), canonicalJson(second.state));
  // 事件里不得出现墙钟时间
  const serialized = JSON.stringify(first.events);
  assert.equal(/clientSentAt|Date\.now|performance\.now/.test(serialized), false);
  assert.match(createHash('sha256').update(serialized).digest('hex'), /^[0-9a-f]{64}$/);
});

test('T4-07 内嵌文档被改动时播放器必须拒绝开始（完整性自检）', () => {
  const document = documentFor('做个轻松收集游戏，不计时');
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  const clean = load(html);
  assert.equal(clean.integrity().includes('不一致'), false, '原文件不应报不一致');
  // 精确改一处规则值，其余不变
  const tampered = html.replace('"targetScore":4', '"targetScore":99');
  assert.notEqual(tampered, html, '篡改必须真的发生');
  const broken = load(tampered);
  assert.equal(broken.integrity().includes('不一致'), true, '改动后必须被察觉');
  assert.equal(broken.paused(), true, '改动后必须保持暂停');
});

test('T4-08 冻结向量必须带独立语义锚点，不能只自证', () => {
  for (const vector of FROZEN.vectors) {
    const document = documentFor(vector.brief);
    const playable = preparePlayableRun(document, bundle);
    const fromNode = runScript(document, playable.context, vector.script);
    const state = fromNode.state as { score: number; tick: number; terminal: { reason: string } | null };
    const rules = collectRules(document);
    if (vector.id === 'smoke') {
      assert.equal(state.tick, 180, 'smoke 向量必须是 180 tick');
      // 语义锚点：这份脚本只向右/下/左走，能领到的奖励数由布局决定，但必须是确定值
      assert.equal(state.score, 1, 'smoke 脚本必须恰好领到 1 分');
      assert.equal(fromNode.events.length, vector.eventCount, 'smoke 事件数必须与冻结一致');
    }
    if (vector.terminal === 'timeout') {
      assert.equal(state.tick, rules.timer.limit * 60, 'timeout 必须正好等于 limit×60');
    }
    if (vector.terminal === 'win') {
      assert.equal(state.score >= rules.goal.targetScore, true, 'win 必须达到目标分');
      assert.equal(playable.initial.tick, 0);
    }
    if (vector.terminal === 'caught') {
      // 闭式锚点：接触发生在距离缩到 (r_player + r_guard) 的那一 tick
      const entity = (kind: string) => document.project.scene.entities.find(item => item.kind === kind);
      const player = entity('player');
      const guard = entity('guard');
      assert.ok(player && guard);
      const gap = Math.abs(guard.x - player.x) - (12 + 14);
      const expected = Math.ceil(gap / (rules.guards.speed / 60));
      assert.equal(state.tick, expected, `caught tick 必须等于闭式期望 ${expected}`);
    }
    // 终局一定产生 round_ended；smoke 至少产生 run_started
    assert.ok(fromNode.events.length >= (vector.terminal === null ? 1 : 1), vector.id);
  }
});

test('T4-09 隐藏页面（visibilitychange）恢复后不得继续沿原方向移动', () => {
  const document = documentFor('想冒险拿高分，不要限时');
  const harness = load(renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) }));
  harness.press('ArrowLeft');
  assert.deepEqual(harness.held(), { x: -1, y: 0 });
  harness.hide();
  assert.deepEqual(harness.held(), { x: 0, y: 0 }, '隐藏后必须清键');
  assert.equal(harness.paused(), true, '隐藏后必须暂停');
});

test('T4-10 rAF 帧路径（实时循环）也必须与固定步长一致，且失焦后停推', () => {
  const document = documentFor('想冒险拿高分，不要限时');
  const playable = preparePlayableRun(document, bundle);
  const html = renderHtml({ document, bundle, playable });
  const start = html.indexOf('<script>');
  const end = html.lastIndexOf('</script>');
  const code = html.slice(start + '<script>'.length, end);
  const handlers = new Map<string, ((event: unknown) => void)[]>();

  let frame: ((now: number) => void) | null = null;
  const canvas = {
    width: 960, height: 540, focus: () => {},
    getContext: () => new Proxy({}, {
      get: (target: Record<string | symbol, unknown>, property) => (property in target ? target[property] : () => undefined),
      set: (target: Record<string | symbol, unknown>, property, value) => { target[property] = value; return true; },
    }),
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      handlers.set(type, [...(handlers.get(type) ?? []), handler]);
    },
  };
  const button = () => {
    const own: ((event: unknown) => void)[] = [];
    return { textContent: '', addEventListener: (_t: string, h: (event: unknown) => void) => own.push(h), click: () => { for (const h of own) h({}); }, trigger: () => { for (const h of own) h({}); } };
  };
  const startButton = button();
  const nodes: Record<string, unknown> = {
    'play-canvas': canvas, hud: { textContent: '' }, status: { textContent: '' },
    start: startButton, reset: button(), sound: button(),
    result: { hidden: true, textContent: '', addEventListener: () => {} },
    'result-badge': { hidden: true, textContent: '' },
    'result-title': { hidden: true, textContent: '' },
    'result-line': { hidden: true, textContent: '' },
    again: button(), dismiss: button(),
  };
  const sandbox: Record<string, unknown> = {
    window: { addEventListener: () => {} },
    document: { getElementById: (id: string) => nodes[id] ?? null, addEventListener: () => {}, hidden: false },
    requestAnimationFrame: (cb: (now: number) => void) => { frame = cb; return 0; },
    console,
  };
  sandbox.globalThis = sandbox;
  runInContext(code, createContext(sandbox), { filename: 'm0-frame.js' });
  const api = (sandbox.window as { __m0: { snapshot(): { tick: number } } }).__m0;
  assert.equal(api.snapshot().tick, 0, '初始 tick 必须为 0');
  // 按 60fps 推进 60 帧 ⇒ 约 60 tick（固定 1/60 步长）
  (startButton as unknown as { trigger(): void }).trigger();
  for (let index = 1; index <= 60; index++) (frame as unknown as (now: number) => void)(index * (1000 / 60));
  const tick = api.snapshot().tick;
  assert.ok(tick >= 58 && tick <= 60, `60 帧应推进约 60 tick，实际 ${tick}`);
  // 一次超长 delta 只能追赶 5 步
  const before = api.snapshot().tick;
  (frame as unknown as (now: number) => void)(1000 * 60);
  assert.ok(api.snapshot().tick - before <= 5, '单帧最多追赶 5 步');
  // 失焦后停止推进
  for (const handler of handlers.get('blur') ?? []) handler({});
  const pausedTick = api.snapshot().tick;
  (frame as unknown as (now: number) => void)(1000 * 61);
  assert.equal(api.snapshot().tick, pausedTick, '失焦后不得推进');
});

test('T4-11 打包作用域不得有重名（本次 bush 的真实原因：parkour 的 event 覆盖了 survive 的）', () => {
  // 把内联的每个模块切开，逐文件收集顶层声明名，再检查拼接后是否有重名
  const declarations = new Map<string, string[]>();
  const scan = (source: string, label: string): void => {
    const names: string[] = [];
    for (const match of source.matchAll(/^(?:function|class)\s+([A-Za-z_$][\w$]*)/gm)) names.push(match[1] as string);
    for (const match of source.matchAll(/^(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=/gm)) names.push(match[1] as string);
    declarations.set(label, names);
  };
  const bundle = buildBrowserBundle();
  // 按 bundle.sourceFiles 的路径分块扫描（每块以源码文件头注释分隔不现实，直接扫同名文件）
  for (const file of bundle.sourceFiles) {
    scan(readFileSync(file.path, 'utf8'), file.path);
  }
  const seen = new Map<string, string>();
  const collisions: string[] = [];
  for (const [file, names] of declarations) {
    for (const name of names) {
      const owner = seen.get(name);
      if (owner !== undefined) collisions.push(`${name}: ${owner} / ${file}`);
      else seen.set(name, file);
    }
  }
  assert.deepEqual(collisions, [], `打包后同名符号会互相覆盖：\n${collisions.join('\n')}`);
});

test('T4-12 通关结算面板：四个玩法都要有结果，且文案随玩法变化', () => {
  const document = documentFor('想冒险拿高分，不要限时');
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  for (const marker of ['id="result"', 'id="result-title"', 'id="result-line"', 'id="again"', 'id="dismiss"']) {
    assert.equal(html.includes(marker), true, `缺少结算面板元素 ${marker}`);
  }
  for (const marker of ['function resultSummary', '通关！', 'WIN_REASONS', 'syncResult']) {
    assert.equal(html.includes(marker), true, `缺少结算逻辑 ${marker}`);
  }
  // 四种玩法的统计口径都要在
  for (const marker of ['得分 ', '坚持', '用时', '收下 ']) {
    assert.equal(html.includes(marker), true, `结算文案缺少 ${marker}`);
  }
  // 面板是 DOM 覆盖层，不得引入外部资源
  assert.equal(/https?:\/\//.test(html), false);
});

test('T4-13 结算面板真的会弹出：终局后 hidden 取消、title/line 被填', () => {
  const document = documentFor('想冒险拿高分，不要限时');
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  const harness = load(html);
  assert.equal(harness.snapshot()['terminal'], null, '开局不应有终局');
  harness.runScript([{ ticks: 900, x: 1, y: 0 }]);
  assert.notEqual(harness.snapshot()['terminal'], null, '必须到达终局');
  assert.equal(harness.nodes['result']?.hidden, false, '终局后面板必须显示');
  assert.match(harness.nodes['result-title']?.textContent ?? '', /通关|失败/);
  assert.ok((harness.nodes['result-line']?.textContent ?? '').length > 0, '结算文案不能为空');
  // 点「再玩一次」→ 面板收起、回到初态
  harness.nodes['again']?.click?.();
  assert.equal(harness.nodes['result']?.hidden, true, '重开后必须收起面板');
  assert.equal(harness.snapshot()['tick'], 0, '重开后 tick 归零');
});

test('T4-14 不指定玩法族时的全量包必须列出全部内联文件（漏列会让重名检查失效；裁剪见 T17）', () => {
  const bundle = buildBrowserBundle();
  const paths = bundle.sourceFiles.map(file => file.path).join(' ');
  for (const name of ['runtime.js', 'survive.js', 'parkour.js', 'defense.js', 'sokoban.js', 'domain/json.js', 'domain/types.js']) {
    assert.equal(paths.includes(name), true, `打包清单漏了 ${name}`);
  }
  // 每个文件的 sha256 必须与当前字节一致
  for (const file of bundle.sourceFiles) {
    assert.equal(file.sha256, bundleHash({ script: readFileSync(file.path, 'utf8'), sourceFiles: [] }).slice('sha256:'.length).replace(/^/, 'sha256:'), file.path);
  }
});
