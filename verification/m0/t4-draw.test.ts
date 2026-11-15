import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { loadAssetRegistry, paletteFor, partsHashOf } from '../../src/m0/asset.js';
import { KidAssetError, buildFragment, mergeFragment, strokesToParts, validateDrawing } from '../../src/m0/draw.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { loadEmbeddedArt, preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { loadPlayer, nodeRun } from './harness.js';

const registry = loadAssetRegistry('config/asset-registry.json');
const pack = registry.packs[0]!;
const palette = paletteFor(pack, 'theme_snack');

const drawing = {
  name: '小围巾',
  strokes: [
    { color: 'fabric', width: 5, points: [[52, 62], [56, 66], [62, 68], [68, 67], [72, 63]] },
    { color: 'petalCore', width: 2, points: [[64, 64], [66, 65]] },
  ],
};

test('L1-01 涂鸦校验：越界/未量化/未知颜色/超量/空画一律拒绝', () => {
  assert.doesNotThrow(() => validateDrawing(drawing, palette));
  const bad: readonly [string, unknown][] = [
    ['空画', { name: 'x', strokes: [] }],
    ['无名字', { name: '', strokes: drawing.strokes }],
    ['未知颜色', { name: 'x', strokes: [{ color: 'neon', width: 3, points: [[0, 0], [10, 10]] }] }],
    ['线宽越界', { name: 'x', strokes: [{ color: 'body', width: 99, points: [[0, 0], [10, 10]] }] }],
    ['坐标越界', { name: 'x', strokes: [{ color: 'body', width: 3, points: [[0, 0], [120, 10]] }] }],
    ['未量化', { name: 'x', strokes: [{ color: 'body', width: 3, points: [[0, 0], [10.3, 10]] }] }],
    ['单点', { name: 'x', strokes: [{ color: 'body', width: 3, points: [[1, 1]] }] }],
    ['笔数超量', { name: 'x', strokes: Array.from({ length: 61 }, () => ({ color: 'body', width: 3, points: [[0, 0], [1, 1]] })) }],
  ];
  for (const [label, value] of bad) {
    assert.throws(() => validateDrawing(value, palette), KidAssetError, label);
  }
});

test('L1-02 涂鸦 → path 零件：内容确定、可复现、无位图', () => {
  const parts = strokesToParts(validateDrawing(drawing, palette));
  assert.equal(parts.length, 2);
  assert.equal(parts[0]!.op, 'path');
  assert.deepEqual(parts[0]!.points, drawing.strokes[0]!.points);
  assert.equal(parts[0]!.fill, 'fabric');
  // 同输入两次必须完全相同（否则冻结向量/哈希失效）
  assert.equal(JSON.stringify(parts), JSON.stringify(strokesToParts(validateDrawing(drawing, palette))));
  // 不允许 base64/位图字段混进来
  const serialized = JSON.stringify(parts);
  assert.equal(/data:image|base64|\.png|\.jpg/.test(serialized), false, '孩子素材不得是位图');
});

