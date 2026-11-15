/**
 * M0 材料化：brief + 决策 → 完整可玩 Document（P03 §5–§7）。
 *
 * 顺序（不可交换）：
 *   1) 写集冲突检测（路径级，不后写覆盖）
 *   2) base 默认 → 应用 modifier 实际写路径
 *   3) high>normal 合法性补正（即使该类数量为 0）
 *   4) goal 可达性补足（不改作者明确值，不偷降目标）
 *   5) 布局：先放全部作者显式锁点，再按 player→guard→high→normal 补位
 *   6) 交给既有 assertDocument 复算 semanticHash + 校验间距/数量
 */
import {
  assertDocument, validatePlayability,
  type BulletRules, type CollectChaseRules, type DefenseRules, type Document, type Entity, type EntityKind, type ParkourRules, type SurviveRules, type SokobanRules, type BreakoutRules, type MazeRules, type SequenceRules, type TypingRules, type JumpcountRules,
} from '../domain/index.js';
import type { Brief } from './brief.js';
import type { Presentation } from '../domain/types.js';
import type { Catalogue, Recipe } from './catalogue.js';
import { PLACEHOLDER_HASH, slotId } from './defaults.js';
import { scoreCeiling, type Decision } from './select.js';

export class MaterializeError extends Error {
  readonly code: string;
  constructor(code: string, detail = '') {
    super(detail === '' ? code : `${code}: ${detail}`);
    this.name = 'MaterializeError';
    this.code = code;
  }
}

export interface MaterializeOptions {
  readonly projectId?: string;
  readonly revision?: number;
  readonly title?: string;
  readonly instructions?: string;
  readonly authorNote?: string;
  readonly designIntent?: string | null;
}

export interface LayoutRepair {
  readonly entityId: string;
  readonly slotAnchor: readonly [number, number];
  readonly placed: readonly [number, number];
  readonly reason: 'locked' | 'anchor_taken' | 'grid_search' | 'swapped';
}

export interface GoalAdjustment {
  readonly requested: number | null;
  readonly resolved: number;
  readonly totalScore: number;
  readonly changedCounts: boolean;
  readonly changedValues: boolean;
  readonly steps: readonly string[];
}

export interface MatchingRecord {
  readonly recipeId: string;
  readonly modifiers: readonly string[];
  readonly writeSet: Readonly<Record<string, readonly string[]>>;
  readonly forbiddenKinds: readonly string[];
  readonly goal: GoalAdjustment;
  readonly layout: readonly LayoutRepair[];
  readonly semanticHash: string;
}

export interface MaterializeResult { readonly document: Document; readonly record: MatchingRecord }

const ORDER: readonly EntityKind[] = ['player', 'guard', 'high', 'normal'];

/** 两个 modifier 写同一路径 ⇒ 直接拒绝（P03 §5，不采用后写覆盖）。 */
export function assertNoWriteConflict(writeSet: Readonly<Record<string, readonly string[]>>): void {
  const owners = new Map<string, string>();
  for (const [modifierId, paths] of Object.entries(writeSet)) {
    for (const path of paths) {
      const owner = owners.get(path);
      if (owner !== undefined) throw new MaterializeError('E_MODIFIER_WRITE_CONFLICT', `${owner} / ${modifierId} → ${path}`);
      owners.set(path, modifierId);
    }
  }
}

export function radiusOf(catalogue: Catalogue, kind: EntityKind): number { return catalogue.radii[kind]; }
export function requiredDistance(catalogue: Catalogue, a: EntityKind, b: EntityKind): number {
  return catalogue.radii[a] + catalogue.radii[b] + catalogue.spacingExtra;
}

interface Assignment { readonly normalValue: number; readonly highValue: number; readonly normal: number; readonly high: number; readonly steps: readonly string[] }

/**
 * goal 可达性补足：在预算与锁定约束下**完整枚举** (normalValue, highValue, normal, high)，
 * 取「总分最小且够用 → 改值最少 → 改量最少 → 数量小 → 分值小」的唯一解（P03 §6 的偏好顺序）。
 */
export function bestAssignment(
  catalogue: Catalogue, brief: Brief, recipe: Recipe, goal: number,
  fixed?: { readonly counts: { readonly normal: number; readonly high: number } },
): Assignment | null {
  const baseCounts = recipe.defaults.counts;
  const baseRules = (recipe.defaults.rules as { rewards: { normalValue: number; highValue: number } }).rewards;
  const lockedNormalCount = fixed?.counts.normal ?? brief.counts.normal ?? baseCounts.normal;
  const lockedHighCount = fixed?.counts.high ?? brief.counts.high ?? baseCounts.high;
  const lockNormalCount = fixed !== undefined || brief.counts.normal !== undefined || brief.forbiddenKinds.includes('normal');
  const lockHighCount = fixed !== undefined || brief.counts.high !== undefined || brief.forbiddenKinds.includes('high');
  const normalCap = brief.forbiddenKinds.includes('normal') ? 0 : catalogue.budgets.normal;
  const highCap = brief.forbiddenKinds.includes('high') ? 0 : catalogue.budgets.high;
  const guardCount = brief.counts.guard ?? recipe.defaults.counts.guard;
  const room = Math.max(0, catalogue.budgets.maxTotal - 1 - guardCount);
  const valueRange = (lock: number | undefined, from: number, to: number): number[] =>
    lock === undefined ? Array.from({ length: to - from + 1 }, (_, index) => from + index) : [lock];

  let best: { assignment: Assignment; key: readonly number[] } | null = null;
  for (const normalValue of valueRange(brief.normalValue, 1, 3)) {
    for (const highValue of valueRange(brief.highValue, 2, 9)) {
      if (highValue <= normalValue) continue;
      const normalOptions = lockNormalCount ? [lockedNormalCount] : range(lockedNormalCount, Math.min(normalCap, room));
      const highOptions = lockHighCount ? [lockedHighCount] : range(lockedHighCount, Math.min(highCap, room));
      for (const normal of normalOptions) {
        for (const high of highOptions) {
          if (normal < 0 || high < 0 || normal > normalCap || high > highCap) continue;
          if (normal + high > room) continue;
          if (normal + high === 0) continue;
          const total = normal * normalValue + high * highValue;
          if (total < goal) continue;
          const valuesChanged = (normalValue !== baseRules.normalValue ? 1 : 0) + (highValue !== baseRules.highValue ? 1 : 0);
          const countsChanged = Math.abs(normal - baseCounts.normal) + Math.abs(high - baseCounts.high);
          const key = [total, valuesChanged, countsChanged, normal, high, normalValue, highValue];
          if (best === null || less(key, best.key)) {
            best = {
              key,
              assignment: {
                normalValue, highValue, normal, high,
                steps: [
                  ...(normal === baseCounts.normal ? [] : [`count:normal=${normal}`]),
                  ...(high === baseCounts.high ? [] : [`count:high=${high}`]),
                  ...(normalValue === baseRules.normalValue ? [] : [`normalValue=${normalValue}`]),
                  ...(highValue === baseRules.highValue ? [] : [`highValue=${highValue}`]),
                ],
              },
            };
          }
        }
      }
    }
  }
  return best === null ? null : (best as { assignment: Assignment }).assignment;
}
function range(from: number, to: number): number[] {
  if (to < from) return from <= 0 ? [0] : [from];
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}
function less(left: readonly number[], right: readonly number[]): boolean {
  for (let index = 0; index < left.length; index++) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    if (a !== b) return a < b;
  }
  return false;
}

