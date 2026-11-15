/** M0 配方目录：类型 + 载入 + 形状校验。目录真源 = config/recipe-catalogue.json（由 tools/m0/make-catalogue.mjs 生成）。 */
import { readFileSync } from 'node:fs';
import { Ajv } from 'ajv';
import { DomainError } from '../domain/index.js';
import type { AnyRules, EntityKind, Presentation, RuntimeVersion } from '../domain/index.js';

export interface Point { readonly x: number; readonly y: number }
export interface LayoutAnchors {
  readonly player: readonly (readonly [number, number])[];
  readonly guard: readonly (readonly [number, number])[];
  readonly high: readonly (readonly [number, number])[];
  readonly normal: readonly (readonly [number, number])[];
}
export interface Layout { readonly layoutStrategyId: string; readonly name: string; readonly anchors: LayoutAnchors }
export type Counts = Readonly<Record<EntityKind, number>>;
export interface RecipeDefaults {
  readonly world: { readonly worldId: 'rect_960_540'; readonly width: 960; readonly height: 540 };
  readonly runtimeVersion: RuntimeVersion;
  readonly presentation: Presentation;
  readonly counts: Counts;
  /** collect-chase: {goal,rewards,guards,timer}；survive: {survive,guards} */
  readonly rules: AnyRules;
  readonly layoutStrategyId: string;
  readonly entities: readonly { readonly id: string; readonly kind: EntityKind; readonly x: number; readonly y: number }[];
  /** defense 才有的炮塔列表 */
  readonly towers?: readonly { readonly id: string; readonly x: number; readonly y: number }[];
  /** parkour 才有的平台列表 */
  readonly platforms?: readonly { readonly id: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number }[];
  /** breakout 才有的砖块列表 */
  readonly bricks?: readonly { readonly id: string; readonly x: number; readonly y: number; readonly w: number; readonly h: number }[];
  /** maze 才有的关卡（网格 + 墙 + 出口 + 钥匙 + 玩家起点） */
  readonly maze?: {
    readonly grid: { readonly cols: number; readonly rows: number; readonly cell: number };
    readonly walls: readonly string[];
    readonly keys: readonly { readonly id: string; readonly col: number; readonly row: number }[];
    readonly exitCell: { readonly col: number; readonly row: number };
    readonly entities: readonly { readonly id: string; readonly kind: 'player'; readonly x: number; readonly y: number }[];
  };
  /** sequence 才有的关卡 */
  readonly sequence?: {
    readonly grid: { readonly cols: number; readonly rows: number; readonly cell: number };
    readonly walls: readonly string[];
    readonly items: readonly { readonly id: string; readonly col: number; readonly row: number; readonly label: string }[];
    readonly entities: readonly { readonly id: string; readonly kind: 'player'; readonly x: number; readonly y: number }[];
  };
  /** jumpcount 才有的数轴关卡 */
  readonly jumpcount?: {
    readonly line: { readonly max: number; readonly step: number };
    readonly start: number; readonly target: number; readonly prompt: string;
  };
  /** typing 才有的题组 */
  readonly typing?: {
    readonly items: readonly { readonly id: string; readonly display: string; readonly answer: string; readonly hint?: string }[];
  };
  /** sokoban 才有的关卡（网格 + 墙 + 箱子 + 目标点 + 玩家起点） */
  readonly sokoban?: {
    readonly grid: { readonly cols: number; readonly rows: number; readonly cell: number };
    readonly walls: readonly string[];
    readonly boxes: readonly { readonly id: string; readonly col: number; readonly row: number }[];
    readonly goals: readonly { readonly id: string; readonly col: number; readonly row: number }[];
    readonly entities: readonly { readonly id: string; readonly kind: 'player'; readonly x: number; readonly y: number }[];
  };
}
export interface Recipe {
  readonly recipeId: string;
  readonly name: string;
  readonly runtimeVersion: RuntimeVersion;
  readonly stableOrder: number;
  readonly signature: { readonly guards: { readonly min: number; readonly max: number }; readonly timer: boolean };
  readonly defaults: RecipeDefaults;
}
export interface Modifier { readonly modifierId: string; readonly writes: readonly string[]; readonly note: string }
export type CaseAction = 'proceed' | 'unsupported' | 'clarify' | 'invalid' | 'no_authority';
export interface SelectionCase {
  readonly caseId: string;
  readonly input: { readonly type: 'text'; readonly text: string } | { readonly type: 'choice'; readonly choice: Readonly<Record<string, string>> };
  readonly expect: {
    readonly action: CaseAction; readonly recipeId?: string;
    readonly modifiers?: readonly { readonly modifierId: string }[];
    readonly reasonCode?: string; readonly notes?: string; readonly presentation?: Presentation;
    readonly omitted?: readonly string[]; readonly mustNotClaim?: readonly string[];
  };
  readonly spec: boolean;
  readonly actual: null;
  readonly note?: string;
}
export interface Catalogue {
  readonly catalogueVersion: string;
  readonly runtimeVersion: string;
  readonly formatVersion: string;
  readonly catalogVersion: string;
  readonly world: { readonly worldId: 'rect_960_540'; readonly width: 960; readonly height: 540;
    readonly minX: number; readonly maxX: number; readonly minY: number; readonly maxY: number; readonly grid: number };
  readonly radii: Readonly<Record<EntityKind, number>>;
  readonly spacingExtra: number;
  readonly allowedPresentations: readonly Presentation[];
  readonly defaultPresentation: Presentation;
  readonly entityIdPattern: Readonly<Record<EntityKind, string>>;
  readonly budgets: { readonly maxTotal: number; readonly player: number; readonly guard: number;
    readonly normal: number; readonly high: number; readonly goalMax: number; readonly scoreCeiling: number };
  readonly softTags: readonly string[];
  readonly softWeights: Readonly<Record<string, Readonly<Record<string, number>>>>;
  readonly tieBreak: readonly string[];
  readonly layouts: readonly Layout[];
  readonly recipes: readonly Recipe[];
  readonly modifiers: readonly Modifier[];
  readonly cases: readonly SelectionCase[];
  readonly knownDiscrepancies: readonly {
    readonly id: string; readonly note: string;
    readonly resolution: { readonly side: 'p03' | 'frozenFixture'; readonly rationale: string;
      readonly decidedIn: string; readonly pendingHumanConfirm: boolean };
  }[];
}

