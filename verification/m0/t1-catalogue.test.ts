import assert from 'node:assert/strict';
import { collectRules } from './rules-helper.js';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { ENTITY_RADII, validatePlayability, type Document, type Entity, type EntityKind } from '../../src/domain/index.js';
import { assertCatalogueShape, catalogueValidator, loadCatalogue, type Catalogue, type Recipe } from '../../src/m0/catalogue.js';
import { PLACEHOLDER_HASH, buildDefaultDocument } from '../../src/m0/defaults.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const byId = (id: string): Recipe => {
  const recipe = catalogue.recipes.find(r => r.recipeId === id);
  assert.ok(recipe, `missing recipe ${id}`);
  return recipe;
};
const coords = (document: Document): Record<string, [EntityKind, number, number]> =>
  Object.fromEntries([...document.project.scene.entities]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(entity => [entity.id, [entity.kind, entity.x, entity.y] as [EntityKind, number, number]]));

test('T1-01 目录形状与版本冻结', () => {
  assertCatalogueShape(catalogue);
  assert.equal(catalogue.catalogueVersion, 'collect-chase-recipes@1-m0');
  assert.equal(catalogue.runtimeVersion, 'collect-chase@1');
  assert.equal(catalogue.recipes.length, 31, '6 收集 + 2 生存 + 2 开枪 + 2 跑酷 + 2 守卫战 + 4 推箱子 + 3 打砖块 + 3 迷宫 + 2 顺序链 + 3 打字 + 2 数轴');
  assert.equal(catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'collect-chase@1').length, 6);
  assert.equal(catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'survive@1').length, 2);
  assert.equal(catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'survive-shooter@1').length, 2);
  assert.equal(catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'parkour@1').length, 2);
  assert.equal(catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'defense@1').length, 2);
  assert.equal(catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'sokoban@1').length, 4);
  assert.equal(catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'breakout@1').length, 3);
  assert.equal(catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'maze@1').length, 3);
  assert.equal(catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'sequence@1').length, 2);
  assert.equal(catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'typing@1').length, 3);
  assert.equal(catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'jumpcount@1').length, 2);
  assert.equal(catalogue.modifiers.length, 7);
  assert.equal(catalogue.layouts.length, 4);
  assert.equal(catalogue.cases.length, 53);
  assert.deepEqual(catalogue.recipes.map(r => r.recipeId),
    ['RCP-EXPLORE', 'RCP-RISK', 'RCP-TIMED', 'RCP-TIMED-RISK', 'RCP-DODGE-COLLECT', 'RCP-SURVIVE', 'RCP-SURVIVE-HARD', 'RCP-SHOOTER', 'RCP-SHOOTER-HARD', 'RCP-PARKOUR', 'RCP-PARKOUR-GAP', 'RCP-DEFENSE', 'RCP-DEFENSE-HARD', 'RCP-SOKOBAN', 'RCP-SOKOBAN-HARD', 'RCP-BREAKOUT', 'RCP-BREAKOUT-HARD', 'RCP-MAZE', 'RCP-MAZE-KEYS', 'RCP-SOKOBAN-SYMMETRY', 'RCP-SOKOBAN-TIGHT', 'RCP-MAZE-ONEWAY', 'RCP-EXACT-TEN', 'RCP-PRIME-BRICKS', 'RCP-SEQUENCE', 'RCP-SEQUENCE-STRICT', 'RCP-TYPING-LETTER', 'RCP-TYPING-PINYIN', 'RCP-TYPING-WORD', 'RCP-JUMPCOUNT-ADD', 'RCP-JUMPCOUNT-DIV']);
  assert.deepEqual(catalogue.recipes.map(r => r.stableOrder), Array.from({ length: 31 }, (_, index) => index));
});