const REQUIRED_PATHS: readonly (readonly [string[], string])[] = [
  [['rules.goal.targetScore'], 'goal'],
  [['rules.rewards.normalValue'], 'normalValue'],
  [['rules.rewards.highValue'], 'highValue'],
  [['rules.timer.limit'], 'timerLimit'],
  [['rules.guards.speed'], 'speed'],
  [['rules.guards.detectRadius'], 'detectRadius'],
  [['counts.guard'], 'counts.guard'],
  [['counts.normal'], 'counts.normal'],
  [['counts.high'], 'counts.high'],
  [['scene.entities'], 'positions'],
];
/** 决策必须覆盖 brief 中的每个显式约束，否则材料化会静默丢弃作者要求。 */
export function assertDecisionCoversBrief(
  brief: Brief, writeSet: Readonly<Record<string, readonly string[]>>, appliedModifiers: readonly string[] = [],
): void {
  const covered = new Set<string>();
  for (const [modifierId, paths] of Object.entries(writeSet)) {
    // 写集里出现的 modifier 必须是决策真的会应用的，否则“覆盖”是假的
    if (!appliedModifiers.includes(modifierId)) {
      throw new MaterializeError('E_DECISION_BRIEF_MISMATCH', `writeSet 含未应用的 ${modifierId}`);
    }
    for (const path of paths) covered.add(path);
  }
  const briefValue = (field: string): unknown => {
    if (field === 'counts.guard') return brief.counts.guard;
    if (field === 'counts.normal') return brief.counts.normal;
    if (field === 'counts.high') return brief.counts.high;
    if (field === 'positions') return brief.positions.length > 0 || brief.swaps.length > 0 ? true : undefined;
    return (brief as unknown as Record<string, unknown>)[field];
  };
  for (const [paths, field] of REQUIRED_PATHS) {
    const value = briefValue(field);
    if (value === undefined || value === null || value === false) continue;
    if (!paths.some(path => covered.has(path))) {
      throw new MaterializeError('E_DECISION_BRIEF_MISMATCH', `${field} 未被 writeSet 覆盖`);
    }
  }
}

/**
 * 布局：先放全部作者显式锁点（锁点永不移动），其余按 player→guard→high→normal
 * 用锚点池补位，锚点非法时在 10 网格上找"距原锚点平方最小、再 y 小 / x 小"的合法点。
 * 两种玩法族共用同一套布局语义。
 */
export function placeScene(
  catalogue: Catalogue, recipe: Recipe, counts: Record<EntityKind, number>, brief: Brief, steps: string[],
): { entities: Entity[]; layout: LayoutRepair[] } {
const layout: LayoutRepair[] = [];
const layoutDef = catalogue.layouts.find(item => item.layoutStrategyId === recipe.defaults.layoutStrategyId);
if (layoutDef === undefined) throw new MaterializeError('E_UNKNOWN_LAYOUT', recipe.defaults.layoutStrategyId);
const locked = new Map<string, { x: number; y: number }>();
for (const position of brief.positions) locked.set(position.id, { x: position.x, y: position.y });

// 引用派生：把 count 抬到作者引用到的逻辑槽（P03 §3）
for (const [kind, minimum] of Object.entries(brief.minCounts ?? {}) as [EntityKind, number][]) {
  if (minimum > counts[kind]) { counts[kind] = minimum; steps.push(`slot_derived:${kind}=${minimum}`); }
}
const wanted: { id: string; kind: EntityKind; slot: number }[] = [];
for (const kind of ORDER) {
  for (let index = 0; index < counts[kind]; index++) {
    wanted.push({ id: slotId(kind, index, catalogue.entityIdPattern), kind, slot: index });
  }
}
const placed: Entity[] = [];
const legal = (kind: EntityKind, x: number, y: number): boolean => placed.every(other => {
  const minimum = requiredDistance(catalogue, kind, other.kind);
  return (x - other.x) ** 2 + (y - other.y) ** 2 >= minimum ** 2;
});
const push = (id: string, kind: EntityKind, x: number, y: number): void => {
  placed.push({ id, kind, x, y });
};

// 4a) 先放全部作者显式锁点（实体必须存在于本配方）
for (const entity of wanted) {
  const lock = locked.get(entity.id);
  if (lock === undefined) continue;
  if (!legal(entity.kind, lock.x, lock.y)) {
    throw new MaterializeError('E_LOCKED_POSITION_CONFLICT', entity.id);
  }
  push(entity.id, entity.kind, lock.x, lock.y);
  layout.push({ entityId: entity.id, slotAnchor: [-1, -1], placed: [lock.x, lock.y], reason: 'locked' });
}
// 4b) 其余按 slot 顺序：默认锚点优先，否则网格最小距离补位
for (const entity of wanted) {
  if (locked.has(entity.id)) continue;
  const anchor = layoutDef.anchors[entity.kind][entity.slot] ?? [catalogue.world.minX, catalogue.world.minY];
  const [anchorX, anchorY] = anchor;
  if (legal(entity.kind, anchorX, anchorY)) {
    push(entity.id, entity.kind, anchorX, anchorY);
    continue;
  }
  let best: { x: number; y: number; distance: number } | null = null;
  for (let y = catalogue.world.minY; y <= catalogue.world.maxY; y += catalogue.world.grid) {
    for (let x = catalogue.world.minX; x <= catalogue.world.maxX; x += catalogue.world.grid) {
      if (!legal(entity.kind, x, y)) continue;
      const distance = (x - anchorX) ** 2 + (y - anchorY) ** 2;
      if (best === null || distance < best.distance || (distance === best.distance && (y < best.y || (y === best.y && x < best.x)))) {
        best = { x, y, distance };
      }
    }
  }
  if (best === null) throw new MaterializeError('E_LAYOUT_EXHAUSTED', entity.id);
  push(entity.id, entity.kind, best.x, best.y);
  layout.push({ entityId: entity.id, slotAnchor: [anchorX, anchorY], placed: [best.x, best.y], reason: 'grid_search' });
}

// 4c-a) 锁键必须全部落地，否则视为静默丢弃
const placedIds = new Set(placed.map(entity => entity.id));
for (const id of locked.keys()) {
  if (!placedIds.has(id)) throw new MaterializeError('E_LOCKED_TARGET_MISSING', id);
}
// 4c) 显式交换（交换两个已放实体的最终位置）
for (const [leftId, rightId] of brief.swaps) {
  const left = placed.find(entity => entity.id === leftId);
  const right = placed.find(entity => entity.id === rightId);
  if (left === undefined || right === undefined) throw new MaterializeError('E_SWAP_TARGET', `${leftId}/${rightId}`);
  // 作者锁点不可被交换移动（P03 §7：显式锁优先）
  if (locked.has(leftId) || locked.has(rightId)) throw new MaterializeError('E_SWAP_LOCKED', `${leftId}/${rightId}`);
  const leftPoint = { x: left.x, y: left.y };
  left.x = right.x; left.y = right.y;
  right.x = leftPoint.x; right.y = leftPoint.y;
  // 交换会改变“哪个半径坐在哪个点”，必须重新校验间距
  for (const entity of placed) {
    for (const other of placed) {
      if (entity.id === other.id) continue;
      const minimum = requiredDistance(catalogue, entity.kind, other.kind);
      if ((entity.x - other.x) ** 2 + (entity.y - other.y) ** 2 < minimum ** 2) {
        throw new MaterializeError('E_SWAP_SPACING', `${entity.id}/${other.id}`);
      }
    }
  }
  layout.push({ entityId: `${leftId}<->${rightId}`, slotAnchor: [leftPoint.x, leftPoint.y], placed: [left.x, left.y], reason: 'swapped' });
}

  return { entities: placed, layout };
}


