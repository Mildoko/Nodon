// L1 涂鸦面板：out/draw.html
// 孩子在一张 100×100 的格子上画，画完能立刻在卡皮巴拉身上看到效果，
// 并导出成"可注册素材"（JSON），由 npm run m0:assets:add 校验后并入素材包。
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadCatalogue } from '../../dist-m0/src/m0/catalogue.js';
import { parseBrief } from '../../dist-m0/src/m0/brief.js';
import { select } from '../../dist-m0/src/m0/select.js';
import { materialize } from '../../dist-m0/src/m0/materialize.js';
import { buildBrowserBundle } from '../../dist-m0/src/m0/bundle.js';
import { hiddenPlayerElements, loadEmbeddedArt, preparePlayableRun, renderHtml } from '../../dist-m0/src/m0/render.js';
import { loadAssetRegistry } from '../../dist-m0/src/m0/asset.js';
import { HIDE_PLAYER_HOST, PLAYER_HOST, playerScriptOf } from './host.mjs';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const bundle = buildBrowserBundle();
const art = loadEmbeddedArt();
const registry = loadAssetRegistry('config/asset-registry.json');
const pack = registry.packs[0];

const brief = parseBrief('想冒险拿高分，不要限时');
const decision = select(catalogue, brief);
if (decision.action !== 'proceed') throw new Error('需要可玩文档作为承载');
const { document } = materialize(catalogue, brief, decision);
const playerHtml = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
const playerScript = playerScriptOf(playerHtml);

