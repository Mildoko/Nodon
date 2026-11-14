// 素材包预览页：out/preview.html —— 4 种实体 × 2 个主题 × 3 种尺寸，一次看全。
// 复用播放器同一份 drawArt（通过 window.__m0.drawPreview），不存在第二套画法。
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFileSync } from 'node:fs';
import { loadCatalogue } from '../../dist-m0/src/m0/catalogue.js';
import { parseBrief } from '../../dist-m0/src/m0/brief.js';
import { select } from '../../dist-m0/src/m0/select.js';
import { materialize } from '../../dist-m0/src/m0/materialize.js';
import { buildBrowserBundle } from '../../dist-m0/src/m0/bundle.js';
import { loadEmbeddedArt, preparePlayableRun, renderHtml } from '../../dist-m0/src/m0/render.js';
import { loadAssetRegistry } from '../../dist-m0/src/m0/asset.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const bundle = buildBrowserBundle();
const art = loadEmbeddedArt();
const registry = loadAssetRegistry('config/asset-registry.json');
const pack = registry.packs[0];

// 用任意一个可玩文档承载一份"播放器"，只借用它的画布与 drawPreview
const brief = parseBrief('想冒险拿高分，不要限时');
const decision = select(catalogue, brief);
if (decision.action !== 'proceed') throw new Error('预览需要一个可玩文档');
const { document } = materialize(catalogue, brief, decision);
const playerHtml = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
const playerScript = playerHtml.slice(playerHtml.indexOf('<script>') + 8, playerHtml.lastIndexOf('</script>'));

const cell = (themeId, kind, radius, variantId, label) =>
  `<div class="cell"><canvas data-theme="${themeId}" data-kind="${kind}" data-radius="${radius}"${variantId ? ` data-variant="${variantId}"` : ''} width="${Math.ceil(radius * 4)}" height="${Math.ceil(radius * 4)}"></canvas><span>${label}</span></div>`;

const entityRow = ['theme_snack', 'theme_r0_contrast'].map(themeId => {
  const cells = ['player', 'guard', 'normal', 'high']
    .flatMap(kind => [10, 16, 24].map(radius => cell(themeId, kind, radius, '', `${kind} · ${radius}px`))).join('');
  return `<section><h2>实体 · ${themeId}</h2><div class="grid">${cells}</div></section>`;
}).join('');

const variantCells = pack.variants
  .map(variant => cell('theme_snack', 'player', 22, variant.variantId,
    `${variant.name}<br><code>${variant.variantId}</code>`)).join('');
const variantRow = `<section><h2>可塑性：一个身体 → ${pack.variants.length} 个角色（配件 ${Object.keys(pack.accessories).length} 种 + 毛色覆盖）</h2><div class="grid six">${variantCells}</div></section>`;

const accessoryCells = Object.entries(pack.accessories)
  .map(([id, item]) => `<div class="cell"><canvas data-theme="theme_snack" data-kind="player" data-radius="22" data-accessory="${id}" width="88" height="88"></canvas><span>${item.name}<br><code>${id}</code></span></div>`)
  .join('');
const accessoryRow = `<section><h2>配件槽（${Object.keys(pack.accessories).length}）</h2><div class="grid six">${accessoryCells}</div></section>`;

const rows = entityRow + variantRow + accessoryRow;

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>Nodon 素材包预览 · ${pack.name}</title>
<style>
body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#F5F3EE;color:#1F2937}
main{max-width:1100px;margin:0 auto;padding:20px}
h1{font-size:20px;margin:0 0 4px}
p.meta{font-size:13px;color:#4B5563;margin:0 0 16px;line-height:1.7}
h2{font-size:14px;margin:18px 0 8px;color:#374151}
.grid{display:grid;grid-template-columns:repeat(6,1fr);gap:10px}
.grid.six{grid-template-columns:repeat(6,1fr)}
.cell{background:#FFF;border-radius:10px;padding:8px 4px;display:flex;flex-direction:column;align-items:center;gap:4px;box-shadow:0 1px 6px rgba(0,0,0,.08)}
.cell canvas{image-rendering:auto}
.cell span{font-size:11px;color:#6B7280}
code{background:#EFEDE7;padding:1px 4px;border-radius:4px}
</style></head><body><main>
<h1>${pack.name} · 素材包预览</h1>
<p class="meta">
包 <code>${pack.packId}</code> · 许可 <code>${pack.licence}</code> · ${pack.partsHash.slice(0, 22)}…<br>
${pack.licenceNote}<br>
来源：${pack.source}　零件：player ${pack.entities.player.parts.length} / guard ${pack.entities.guard.parts.length} / normal ${pack.entities.normal.parts.length} / high ${pack.entities.high.parts.length}<br>
可塑性：${pack.variants.length} 个变体（毛色 + 配件组合）、${Object.keys(pack.accessories).length} 个配件槽、默认 <code>${pack.defaultVariantId}</code>
</p>
${rows}
</main>
<script>${playerScript}
// 逐格绘制：同一份 drawArt，只是换主题与半径
for (const canvas of document.querySelectorAll('canvas[data-kind]')) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const radius = Number(canvas.dataset.radius);
  const size = canvas.width;
  const variantId = canvas.dataset.variant || '';
  window.__m0.drawPreview(canvas.dataset.theme, canvas.dataset.kind, size / 2, size / 2, radius, variantId);
}
// 配件单件预览：只画配件本身（身体半透明作参照）
for (const canvas of document.querySelectorAll('canvas[data-accessory]')) {
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  window.__m0.drawPreview(canvas.dataset.theme, 'player', canvas.width / 2, canvas.height / 2,
    Number(canvas.dataset.radius), '');
  window.__m0.drawAccessory(canvas.dataset.accessory, canvas.width / 2, canvas.height / 2,
    Number(canvas.dataset.radius));
}
document.getElementById('play-canvas').style.display = 'none';
document.getElementById('hud').style.display = 'none';
document.getElementById('status').style.display = 'none';
document.getElementById('start').style.display = 'none';
document.getElementById('reset').style.display = 'none';
document.getElementById('sound').style.display = 'none';
</script></body></html>`;

mkdirSync('out', { recursive: true });
writeFileSync('out/preview.html', html, 'utf8');
console.log(`已写出 out/preview.html（${Buffer.byteLength(html)} 字节）`);
console.log(`素材包 ${pack.packId} · ${pack.licence} · 零件 ${Object.values(pack.entities).reduce((n, e) => n + e.parts.length, 0)} 个`);