/** 生存躲避（survive@1）：没有奖励与目标分，只有"活够秒数"。 */
export function materializeSurvive(
  catalogue: Catalogue, brief: Brief, decision: Decision, recipe: Recipe,
  writeSet: Readonly<Record<string, readonly string[]>>, options: MaterializeOptions = {},
): MaterializeResult {
  const baseRules = recipe.defaults.rules as SurviveRules & { bullets?: BulletRules };
  const steps: string[] = [];
  const counts: Record<EntityKind, number> = {
    player: 1,
    guard: brief.counts.guard ?? recipe.defaults.counts.guard,
    normal: 0,
    high: 0,
  };
  if (brief.exactGuard !== undefined) counts.guard = brief.exactGuard;
  counts.guard = Math.max(1, Math.min(catalogue.budgets.guard, counts.guard));
  if (brief.counts.guard !== undefined) steps.push(`count:guard=${counts.guard}`);

  const seconds = brief.surviveSeconds ?? baseRules.survive.seconds;
  if (!Number.isSafeInteger(seconds) || seconds < 10 || seconds > 300 || seconds % 5 !== 0) {
    throw new MaterializeError('E_SURVIVE_SECONDS', String(seconds));
  }
  const rules: (SurviveRules | (SurviveRules & { bullets: BulletRules })) = {
    survive: { seconds },
    guards: {
      speed: brief.speed ?? baseRules.guards.speed,
      detectRadius: brief.detectRadius ?? baseRules.guards.detectRadius,
    },
    ...(recipe.runtimeVersion === 'survive-shooter@1' && baseRules.bullets !== undefined
      ? { bullets: baseRules.bullets } : {}),
  };
  // 只允许与生存相关的写集（其余路径属于另一个玩法族）
  // counts.normal/high 允许出现在写集里，但只接受 0（生存模式没有奖励）
  const allowed = new Set(['counts.guard', 'counts.normal', 'counts.high',
    'rules.guards.speed', 'rules.guards.detectRadius', 'scene.entities']);
  for (const [modifierId, paths] of Object.entries(writeSet)) {
    for (const path of paths) {
      if (!allowed.has(path)) throw new MaterializeError('E_MODIFIER_WRITE_PATH', `${modifierId} → ${path}`);
    }
  }

  const { entities, layout } = placeScene(catalogue, recipe, counts, brief, steps);
  const document = assertDocument({
    formatVersion: catalogue.formatVersion,
    runtimeVersion: recipe.runtimeVersion,
    catalogVersion: catalogue.catalogVersion,
    project: {
      projectId: options.projectId ?? `m0-${recipe.recipeId.toLowerCase()}`,
      revision: options.revision ?? 0,
      title: options.title ?? recipe.name,
      instructions: options.instructions ?? `躲开守卫，坚持 ${seconds} 秒。`,
      authorNote: options.authorNote ?? '',
      designIntent: options.designIntent ?? null,
      sourceProject: null,
      scene: {
        worldId: catalogue.world.worldId, width: catalogue.world.width, height: catalogue.world.height,
        entities: [...entities].sort((left, right) => (left.id < right.id ? -1 : 1)),
      },
      rules,
      presentation: presentationFor(brief, catalogue),
      semanticHash: PLACEHOLDER_HASH,
    },
  });
  const playability = validatePlayability(document);
  if (!playability.playable) throw new MaterializeError('E_NOT_PLAYABLE', JSON.stringify(playability.errors));
  return {
    document,
    record: {
      recipeId: recipe.recipeId,
      modifiers: decision.modifiers ?? [],
      writeSet,
      forbiddenKinds: [],
      goal: { requested: null, resolved: 0, totalScore: 0, changedCounts: false, changedValues: false, steps },
      layout,
      semanticHash: document.project.semanticHash,
    },
  };
}


