import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createContext, runInContext } from 'node:vm';
import { canonicalJson, canonicalSHA256, type Document } from '../../src/domain/index.js';
import { createRun, stepRun, snapshotRun, type RunContext } from '../../src/runtime/index.js';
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
const dir = (value: number): -1 | 0 | 1 => (value > 0 ? 1 : value < 0 ? -1 : 0);
function runScript(document: Document, context: RunContext, segments: readonly { ticks: number; x: number; y: number }[]) {
  let state = createRun(document, context).state;
  const events: unknown[] = [];
  for (const segment of segments) {
    for (let index = 0; index < segment.ticks; index++) {
      if (state.status !== 'running') break;
      const result = stepRun(state, { x: dir(segment.x), y: dir(segment.y) });
      state = result.state;
      events.push(...result.events);
    }
    if (state.status !== 'running') break;
  }
  return { events, state: snapshotRun(state) };
}

interface Harness {
  readonly html: string;
  readonly api: {
    runScript(segments: readonly { ticks: number; x: number; y: number }[]): { events: unknown[]; state: Record<string, unknown> };
    snapshot(): Record<string, unknown>;
    held(): { x: number; y: number };
    paused(): boolean;
    press(key: string): void; release(key: string): void; blur(): void;
    reset(): void;
    constants(): { STEP: number; kinds: string[] };
  };
}

function load(html: string): Harness {
  const start = html.indexOf('<script>');
  const end = html.lastIndexOf('</script>');
  assert.ok(start >= 0 && end > start, 'script 段缺失');
  const code = html.slice(start + '<script>'.length, end);

  const handlers = new Map<string, ((event: unknown) => void)[]>();
  const canvas = {
    width: 960, height: 540,
    focus: () => {},
    getContext: () => ({
      fillStyle: '', globalAlpha: 1,
      beginPath: () => {}, arc: () => {}, fill: () => {}, fillRect: () => {},
    }),
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      handlers.set(type, [...(handlers.get(type) ?? []), handler]);
    },
  };
  const element = () => {
    const clicks: ((event: unknown) => void)[] = [];
    return {
      textContent: '',
      addEventListener: (type: string, handler: (event: unknown) => void) => { if (type === 'click') clicks.push(handler); },
      click: () => { for (const handler of clicks) handler({}); },
    };
  };
  const nodes: Record<string, unknown> = {
    'play-canvas': canvas, hud: element(), status: element(), start: element(), reset: element(),
  };
  const windowListeners = new Map<string, ((event: unknown) => void)[]>();
  const sandbox: Record<string, unknown> = {
    window: {
      addEventListener: (type: string, handler: (event: unknown) => void) => {
        windowListeners.set(type, [...(windowListeners.get(type) ?? []), handler]);
      },
    },
    document: { getElementById: (id: string) => nodes[id] ?? null },
    requestAnimationFrame: () => 0,
    console,
  };
  sandbox.globalThis = sandbox;
  const context = createContext(sandbox);
  runInContext(code, context, { filename: 'm0-player.js' });
  // vm 里创建的对象属于另一个 realm，assert 不能直接 deepEqual；统一 JSON 往返后再比较
  const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const raw = (sandbox.window as { __m0: Harness['api'] }).__m0;
  assert.ok(raw, 'window.__m0 未暴露');

  return {
    html,
    api: {
      ...raw,
      runScript: (segments: readonly { ticks: number; x: number; y: number }[]) => plain(raw.runScript(segments)),
      snapshot: () => plain(raw.snapshot()),
      held: () => plain(raw.held()),
      constants: () => plain(raw.constants()),
      press: (key: string) => { for (const handler of handlers.get('keydown') ?? []) handler({ key, preventDefault: () => {} }); },
      release: (key: string) => { for (const handler of handlers.get('keyup') ?? []) handler({ key, preventDefault: () => {} }); },
      blur: () => { for (const handler of handlers.get('blur') ?? []) handler({}); },
    },
  };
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
  assert.equal(FROZEN.vectors.length, 3, '冻结向量必须覆盖三种终局');
  for (const vector of FROZEN.vectors) {
    const document = documentFor(vector.brief);
    const playable = preparePlayableRun(document, bundle);
    const harness = load(renderHtml({ document, bundle, playable, title: vector.id }));
    const fromBrowser = harness.api.runScript(vector.script);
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
    const result = harness.api.runScript(SMOKE.segments);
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
  assert.equal(harness.api.constants().STEP, 1 / 60, '固定步长必须是 1/60');
  assert.deepEqual(harness.api.held(), { x: 0, y: 0 });
  harness.api.press('ArrowLeft');
  assert.deepEqual(harness.api.held(), { x: -1, y: 0 });
  harness.api.press('ArrowRight');
  assert.deepEqual(harness.api.held(), { x: 0, y: 0 }, '相反方向必须抵消');
  harness.api.release('ArrowLeft');
  assert.deepEqual(harness.api.held(), { x: 1, y: 0 });
  harness.api.press('d');
  assert.deepEqual(harness.api.held(), { x: 1, y: 0 }, '同向重复按键不得叠加');
  harness.api.press('ArrowUp');
  harness.api.press('s');
  assert.deepEqual(harness.api.held(), { x: 1, y: 0 }, '上下抵消');
  harness.api.release('s');
  assert.deepEqual(harness.api.held(), { x: 1, y: -1 });
  // 失焦：清键 + 暂停
  harness.api.blur();
  assert.deepEqual(harness.api.held(), { x: 0, y: 0 });
  assert.equal(harness.api.paused(), true, '失焦必须暂停');
});

test('T4-06 固定输入驱动不依赖墙钟：同一脚本重复执行结果一致', () => {
  const document = documentFor('无守卫30秒收集');
  const playable = preparePlayableRun(document, bundle);
  const harness = load(renderHtml({ document, bundle, playable }));
  const first = harness.api.runScript(SMOKE.segments);
  harness.api.reset();
  const second = harness.api.runScript(SMOKE.segments);
  assert.equal(canonicalSHA256(first.events as never), canonicalSHA256(second.events as never));
  assert.equal(canonicalJson(first.state), canonicalJson(second.state));
  // 事件里不得出现墙钟时间
  const serialized = JSON.stringify(first.events);
  assert.equal(/clientSentAt|Date\.now|performance\.now/.test(serialized), false);
  assert.match(createHash('sha256').update(serialized).digest('hex'), /^[0-9a-f]{64}$/);
});
