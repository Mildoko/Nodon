/**
 * M0 单文件播放器 HTML：Document + runtime 编译产物 → 一个自包含、可双击打开的文件。
 *
 * 硬约束（T4 验收）：
 * - 零外链：不出现 http(s)://、无 <script src>、无 fetch/XHR、无 CDN 字体。
 * - 字节级可复现：不写时间戳、不随机；同一输入两次生成必须完全相同。
 * - 语义一致：浏览器里跑的是同一份 runtime，事件序列与 Node 侧一致（由 parity 测试证明）。
 */
import { canonicalJson, type Document } from '../domain/index.js';
import { createRun, snapshotRun, type RunContext } from '../runtime/index.js';
import type { BrowserBundle } from './bundle.js';
import { bundleHash } from './bundle.js';

export interface PlayableRun {
  readonly context: RunContext;
  readonly initial: ReturnType<typeof snapshotRun>;
}
/** 用确定性身份构造 run（无时间戳、无随机），供 HTML 内联。 */
export function preparePlayableRun(document: Document, bundle: BrowserBundle, runId = 'm0-static'): PlayableRun {
  const hash = bundleHash(bundle);
  const context: RunContext = {
    runId,
    generation: 1,
    buildHash: hash,
    runtimeArtifactHash: hash,
    environmentId: 'm0-static',
    evidenceSource: 'machine_test',
    inputSource: 'catalog_machine',
    executionClass: 'automation_test',
  };
  return { context, initial: snapshotRun(createRun(document, context).state) };
}

const PLAYER_SCRIPT = (document: Document, initial: unknown, canonical: { doc: string; initial: string }): string => `
const canvasElement = document.getElementById('play-canvas');
const hud = document.getElementById('hud');
const status = document.getElementById('status');
const startButton = document.getElementById('start');
const resetButton = document.getElementById('reset');
const DOC = ${JSON.stringify(document)};
const DOC_CANONICAL = ${JSON.stringify(canonical.doc)};
const INITIAL = ${JSON.stringify(initial)};
const INITIAL_CANONICAL = ${JSON.stringify(canonical.initial)};
// 内嵌文档与初始快照必须与平台构建时一致；这不是防篡改签名，只防误改/随手改
const DOC_INTACT = canonicalJson(DOC) === DOC_CANONICAL && canonicalJson(INITIAL) === INITIAL_CANONICAL;
const KIND_STYLE = { player: '#2563EB', guard: '#D94848', normal: '#ECA424', high: '#8B5CF6' };
const KIND_DRAW_ORDER = ['normal', 'high', 'guard', 'player'];
const STEP = 1 / 60;

function rehydrate(snapshot) {
  const positions = new Map();
  for (const key of Object.keys(snapshot.positions)) positions.set(key, { x: snapshot.positions[key].x, y: snapshot.positions[key].y });
  return {
    document: DOC, context: snapshot.context, options: snapshot.options, tick: snapshot.tick, status: snapshot.status,
    positions, collectedIds: new Set(snapshot.collectedIds), chasingGuardIds: new Set(snapshot.chasingGuardIds),
    score: snapshot.score, terminal: snapshot.terminal, lastEventSequence: snapshot.lastEventSequence,
    lastDiagnosticSequence: snapshot.lastDiagnosticSequence, budgetExhausted: snapshot.budgetExhausted,
  };
}

let state = rehydrate(INITIAL);
let events = [];
let held = { x: 0, y: 0 };
let paused = true;
const keys = new Set();

function refreshHeld() {
  let x = 0, y = 0;
  if (keys.has('arrowleft') || keys.has('a')) x -= 1;
  if (keys.has('arrowright') || keys.has('d')) x += 1;
  if (keys.has('arrowup') || keys.has('w')) y -= 1;
  if (keys.has('arrowdown') || keys.has('s')) y += 1;
  held = { x: Math.sign(x), y: Math.sign(y) };
}
function tickOnce(direction) {
  if (state.status !== 'running') return null;
  const result = stepRun(state, direction);
  state = result.state;
  if (result.events.length > 0) events = events.concat(result.events);
  return result;
}
function draw() {
  const ctx = canvasElement.getContext('2d');
  ctx.fillStyle = '#FFF9ED';
  ctx.fillRect(0, 0, DOC.project.scene.width, DOC.project.scene.height);
  for (const kind of KIND_DRAW_ORDER) {
    for (const entity of DOC.project.scene.entities) {
      if (entity.kind !== kind) continue;
      const point = state.positions.get(entity.id);
      if (!point) continue;
      const radius = ENTITY_RADII[kind];
      ctx.beginPath();
      ctx.fillStyle = KIND_STYLE[kind] || '#999999';
      ctx.globalAlpha = state.collectedIds.has(entity.id) ? 0.15 : 1;
      ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  hud.textContent = '得分 ' + state.score + ' / 目标 ' + DOC.project.rules.goal.targetScore +
    ' · 时间 ' + state.tick + ' tick' + (paused ? ' · 已暂停' : '') +
    (state.terminal ? ' · ' + (state.terminal.reason === 'win' ? '达成目标' : state.terminal.reason === 'caught' ? '被抓住' : '超时') : '');
  if (!DOC_INTACT) return; // 完整性错误提示优先，不被每帧状态覆盖
  if (state.terminal) status.textContent = '本局结束（' + state.terminal.reason + '）。按 R 重来。';
  else status.textContent = paused ? '点击「开始/继续」后可用方向键或 WASD 移动。' : '进行中…';
}
function frame(now) {
  if (!paused) {
    const delta = lastFrame === null ? 0 : Math.min(0.25, (now - lastFrame) / 1000);
    accumulator += delta;
    let steps = 0;
    while (accumulator >= STEP && steps < 5) { accumulator -= STEP; tickOnce(held); steps += 1; }
    if (steps === 5) accumulator = 0;
  }
  lastFrame = now;
  draw();
  requestAnimationFrame(frame);
}

if (!DOC_INTACT) {
  paused = true;
  startButton.disabled = true;
  status.textContent = '内嵌文档与平台构建不一致，已禁止开始（文件可能被改动）。';
} else {
  status.textContent = '点击「开始/继续」后可用方向键或 WASD 移动。';
}
canvasElement.addEventListener('pointerdown', () => { canvasElement.focus(); });
canvasElement.addEventListener('keydown', event => {
  const key = String(event.key || '').toLowerCase();
  if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'a', 'd', 'w', 's'].includes(key)) {
    event.preventDefault();
    keys.add(key);
    refreshHeld();
  }
});
canvasElement.addEventListener('keyup', event => { keys.delete(String(event.key || '').toLowerCase()); refreshHeld(); });
function loseFocus() { keys.clear(); held = { x: 0, y: 0 }; paused = true; draw(); }
canvasElement.addEventListener('blur', loseFocus);
window.addEventListener('blur', loseFocus);
document.addEventListener('visibilitychange', () => { if (document.hidden) loseFocus(); });
startButton.addEventListener('click', () => { paused = false; canvasElement.focus(); });
resetButton.addEventListener('click', () => {
  state = rehydrate(INITIAL); events = []; keys.clear(); held = { x: 0, y: 0 }; paused = true; accumulator = 0; lastFrame = null; draw();
});
window.addEventListener('keydown', event => { if (String(event.key).toLowerCase() === 'r') { resetButton.click(); } });

// 供无头验收使用：按段执行固定输入（与 Node 侧 CC-SMOKE-01 完全相同的驱动方式）
window.__m0 = {
  runScript(segments) {
    state = rehydrate(INITIAL);
    events = [];
    keys.clear(); held = { x: 0, y: 0 }; paused = true; accumulator = 0; lastFrame = null;
    const collected = [];
    for (const segment of segments) {
      for (let index = 0; index < segment.ticks; index += 1) {
        if (state.status !== 'running') break;
        const result = tickOnce({ x: Math.sign(segment.x), y: Math.sign(segment.y) });
        if (result === null) break;
        collected.push.apply(collected, result.events);
      }
      if (state.status !== 'running') break;
    }
    return { events: collected, state: snapshotRun(state) };
  },
  snapshot() { return snapshotRun(state); },
  reset() { resetButton.click(); },
  constants() { return { STEP: STEP, kinds: KIND_DRAW_ORDER }; },
  held() { return { x: held.x, y: held.y }; },
  paused() { return paused; },
  press(key) { keys.add(String(key).toLowerCase()); refreshHeld(); },
  release(key) { keys.delete(String(key).toLowerCase()); refreshHeld(); },
  blur() { keys.clear(); held = { x: 0, y: 0 }; paused = true; },
};

let lastFrame = null;
let accumulator = 0;
draw();
requestAnimationFrame(frame);
`;