/** 跑酷（parkour@1）：平台来自配方，玩家站在第一个平台上方。 */
export function materializeParkour(
  catalogue: Catalogue, brief: Brief, decision: Decision, recipe: Recipe,
  writeSet: Readonly<Record<string, readonly string[]>>, options: MaterializeOptions = {},
): MaterializeResult {
  const baseRules = recipe.defaults.rules as ParkourRules;
  const platforms = (recipe.defaults.platforms ?? []).map(platform => ({ ...platform }));
  if (platforms.length === 0) throw new MaterializeError('E_NO_PLATFORM', recipe.recipeId);
  const allowed = new Set(['scene.entities', 'rules.parkour.moveSpeed']);
  for (const [modifierId, paths] of Object.entries(writeSet)) {
    for (const path of paths) {
      if (!allowed.has(path)) throw new MaterializeError('E_MODIFIER_WRITE_PATH', `${modifierId} → ${path}`);
    }
  }
  const rules: ParkourRules = {
    parkour: {
      ...baseRules.parkour,
      ...(brief.speed === undefined ? {} : { moveSpeed: brief.speed }),
    },
  };
  // 玩家站在第一个平台的左端上方，保证不会被平台卡住
  // 起始平台 = 最靠下（y 最大）、最靠左的那块，即地面起点
  const sortedPlatforms = [...platforms].sort((left, right) => (right.y - left.y) || (left.x - right.x));
  const first = sortedPlatforms[0];
  if (first === undefined) throw new MaterializeError('E_NO_PLATFORM', recipe.recipeId);
  const playerStart = { id: 'p', kind: 'player' as const, x: Math.round(first.x + 40), y: Math.round(first.y - 30) };
  const document = assertDocument({
    formatVersion: catalogue.formatVersion,
    runtimeVersion: 'parkour@1',
    catalogVersion: catalogue.catalogVersion,
    project: {
      projectId: options.projectId ?? `m0-${recipe.recipeId.toLowerCase()}`,
      revision: options.revision ?? 0,
      title: options.title ?? recipe.name,
      instructions: options.instructions ?? '跳过平台，跑到终点。',
      authorNote: options.authorNote ?? '',
      designIntent: options.designIntent ?? null,
      sourceProject: null,
      scene: {
        worldId: catalogue.world.worldId, width: catalogue.world.width, height: catalogue.world.height,
        entities: [playerStart],
        platforms: [...platforms].sort((left, right) => (left.id < right.id ? -1 : 1)),
      },
      rules,
      presentation: presentationFor(brief, catalogue),
      semanticHash: PLACEHOLDER_HASH,
    },
  });
  const playability = validatePlayability(document);
  if (!playability.playable) throw new MaterializeError('E_NOT_PLAYABLE', JSON.stringify(playability.errors));
  return {
    document,
    record: {
      recipeId: recipe.recipeId,
      modifiers: decision.modifiers ?? [],
      writeSet,
      forbiddenKinds: [],
      goal: { requested: null, resolved: 0, totalScore: 0, changedCounts: false, changedValues: false, steps: [`platforms=${platforms.length}`] },
      layout: [],
      semanticHash: document.project.semanticHash,
    },
  };
}


/** 数轴跳跃（jumpcount@1）：数字线与题面是作品内容。 */
export function materializeJumpcount(
  catalogue: Catalogue, brief: Brief, decision: Decision, recipe: Recipe,
  writeSet: Readonly<Record<string, readonly string[]>>, options: MaterializeOptions = {},
): MaterializeResult {
  const baseRules = recipe.defaults.rules as JumpcountRules;
  const scene = recipe.defaults.jumpcount;
  if (scene === undefined) throw new MaterializeError('E_NO_LEVEL', recipe.recipeId);
  const allowed = new Set(['scene.entities', 'rules.jumpcount.maxJumps']);
  for (const [modifierId, paths] of Object.entries(writeSet)) {
    for (const path of paths) {
      if (!allowed.has(path)) throw new MaterializeError('E_MODIFIER_WRITE_PATH', `${modifierId} → ${path}`);
    }
  }
  const document = assertDocument({
    formatVersion: catalogue.formatVersion,
    runtimeVersion: 'jumpcount@1',
    catalogVersion: catalogue.catalogVersion,
    project: {
      projectId: options.projectId ?? `m0-${recipe.recipeId.toLowerCase()}`,
      revision: options.revision ?? 0,
      title: options.title ?? recipe.name,
      instructions: options.instructions ?? `${scene.prompt}。左右键跳，站对后按上键确认。`,
      authorNote: options.authorNote ?? '',
      designIntent: options.designIntent ?? null,
      sourceProject: null,
      scene: {
        worldId: catalogue.world.worldId, width: catalogue.world.width, height: catalogue.world.height,
        entities: [{ id: 'p', kind: 'player' as const, x: catalogue.world.width / 2, y: 400 }],
        line: { ...scene.line }, start: scene.start, target: scene.target, prompt: scene.prompt,
      },
      rules: { jumpcount: { ...baseRules.jumpcount } },
      presentation: presentationFor(brief, catalogue),
      semanticHash: PLACEHOLDER_HASH,
    },
  });
  const playability = validatePlayability(document);
  if (!playability.playable) throw new MaterializeError('E_NOT_PLAYABLE', JSON.stringify(playability.errors));
  return {
    document,
    record: {
      recipeId: recipe.recipeId,
      modifiers: decision.modifiers ?? [],
      writeSet,
      forbiddenKinds: [],
      goal: { requested: null, resolved: 0, totalScore: 0, changedCounts: false, changedValues: false, steps: [`step=${scene.line.step}`, `target=${scene.target}`] },
      layout: [],
      semanticHash: document.project.semanticHash,
    },
  };
}

/** 顺序链（sequence@1）：编号目标是作品内容。 */
export function materializeSequence(
  catalogue: Catalogue, brief: Brief, decision: Decision, recipe: Recipe,
  writeSet: Readonly<Record<string, readonly string[]>>, options: MaterializeOptions = {},
): MaterializeResult {
  const baseRules = recipe.defaults.rules as SequenceRules;
  const level = recipe.defaults.sequence;
  if (level === undefined) throw new MaterializeError('E_NO_LEVEL', recipe.recipeId);
  const allowed = new Set(['scene.entities', 'rules.sequence.moveTicks']);
  for (const [modifierId, paths] of Object.entries(writeSet)) {
    for (const path of paths) {
      if (!allowed.has(path)) throw new MaterializeError('E_MODIFIER_WRITE_PATH', `${modifierId} → ${path}`);
    }
  }
  const player = level.entities[0];
  if (player === undefined) throw new MaterializeError('E_NO_PLAYER', recipe.recipeId);
  const document = assertDocument({
    formatVersion: catalogue.formatVersion,
    runtimeVersion: 'sequence@1',
    catalogVersion: catalogue.catalogVersion,
    project: {
      projectId: options.projectId ?? `m0-${recipe.recipeId.toLowerCase()}`,
      revision: options.revision ?? 0,
      title: options.title ?? recipe.name,
      instructions: options.instructions ?? '按 1、2、3… 的顺序踩格子，顺序错了要重来。',
      authorNote: options.authorNote ?? '',
      designIntent: options.designIntent ?? null,
      sourceProject: null,
      scene: {
        worldId: catalogue.world.worldId, width: catalogue.world.width, height: catalogue.world.height,
        entities: [{ id: player.id, kind: 'player' as const, x: player.x, y: player.y }],
        grid: { ...level.grid },
        walls: [...level.walls].sort(),
        items: level.items.map(item => ({ ...item })),
      },
      rules: baseRules.sequence.moveTicks === undefined ? baseRules : { sequence: { ...baseRules.sequence } },
      presentation: presentationFor(brief, catalogue),
      semanticHash: PLACEHOLDER_HASH,
    },
  });
  const playability = validatePlayability(document);
  if (!playability.playable) throw new MaterializeError('E_NOT_PLAYABLE', JSON.stringify(playability.errors));
  return {
    document,
    record: {
      recipeId: recipe.recipeId,
      modifiers: decision.modifiers ?? [],
      writeSet,
      forbiddenKinds: [],
      goal: { requested: null, resolved: level.items.length, totalScore: level.items.length, changedCounts: false, changedValues: false, steps: [`items=${level.items.length}`] },
      layout: [],
      semanticHash: document.project.semanticHash,
    },
  };
}