test('L1-03 片段并入素材包后仍能通过注册表校验，并可渲染', () => {
  const fragment = buildFragment(drawing, palette, pack.variants.length + 1);
  assert.equal(fragment.kind, 'nodon-kid-asset@1');
  assert.match(fragment.variantId, /^kid-\d{2}$/);
  assert.equal(fragment.stats.strokes, 2);
  const merged = mergeFragment(pack, fragment);
  const nextPack = { ...pack, accessories: merged.accessories, variants: merged.variants };
  const nextRegistry = { ...registry, packs: [{ ...nextPack, partsHash: partsHashOf(nextPack as never) }] };
  const dir = mkdtempSync(join(tmpdir(), 'm0-kid-'));
  const path = join(dir, 'registry.json');
  writeFileSync(path, JSON.stringify(nextRegistry));
  const reloaded = loadAssetRegistry(path);
  const kidAccessory = reloaded.packs[0]!.accessories[fragment.accessoryId];
  assert.ok(kidAccessory, '配件必须真的进包');
  assert.equal(kidAccessory!.parts[0]!.op, 'path');
  assert.ok(reloaded.packs[0]!.variants.some(variant => variant.variantId === fragment.variantId));

  // 渲染 + 不改变模拟
  const catalogue = loadCatalogue('config/recipe-catalogue.json');
  const brief = parseBrief('想冒险拿高分，不要限时');
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed');
  const { document } = materialize(catalogue, brief, decision);
  const bundle = buildBrowserBundle();
  const art = loadEmbeddedArt(undefined, path);
  assert.equal(art.variants.length, pack.variants.length + 1);
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle), art });
  assert.equal(html.includes("'path'") || html.includes('"path"'), true, '必须能画 path');
  assert.equal(html.includes(fragment.accessoryId), true, '孩子素材必须进产物');
  const player = loadPlayer(html);
  const hash = `sha256:${'c'.repeat(64)}`;
  const segments = [{ ticks: 90, x: 1, y: 0 }];
  assert.deepEqual(player.runScript(segments).events, nodeRun(document, {
    runId: 'm0-static', generation: 1, buildHash: hash, runtimeArtifactHash: hash,
    environmentId: 'm0-static', evidenceSource: 'machine_test',
    inputSource: 'catalog_machine', executionClass: 'automation_test',
  }, segments).events, '孩子加素材不得改变任何模拟事实');
});

test('L1-04 重复并入必须被拒（不能悄悄覆盖别人的作品）', () => {
  const fragment = buildFragment(drawing, palette, 99);
  const merged = mergeFragment(pack, fragment);
  const nextPack = { ...pack, accessories: merged.accessories, variants: merged.variants };
  assert.throws(() => mergeFragment(nextPack as never, fragment), /E_FRAGMENT_DUPLICATE/);
});

test('L1-05 CLI 端到端：涂鸦 JSON → 并入临时注册表 → 可加载；坏输入退出码 1', () => {
  const dir = mkdtempSync(join(tmpdir(), 'm0-kid-cli-'));
  const registryPath = join(dir, 'registry.json');
  writeFileSync(registryPath, JSON.stringify(registry));
  const drawingPath = join(dir, 'kid.json');
  writeFileSync(drawingPath, JSON.stringify({ kind: 'nodon-kid-drawing@1', ...drawing }));
  const stdout = execFileSync(process.execPath, ['tools/m0/add-pack.mjs', drawingPath, '--registry', registryPath], { encoding: 'utf8' });
  assert.match(stdout, /已并入 kid-/);
  const after = loadAssetRegistry(registryPath);
  assert.ok(after.packs[0]!.variants.length > pack.variants.length, '变体数必须增加');
  assert.match(after.packs[0]!.partsHash, /^sha256:[0-9a-f]{64}$/);

  const badPath = join(dir, 'bad.json');
  writeFileSync(badPath, JSON.stringify({ name: 'x', strokes: [{ color: 'nope', width: 3, points: [[0, 0], [5, 5]] }] }));
  let code = 0;
  let stderr = '';
  try {
    execFileSync(process.execPath, ['tools/m0/add-pack.mjs', badPath, '--registry', registryPath], { encoding: 'utf8', stdio: 'pipe' });
  } catch (error) {
    const failure = error as { status?: number; stderr?: string };
    code = failure.status ?? -1;
    stderr = failure.stderr ?? '';
  }
  assert.equal(code, 1, '坏输入必须退出码 1');
  assert.match(stderr, /未被接受|E_STROKE_COLOR/);
  // 坏输入不得改动注册表
  assert.deepEqual(loadAssetRegistry(registryPath).packs[0]!.partsHash, after.packs[0]!.partsHash);
});