// 孩子可用的颜色：直接取自素材包调色板（保证校验一定通过）
// 默认用 bodyDark：body 与身体同色，画上去会"融进去"看不清
const kidKeys = ['bodyDark', 'fabric', 'petal', 'leaf', 'straw', 'metal', 'petalCore', 'snout', 'eye', 'body'];
const swatches = kidKeys
  .filter(key => key in pack.palette)
  .map((key, index) => `<button class="swatch${index === 0 ? ' active' : ''}" data-color="${key}" style="background:${pack.palette[key]}" title="${key}"></button>`)
  .join('');

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>给卡皮巴拉画个东西 · Nodon</title>
<style>
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#F5F3EE;color:#1F2937}
main{max-width:1000px;margin:0 auto;padding:18px}
h1{font-size:20px;margin:0 0 6px}
p.hint{font-size:13px;color:#4B5563;margin:0 0 14px;line-height:1.7}
.wrap{display:grid;grid-template-columns:1fr 320px;gap:18px;align-items:start}
.panel{background:#fff;border-radius:14px;padding:14px;box-shadow:0 1px 8px rgba(0,0,0,.08)}
canvas#pad{width:100%;aspect-ratio:1;touch-action:none;border-radius:10px;background:#FFFDF7;cursor:crosshair;border:1px dashed #D6D3D1}
.tools{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0 0}
.swatch{width:30px;height:30px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px #D6D3D1;cursor:pointer}
.swatch.active{box-shadow:0 0 0 3px #2563EB}
button.act{font-size:13px;padding:7px 12px;border-radius:8px;border:1px solid #D1D5DB;background:#fff;cursor:pointer}
button.act:hover{background:#F3F4F6}
button.primary{background:#2563EB;color:#fff;border-color:#2563EB}
label.size{font-size:13px;display:flex;align-items:center;gap:6px;color:#374151}
input#name{width:100%;font-size:14px;padding:8px;border-radius:8px;border:1px solid #D1D5DB;box-sizing:border-box}
.preview{display:flex;flex-direction:column;align-items:center;gap:8px}
#onBody{background:#FFFDF7;border-radius:12px}
textarea{width:100%;height:150px;font-family:ui-monospace,monospace;font-size:11px;border-radius:8px;border:1px solid #D1D5DB;padding:8px;box-sizing:border-box}
code{background:#EFEDE7;padding:1px 4px;border-radius:4px}
</style></head><body><main>
${hiddenPlayerElements()}
<h1>给卡皮巴拉画个东西</h1>
<p class="hint">
在左边格子里画（鼠标或手指）。<strong>淡色的卡皮巴拉是描图底</strong>，告诉你角色到底多大、帽子该画在哪、线多粗才合适（关掉它也能画）。<br>
右边是<strong>同一份渲染代码</strong>画出来的效果——你画什么，角色身上就多什么。<br>
画完点「导出素材」，把 JSON 存下来，然后让大人执行 <code>npm run m0:assets:add -- 文件名.json</code>，它就正式成为素材包里的一件。
</p>
${PLAYER_HOST}
<div class="wrap">
  <section class="panel">
    <canvas id="pad" width="600" height="600"></canvas>
    <div class="tools">${swatches}</div>
    <div class="tools">
      <label class="size">粗细 <input id="width" type="range" min="1" max="8" step="1" value="3"></label>
      <button class="act" id="undo">撤销</button>
      <button class="act" id="clear">清空</button>
      <button class="act" id="eraser">橡皮</button>
      <button class="act primary" id="ghost">描图底：开</button>
      <button class="act primary" id="outline">描边：开</button>
    </div>
  </section>
  <aside class="panel preview">
    <canvas id="onBody" width="260" height="260"></canvas>
    <input id="name" placeholder="给它起个名字（1–24 字）" maxlength="24">
    <button class="act primary" id="export">导出素材</button>
    <textarea id="out" readonly placeholder="导出的 JSON 会出现在这里"></textarea>
    <button class="act" id="copy">复制 JSON</button>
    <p class="hint" id="status"></p>
  </aside>
</div>
</main>
<script>${playerScript}
const KID_STEP = 0.5;           // 坐标量化步长：保证跨平台逐字节一致
const MIN_DIST = 1.2;           // 采样最小间距：控制点数与体积
const pad = document.getElementById('pad');
const padCtx = pad.getContext('2d');
const onBody = document.getElementById('onBody');
const uiStatus = document.getElementById('status');
const uiOut = document.getElementById('out');
let strokes = [];
let current = null;
let color = document.querySelector('.swatch.active').dataset.color;
let width = 3;
let erasing = false;
const activeSwatch = () => document.querySelector('.swatch.active');

function toArt(event) {
  const rect = pad.getBoundingClientRect();
  const x = (event.clientX - rect.left) / rect.width * 100;
  const y = (event.clientY - rect.top) / rect.height * 100;
  return [Math.round(x / KID_STEP) * KID_STEP, Math.round(y / KID_STEP) * KID_STEP];
}
let showGhost = true;
let withOutline = true;
const GHOST_ALPHA = 0.28;
// 角色在 100×100 空间里的大小：让卡皮巴拉刚好填满格子（视觉尺寸 = 半径×2×entityScale）
function ghostRadius() {
  const info = window.__m0.packInfo();
  const scale = (info.scale && info.scale.player) || 1.7;
  return 100 / (2 * scale);
}
function drawGhost() {
  if (!showGhost) return;
  const radius = ghostRadius();
  const scalePx = pad.width / 100;
  padCtx.save();
  padCtx.globalAlpha = GHOST_ALPHA;
  window.__m0.renderTo(padCtx, 'theme_snack', 'player', 50 * scalePx, 50 * scalePx, radius * scalePx);
  padCtx.restore();
  // 配件位置提示：告诉孩子"帽子/围巾大概画在哪"
  padCtx.save();
  padCtx.globalAlpha = 0.5;
  padCtx.fillStyle = '#2563EB';
  padCtx.font = '10px system-ui, sans-serif';
  for (const anchor of window.__m0.accessoryAnchors()) {
    const x = anchor.cx * scalePx;
    const y = anchor.cy * scalePx;
    padCtx.beginPath();
    padCtx.arc(x, y, 2.5, 0, Math.PI * 2);
    padCtx.fill();
  }
  padCtx.restore();
}
function drawPad() {
  padCtx.clearRect(0, 0, pad.width, pad.height);
  padCtx.fillStyle = '#FFFDF7';
  padCtx.fillRect(0, 0, pad.width, pad.height);
  drawGhost();
  padCtx.strokeStyle = '#EFEDE7';
  padCtx.lineWidth = 1;
  for (let i = 1; i < 10; i++) {
    const p = pad.width / 10 * i;
    padCtx.beginPath(); padCtx.moveTo(p, 0); padCtx.lineTo(p, pad.height); padCtx.stroke();
    padCtx.beginPath(); padCtx.moveTo(0, p); padCtx.lineTo(pad.width, p); padCtx.stroke();
  }
  const colors = window.__m0.palette();
  const scale = pad.width / 100;
  for (const stroke of strokes) {
    padCtx.strokeStyle = colors[stroke.color] || '#888';
    padCtx.lineWidth = stroke.width * scale;
    padCtx.lineCap = 'round';
    padCtx.lineJoin = 'round';
    padCtx.beginPath();
    stroke.points.forEach((point, index) => {
      const x = point[0] * scale, y = point[1] * scale;
      if (index === 0) padCtx.moveTo(x, y); else padCtx.lineTo(x, y);
    });
    padCtx.stroke();
  }
  refreshBody();
}
function refreshBody() {
  const ctx = onBody.getContext('2d');
  ctx.clearRect(0, 0, onBody.width, onBody.height);
  ctx.fillStyle = '#FFFDF7';
  ctx.fillRect(0, 0, onBody.width, onBody.height);
  window.__m0.drawAdHoc('theme_snack', 'player', onBody.width / 2, onBody.height / 2, 46, window.__m0.partsFromStrokes(strokes));
  uiStatus.textContent = strokes.length + ' 笔 · ' + strokes.reduce((n, s) => n + s.points.length, 0) + ' 个点';
}
function down(event) {
  event.preventDefault();
  const point = toArt(event);
  current = { color: erasing ? null : color, width: erasing ? 8 : width, points: [point] };
  if (erasing) removeUnder(point);
  else { strokes.push(current); drawPad(); }
}
function move(event) {
  if (current === null) return;
  event.preventDefault();
  const point = toArt(event);
  const last = current.points[current.points.length - 1];
  if (Math.hypot(point[0] - last[0], point[1] - last[1]) < MIN_DIST) return;
  if (erasing) { removeUnder(point); return; }
  current.points.push(point);
  drawPad();
}
function up() {
  if (current === null) return;
  if (!erasing && current.points.length < 2) strokes = strokes.filter(s => s !== current);
  current = null;
  drawPad();
}
function removeUnder(point) {
  const before = strokes.length;
  strokes = strokes.filter(stroke => !stroke.points.some(p => Math.hypot(p[0] - point[0], p[1] - point[1]) < 4));
  if (strokes.length !== before) drawPad();
}
pad.addEventListener('pointerdown', down);
pad.addEventListener('pointermove', move);
pad.addEventListener('pointerup', up);
pad.addEventListener('pointerleave', up);
document.querySelectorAll('.swatch').forEach(button => button.addEventListener('click', () => {
  erasing = false;
  document.getElementById('eraser').classList.remove('primary');
  activeSwatch().classList.remove('active');
  button.classList.add('active');
  color = button.dataset.color;
}));
document.getElementById('width').addEventListener('input', event => { width = Number(event.target.value); });
document.getElementById('undo').addEventListener('click', () => { strokes.pop(); drawPad(); });
document.getElementById('clear').addEventListener('click', () => { strokes = []; drawPad(); });
document.getElementById('outline').addEventListener('click', event => {
  withOutline = !withOutline;
  event.target.textContent = '描边：' + (withOutline ? '开' : '关');
  event.target.classList.toggle('primary', withOutline);
  drawPad();
});
document.getElementById('ghost').addEventListener('click', event => {
  showGhost = !showGhost;
  event.target.textContent = '描图底：' + (showGhost ? '开' : '关');
  event.target.classList.toggle('primary', showGhost);
  drawPad();
});
document.getElementById('eraser').addEventListener('click', event => {
  erasing = !erasing;
  event.target.classList.toggle('primary', erasing);
});
// 描边 = 同一笔先画一层更深更粗的线，再画本色；纯数据，不依赖位图
window.__m0.partsFromStrokes = function (list) {
  const parts = [];
  for (const stroke of list) {
    if (withOutline && stroke.color !== 'body') {
      parts.push({ op: 'path', points: stroke.points, width: stroke.width + 2, fill: 'edge' });
    }
    parts.push({ op: 'path', points: stroke.points, width: stroke.width, fill: stroke.color });
  }
  return parts;
};
document.getElementById('export').addEventListener('click', () => {
  const name = document.getElementById('name').value.trim();
  if (name.length === 0) { uiStatus.textContent = '先给它起个名字'; return; }
  if (strokes.length === 0) { uiStatus.textContent = '还没画东西'; return; }
  const drawing = { kind: 'nodon-kid-drawing@1', name, strokes };
  uiOut.value = JSON.stringify(drawing, null, 2);
  // 同时存一份草稿到本地：主页的「我的内容」可以直接拿它生成游戏（不需要命令行）
  try {
    window.localStorage.setItem('nodon.draw.v1', JSON.stringify({ name: name, strokes: strokes, savedAt: Date.now() }));
    uiStatus.textContent = '已生成 JSON（' + drawing.strokes.length + ' 笔）。也存进本机了：回主页「我的内容」可以直接用它生成游戏。';
  } catch (error) {
    uiStatus.textContent = '已生成 JSON（' + drawing.strokes.length + ' 笔），让大人执行 m0:assets:add';
  }
});
document.getElementById('copy').addEventListener('click', async () => {
  if (uiOut.value.length === 0) return;
  try { await navigator.clipboard.writeText(uiOut.value); uiStatus.textContent = '已复制'; }
  catch (error) { uiOut.select(); uiStatus.textContent = '复制失败，请手动全选复制'; }
});
${HIDE_PLAYER_HOST}
drawPad();
</script></body></html>`;

mkdirSync('out', { recursive: true });
writeFileSync('out/draw.html', html, 'utf8');
console.log(`已写出 out/draw.html（${Buffer.byteLength(html)} 字节）`);
console.log(`调色板 ${kidKeys.length} 色 · 素材包 ${pack.packId}`);