/** 打字（typing@1）：题组是作品内容；场景里只有一个占位玩家。 */
export function materializeTyping(
  catalogue: Catalogue, brief: Brief, decision: Decision, recipe: Recipe,
  writeSet: Readonly<Record<string, readonly string[]>>, options: MaterializeOptions = {},
): MaterializeResult {
  const baseRules = recipe.defaults.rules as TypingRules;
  const set = recipe.defaults.typing;
  if (set === undefined || set.items.length === 0) throw new MaterializeError('E_NO_ITEM', recipe.recipeId);
  const allowed = new Set(['scene.entities', 'rules.typing.timeLimitTicks']);
  for (const [modifierId, paths] of Object.entries(writeSet)) {
    for (const path of paths) {
      if (!allowed.has(path)) throw new MaterializeError('E_MODIFIER_WRITE_PATH', `${modifierId} → ${path}`);
    }
  }
  // 孩子自己录了题组就用孩子的：display=answer 或 汉字=拼音
  const items = (brief.words === undefined || brief.words.length === 0)
    ? set.items.map(item => ({ ...item }))
    : brief.words.map((word: string, index: number) => {
      const separator = word.indexOf('=');
      const display = separator > 0 ? word.slice(0, separator) : word;
      const answer = separator > 0 ? word.slice(separator + 1) : word;
      // 答案必须是 ASCII：汉字要写成"猫=mao"（打拼音），否则孩子根本打不出来
      if (!/^[A-Za-z0-9 ]+$/.test(answer)) {
        throw new MaterializeError('E_WORD_NOT_ASCII', `「${word}」的答案不是字母/数字/空格；汉字请写成 汉字=拼音`);
      }
      if (answer.length === 0 || display.length === 0) {
        throw new MaterializeError('E_WORD_EMPTY', `「${word}」题面或答案为空`);
      }
      return { id: `u${index + 1}`, display, answer };
    });
  const targetCount = Math.min(baseRules.typing.targetCount, items.length);
  const document = assertDocument({
    formatVersion: catalogue.formatVersion,
    runtimeVersion: 'typing@1',
    catalogVersion: catalogue.catalogVersion,
    project: {
      projectId: options.projectId ?? `m0-${recipe.recipeId.toLowerCase()}`,
      revision: options.revision ?? 0,
      title: options.title ?? recipe.name,
      instructions: options.instructions ?? '照着屏幕上的字打出来（汉字打拼音），打错会重来这一条。',
      authorNote: options.authorNote ?? '',
      designIntent: options.designIntent ?? null,
      sourceProject: null,
      scene: {
        worldId: catalogue.world.worldId, width: catalogue.world.width, height: catalogue.world.height,
        entities: [{ id: 'p', kind: 'player' as const, x: catalogue.world.width / 2, y: catalogue.world.height - 70 }],
        items,
      },
      rules: { typing: { ...baseRules.typing, targetCount } },
      presentation: presentationFor(brief, catalogue),
      semanticHash: PLACEHOLDER_HASH,
    },
  });
  const playability = validatePlayability(document);
  if (!playability.playable) throw new MaterializeError('E_NOT_PLAYABLE', JSON.stringify(playability.errors));
  return {
    document,
    record: {
      recipeId: recipe.recipeId,
      modifiers: decision.modifiers ?? [],
      writeSet,
      forbiddenKinds: [],
      goal: { requested: null, resolved: targetCount, totalScore: targetCount, changedCounts: false, changedValues: false, steps: [`items=${items.length}`, `target=${targetCount}`] },
      layout: [],
      semanticHash: document.project.semanticHash,
    },
  };
}

/** 打砖块（breakout@1）：砖阵是作品内容，玩家实体就是挡板的水平中心。 */
export function materializeBreakout(
  catalogue: Catalogue, brief: Brief, decision: Decision, recipe: Recipe,
  writeSet: Readonly<Record<string, readonly string[]>>, options: MaterializeOptions = {},
): MaterializeResult {
  const baseRules = recipe.defaults.rules as BreakoutRules;
  const bricks = (recipe.defaults.bricks ?? []).map(brick => ({ ...brick }));
  if (bricks.length === 0) throw new MaterializeError('E_NO_BRICK', recipe.recipeId);
  const allowed = new Set(['scene.entities', 'rules.breakout.ballSpeed']);
  for (const [modifierId, paths] of Object.entries(writeSet)) {
    for (const path of paths) {
      if (!allowed.has(path)) throw new MaterializeError('E_MODIFIER_WRITE_PATH', `${modifierId} → ${path}`);
    }
  }
  const rules: BreakoutRules = {
    breakout: {
      ...baseRules.breakout,
      ...(brief.speed === undefined ? {} : { ballSpeed: Math.max(160, Math.min(720, Math.round(brief.speed * 4 / 20) * 20)) }),
    },
  };
  const document = assertDocument({
    formatVersion: catalogue.formatVersion,
    runtimeVersion: 'breakout@1',
    catalogVersion: catalogue.catalogVersion,
    project: {
      projectId: options.projectId ?? `m0-${recipe.recipeId.toLowerCase()}`,
      revision: options.revision ?? 0,
      title: options.title ?? recipe.name,
      instructions: options.instructions ?? '移动挡板接住球，把砖全部打碎。',
      authorNote: options.authorNote ?? '',
      designIntent: options.designIntent ?? null,
      sourceProject: null,
      scene: {
        worldId: catalogue.world.worldId, width: catalogue.world.width, height: catalogue.world.height,
        entities: [{ id: 'p', kind: 'player' as const, x: catalogue.world.width / 2, y: catalogue.world.height - 40 }],
        bricks: [...bricks].sort((left, right) => (left.y - right.y) || (left.x - right.x)),
      },
      rules,
      presentation: presentationFor(brief, catalogue),
      semanticHash: PLACEHOLDER_HASH,
    },
  });
  const playability = validatePlayability(document);
  if (!playability.playable) throw new MaterializeError('E_NOT_PLAYABLE', JSON.stringify(playability.errors));
  return {
    document,
    record: {
      recipeId: recipe.recipeId,
      modifiers: decision.modifiers ?? [],
      writeSet,
      forbiddenKinds: [],
      goal: { requested: null, resolved: bricks.length, totalScore: bricks.length, changedCounts: false, changedValues: false, steps: [`bricks=${bricks.length}`] },
      layout: [],
      semanticHash: document.project.semanticHash,
    },
  };
}

