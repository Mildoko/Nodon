import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  loadAssetRegistry, paletteFor, partsHashOf, assertRegistry, packById,
} from '../../src/m0/asset.js';
import { loadEmbeddedArt } from '../../src/m0/render.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { loadPlayer, nodeRun } from './harness.js';

const registry = loadAssetRegistry('config/asset-registry.json');
const pack = registry.packs[0] ?? packById(registry, registry.defaultPackId);

test('L2-01 注册表契约：CC0、零件齐全、哈希可验', () => {
  assert.equal(registry.registryVersion, 'nodon-assets@1');
  assert.equal(registry.packs.length >= 1, true);
  assert.equal(pack.licence, 'CC0-1.0', '只接受 CC0（避免第二份许可待清）');
  assert.match(pack.licenceNote, /CC0/);
  assert.match(pack.source, /hand-authored|downloaded/, '必须写明来源');
  for (const kind of ['player', 'guard', 'normal', 'high'] as const) {
    const art = pack.entities[kind];
    assert.ok(art.parts.length >= 5, `${kind} 零件过少`);
    for (const part of art.parts) assert.ok(part.fill in pack.palette, `${kind}: 颜色键 ${part.fill}`);
  }
  assert.equal(pack.partsHash, partsHashOf(pack), '零件哈希必须与内容一致');
  assert.match(pack.partsHash, /^sha256:[0-9a-f]{64}$/);
});

test('L2-02 素材被改动或换了非 CC0 许可必须被拒', () => {
  const dir = mkdtempSync(join(tmpdir(), 'm0-assets-'));
  const tampered = JSON.parse(JSON.stringify(registry)) as { packs: { entities: Record<string, { parts: Record<string, unknown>[] }> }[] };
  tampered.packs[0]!.entities.player!.parts[0]!['cx'] = 1;
  const tamperedPath = join(dir, 'tampered.json');
  writeFileSync(tamperedPath, JSON.stringify(tampered));
  assert.throws(() => loadAssetRegistry(tamperedPath), /E_ASSET_REGISTRY/);

  const relicensed = JSON.parse(JSON.stringify(registry)) as { packs: { licence: string }[] };
  relicensed.packs[0]!.licence = 'CC-BY-4.0';
  const relicensedPath = join(dir, 'relicensed.json');
  writeFileSync(relicensedPath, JSON.stringify(relicensed));
  assert.throws(() => loadAssetRegistry(relicensedPath), /licence/);

  const missing = JSON.parse(JSON.stringify(registry)) as { packs: { entities: Record<string, unknown> }[] };
  delete missing.packs[0]!.entities.high;
  assert.throws(() => assertRegistry(missing), /entities\/high/);
});

test('L2-03 主题覆盖生效：对比主题的卡皮巴拉毛色不同', () => {
  const base = paletteFor(pack, 'theme_snack');
  const contrast = paletteFor(pack, 'theme_r0_contrast');
  assert.notEqual(base['body'], contrast['body'], '对比主题必须覆盖身体颜色');
  assert.equal(contrast['body'], '#8C6A45');
  assert.equal(base['body'], '#A9784F');
});

test('L2-04 素材实际参与绘制：一次游戏跑下来绘图指令数量可观', () => {
  const catalogue = loadCatalogue('config/recipe-catalogue.json');
  const brief = parseBrief('想冒险拿高分，不要限时');
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed');
  const { document } = materialize(catalogue, brief, decision);
  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  assert.equal(html.includes('const ART ='), true);
  assert.equal(html.includes(pack.packId), true);
  // 用计数版 canvas 上下文，证明真的执行了大量绘图指令（不是只画了背景）
  const counters = { beginPath: 0, fill: 0, stroke: 0, ellipse: 0, lineTo: 0, fillRect: 0 };
  const counting = new Proxy({} as Record<string | symbol, unknown>, {
    get: (target, property) => {
      if (typeof property === 'string' && property in counters) {
        return () => { (counters as Record<string, number>)[property] = (counters as Record<string, number>)[property]! + 1; };
      }
      return property in target ? target[property] : () => undefined;
    },
    set: (target, property, value) => { target[property] = value; return true; },
  });
  const player = loadPlayer(html, { context: counting });
  player.snapshot();
  // 实体已切成方块像素：用 fillRect 画，不再用椭圆零件
  assert.equal(html.includes('function drawBlocky'), true);
  assert.equal(html.includes('function pixelHash'), true);
  assert.equal(/Math\.random/.test(html), false, '方块噪点必须用哈希，不能 random');
  assert.ok(counters.fillRect >= 200, `fillRect 次数过少：${counters.fillRect}`);
  assert.ok(counters.fill >= 10, `fill 次数过少：${counters.fill}`);
});

