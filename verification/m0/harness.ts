/**
 * 验收共用的播放器 harness：用 node:vm + stub DOM 加载生成的 HTML，
 * 并提供与 Node 侧同构的固定输入驱动。T4 与 T5 共用，避免两条验证路径。
 */
import assert from 'node:assert/strict';
import { createContext, runInContext } from 'node:vm';
import type { Document } from '../../src/domain/index.js';
import { createRun, stepRun, snapshotRun, type RunContext } from '../../src/runtime/index.js';

export const dirOf = (value: number): -1 | 0 | 1 => (value > 0 ? 1 : value < 0 ? -1 : 0);
export interface Segment { readonly ticks: number; readonly x: number; readonly y: number }

export interface PlayerApi {
  runScript(segments: readonly Segment[]): { events: unknown[]; state: Record<string, unknown> };
  snapshot(): Record<string, unknown>;
  held(): { x: number; y: number };
  paused(): boolean;
  press(key: string): void;
  release(key: string): void;
  /** 页面级按键（document 监听）：模拟"焦点不在画布上"时的真实键盘 */
  pressGlobal(key: string): void;
  releaseGlobal(key: string): void;
  blur(): void;
  hide(): void;
  reset(): void;
  /** 本局的 localStorage 快照（键 → 值），用来断言"存了什么" */
  storage(): Record<string, string>;
  constants(): { STEP: number; kinds: string[] };
  integrity(): string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly nodes: Record<string, any>;
  sound(): boolean;
  variants(): { variantId: string; name: string; accessories: string[] }[];
  drawPreview(themeId: string, kind: string, x: number, y: number, radius: number, variantId?: string): void;
  packInfo(): { packId: string; licence: string; kinds: string[]; variants: number; accessories: string[] };
  drawAdHoc(themeId: string, kind: string, x: number, y: number, radius: number, extraParts: unknown[]): void;
  palette(): Record<string, string>;
  renderTo(ctx: unknown, themeId: string, kind: string, x: number, y: number, radius: number, extraParts?: unknown[]): boolean;
  accessoryAnchors(): { id: string; slot: string; name: string; cx: number; cy: number }[];
  toggleSound(): void;
  /** 供帧循环测试：手动取得 rAF 回调 */
  frame(): ((now: number) => void) | null;
  start(): void;
}

export function nodeRun(document: Document, context: RunContext, segments: readonly Segment[]) {
  let state = createRun(document, context).state;
  const events: unknown[] = [];
  for (const segment of segments) {
    for (let index = 0; index < segment.ticks; index++) {
      if (state.status !== 'running') break;
      const result = stepRun(state, { x: dirOf(segment.x), y: dirOf(segment.y) });
      state = result.state;
      events.push(...result.events);
    }
    if (state.status !== 'running') break;
  }
  return { events, state: snapshotRun(state) };
}