/** 迷宫（maze@1）：路网 + 出口（+ 可选钥匙）。 */
export function materializeMaze(
  catalogue: Catalogue, brief: Brief, decision: Decision, recipe: Recipe,
  writeSet: Readonly<Record<string, readonly string[]>>, options: MaterializeOptions = {},
): MaterializeResult {
  const baseRules = recipe.defaults.rules as MazeRules;
  const level = recipe.defaults.maze;
  if (level === undefined) throw new MaterializeError('E_NO_LEVEL', recipe.recipeId);
  const allowed = new Set(['scene.entities', 'rules.maze.moveTicks']);
  for (const [modifierId, paths] of Object.entries(writeSet)) {
    for (const path of paths) {
      if (!allowed.has(path)) throw new MaterializeError('E_MODIFIER_WRITE_PATH', `${modifierId} → ${path}`);
    }
  }
  const rules: MazeRules = {
    maze: {
      ...baseRules.maze,
      ...(brief.speed === undefined ? {} : { moveTicks: Math.max(4, Math.min(40, Math.round(600 / Math.max(30, brief.speed)))) }),
    },
  };
  const player = level.entities[0];
  if (player === undefined) throw new MaterializeError('E_NO_PLAYER', recipe.recipeId);
  const document = assertDocument({
    formatVersion: catalogue.formatVersion,
    runtimeVersion: 'maze@1',
    catalogVersion: catalogue.catalogVersion,
    project: {
      projectId: options.projectId ?? `m0-${recipe.recipeId.toLowerCase()}`,
      revision: options.revision ?? 0,
      title: options.title ?? recipe.name,
      instructions: options.instructions ?? (baseRules.maze.requireKeys ? '拿到所有钥匙，再走到出口。' : '走到出口。'),
      authorNote: options.authorNote ?? '',
      designIntent: options.designIntent ?? null,
      sourceProject: null,
      scene: {
        worldId: catalogue.world.worldId, width: catalogue.world.width, height: catalogue.world.height,
        entities: [{ id: player.id, kind: 'player' as const, x: player.x, y: player.y }],
        grid: { ...level.grid },
        walls: [...level.walls].sort(),
        exitCell: { ...level.exitCell },
        keys: level.keys.map(key => ({ ...key })),
      },
      rules,
      presentation: presentationFor(brief, catalogue),
      semanticHash: PLACEHOLDER_HASH,
    },
  });
  const playability = validatePlayability(document);
  if (!playability.playable) throw new MaterializeError('E_NOT_PLAYABLE', JSON.stringify(playability.errors));
  return {
    document,
    record: {
      recipeId: recipe.recipeId,
      modifiers: decision.modifiers ?? [],
      writeSet,
      forbiddenKinds: [],
      goal: { requested: null, resolved: level.keys.length, totalScore: level.keys.length, changedCounts: false, changedValues: false, steps: [`walls=${level.walls.length}`, `keys=${level.keys.length}`] },
      layout: [],
      semanticHash: document.project.semanticHash,
    },
  };
}

/** 推箱子（sokoban@1）：关卡（墙/箱子/目标点）是作品内容，玩家站在关卡指定的起始格。 */
export function materializeSokoban(
  catalogue: Catalogue, brief: Brief, decision: Decision, recipe: Recipe,
  writeSet: Readonly<Record<string, readonly string[]>>, options: MaterializeOptions = {},
): MaterializeResult {
  const baseRules = recipe.defaults.rules as SokobanRules;
  const level = recipe.defaults.sokoban;
  if (level === undefined) throw new MaterializeError('E_NO_LEVEL', recipe.recipeId);
  if (level.boxes.length === 0) throw new MaterializeError('E_NO_BOX', recipe.recipeId);
  const allowed = new Set(['scene.entities', 'rules.sokoban.moveTicks']);
  for (const [modifierId, paths] of Object.entries(writeSet)) {
    for (const path of paths) {
      if (!allowed.has(path)) throw new MaterializeError('E_MODIFIER_WRITE_PATH', `${modifierId} → ${path}`);
    }
  }
  const rules: SokobanRules = {
    sokoban: {
      ...baseRules.sokoban,
      ...(brief.speed === undefined ? {} : { moveTicks: Math.max(4, Math.min(40, Math.round(600 / Math.max(30, brief.speed)))) }),
    },
  };
  const player = level.entities[0];
  if (player === undefined) throw new MaterializeError('E_NO_PLAYER', recipe.recipeId);
  const document = assertDocument({
    formatVersion: catalogue.formatVersion,
    runtimeVersion: 'sokoban@1',
    catalogVersion: catalogue.catalogVersion,
    project: {
      projectId: options.projectId ?? `m0-${recipe.recipeId.toLowerCase()}`,
      revision: options.revision ?? 0,
      title: options.title ?? recipe.name,
      instructions: options.instructions ?? '把所有箱子推到目标点上。只能推，不能拉。',
      authorNote: options.authorNote ?? '',
      designIntent: options.designIntent ?? null,
      sourceProject: null,
      scene: {
        worldId: catalogue.world.worldId, width: catalogue.world.width, height: catalogue.world.height,
        entities: [{ id: player.id, kind: 'player' as const, x: player.x, y: player.y }],
        grid: { ...level.grid },
        walls: [...level.walls].sort(),
        boxes: level.boxes.map(box => ({ ...box })),
        goals: level.goals.map(goal => ({ ...goal })),
      },
      rules,
      presentation: presentationFor(brief, catalogue),
      semanticHash: PLACEHOLDER_HASH,
    },
  });
  const playability = validatePlayability(document);
  if (!playability.playable) throw new MaterializeError('E_NOT_PLAYABLE', JSON.stringify(playability.errors));
  return {
    document,
    record: {
      recipeId: recipe.recipeId,
      modifiers: decision.modifiers ?? [],
      writeSet,
      forbiddenKinds: [],
      goal: { requested: null, resolved: level.boxes.length, totalScore: level.boxes.length, changedCounts: false, changedValues: false, steps: [`boxes=${level.boxes.length}`, `goals=${level.goals.length}`] },
      layout: [],
      semanticHash: document.project.semanticHash,
    },
  };
}