test('T1-02 目录半径/世界与 domain 实际实现一致（防漂移）', () => {
  assert.deepEqual({ ...catalogue.radii }, { ...ENTITY_RADII });
  assert.equal(catalogue.world.worldId, 'rect_960_540');
  assert.equal(catalogue.world.width, 960);
  assert.equal(catalogue.world.height, 540);
  assert.equal(catalogue.spacingExtra, 4);
  assert.equal(catalogue.budgets.maxTotal, 18);
  assert.equal(catalogue.budgets.player, 1);
  assert.equal(catalogue.budgets.guard, 2);
  assert.equal(catalogue.budgets.normal, 12);
  assert.equal(catalogue.budgets.high, 3);
});

test('T1-03 五个配方默认值与 P03 §2 逐字段一致', () => {
  const expected = [
    ['RCP-EXPLORE', { player: 1, guard: 0, normal: 6, high: 0 }, { goal: 4, normalValue: 1, highValue: 3, speed: 60, detectRadius: 100, enabled: false, limit: 45 }, 'LP-OPEN'],
    ['RCP-RISK', { player: 1, guard: 1, normal: 8, high: 2 }, { goal: 6, normalValue: 1, highValue: 5, speed: 100, detectRadius: 180, enabled: false, limit: 45 }, 'LP-RISK-ROUTE'],
    ['RCP-TIMED', { player: 1, guard: 0, normal: 8, high: 0 }, { goal: 6, normalValue: 1, highValue: 3, speed: 60, detectRadius: 100, enabled: true, limit: 30 }, 'LP-TIMED-LOOP'],
    ['RCP-TIMED-RISK', { player: 1, guard: 1, normal: 8, high: 2 }, { goal: 10, normalValue: 1, highValue: 5, speed: 100, detectRadius: 180, enabled: true, limit: 45 }, 'LP-RISK-ROUTE'],
    ['RCP-DODGE-COLLECT', { player: 1, guard: 2, normal: 6, high: 1 }, { goal: 6, normalValue: 1, highValue: 3, speed: 80, detectRadius: 140, enabled: false, limit: 45 }, 'LP-DODGE-SPLIT'],
  ] as const;
  for (const [recipeId, counts, rules, layout] of expected) {
    const recipe = byId(recipeId);
    assert.deepEqual({ ...recipe.defaults.counts }, counts, `${recipeId} counts`);
    const defaults = recipe.defaults.rules as {
      goal: { targetScore: number }; rewards: { normalValue: number; highValue: number };
      guards: { speed: number; detectRadius: number }; timer: { enabled: boolean; limit: number };
    };
    assert.equal(defaults.goal.targetScore, rules.goal, `${recipeId} goal`);
    assert.equal(defaults.rewards.normalValue, rules.normalValue, `${recipeId} normalValue`);
    assert.equal(defaults.rewards.highValue, rules.highValue, `${recipeId} highValue`);
    assert.equal(defaults.guards.speed, rules.speed, `${recipeId} speed`);
    assert.equal(defaults.guards.detectRadius, rules.detectRadius, `${recipeId} detectRadius`);
    assert.equal(defaults.timer.enabled, rules.enabled, `${recipeId} timer.enabled`);
    assert.equal(defaults.timer.limit, rules.limit, `${recipeId} timer.limit`);
    assert.equal(recipe.defaults.layoutStrategyId, layout, `${recipeId} layout`);
    assert.equal(recipe.signature.timer, rules.enabled, `${recipeId} signature.timer`);
    assert.ok(counts.guard >= recipe.signature.guards.min && counts.guard <= recipe.signature.guards.max,
      `${recipeId} signature guards`);
  }
});