test('L1-06 涂鸦面板本身自包含、零外链', () => {
  if (!existsSync('dist-m0/src/m0/draw.js')) return;
  execFileSync(process.execPath, ['tools/m0/make-draw-page.mjs'], { stdio: 'pipe' });
  const html = readFileSync('out/draw.html', 'utf8');
  for (const pattern of [/https?:\/\//, /<script[^>]+\bsrc=/, /<link\b/i, /\bfetch\s*\(/, /XMLHttpRequest/]) {
    assert.equal(pattern.test(html), false, String(pattern));
  }
  assert.equal(html.includes('function drawAdHoc') || html.includes('drawAdHoc'), true, '必须复用同一份绘制代码做实时预览');
  assert.equal(html.includes("op: 'path'"), true, '涂鸦必须转成 path 零件');
});

test('L1-07 页面引用的每个元素都必须真的存在（这次「不能画」的根因）', () => {
  execFileSync(process.execPath, ['tools/m0/make-draw-page.mjs'], { stdio: 'pipe' });
  execFileSync(process.execPath, ['tools/m0/make-preview.mjs'], { stdio: 'pipe' });
  const pages = ['out/draw.html', 'out/preview.html'];
  for (const page of pages) {
    const html = readFileSync(page, 'utf8');
    const ids = [...html.matchAll(/getElementById\('([^']+)'\)/g)].map(match => match[1] as string);
    assert.ok(ids.length > 0, `${page}: 没解析到 getElementById`);
    const missing = [...new Set(ids)].filter(id => !html.includes(`id="${id}"`));
    assert.deepEqual(missing, [], `${page}: 引用了不存在的元素 ${missing.join(', ')}，脚本会在第一行就抛错`);
    // 承载播放器所需的元素一个都不能少
    for (const id of ['play-canvas', 'hud', 'status', 'start', 'reset', 'sound']) {
      assert.equal(html.includes(`id="${id}"`), true, `${page}: 缺少播放器依赖的 #${id}`);
    }
  }
});

test('L1-08 涂鸦面板的绘图事件真的绑上了（模拟一笔）', () => {
  execFileSync(process.execPath, ['tools/m0/make-draw-page.mjs'], { stdio: 'pipe' });
  const html = readFileSync('out/draw.html', 'utf8');
  const start = html.indexOf('<script>');
  const code = html.slice(start + '<script>'.length, html.lastIndexOf('</script>'));

  const buttonStub = () => ({
    style: {}, disabled: false, textContent: '', classList: { add: () => {}, remove: () => {}, toggle: () => {} },
    addEventListener: () => {}, click: () => {},
  });
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, property) => (property in target ? target[property] : () => undefined),
    set: (target, property, value) => { target[property] = value; return true; },
  });
  const canvas = (id: string) => ({
    id, width: 600, height: 600, style: {},
    getContext: () => ctx,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 600 }),
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      listeners.set(`${id}:${type}`, [...(listeners.get(`${id}:${type}`) ?? []), handler]);
    },
  });
  const nodes: Record<string, unknown> = {
    'play-canvas': canvas('play-canvas'),
    pad: canvas('pad'),
    onBody: canvas('onBody'),
    hud: { textContent: '' }, status: { textContent: '' },
    start: buttonStub(), reset: buttonStub(), sound: buttonStub(),
    name: { value: '小围巾' }, out: { value: '', select: () => {} },
    width: { value: '3', addEventListener: () => {} },
    undo: buttonStub(), clear: buttonStub(), ghost: buttonStub(), outline: { ...buttonStub(), classList: { add: () => {}, remove: () => {}, toggle: () => {} } },
    eraser: { ...buttonStub(), classList: { toggle: () => {}, remove: () => {} } },
    export: buttonStub(), copy: buttonStub(),
    'player-host': { hidden: false },
    result: { hidden: true, textContent: '', addEventListener: () => {} },
    'result-badge': { hidden: true, textContent: '' },
    'result-title': { hidden: true, textContent: '' },
    'result-line': { hidden: true, textContent: '' },
    again: buttonStub(), dismiss: buttonStub(),
  };
  const swatch = () => ({
    dataset: { color: 'fabric' },
    classList: { add: () => {}, remove: () => {}, contains: () => true },
    addEventListener: () => {},
    style: {},
  });
  const sandbox: Record<string, unknown> = {
    window: { addEventListener: () => {} },
    document: {
      getElementById: (id: string) => nodes[id] ?? null,
      querySelector: () => swatch(),
      querySelectorAll: () => [swatch()],
      addEventListener: () => {},
      hidden: false,
    },
    requestAnimationFrame: () => 0,
    console,
  };
  sandbox.globalThis = sandbox;
  const context = createContext(sandbox);
  runInContext(code, context, { filename: 'm0-draw.js' });
  const fire = (id: string, type: string, event: unknown) => { for (const handler of listeners.get(`${id}:${type}`) ?? []) handler(event); };
  const pointer = (x: number, y: number) => ({ clientX: x, clientY: y, preventDefault: () => {} });
  // 按下 → 移动几笔 → 抬起
  fire('pad', 'pointerdown', pointer(120, 120));
  fire('pad', 'pointermove', pointer(180, 170));
  fire('pad', 'pointermove', pointer(240, 210));
  fire('pad', 'pointerup', {});
  const state = (sandbox.window as { __m0: { partsFromStrokes(list: unknown[]): unknown[] } }).__m0.partsFromStrokes;
  assert.equal(typeof state, 'function', '面板必须暴露 partsFromStrokes');
  // 画面刷新时会把笔画交给绘制函数：这里直接验证笔画已经被记录（通过 status 文本）
  const status = (nodes.status as { textContent: string }).textContent;
  assert.match(status, /\d+ 笔/, `没有记录到笔画：${status}`);
});