/** 守卫战（defense@1）：炮塔是作品内容，英雄站中间。 */
export function materializeDefense(
  catalogue: Catalogue, brief: Brief, decision: Decision, recipe: Recipe,
  writeSet: Readonly<Record<string, readonly string[]>>, options: MaterializeOptions = {},
): MaterializeResult {
  const baseRules = recipe.defaults.rules as DefenseRules;
  const towers = (recipe.defaults.towers ?? []).map(tower => ({ ...tower }));
  if (towers.length === 0) throw new MaterializeError('E_NO_TOWER', recipe.recipeId);
  const allowed = new Set(['scene.entities', 'rules.defend.enemySpeed']);
  for (const [modifierId, paths] of Object.entries(writeSet)) {
    for (const path of paths) {
      if (!allowed.has(path)) throw new MaterializeError('E_MODIFIER_WRITE_PATH', `${modifierId} → ${path}`);
    }
  }
  const rules: DefenseRules = {
    defend: {
      ...baseRules.defend,
      ...(brief.waves === undefined ? {} : { waves: Math.max(1, Math.min(20, Math.round(brief.waves))) }),
      ...(brief.speed === undefined ? {} : { enemySpeed: Math.max(40, Math.min(200, Math.round(brief.speed / 10) * 10)) }),
    },
  };
  const document = assertDocument({
    formatVersion: catalogue.formatVersion,
    runtimeVersion: 'defense@1',
    catalogVersion: catalogue.catalogVersion,
    project: {
      projectId: options.projectId ?? `m0-${recipe.recipeId.toLowerCase()}`,
      revision: options.revision ?? 0,
      title: options.title ?? recipe.name,
      instructions: options.instructions ?? `守住阵地，活过 ${rules.defend.waves} 波敌人。`,
      authorNote: options.authorNote ?? '',
      designIntent: options.designIntent ?? null,
      sourceProject: null,
      scene: {
        worldId: catalogue.world.worldId, width: catalogue.world.width, height: catalogue.world.height,
        entities: [{ id: 'p', kind: 'player' as const, x: 480, y: 270 }],
        towers: [...towers].sort((left, right) => (left.id < right.id ? -1 : 1)),
      },
      rules,
      presentation: presentationFor(brief, catalogue),
      semanticHash: PLACEHOLDER_HASH,
    },
  });
  const playability = validatePlayability(document);
  if (!playability.playable) throw new MaterializeError('E_NOT_PLAYABLE', JSON.stringify(playability.errors));
  return {
    document,
    record: {
      recipeId: recipe.recipeId,
      modifiers: decision.modifiers ?? [],
      writeSet,
      forbiddenKinds: [],
      goal: { requested: null, resolved: 0, totalScore: 0, changedCounts: false, changedValues: false, steps: [`towers=${towers.length}`] },
      layout: [],
      semanticHash: document.project.semanticHash,
    },
  };
}

/**
 * 呈现层：主题来自 brief/catalogue，美术风格来自 brief.artStyle。
 * 风格是"文档的一部分"（不是渲染开关），所以它进 semanticHash，同一份存档风格也一致。
 */
function presentationFor(brief: Brief, catalogue: Catalogue): Presentation {
  const base = brief.presentation ?? catalogue.defaultPresentation;
  return brief.artStyle === undefined ? base : { ...base, artStyle: brief.artStyle };
}