test('T1-04 全部配方默认作品都通过 assertDocument 且可玩', () => {
  for (const recipe of catalogue.recipes) {
    const document = buildDefaultDocument(catalogue, recipe);
    assert.match(document.project.semanticHash, /^sha256:[0-9a-f]{64}$/);
    assert.notEqual(document.project.semanticHash, PLACEHOLDER_HASH, `${recipe.recipeId} hash must be recomputed`);
    assert.equal(document.project.revision, 0);
    assert.equal(document.project.projectId, `m0-${recipe.recipeId.toLowerCase()}`);
    const playability = validatePlayability(document);
    assert.equal(playability.playable, true, `${recipe.recipeId}: ${JSON.stringify(playability.errors)}`);
    if (document.runtimeVersion === 'collect-chase@1') {
      assert.ok(playability.totalScore >= document.project.rules.goal.targetScore,
        `${recipe.recipeId} goal ${document.project.rules.goal.targetScore} > total ${playability.totalScore}`);
    } else {
      const noSurvive = ['parkour@1', 'defense@1', 'sokoban@1', 'breakout@1', 'maze@1', 'sequence@1', 'typing@1', 'jumpcount@1'].includes(document.runtimeVersion);
      if (!noSurvive) assert.equal((document.project.rules as { survive: { seconds: number } }).survive.seconds >= 10, true, `${recipe.recipeId} 生存秒数`);
      if (!noSurvive) {
        assert.equal(document.project.scene.entities.some(entity => entity.kind === 'guard'), true, `${recipe.recipeId} 必须有守卫`);
      }
    }
    const counts = { player: 0, guard: 0, normal: 0, high: 0 } as Record<EntityKind, number>;
    for (const entity of document.project.scene.entities) counts[entity.kind]++;
    if (!['parkour@1', 'defense@1', 'sokoban@1', 'breakout@1', 'maze@1', 'sequence@1', 'typing@1', 'jumpcount@1'].includes(recipe.runtimeVersion)) {
      assert.deepEqual(counts, { ...recipe.defaults.counts }, `${recipe.recipeId} entity counts`);
    }
    // 摘要稳定：同配方两次构建必须同 hash
    assert.equal(buildDefaultDocument(catalogue, recipe).project.semanticHash, document.project.semanticHash);
  }
});

test('T1-05 K-G01 复现（按 P03 §2 精确钉住，R0 fixture 的差异在 T1-10 登记）', () => {
  const document = buildDefaultDocument(catalogue, byId('RCP-RISK'));
  // 分歧必须是可见的：这里显式对比 fixture，证明差异存在而非被掩盖
  const fixture = JSON.parse(readFileSync('verification/fixtures/scene-a-goal6.json', 'utf8')) as
    { project: { scene: { entities: { id: string; kind: EntityKind; x: number; y: number }[] }; rules: Document['project']['rules'] } };
  const fixtureH1 = fixture.project.scene.entities.find(entity => entity.id === 'h1');
  assert.deepEqual([fixtureH1?.x, fixtureH1?.y], [660, 190], 'fixture 侧坐标不应被 M0 改写');
  assert.equal((fixture.project.rules as { rewards: { highValue: number } }).rewards.highValue, 3, 'fixture 侧 highValue 不应被 M0 改写');
  assert.notDeepEqual(collectRules(document).rewards.highValue, (fixture.project.rules as { rewards: { highValue: number } }).rewards.highValue,
    'K-G01 与 fixture 的 highValue 差异必须仍然存在（否则 D-KG01-01 已过期，需更新登记）');
  assert.deepEqual(coords(document), {
    p: ['player', 80, 270],
    g1: ['guard', 700, 270],
    h1: ['high', 660, 220],
    h2: ['high', 750, 320],
    n1: ['normal', 150, 100],
    n2: ['normal', 280, 100],
    n3: ['normal', 410, 100],
    n4: ['normal', 540, 100],
    n5: ['normal', 150, 440],
    n6: ['normal', 280, 440],
    n7: ['normal', 410, 440],
    n8: ['normal', 540, 440],
  });
});

test('T1-06 限时环 RM-CASE-03 布局与 P03 §2 一致', () => {
  const document = buildDefaultDocument(catalogue, byId('RCP-TIMED'));
  const normals = document.project.scene.entities.filter(entity => entity.kind === 'normal');
  assert.deepEqual(normals.map(entity => [entity.id, entity.x, entity.y]), [
    ['n1', 160, 160], ['n2', 320, 160], ['n3', 480, 160], ['n4', 640, 160],
    ['n5', 640, 380], ['n6', 480, 380], ['n7', 320, 380], ['n8', 160, 380],
  ]);
  assert.equal(collectRules(document).timer.enabled, true);
  assert.equal(collectRules(document).timer.limit, 30);
});