test('L2-05 换素材包不改代码：注册第二个包后仍能正常渲染并保持模拟一致', () => {
  const catalogue = loadCatalogue('config/recipe-catalogue.json');
  const brief = parseBrief('想冒险拿高分，不要限时');
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed');
  const { document } = materialize(catalogue, brief, decision);
  const bundle = buildBrowserBundle();

  const custom = JSON.parse(JSON.stringify(registry)) as {
    defaultPackId: string;
    packs: { packId: string; name: string; entities: Record<string, { parts: unknown[]; box: number[] }> }[];
  };
  const clone = JSON.parse(JSON.stringify(custom.packs[0]!)) as (typeof custom.packs)[number] & { partsHash: string };
  clone.packId = 'test-minimal@1';
  clone.name = '极简测试包';
  for (const kind of Object.keys(clone.entities)) {
    // 每个实体只留一个零件：证明渲染层不依赖具体零件数量
    clone.entities[kind] = { box: [100, 100], parts: [{ op: 'circle', cx: 50, cy: 50, r: 40, fill: 'body' }] };
  }
  // 换包后必须重算零件哈希（这正是"素材被改动会被发现"的机制）
  clone.partsHash = partsHashOf(clone as never);
  custom.packs.push(clone);
  custom.defaultPackId = 'test-minimal@1';
  const dir = mkdtempSync(join(tmpdir(), 'm0-pack-'));
  const path = join(dir, 'registry.json');
  writeFileSync(path, JSON.stringify(custom));

  const art = loadEmbeddedArt(undefined, path);
  assert.equal(art.packId, 'test-minimal@1');
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle), art });
  assert.equal(html.includes('test-minimal@1'), true);
  const player = loadPlayer(html);
  const hash = `sha256:${'b'.repeat(64)}`;
  const context = {
    runId: 'm0-static', generation: 1, buildHash: hash, runtimeArtifactHash: hash,
    environmentId: 'm0-static', evidenceSource: 'machine_test',
    inputSource: 'catalog_machine', executionClass: 'automation_test',
  } as const;
  const segments = [{ ticks: 60, x: 1, y: 0 }];
  assert.deepEqual(player.runScript(segments).events, nodeRun(document, context, segments).events,
    '换素材包不得改变任何模拟事实');
});

test('L2-06 配件与变体：一个身体真的能变出多个角色，且不改变模拟', () => {
  assert.ok(pack.variants.length >= 8, `变体过少：${pack.variants.length}`);
  assert.ok(Object.keys(pack.accessories).length >= 4, '配件槽过少');
  // 每个变体引用的配件必须存在，颜色覆盖只能覆盖已定义键
  for (const variant of pack.variants) {
    for (const accessoryId of variant.accessories) assert.ok(accessoryId in pack.accessories, accessoryId);
    for (const [key, value] of Object.entries(variant.paletteOverrides)) {
      assert.ok(key in pack.palette, key);
      assert.match(value, /^#[0-9A-Fa-f]{6}$/);
    }
  }
  // 变体之间必须真的不同（不能是 12 个同名副本）
  const signatures = new Set(pack.variants.map(variant => JSON.stringify([variant.accessories, variant.paletteOverrides])));
  assert.equal(signatures.size, pack.variants.length, '变体必须互不相同');

  // 渲染层：不同变体应画出不同数量的零件（配件追加）
  const catalogue = loadCatalogue('config/recipe-catalogue.json');
  const brief = parseBrief('想冒险拿高分，不要限时');
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed');
  const { document } = materialize(catalogue, brief, decision);
  const bundle = buildBrowserBundle();
  const counts: number[] = [];
  for (const variant of pack.variants.slice(0, 4)) {
    let fills = 0;
    const counting = new Proxy({} as Record<string | symbol, unknown>, {
      get: (target, property) => (property === 'fill' || property === 'stroke'
        ? () => { fills += 1; }
        : property in target ? target[property] : () => undefined),
      set: (target, property, value) => { target[property] = value; return true; },
    });
    const art = loadEmbeddedArt();
    const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle), art });
    const player = loadPlayer(html, { context: counting });
    (player as unknown as { variants(): { variantId: string }[] }).variants();
    player.snapshot();
    // 通过 drawPreview 单独画一次该变体，计数零件数
    const api = player as unknown as { drawPreview(...args: unknown[]): void };
    api.drawPreview('theme_snack', 'player', 60, 60, 24, variant.variantId);
    counts.push(fills);
  }
  assert.ok(counts.every(value => value > 0), '每个变体都应画出零件');
  assert.ok(new Set(counts).size >= 2, `不同变体的零件数应不同：${counts.join(',')}`);
});

test('L3-01 视觉预算：参与判定的实体（玩家/守卫）视觉与碰撞不得脱节（≤1.25 倍）', () => {
  for (const kind of ['player', 'guard'] as const) {
    const scale = pack.entityScale[kind];
    assert.ok(scale <= 1.25, `${kind}: entityScale=${scale} 会让"看着没碰到就被抓"`);
    assert.ok(scale >= 1, `${kind}: 视觉不应小于碰撞`);
  }
  // 奖励不参与碰撞判定，允许稍大一点（更容易被看到），但也不能夸张
  for (const kind of ['normal', 'high'] as const) {
    assert.ok(pack.entityScale[kind] <= 1.5, `${kind}: 视觉过大`);
  }
});