export function materialize(
  catalogue: Catalogue, brief: Brief, decision: Decision, options: MaterializeOptions = {},
): MaterializeResult {
  if (decision.action !== 'proceed' || decision.recipeId === undefined) {
    throw new MaterializeError('E_NOT_PROCEED', String(decision.action));
  }
  const recipe = catalogue.recipes.find(item => item.recipeId === decision.recipeId);
  if (recipe === undefined) throw new MaterializeError('E_UNKNOWN_RECIPE', decision.recipeId);
  const writeSet = decision.writeSet ?? {};
  assertNoWriteConflict(writeSet);
  if (recipe.runtimeVersion === 'defense@1') {
    return materializeDefense(catalogue, brief, decision, recipe, writeSet, options);
  }
  if (recipe.runtimeVersion === 'parkour@1') {
    return materializeParkour(catalogue, brief, decision, recipe, writeSet, options);
  }
  if (recipe.runtimeVersion === 'sokoban@1') {
    return materializeSokoban(catalogue, brief, decision, recipe, writeSet, options);
  }
  if (recipe.runtimeVersion === 'breakout@1') {
    return materializeBreakout(catalogue, brief, decision, recipe, writeSet, options);
  }
  if (recipe.runtimeVersion === 'maze@1') {
    return materializeMaze(catalogue, brief, decision, recipe, writeSet, options);
  }
  if (recipe.runtimeVersion === 'sequence@1') {
    return materializeSequence(catalogue, brief, decision, recipe, writeSet, options);
  }
  if (recipe.runtimeVersion === 'jumpcount@1') {
    return materializeJumpcount(catalogue, brief, decision, recipe, writeSet, options);
  }
  if (recipe.runtimeVersion === 'typing@1') {
    return materializeTyping(catalogue, brief, decision, recipe, writeSet, options);
  }
  if (recipe.runtimeVersion !== 'collect-chase@1') {
    return materializeSurvive(catalogue, brief, decision, recipe, writeSet, options);
  }

  assertDecisionCoversBrief(brief, writeSet, decision.modifiers ?? []);

  // ---- 1) 计数与规则：base 默认 → 写集 ----
  const counts: Record<EntityKind, number> = { ...recipe.defaults.counts };
  const lockedCounts = new Set<EntityKind>();
  const baseRules = recipe.defaults.rules as CollectChaseRules;
  const rules: CollectChaseRules = {
    goal: { targetScore: baseRules.goal.targetScore, ...(baseRules.goal.mode === undefined ? {} : { mode: baseRules.goal.mode }) },
    rewards: { ...baseRules.rewards },
    guards: { ...baseRules.guards },
    timer: { ...baseRules.timer },
  };
  const steps: string[] = [];

  for (const modifierId of decision.modifiers ?? []) {
    const paths = writeSet[modifierId] ?? [];
    for (const path of paths) {
      if (path === 'counts.guard' || path === 'counts.normal' || path === 'counts.high') {
        const kind = path.slice('counts.'.length) as EntityKind;
        const requested = brief.counts[kind as 'guard' | 'normal' | 'high'];
        if (requested !== undefined) { counts[kind] = requested; lockedCounts.add(kind); }
      } else if (path === 'rules.rewards.normalValue') {
        if (brief.normalValue !== undefined) rules.rewards.normalValue = brief.normalValue;
      } else if (path === 'rules.rewards.highValue') {
        if (brief.highValue !== undefined) rules.rewards.highValue = brief.highValue;
      } else if (path === 'rules.goal.targetScore') {
        if (brief.goal !== undefined) rules.goal.targetScore = brief.goal;
      } else if (path === 'rules.timer.limit') {
        if (brief.timerLimit !== undefined) rules.timer.limit = brief.timerLimit;
      } else if (path === 'rules.guards.speed') {
        rules.guards.speed = brief.speed ?? 60;
      } else if (path === 'rules.guards.detectRadius') {
        rules.guards.detectRadius = brief.detectRadius ?? 100;
      }
    }
  }
  // 类别被否定 ⇒ 数量清零（T2 的 forbiddenKinds 在此落地）
  for (const kind of brief.forbiddenKinds) {
    if (kind === 'guard') continue;
    counts[kind] = 0;
    lockedCounts.add(kind);
    steps.push(`forbidden:${kind}=0`);
  }
  counts.player = 1;

  // ---- 2) high > normal 合法性（P03 §6：即使 high 数量为 0 也必须成立）----
  if (rules.rewards.highValue <= rules.rewards.normalValue) {
    const bumped = Math.max(baseRules.rewards.highValue, rules.rewards.normalValue + 1, 2);
    if (bumped > 9) throw new MaterializeError('E_REWARD_ORDER_UNFIXABLE', `${rules.rewards.normalValue}`);
    rules.rewards.highValue = bumped;
    steps.push(`reward_order:highValue=${bumped}`);
  }

  // ---- 3) goal 可达性补足（P03 §6，作者明确值不改）----
  const totalScore = (): number => counts.normal * rules.rewards.normalValue + counts.high * rules.rewards.highValue;
  const requestedGoal = brief.goal ?? null;
  let changedCounts = false;
  let changedValues = false;
  if (requestedGoal === null) {
    rules.goal.targetScore = Math.max(1, Math.min(baseRules.goal.targetScore, totalScore()));
  } else {
    // P03 §6 的固定顺序：先补数量（normal 至 12 → high 至 3），再补分值，最后才做完整枚举兜底
    const room = Math.max(0, catalogue.budgets.maxTotal - 1 - counts.guard);
    const forbidden = new Set(brief.forbiddenKinds);
    if (totalScore() < requestedGoal && brief.counts.normal === undefined && !forbidden.has('normal')) {
      while (totalScore() < requestedGoal && counts.normal < catalogue.budgets.normal && counts.normal + counts.high < room) {
        counts.normal += 1; changedCounts = true; steps.push(`count:normal=${counts.normal}`);
      }
    }
    if (totalScore() < requestedGoal && brief.counts.high === undefined && !forbidden.has('high')) {
      while (totalScore() < requestedGoal && counts.high < catalogue.budgets.high && counts.normal + counts.high < room) {
        counts.high += 1; changedCounts = true; steps.push(`count:high=${counts.high}`);
      }
    }
    const applyAssignment = (assignment: Assignment | null): void => {
      if (assignment === null) return;
      if (assignment.normal !== counts.normal || assignment.high !== counts.high) changedCounts = true;
      if (assignment.normalValue !== rules.rewards.normalValue || assignment.highValue !== rules.rewards.highValue) changedValues = true;
      counts.normal = assignment.normal;
      counts.high = assignment.high;
      rules.rewards.normalValue = assignment.normalValue;
      rules.rewards.highValue = assignment.highValue;
      steps.push(...assignment.steps);
    };
    if (totalScore() < requestedGoal) {
      applyAssignment(bestAssignment(catalogue, brief, recipe, requestedGoal, { counts }));
    }
    if (totalScore() < requestedGoal) {
      applyAssignment(bestAssignment(catalogue, brief, recipe, requestedGoal));
    }
    rules.goal.targetScore = requestedGoal;
    if (totalScore() < requestedGoal) {
      throw new MaterializeError('E_GOAL_UNREACHABLE', `${requestedGoal} > ${totalScore()} (ceiling ${scoreCeiling(catalogue, brief)})`);
    }
  }

  const { entities: placedEntities, layout } = placeScene(catalogue, recipe, counts, brief, steps);

  // ---- 5) 交给既有校验器：复算 semanticHash + 间距/数量/奖励序 ----
  const draft = {
    formatVersion: catalogue.formatVersion,
    runtimeVersion: catalogue.runtimeVersion,
    catalogVersion: catalogue.catalogVersion,
    project: {
      projectId: options.projectId ?? `m0-${recipe.recipeId.toLowerCase()}`,
      revision: options.revision ?? 0,
      title: options.title ?? recipe.name,
      instructions: options.instructions ?? '收集奖励，达到目标分数。',
      authorNote: options.authorNote ?? '',
      designIntent: options.designIntent ?? null,
      sourceProject: null,
      scene: {
        worldId: catalogue.world.worldId, width: catalogue.world.width, height: catalogue.world.height,
        entities: [...placedEntities].sort((left, right) => (left.id < right.id ? -1 : 1)),
      },
      rules,
      presentation: presentationFor(brief, catalogue),
      semanticHash: PLACEHOLDER_HASH,
    },
  };
  // 后置不变量：brief 的显式约束必须真的落地（防御伪造决策）
  if (brief.timerEnabled !== undefined && rules.timer.enabled !== brief.timerEnabled) {
    throw new MaterializeError('E_TIMER_MISMATCH', `${String(rules.timer.enabled)} != ${String(brief.timerEnabled)}`);
  }
  if (brief.exactGuard !== undefined && counts.guard !== brief.exactGuard) {
    throw new MaterializeError('E_GUARD_MISMATCH', `${counts.guard} != ${brief.exactGuard}`);
  }
  for (const kind of brief.forbiddenKinds) {
    if (kind !== 'guard' && counts[kind] > 0) throw new MaterializeError('E_FORBIDDEN_VIOLATION', kind);
  }
  for (const kind of ['normal', 'high', 'guard'] as const) {
    const explicit = brief.counts[kind];
    if (explicit !== undefined && counts[kind] !== explicit) {
      throw new MaterializeError('E_COUNT_MISMATCH', `${kind}: ${counts[kind]} != ${explicit}`);
    }
  }
  const document = assertDocument(draft);
  const playability = validatePlayability(document);
  if (!playability.playable) throw new MaterializeError('E_NOT_PLAYABLE', JSON.stringify(playability.errors));

  return {
    document,
    record: {
      recipeId: recipe.recipeId,
      modifiers: decision.modifiers ?? [],
      writeSet,
      forbiddenKinds: brief.forbiddenKinds,
      goal: {
        requested: requestedGoal,
        resolved: document.runtimeVersion === 'collect-chase@1' ? document.project.rules.goal.targetScore : 0,
        totalScore: playability.totalScore, changedCounts, changedValues, steps,
      },
      layout,
      semanticHash: document.project.semanticHash,
    },
  };
}

/** 便捷：把 53 条用例中的 proceed 决策直接材料化（供 T3 全量扫）。 */
export function materializeFromDecision(
  catalogue: Catalogue, brief: Brief, decision: Decision, options?: MaterializeOptions,
): MaterializeResult | null {
  return decision.action === 'proceed' ? materialize(catalogue, brief, decision, options) : null;
}