test('T1-07 四个布局的满额锚点池（1/2/3/12）全部合法', () => {
  const full: Record<EntityKind, number> = { player: 1, guard: 2, high: 3, normal: 12 };
  for (const layout of catalogue.layouts) {
    const synthetic: Recipe = {
      recipeId: 'RCP-SYNTHETIC', name: 'x', stableOrder: 9, runtimeVersion: 'collect-chase@1',
      signature: { guards: { min: 1, max: 2 }, timer: false },
      defaults: {
        world: { worldId: 'rect_960_540', width: 960, height: 540 },
        runtimeVersion: 'collect-chase@1',
        presentation: { themeId: 'theme_snack', playerSkinId: 'snack_player_01' },
        entities: [],
        counts: full,
        rules: { goal: { targetScore: 1 }, rewards: { normalValue: 1, highValue: 3 },
          guards: { speed: 60, detectRadius: 100 }, timer: { enabled: false, limit: 45 } },
        layoutStrategyId: layout.layoutStrategyId,
      },
    };
    const document = buildDefaultDocument(catalogue, synthetic);
    assert.equal(document.project.scene.entities.length, 18, `${layout.layoutStrategyId} 满 18 实体`);
    assert.equal(validatePlayability(document).playable, true, layout.layoutStrategyId);
  }
});

test('T1-08 53 条用例：id 连续、actual 全 null、spec/derived 分层可报', () => {
  assert.equal(catalogue.cases.length, 53);
  catalogue.cases.forEach((item, index) => {
    assert.equal(item.caseId, `RM-CASE-${String(index + 1).padStart(2, '0')}`);
    assert.equal(item.actual, null);
    assert.ok(['proceed', 'unsupported', 'clarify', 'invalid', 'no_authority'].includes(item.expect.action), item.caseId);
  });
  const spec = catalogue.cases.filter(item => item.spec).length;
  // 39→38：RM-CASE-17（只躲避坚持30秒就赢）随第二个玩法族上线，从 unsupported 改为 proceed，属 M0 派生
  assert.equal(spec, 38, 'spec 来源用例数必须显式固定，改动需同步说明');
  assert.equal(catalogue.cases.length - spec, 15);
  assert.equal(JSON.parse(readFileSync('config/recipe-catalogue.json', 'utf8')).cases.filter((c: { spec: boolean }) => !c.spec).length, 15);
});

test('T1-09 关键设计反例被显式登记', () => {
  const byCase = (id: string) => {
    const item = catalogue.cases.find(c => c.caseId === id);
    assert.ok(item, `missing ${id}`);
    return item;
  };
  // 生存胜利现在是受支持玩法（第二个玩法族），不再是 unsupported
  assert.equal(byCase('RM-CASE-17').expect.action, 'proceed');
  assert.equal(byCase('RM-CASE-17').expect.recipeId, 'RCP-SURVIVE');
  assert.equal(byCase('RM-CASE-51').expect.recipeId, 'RCP-RISK');
  assert.deepEqual(byCase('RM-CASE-51').expect.modifiers?.map(m => m.modifierId), ['MOD-RELAXED-GUARDS']);
  assert.equal(byCase('RM-CASE-52').expect.recipeId, 'RCP-EXPLORE');
  assert.equal(byCase('RM-CASE-53').expect.recipeId, 'RCP-EXPLORE');
  assert.equal(byCase('RM-CASE-10').expect.recipeId, 'RCP-RISK');
  assert.deepEqual(byCase('RM-CASE-49').expect.modifiers?.map(m => m.modifierId), ['MOD-GUARD-TUNING', 'MOD-RELAXED-GUARDS']);
  assert.deepEqual(byCase('RM-CASE-42').expect.mustNotClaim, ['patrol']);
});