export const CATALOGUE_PATH = 'config/recipe-catalogue.json';
export const CATALOGUE_SCHEMA_PATH = 'config/recipe-catalogue.schema.json';

/** 第一道：JSON Schema（Ajv，strict）；第二道：语义形状/交叉引用断言。 */
const validators = new Map<string, ReturnType<Ajv['compile']>>();
export function catalogueValidator(schemaPath: string = CATALOGUE_SCHEMA_PATH) {
  const cached = validators.get(schemaPath);
  if (cached !== undefined) return cached;
  const ajv = new Ajv({ allErrors: true, strict: true });
  const compiled = ajv.compile(JSON.parse(readFileSync(schemaPath, 'utf8')) as object);
  validators.set(schemaPath, compiled);
  return compiled;
}
export function loadCatalogue(path: string = CATALOGUE_PATH, schemaPath: string = CATALOGUE_SCHEMA_PATH): Catalogue {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const validate = catalogueValidator(schemaPath);
  if (!validate(parsed)) {
    const detail = validate.errors?.map(error => `${error.instancePath || '/'} ${error.message ?? ''}`).join('; ') ?? 'unknown';
    fail(`JSON Schema 校验失败: ${detail}`);
  }
  assertCatalogueShape(parsed);
  return parsed;
}
function fail(message: string): never {
  throw new DomainError('E_CATALOGUE', [{ code: 'E_CATALOGUE', path: '/', message }]);
}
export function assertCatalogueShape(input: unknown): asserts input is Catalogue {
  if (input === null || typeof input !== 'object') fail('catalogue must be an object');
  const c = input as Catalogue;
  if (c.catalogueVersion !== 'collect-chase-recipes@1-m0') fail(`unexpected catalogueVersion ${String(c.catalogueVersion)}`);
  if (c.recipes.length !== 31) fail(`recipes must be 31（6 收集 + 2 生存 + 2 开枪 + 2 跑酷 + 2 守卫战 + 4 推箱子 + 3 打砖块 + 3 迷宫 + 2 顺序链 + 3 打字 + 2 数轴），got ${c.recipes.length}`);
  const collectIds = c.recipes.filter(recipe => recipe.runtimeVersion === 'collect-chase@1').map(recipe => recipe.recipeId);
  if (collectIds.length !== 6) fail(`collect-chase 配方必须是 6 个（含凑十收集），got ${collectIds.length}`);
  if (c.recipes.filter(recipe => recipe.runtimeVersion === 'survive@1').length !== 2) fail('survive 配方必须是 2 个');
  if (c.recipes.filter(recipe => recipe.runtimeVersion === 'survive-shooter@1').length !== 2) fail('survive-shooter 配方必须是 2 个');
  if (c.recipes.filter(recipe => recipe.runtimeVersion === 'parkour@1').length !== 2) fail('parkour 配方必须是 2 个');
  if (c.recipes.filter(recipe => recipe.runtimeVersion === 'defense@1').length !== 2) fail('defense 配方必须是 2 个');
  if (c.recipes.filter(recipe => recipe.runtimeVersion === 'sokoban@1').length !== 4) fail('sokoban 配方必须是 4 个（含两个学习向关卡）');
  if (c.recipes.filter(recipe => recipe.runtimeVersion === 'breakout@1').length !== 3) fail('breakout 配方必须是 3 个（含质数砖块）');
  if (c.recipes.filter(recipe => recipe.runtimeVersion === 'maze@1').length !== 3) fail('maze 配方必须是 3 个（含单向迷宫）');
  if (c.recipes.filter(recipe => recipe.runtimeVersion === 'sequence@1').length !== 2) fail('sequence 配方必须是 2 个');
  if (c.recipes.filter(recipe => recipe.runtimeVersion === 'typing@1').length !== 3) fail('typing 配方必须是 3 个（字母/拼音/单词）');
  if (c.recipes.filter(recipe => recipe.runtimeVersion === 'jumpcount@1').length !== 2) fail('jumpcount 配方必须是 2 个');
  if (c.recipes.filter(recipe => recipe.runtimeVersion === 'survive-shooter@1').length !== 2) fail('survive-shooter 配方必须是 2 个');
  if (c.modifiers.length !== 7) fail(`modifiers must be 7, got ${c.modifiers.length}`);
  if (c.layouts.length !== 4) fail(`layouts must be 4, got ${c.layouts.length}`);
  if (c.cases.length !== 53) fail(`cases must be 53, got ${c.cases.length}`);
  if (c.softTags.length !== 6) fail(`softTags must be 6, got ${c.softTags.length}`);
  const recipeIds = new Set(c.recipes.map(r => r.recipeId));
  if (recipeIds.size !== c.recipes.length) fail('duplicate recipeId');
  const layoutIds = new Set(c.layouts.map(l => l.layoutStrategyId));
  for (const recipe of c.recipes) {
    if (!layoutIds.has(recipe.defaults.layoutStrategyId)) fail(`${recipe.recipeId} references unknown layout`);
    if (recipe.runtimeVersion !== recipe.defaults.runtimeVersion) fail(`${recipe.recipeId} runtimeVersion 与 defaults 不一致`);
    if (recipe.runtimeVersion === 'defense@1') {
      if (!('defend' in recipe.defaults.rules)) fail(`${recipe.recipeId} defense 规则缺少 defend 字段`);
      if ((recipe.defaults.towers ?? []).length === 0) fail(`${recipe.recipeId} defense 至少需要一座炮塔`);
    } else if (recipe.runtimeVersion === 'parkour@1') {
      if (!('parkour' in recipe.defaults.rules)) fail(`${recipe.recipeId} parkour 规则缺少 parkour 字段`);
      if ((recipe.defaults.platforms ?? []).length === 0) fail(`${recipe.recipeId} parkour 至少需要一个平台`);
      if (recipe.defaults.counts.guard + recipe.defaults.counts.normal + recipe.defaults.counts.high > 0) {
        fail(`${recipe.recipeId} parkour 只允许玩家实体`);
      }
    } else if (recipe.runtimeVersion === 'jumpcount@1') {
      if (!('jumpcount' in recipe.defaults.rules)) fail(`${recipe.recipeId} jumpcount 规则缺少 jumpcount 字段`);
      const scene = recipe.defaults.jumpcount;
      if (scene === undefined) fail(`${recipe.recipeId} 数轴关卡缺失`);
      else if (scene.target === scene.start || (scene.target - scene.start) % scene.line.step !== 0) {
        fail(`${recipe.recipeId} 数轴关卡走不到目标`);
      }
    } else if (recipe.runtimeVersion === 'sequence@1') {
      if (!('sequence' in recipe.defaults.rules)) fail(`${recipe.recipeId} sequence 规则缺少 sequence 字段`);
      if (recipe.defaults.sequence === undefined) fail(`${recipe.recipeId} 顺序链关卡缺失`);
      if (recipe.defaults.counts.guard + recipe.defaults.counts.normal + recipe.defaults.counts.high > 0) {
        fail(`${recipe.recipeId} sequence 只允许玩家实体`);
      }
    } else if (recipe.runtimeVersion === 'typing@1') {
      if (!('typing' in recipe.defaults.rules)) fail(`${recipe.recipeId} typing 规则缺少 typing 字段`);
      const set = recipe.defaults.typing;
      if (set === undefined || set.items.length === 0) fail(`${recipe.recipeId} 打字题组缺失`);
      else if ((recipe.defaults.rules as { typing: { targetCount: number } }).typing.targetCount > set.items.length) {
        fail(`${recipe.recipeId} targetCount 大于题目数`);
      }
      if (recipe.defaults.counts.guard + recipe.defaults.counts.normal + recipe.defaults.counts.high > 0) {
        fail(`${recipe.recipeId} typing 只允许玩家实体`);
      }
    } else if (recipe.runtimeVersion === 'breakout@1') {
      if (!('breakout' in recipe.defaults.rules)) fail(`${recipe.recipeId} breakout 规则缺少 breakout 字段`);
      if ((recipe.defaults.bricks ?? []).length === 0) fail(`${recipe.recipeId} breakout 至少需要一块砖`);
      if (recipe.defaults.counts.guard + recipe.defaults.counts.normal + recipe.defaults.counts.high > 0) {
        fail(`${recipe.recipeId} breakout 只允许玩家实体`);
      }
    } else if (recipe.runtimeVersion === 'maze@1') {
      if (!('maze' in recipe.defaults.rules)) fail(`${recipe.recipeId} maze 规则缺少 maze 字段`);
      if (recipe.defaults.maze === undefined) fail(`${recipe.recipeId} 迷宫关卡缺失`);
      if (recipe.defaults.counts.guard + recipe.defaults.counts.normal + recipe.defaults.counts.high > 0) {
        fail(`${recipe.recipeId} maze 只允许玩家实体`);
      }
    } else if (recipe.runtimeVersion === 'sokoban@1') {
      if (!('sokoban' in recipe.defaults.rules)) fail(`${recipe.recipeId} sokoban 规则缺少 sokoban 字段`);
      const level = recipe.defaults.sokoban;
      if (level === undefined) fail(`${recipe.recipeId} sokoban 关卡缺失`);
      else if (level.boxes.length !== level.goals.length) fail(`${recipe.recipeId} 箱子数与目标点数不等`);
      if (recipe.defaults.counts.guard + recipe.defaults.counts.normal + recipe.defaults.counts.high > 0) {
        fail(`${recipe.recipeId} sokoban 只允许玩家实体`);
      }
    } else if (recipe.runtimeVersion !== 'collect-chase@1') {
      if (!('survive' in recipe.defaults.rules)) fail(`${recipe.recipeId} survive 规则缺少 survive 字段`);
      if (recipe.defaults.counts.normal + recipe.defaults.counts.high > 0) fail(`${recipe.recipeId} survive 不应有奖励`);
    } else if (!('goal' in recipe.defaults.rules)) {
      fail(`${recipe.recipeId} collect-chase 规则缺少 goal`);
    }
    for (const tag of c.softTags) {
      const row = c.softWeights[tag];
      if (!row) fail(`softWeights missing tag ${tag}`);
      for (const id of recipeIds) if (typeof row[id] !== 'number') fail(`softWeights[${tag}][${id}] missing`);
    }
  }
  const modifierIds = new Set(c.modifiers.map(m => m.modifierId));
  const caseIds = new Set<string>();
  for (const item of c.cases) {
    if (caseIds.has(item.caseId)) fail(`duplicate caseId ${item.caseId}`);
    caseIds.add(item.caseId);
    if (item.actual !== null) fail(`${item.caseId} actual must stay null in a design-expectation catalogue`);
    if (item.expect.action === 'proceed') {
      if (!item.expect.recipeId || !recipeIds.has(item.expect.recipeId)) fail(`${item.caseId} unknown recipeId`);
    }
    for (const modifier of item.expect.modifiers ?? []) {
      if (!modifierIds.has(modifier.modifierId)) fail(`${item.caseId} unknown modifier ${modifier.modifierId}`);
    }
  }
}
export function recipeById(catalogue: Catalogue, recipeId: string): Recipe {
  const recipe = catalogue.recipes.find(r => r.recipeId === recipeId);
  if (!recipe) fail(`unknown recipe ${recipeId}`);
  return recipe;
}
export function layoutById(catalogue: Catalogue, layoutId: string): Layout {
  const layout = catalogue.layouts.find(l => l.layoutStrategyId === layoutId);
  if (!layout) fail(`unknown layout ${layoutId}`);
  return layout;
}

