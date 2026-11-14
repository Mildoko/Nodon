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
  const counters = { beginPath: 0, fill: 0, stroke: 0, ellipse: 0, lineTo: 0 };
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
  assert.ok(counters.beginPath >= 20, `beginPath 次数过少：${counters.beginPath}`);
  assert.ok(counters.fill >= 20, `fill 次数过少：${counters.fill}`);
  assert.ok(counters.ellipse >= 5, `椭圆零件没被画：${counters.ellipse}`);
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