test('L3-02 小尺寸可读性：眼睛占比 ≥5%，且每个实体都有描边', () => {
  const player = pack.entities.player.parts;
  const eye = player.filter(part => part.fill === 'eye' && part.op === 'circle');
  assert.ok(eye.length > 0, '玩家必须有瞳孔零件');
  const pupilRadius = Math.max(...eye.map(part => part.r ?? 0));
  assert.ok(pupilRadius >= 3, `瞳孔半径 ${pupilRadius}% 太小，24px 下看不见`);
  for (const kind of ['player', 'guard', 'normal', 'high'] as const) {
    const outlined = pack.entities[kind].parts.some(part => part.fill === 'edge');
    assert.equal(outlined, true, `${kind} 必须有描边零件（小尺寸靠轮廓认角色）`);
  }
});

test('L3-03 相机缩放：世界按 2× 显示，玩法数值不变', () => {
  const catalogue = loadCatalogue('config/recipe-catalogue.json');
  const brief = parseBrief('想冒险拿高分，不要限时');
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed');
  const { document } = materialize(catalogue, brief, decision);
  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  assert.match(html, /const ZOOM = \(SOKOBAN \|\| MAZE \|\| BREAKOUT \|\| SEQUENCE \|\| TYPING \|\| JUMPCOUNT\) \? 1 : PARKOUR \? 2 : DEFENSE \? 1 : 1\.5;/,
    '相机缩放必须按玩法定（网格/砖块 1×，跑酷 2×，守卫战 1×）');
  assert.match(html, /CAMERA_DEADZONE/, '必须有相机死区，否则角色被钉在屏幕中央看着像没动');
  assert.match(html, /function camera\(\)/, '相机必须跟随玩家并夹在边界内');
  assert.equal(/setTransform\(scaleX/.test(html), true, '必须用变换把世界放大');
  // 缩放只影响绘制：事件序列仍与 Node 一致
  const player = loadPlayer(html);
  const hash = `sha256:${'d'.repeat(64)}`;
  const segments = [{ ticks: 120, x: 1, y: 0 }, { ticks: 60, x: 0, y: 1 }];
  assert.deepEqual(player.runScript(segments).events, nodeRun(document, {
    runId: 'm0-static', generation: 1, buildHash: hash, runtimeArtifactHash: hash,
    environmentId: 'm0-static', evidenceSource: 'machine_test',
    inputSource: 'catalog_machine', executionClass: 'automation_test',
  }, segments).events);
});

test('L3-04 孩子素材默认用深一档颜色，并可加描边（否则和身体融在一起）', () => {
  const html = readFileSync('out/draw.html', 'utf8');
  // 面板默认选中的色块必须是 bodyDark，不能是 body
  const first = html.indexOf('class="swatch active" data-color="');
  assert.ok(first > 0, '找不到默认选中的色块');
  const color = html.slice(first, first + 120).match(/data-color="([^"]+)"/)?.[1];
  assert.equal(color, 'bodyDark', `默认颜色是 ${String(color)}，会和身体同色看不清`);
  assert.equal(html.includes('id="outline"'), true, '必须有描边开关');
  // 描边实现必须是"同笔加深一层"，不是位图
  assert.equal(html.includes("fill: 'edge'"), true, '描边必须用 edge 颜色零件');
  // 注意：save.ts 里有 base64url（挑战码编码），那是文本编码不是位图，
  // 所以这里只拒绝真正的位图 data URI
  assert.equal(/data:image\/|;base64,/.test(html), false, '描边不得引入位图');
});

test('L2-07 方块像素可复现：两次独立运行画出完全相同的图元序列', () => {
  const catalogue = loadCatalogue('config/recipe-catalogue.json');
  const brief = parseBrief('想冒险拿高分，不要限时');
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed');
  const { document } = materialize(catalogue, brief, decision);
  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  // 记录每一次 fillRect 的坐标与尺寸：方块噪点若用了随机数，两次序列必然不同
  const record = () => {
    const calls: string[] = [];
    const context = new Proxy({} as Record<string | symbol, unknown>, {
      get: (target, property) => {
        if (property === 'fillRect') return (...args: number[]) => { calls.push(args.join(',')); };
        if (property === 'fillStyle' || property === 'globalAlpha') return target[property];
        return property in target ? target[property] : () => undefined;
      },
      set: (target, property, value) => {
        if (property === 'fillStyle' && typeof value === 'string') calls.push('#' + value);
        target[property] = value;
        return true;
      },
    });
    const player = loadPlayer(html, { context });
    player.snapshot();
    return calls;
  };
  const first = record();
  const second = record();
  assert.ok(first.length > 300, `图元数量过少：${first.length}`);
  assert.deepEqual(second, first, '同一份存档两次绘制的图元序列必须完全一致');
});