export interface RenderOptions {
  readonly document: Document;
  readonly bundle: BrowserBundle;
  readonly playable: PlayableRun;
  readonly title?: string;
}
/** 生成自包含 HTML。内容只取决于入参，不含时间戳/随机数。 */
export function renderHtml(options: RenderOptions): string {
  const { document, bundle, playable } = options;
  const recipeTitle = document.project.title;
  const title = options.title ?? `Nodon M0 · ${recipeTitle}`;
  const canonical = { doc: canonicalJson(document), initial: canonicalJson(playable.initial) };
  const script = `(function(){\n'use strict';\n${bundle.script}\n${PLAYER_SCRIPT(document, playable.initial, canonical)}\n})();`;
  if (/https?:\/\//.test(script)) throw new Error('E_HTML_EXTERNAL_URL');
  const style = [
    ':root{color-scheme:light}',
    'body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#F5F3EE;color:#1F2937}',
    'main{max-width:1000px;margin:0 auto;padding:16px}',
    'h1{font-size:18px;margin:0 0 8px}',
    'canvas{width:100%;max-width:960px;aspect-ratio:16/9;border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,.12);outline:none;display:block}',
    'canvas:focus{box-shadow:0 0 0 3px #2563EB55,0 2px 12px rgba(0,0,0,.12)}',
    'p{font-size:14px;line-height:1.6;margin:8px 0}',
    'button{font-size:14px;padding:8px 14px;margin:8px 8px 0 0;border-radius:8px;border:1px solid #D1D5DB;background:#fff;cursor:pointer}',
    'button:hover{background:#F3F4F6}',
    '#hud{font-variant-numeric:tabular-nums;font-weight:600}',
    '#status{color:#4B5563}',
  ].join('');
  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${style}</style>`,
    '</head><body><main>',
    `<h1>${escapeHtml(title)}</h1>`,
    '<canvas id="play-canvas" width="960" height="540" tabindex="0" aria-label="游戏画面"></canvas>',
    '<p id="hud" aria-live="polite"></p>',
    '<p id="status" aria-live="polite"></p>',
    '<button id="start" type="button">开始/继续</button>',
    '<button id="reset" type="button">重来</button>',
    '<p>方向键或 WASD 移动；失去焦点会自动暂停。本文件是单文件、离线可玩，不含任何外部请求。</p>',
    '</main>',
    `<script>const canvasElement=document.getElementById('play-canvas');const hud=document.getElementById('hud');const status=document.getElementById('status');const startButton=document.getElementById('start');const resetButton=document.getElementById('reset');\n${script}</script>`,
    '</body></html>',
  ].join('\n');
}
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