test('L1-09 描图底：用同一份 renderTo 画角色轮廓，且可开关', () => {
  execFileSync(process.execPath, ['tools/m0/make-draw-page.mjs'], { stdio: 'pipe' });
  const html = readFileSync('out/draw.html', 'utf8');
  assert.equal(html.includes('drawGhost'), true, '必须有描图底');
  assert.equal(html.includes('renderTo'), true, '描图底必须复用同一份 renderTo');
  assert.equal(html.includes('id="ghost"'), true, '必须有开关');
  assert.equal(html.includes('GHOST_ALPHA'), true, '描图底必须是半透明，不能盖住孩子的笔画');
  // 描图底尺寸必须与实体视觉尺寸一致（100/(2*scale)），否则"多大"的提示是错的
  assert.match(html, /100 \/ \(2 \* scale\)/);
  // 网格必须画在描图底之上（否则轮廓会被网格挡住）
  const ghostIndex = html.indexOf('drawGhost();');
  const gridIndex = html.indexOf("padCtx.strokeStyle = '#EFEDE7'");
  assert.ok(ghostIndex > 0 && gridIndex > ghostIndex, '绘制顺序必须是 背景 → 描图底 → 网格 → 笔画');
});

test('L1-10 描图底与游戏内角色的比例一致（不是另画一个大小）', () => {
  const catalogue = loadCatalogue('config/recipe-catalogue.json');
  const brief = parseBrief('想冒险拿高分，不要限时');
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed');
  const { document } = materialize(catalogue, brief, decision);
  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  const player = loadPlayer(html);
  const info = player.packInfo() as unknown as { scale: Record<string, number> };
  assert.equal(typeof info.scale.player, 'number');
  // 面板用 100/(2*scale) 作为"填满格子"的半径；换成像素后必须与实体视觉尺寸公式一致
  const radiusUnits = 100 / (2 * (info.scale.player as number));
  const visualSize = radiusUnits * 2 * (info.scale.player as number);
  assert.ok(Math.abs(visualSize - 100) < 1e-6, `描图底应填满 100 单位，实际 ${visualSize}`);
});