export function loadPlayer(html: string, options: { readonly context?: object; readonly storage?: Map<string, string> } = {}): PlayerApi {
  const start = html.indexOf('<script>');
  const end = html.lastIndexOf('</script>');
  assert.ok(start >= 0 && end > start, 'script 段缺失');
  const code = html.slice(start + '<script>'.length, end);

  const handlers = new Map<string, ((event: unknown) => void)[]>();
  const documentListeners = new Map<string, ((event: unknown) => void)[]>();
  const canvas = {
    width: 960, height: 540,
    focus: () => {},
    // 2D 上下文的完备 no-op stub：任何绘图方法都可调用，属性赋值也可接受
    getContext: () => options.context ?? new Proxy({}, {
      get: (target: Record<string | symbol, unknown>, property) =>
        (property in target ? target[property] : () => undefined),
      set: (target: Record<string | symbol, unknown>, property, value) => { target[property] = value; return true; },
    }),
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      handlers.set(type, [...(handlers.get(type) ?? []), handler]);
    },
  };
  const button = () => {
    const own: ((event: unknown) => void)[] = [];
    return {
      textContent: '',
      addEventListener: (type: string, handler: (event: unknown) => void) => { if (type === 'click') own.push(handler); },
      click: () => { for (const handler of own) handler({}); },
    };
  };
  const nodes: Record<string, any> = {
    'play-canvas': canvas,
    hud: { textContent: '' },
    status: { textContent: '' },
    start: button(),
    reset: button(),
    sound: button(),
    result: { hidden: true, textContent: '', addEventListener: () => {}, style: {} },
    'result-badge': { hidden: true, textContent: '', addEventListener: () => {} },
    'result-title': { hidden: true, textContent: '', addEventListener: () => {} },
    'result-line': { hidden: true, textContent: '', addEventListener: () => {} },
    'best-line': { hidden: false, textContent: '', addEventListener: () => {} },
    'code-box': { hidden: true, textContent: '', addEventListener: () => {} },
    'peer-code': { hidden: false, textContent: '', value: '', addEventListener: () => {} },
    'peer-result': { hidden: false, textContent: '', addEventListener: () => {} },
    again: button(),
    dismiss: button(),
    'share-code': button(),
    'peer-go': button(),
    resume: button(),
  };
  let frameCallback: ((now: number) => void) | null = null;
  const storage = options.storage ?? new Map<string, string>();
  const localStorageStub = {
    getItem: (key: string) => (storage.has(key) ? storage.get(key)! : null),
    setItem: (key: string, value: string) => { storage.set(key, String(value)); },
    removeItem: (key: string) => { storage.delete(key); },
  };
  const sandbox: Record<string, unknown> = {
    window: { addEventListener: () => {}, localStorage: localStorageStub, location: { hash: '' } },
    localStorage: localStorageStub,
    document: {
      getElementById: (id: string) => nodes[id] ?? null,
      addEventListener: (type: string, handler: (event: unknown) => void) => {
        documentListeners.set(type, [...(documentListeners.get(type) ?? []), handler]);
      },
      // 离屏画布（静态层缓存）：给一个可用的 canvas 桩，让缓存路径也被测试覆盖
      createElement: () => ({ width: 0, height: 0, getContext: () => options.context ?? new Proxy({} as Record<string | symbol, unknown>, {
        get: (target, property) => (property in target ? target[property] : () => undefined),
        set: (target, property, value) => { target[property] = value; return true; },
      }) }),
      hidden: false,
    },
    requestAnimationFrame: (callback: (now: number) => void) => { frameCallback = callback; return 0; },
    console,
  };
  sandbox.globalThis = sandbox;
  runInContext(code, createContext(sandbox), { filename: 'm0-player.js' });

  // vm 里创建的对象属于另一个 realm；断言前统一 JSON 往返
  const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  const raw = (sandbox.window as { __m0: Record<string, (...args: never[]) => unknown> }).__m0;
  assert.ok(raw, 'window.__m0 未暴露');
  const fire = (type: string, event: unknown): void => { for (const handler of handlers.get(type) ?? []) handler(event); };
  return {
    nodes: nodes as Record<string, { hidden?: boolean; textContent?: string; click?: () => void }>,
    runScript: (segments) => plain((raw.runScript as unknown as (s: readonly Segment[]) => { events: unknown[]; state: Record<string, unknown> })(segments)),
    snapshot: () => plain((raw.snapshot as unknown as () => Record<string, unknown>)()),
    held: () => plain((raw.held as unknown as () => { x: number; y: number })()),
    paused: () => (raw.paused as unknown as () => boolean)(),
    // 键盘只绑在 document 上（见 render.ts 的注释）：press 与 pressGlobal 现在是同一条路径
    press: (key: string) => { for (const handler of documentListeners.get('keydown') ?? []) handler({ key, preventDefault: () => {} }); },
    release: (key: string) => { for (const handler of documentListeners.get('keyup') ?? []) handler({ key, preventDefault: () => {} }); },
    pressGlobal: (key: string) => { for (const handler of documentListeners.get('keydown') ?? []) handler({ key, preventDefault: () => {} }); },
    releaseGlobal: (key: string) => { for (const handler of documentListeners.get('keyup') ?? []) handler({ key, preventDefault: () => {} }); },
    blur: () => fire('blur', {}),
    hide: () => {
      (sandbox.document as { hidden: boolean }).hidden = true;
      for (const handler of documentListeners.get('visibilitychange') ?? []) handler({});
      (sandbox.document as { hidden: boolean }).hidden = false;
    },
    reset: () => (nodes.reset as { click(): void }).click(),
    storage: () => plain(Object.fromEntries([...storage.entries()])),
    constants: () => plain((raw.constants as unknown as () => { STEP: number; kinds: string[] })()),
    integrity: () => (nodes.status as { textContent: string }).textContent,
    sound: () => (raw.sound as unknown as () => boolean)(),
    variants: () => plain((raw.variants as unknown as () => { variantId: string; name: string; accessories: string[] }[])()),
    drawPreview: (themeId: string, kind: string, x: number, y: number, radius: number, variantId?: string) =>
      (raw.drawPreview as unknown as (...args: unknown[]) => void)(themeId, kind, x, y, radius, variantId),
    packInfo: () => plain((raw.packInfo as unknown as () => { packId: string; licence: string; kinds: string[]; variants: number; accessories: string[] })()),
    drawAdHoc: (themeId: string, kind: string, x: number, y: number, radius: number, extraParts: unknown[]) =>
      (raw.drawAdHoc as unknown as (...args: unknown[]) => void)(themeId, kind, x, y, radius, extraParts),
    palette: () => plain((raw.palette as unknown as () => Record<string, string>)()),
    renderTo: (ctx: unknown, themeId: string, kind: string, x: number, y: number, radius: number, extraParts?: unknown[]) =>
      (raw.renderTo as unknown as (...args: unknown[]) => boolean)(ctx, themeId, kind, x, y, radius, extraParts),
    accessoryAnchors: () => plain((raw.accessoryAnchors as unknown as () => { id: string; slot: string; name: string; cx: number; cy: number }[])()),
    toggleSound: () => (raw.toggleSound as unknown as () => void)(),
    frame: () => frameCallback,
    start: () => (nodes.start as { click(): void }).click(),
  };
}