test('T1-10 P03 与冻结 fixture 的 K-G01 分歧：裁决侧必须显式、数据与裁决一致', () => {
  const discrepancy = catalogue.knownDiscrepancies.find(item => item.id === 'D-KG01-01');
  assert.ok(discrepancy, 'D-KG01-01 must be recorded');
  const record = discrepancy as unknown as {
    p03: { highValue: number; h1: number[] }; frozenFixture: { file: string; highValue: number; h1: number[] };
  };
  assert.equal(record.p03.highValue, 5);
  assert.equal(record.frozenFixture.highValue, 3);
  assert.equal(record.frozenFixture.file, 'verification/fixtures/scene-a-goal6.json');
  // 裁决侧 + 依据 + 未闭合的人工确认，三者都必须写出
  assert.equal(discrepancy.resolution.side, 'p03');
  assert.ok(discrepancy.resolution.rationale.length > 10);
  assert.equal(discrepancy.resolution.pendingHumanConfirm, true);
  // 数据一致性：裁决为 P03 ⇒ RISK 默认必须用 P03 的 h1，且不等于 fixture 的 h1
  const risk = byId('RCP-RISK');
  const h1 = risk.defaults.entities.find(entity => entity.id === 'h1');
  assert.deepEqual([h1?.x, h1?.y], record.p03.h1);
  assert.notDeepEqual([h1?.x, h1?.y], record.frozenFixture.h1);
  assert.equal((risk.defaults.rules as { rewards: { highValue: number } }).rewards.highValue, record.p03.highValue);
});

test('T1-11 目录内联 defaults 与实际构建出的作品逐点一致', () => {
  for (const recipe of catalogue.recipes) {
    const document = buildDefaultDocument(catalogue, recipe);
    const built = [...document.project.scene.entities].sort((a, b) => (a.id < b.id ? -1 : 1));
    const inline = [...recipe.defaults.entities].sort((a, b) => (a.id < b.id ? -1 : 1));
    assert.deepEqual(inline, built, `${recipe.recipeId} defaults.entities 与构建结果不一致`);
    assert.deepEqual({ ...recipe.defaults.world }, { worldId: 'rect_960_540', width: 960, height: 540 });
    assert.equal(recipe.defaults.runtimeVersion, document.runtimeVersion);
    assert.deepEqual({ ...recipe.defaults.presentation }, { ...catalogue.defaultPresentation });
  }
});

test('T1-12 JSON Schema 是真正的第一道闸（篡改必须被拒）', () => {
  const schemaPath = 'config/recipe-catalogue.schema.json';
  const raw = JSON.parse(readFileSync('config/recipe-catalogue.json', 'utf8')) as Record<string, unknown>;
  const dir = mkdtempSync(join(tmpdir(), 'm0-catalogue-'));
  const tampered = join(dir, 'tampered.json');
  (raw.radii as Record<string, number>).player = 11;
  writeFileSync(tampered, JSON.stringify(raw));
  assert.throws(() => loadCatalogue(tampered, schemaPath), /JSON Schema 校验失败/);
  // 第二类篡改：只有 Schema 能拦（缺 required 字段 -> 语义 asserts 不检查 stableOrder 的存在性）
  const tampered2 = join(dir, 'tampered2.json');
  const raw2 = JSON.parse(readFileSync('config/recipe-catalogue.json', 'utf8')) as { recipes: Record<string, unknown>[] };
  delete raw2.recipes[0]!.stableOrder;
  writeFileSync(tampered2, JSON.stringify(raw2));
  assert.throws(() => loadCatalogue(tampered2, schemaPath), /JSON Schema 校验失败/);
  // validator 缓存必须按 schemaPath 分键，否则第二个 schema 会被静默忽略
  assert.throws(() => catalogueValidator(join(dir, 'missing-schema.json')), /ENOENT|no such file/);
});