/** 主题配色（来自 config/catalog.json，供播放器内联；不改 Document 的 presentation 结构）。 */
export interface ThemePalette {
  readonly themeId: string;
  readonly colors: { readonly background: string; readonly player: string; readonly guard: string; readonly normal: string; readonly high: string };
}
let paletteCache: readonly ThemePalette[] | null = null;
export function loadThemePalettes(path = 'config/catalog.json'): readonly ThemePalette[] {
  if (paletteCache !== null) return paletteCache;
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const themes = (parsed as { themes?: unknown }).themes;
  if (!Array.isArray(themes) || themes.length === 0) throw new DomainError('E_CATALOGUE', [{ code: 'E_CATALOGUE', path: '/themes', message: 'catalog.json 缺少 themes' }]);
  paletteCache = themes.map(theme => {
    const item = theme as { themeId?: string; colors?: Record<string, string> };
    const colors = item.colors ?? {};
    for (const key of ['background', 'player', 'guard', 'normal', 'high']) {
      if (typeof colors[key] !== 'string' || !/^#[0-9A-Fa-f]{6}$/.test(colors[key] as string)) {
        throw new DomainError('E_CATALOGUE', [{ code: 'E_CATALOGUE', path: `/themes/${String(item.themeId)}/colors/${key}`, message: '需要 #RRGGBB' }]);
      }
    }
    return { themeId: String(item.themeId), colors: colors as ThemePalette['colors'] };
  });
  return paletteCache;
}
