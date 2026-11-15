/**
 * M0 选择器：brief → 配方决策（P03 §3–§5）。
 * 顺序固定：拒收(越界/不支持) → 授权 → 澄清 → 硬过滤 → soft 手算排序 → 平局 → modifier 写集。
 * 不使用模型 confidence、不随机；同输入必同输出。
 */
import type { Presentation } from '../domain/index.js';
import { parseBrief, parseChoice, type Brief } from './brief.js';
import type { Catalogue, Modifier, Recipe, SelectionCase } from './catalogue.js';

export type DecisionAction = 'proceed' | 'unsupported' | 'clarify' | 'invalid' | 'no_authority';
export interface Decision {
  readonly action: DecisionAction;
  readonly recipeId?: string;
  readonly modifiers?: readonly string[];
  readonly reasonCode?: string;
  readonly presentation?: Presentation;
  readonly softScores?: Readonly<Record<string, number>>;
  readonly hardFiltered?: readonly string[];
  readonly unsatisfied?: readonly string[];
  readonly writeSet?: Readonly<Record<string, readonly string[]>>;
}

/** 上界：只用预算与已锁值推算（P03 §6）。 */
export function scoreCeiling(catalogue: Catalogue, brief: Brief): number {
  const forbidden = new Set(brief.forbiddenKinds);
  const highValueMax = brief.highValue ?? 9;
  const normalValueMax = brief.normalValue ?? Math.max(0, Math.min(3, highValueMax - 1));
  const guardCount = brief.counts.guard ?? brief.exactGuard ?? (brief.requiresGuard ? 1 : 0);
  const room = Math.max(0, catalogue.budgets.maxTotal - 1 - guardCount);
  const normalCap = forbidden.has('normal') ? 0 : (brief.counts.normal ?? catalogue.budgets.normal);
  const highCap = forbidden.has('high') ? 0 : (brief.counts.high ?? catalogue.budgets.high);
  const normalCount = Math.min(normalCap, room);
  const highCount = Math.min(highCap, room - normalCount);
  return normalCount * normalValueMax + highCount * highValueMax;
}

function guardBoundsSatisfied(recipe: Recipe, brief: Brief): boolean {
  if (brief.exactGuard !== undefined) {
    return brief.exactGuard >= recipe.signature.guards.min && brief.exactGuard <= recipe.signature.guards.max;
  }
  if (brief.requiresGuard) return recipe.signature.guards.max >= 1;
  return true;
}
function timerSatisfied(recipe: Recipe, brief: Brief): boolean {
  return brief.timerEnabled === undefined || recipe.signature.timer === brief.timerEnabled;
}
/** 被禁止的类别清零后，配方仍必须剩至少一个奖励（否则不可玩）。 */
function rewardSourceSatisfied(recipe: Recipe, brief: Brief): boolean {
  if (recipe.runtimeVersion !== 'collect-chase@1') return true; // 生存/开枪玩法本来就没有奖励
  const normal = brief.forbiddenKinds.includes('normal') ? 0 : (brief.counts.normal ?? recipe.defaults.counts.normal);
  const high = brief.forbiddenKinds.includes('high') ? 0 : (brief.counts.high ?? recipe.defaults.counts.high);
  return normal + high > 0;
}
function requiredKindsSatisfied(recipe: Recipe, brief: Brief): boolean {
  for (const kind of brief.requiredActiveKinds) {
    if (kind === 'guard' && recipe.signature.guards.max < 1) return false;
    if (kind === 'high' && recipe.defaults.counts.high === 0) return false;
    if (kind === 'normal' && recipe.defaults.counts.normal === 0) return false;
  }
  return true;
}

/** soft 归一：主体验与程度分开，同一 tag 只计一次（P03 §4.4）。 */
export function softScores(catalogue: Catalogue, brief: Brief, recipes: readonly Recipe[]): Record<string, number> {
  const tags = new Set<string>(brief.softTags);
  if (brief.primaryExperience !== undefined && !tags.has(brief.primaryExperience)) tags.add(brief.primaryExperience);
  // gentle_pressure 不是 soft tag：它不额外给 EXPLORE 一份 relaxed 分
  const scores: Record<string, number> = {};
  for (const recipe of [...recipes].sort((left, right) => (left.recipeId < right.recipeId ? -1 : 1))) {
    let total = 0;
    for (const tag of tags) total += catalogue.softWeights[tag]?.[recipe.recipeId] ?? 0;
    scores[recipe.recipeId] = total;
  }
  return scores;
}

function guardSpeed(recipe: Recipe): number {
  const guards = (recipe.defaults.rules as { guards?: { speed: number } }).guards;
  return guards?.speed ?? 0;
}
function guardDetect(recipe: Recipe): number {
  const guards = (recipe.defaults.rules as { guards?: { detectRadius: number } }).guards;
  return guards?.detectRadius ?? 0;
}
function requestedGuardMinimum(brief: Brief): number {
  return brief.counts.guard ?? (brief.exactGuard ?? (brief.requiresGuard ? 1 : 0));
}

export function select(catalogue: Catalogue, brief: Brief): Decision {
  if (brief.invalid !== undefined) return { action: 'invalid', reasonCode: brief.invalid };
  if (brief.unsupported !== undefined) return { action: 'unsupported', reasonCode: brief.unsupported };
  if (!brief.authorized) return { action: 'no_authority' };
  if (brief.clarify !== undefined) return { action: 'clarify', reasonCode: brief.clarify };

  // 生存模式与"目标分/奖励分值"互斥（两个玩法族的规则形状不同）
  if (brief.mode === 'survive'
    && (brief.goal !== undefined || brief.normalValue !== undefined || brief.highValue !== undefined
      || (brief.counts.normal ?? 0) > 0 || (brief.counts.high ?? 0) > 0)) {
    return { action: 'clarify', reasonCode: 'contradiction' };
  }
  // 同一类别既被明确要求存在、又被明确禁止 ⇒ 真冲突，一次澄清
  for (const kind of brief.forbiddenKinds) {
    if (brief.requiredActiveKinds.includes(kind)) {
      return { action: 'clarify', reasonCode: 'contradiction' };
    }
  }
  if (brief.goal !== undefined && brief.goal > scoreCeiling(catalogue, brief)) {
    const anyLock = brief.normalValue !== undefined || brief.highValue !== undefined
      || brief.counts.normal !== undefined || brief.counts.high !== undefined;
    return { action: 'clarify', reasonCode: anyLock ? 'locked_unreachable' : 'unreachable' };
  }

  // 玩法族没认出来、也没有任何可执行约束 → 交给作者澄清，绝不默认生成一个游戏
  if (brief.mode === 'unknown' && brief.softTags.length === 0
    && brief.goal === undefined && brief.surviveSeconds === undefined && brief.waves === undefined
    && brief.counts.guard === undefined && brief.counts.normal === undefined && brief.counts.high === undefined
    && brief.timerEnabled === undefined && brief.timerLimit === undefined) {
    return { action: 'clarify', reasonCode: 'low_information' };
  }

  // 玩法族：明确说"生存"就只选 survive 配方；其余情况只在 collect-chase 里选
    const modeMatches = (recipe: Recipe): boolean => {
    if (brief.mode === 'defense') return recipe.runtimeVersion === 'defense@1';
    if (brief.mode === 'parkour') return recipe.runtimeVersion === 'parkour@1';
    if (brief.mode === 'shooter') return recipe.runtimeVersion === 'survive-shooter@1';
    if (brief.mode === 'sokoban') return recipe.runtimeVersion === 'sokoban@1';
    if (brief.mode === 'breakout') return recipe.runtimeVersion === 'breakout@1';
    if (brief.mode === 'maze') return recipe.runtimeVersion === 'maze@1';
    if (brief.mode === 'survive') return recipe.runtimeVersion === 'survive@1';
    return recipe.runtimeVersion === 'collect-chase@1';
  };
  let surviving = catalogue.recipes.filter(recipe => modeMatches(recipe)
    && guardBoundsSatisfied(recipe, brief) && timerSatisfied(recipe, brief) && requiredKindsSatisfied(recipe, brief)
    && rewardSourceSatisfied(recipe, brief));
  // 守卫战难度：说"虫潮/很多/更难"时选更难的那份
  const defenseHarder = brief.mode === 'defense' && /(虫潮|很多|更多|更难|海量|密集)/.test(brief.text);
  if (defenseHarder) {
    const defenseOnly = surviving.filter(recipe => recipe.runtimeVersion === 'defense@1');
    if (defenseOnly.length > 1) {
      const hardest = Math.max(...defenseOnly.map(recipe => recipe.stableOrder));
      surviving = surviving.filter(recipe => recipe.runtimeVersion !== 'defense@1' || recipe.stableOrder === hardest);
    }
  }
  // 跑酷难度：明确说"断桥/悬空/更难"时选更难的那份（stableOrder 最大的跑酷配方）
  const parkourHarder = brief.mode === 'parkour' && /(断桥|悬空|更难|更险|空档)/.test(brief.text);
  if (parkourHarder) {
    const parkourOnly = surviving.filter(recipe => recipe.runtimeVersion === 'parkour@1');
    if (parkourOnly.length > 1) {
      const hardest = Math.max(...parkourOnly.map(recipe => recipe.stableOrder));
      surviving = surviving.filter(recipe => recipe.runtimeVersion !== 'parkour@1' || recipe.stableOrder === hardest);
    }
  }
  // 推箱子难度：说"难/三重/多个/更多"时选更难的那份（stableOrder 最大的推箱子配方）
  const sokobanHarder = brief.mode === 'sokoban' && /(难|三重|多个|更多|三个|挑战)/.test(brief.text);
  if (sokobanHarder) {
    const sokobanOnly = surviving.filter(recipe => recipe.runtimeVersion === 'sokoban@1');
    if (sokobanOnly.length > 1) {
      const hardest = Math.max(...sokobanOnly.map(recipe => recipe.stableOrder));
      surviving = surviving.filter(recipe => recipe.runtimeVersion !== 'sokoban@1' || recipe.stableOrder === hardest);
    }
  }
  // 打砖块/迷宫难度：说"密/难/硬/钥匙/多个"时选更难的那份
  const harderByMode = (mode: string, runtimeVersion: string, pattern: RegExp): void => {
    if (brief.mode !== mode || !pattern.test(brief.text)) return;
    const sameFamily = surviving.filter(recipe => recipe.runtimeVersion === runtimeVersion);
    if (sameFamily.length < 2) return;
    const hardest = Math.max(...sameFamily.map(recipe => recipe.stableOrder));
    surviving = surviving.filter(recipe => recipe.runtimeVersion !== runtimeVersion || recipe.stableOrder === hardest);
  };
  harderByMode('breakout', 'breakout@1', /(密|难|硬|多|满屏|挑战)/);
  harderByMode('maze', 'maze@1', /(钥匙|难|复杂|大|机关|挑战)/);
  const hardFiltered = catalogue.recipes.filter(recipe => !surviving.includes(recipe))
    .map(recipe => recipe.recipeId).sort();
  if (surviving.length === 0) {
    return { action: 'clarify', reasonCode: brief.mode === 'survive' ? 'survive_unsupported' : 'no_base', hardFiltered };
  }

  const scores = softScores(catalogue, brief, surviving);
  // relaxed 可由 MOD-RELAXED-GUARDS 在有守卫配方上落地，故不参与“软分全 0”冲突判定
  // 没有守卫的玩法族（跑酷/守卫战/推箱子）里，"轻松/紧张"这类压力标签根本没有落点，
  // 不该因为它没分就判矛盾——那会把"做一个推箱子游戏，三个箱子，有点难"判成自相矛盾。
  const guardlessFamily = surviving.every(recipe => recipe.signature.guards.max === 0);
  const relaxableByModifier = (brief.softTags.includes('relaxed') || brief.gentlePressure)
    && (guardlessFamily || surviving.some(recipe => recipe.signature.guards.max >= 1));
  const effectiveTags = (brief.softTags as readonly string[]).filter(tag => !(tag === 'relaxed' && relaxableByModifier));
  const hasPreferences = effectiveTags.length > 0 || (brief.primaryExperience !== undefined && brief.primaryExperience !== 'relaxed');
  // 排序仍用全量 soft 分；冲突判定只用“没有 modifier 兜底”的偏好
  const best = Math.max(...surviving.map(recipe => scores[recipe.recipeId] ?? 0));
  const bestEffective = Math.max(0, ...surviving.map(recipe => {
    let total = 0;
    for (const tag of effectiveTags) total += catalogue.softWeights[tag]?.[recipe.recipeId] ?? 0;
    return total;
  }));
  if (hasPreferences && bestEffective === 0) {
    // 硬约束把作者要的体验全过滤掉了：合并一次真实澄清（P03 §3）
    return { action: 'clarify', reasonCode: 'contradiction', softScores: scores, hardFiltered };
  }

  const minimumGuard = requestedGuardMinimum(brief);
  const tieBreak = [...surviving].sort((left, right) => {
    const timerLeft = brief.timerEnabled === undefined && left.signature.timer ? 1 : 0;
    const timerRight = brief.timerEnabled === undefined && right.signature.timer ? 1 : 0;
    if (timerLeft !== timerRight) return timerLeft - timerRight;
    const guardLeft = Math.max(0, left.defaults.counts.guard - minimumGuard);
    const guardRight = Math.max(0, right.defaults.counts.guard - minimumGuard);
    if (guardLeft !== guardRight) return guardLeft - guardRight;
    if (guardSpeed(left) !== guardSpeed(right)) {
      return guardSpeed(left) - guardSpeed(right);
    }
    if (guardDetect(left) !== guardDetect(right)) {
      return guardDetect(left) - guardDetect(right);
    }
    if (left.stableOrder !== right.stableOrder) return left.stableOrder - right.stableOrder;
    return left.recipeId < right.recipeId ? -1 : 1;
  });
  const chosen = (best > 0 ? [...surviving].sort((left, right) => {
    const delta = (scores[right.recipeId] ?? 0) - (scores[left.recipeId] ?? 0);
    if (delta !== 0) return delta;
    const timerLeft = brief.timerEnabled === undefined && left.signature.timer ? 1 : 0;
    const timerRight = brief.timerEnabled === undefined && right.signature.timer ? 1 : 0;
    if (timerLeft !== timerRight) return timerLeft - timerRight;
    const guardLeft = Math.max(0, left.defaults.counts.guard - minimumGuard);
    const guardRight = Math.max(0, right.defaults.counts.guard - minimumGuard);
    if (guardLeft !== guardRight) return guardLeft - guardRight;
    if (guardSpeed(left) !== guardSpeed(right)) {
      return guardSpeed(left) - guardSpeed(right);
    }
    if (guardDetect(left) !== guardDetect(right)) {
      return guardDetect(left) - guardDetect(right);
    }
    if (left.stableOrder !== right.stableOrder) return left.stableOrder - right.stableOrder;
    return left.recipeId < right.recipeId ? -1 : 1;
  }) : tieBreak)[0];

  if (!chosen) return { action: 'clarify', reasonCode: 'no_base', hardFiltered };
  // 指定守卫参数却选了无守卫配方 ⇒ 真冲突（不得 proceed 后再抛错）
  if ((brief.speed !== undefined || brief.detectRadius !== undefined) && chosen.signature.guards.max < 1) {
    return { action: 'clarify', reasonCode: 'contradiction', softScores: scores, hardFiltered };
  }
  // 把 modifier 的“声明写路径”收窄成“本次实际写路径”：RELAXED 只写未被显式占有的字段
  const resolvedWrites: Record<string, readonly string[]> = {
    'MOD-COUNTS': ['counts.guard', 'counts.normal', 'counts.high'],
    'MOD-REWARDS': ['rules.rewards.normalValue', 'rules.rewards.highValue'],
    'MOD-GOAL': ['rules.goal.targetScore'],
    'MOD-TIMER-LIMIT': ['rules.timer.limit'],
    'MOD-GUARD-TUNING': [
      ...(brief.speed === undefined ? [] : ['rules.guards.speed']),
      ...(brief.detectRadius === undefined ? [] : ['rules.guards.detectRadius']),
    ],
    'MOD-LAYOUT': ['scene.entities'],
    'MOD-RELAXED-GUARDS': [
      ...(brief.speed === undefined ? ['rules.guards.speed'] : []),
      ...(brief.detectRadius === undefined ? ['rules.guards.detectRadius'] : []),
    ],
  };
  const writeSet: Record<string, readonly string[]> = {};
  const emittedModifiers = modifiersFor(catalogue, brief, chosen);
  for (const modifierId of emittedModifiers) {
    const declared = catalogue.modifiers.find(modifier => modifier.modifierId === modifierId)?.writes ?? [];
    const known = new Set(['counts.guard', 'counts.normal', 'counts.high', 'rules.rewards.normalValue',
      'rules.rewards.highValue', 'rules.goal.targetScore', 'rules.timer.limit', 'rules.guards.speed',
      'rules.guards.detectRadius', 'scene.entities']);
    for (const path of declared) {
      if (!known.has(path)) throw new Error(`E_MODIFIER_WRITE_PATH ${modifierId} ${path}`);
    }
    const narrowed = (resolvedWrites[modifierId] ?? []).filter(path => declared.includes(path));
    if (narrowed.length > 0) writeSet[modifierId] = narrowed;
  }
  const unsatisfied: string[] = [];
  const relaxedWanted = brief.softTags.includes('relaxed') || brief.gentlePressure;
  if (relaxedWanted) {
    if (chosen.signature.guards.max < 1) unsatisfied.push('relaxed_without_guard');
    else if (brief.speed !== undefined && brief.detectRadius !== undefined) unsatisfied.push('relaxed_overridden_by_explicit_tuning');
  }
  return {
    action: 'proceed',
    recipeId: chosen.recipeId,
    modifiers: modifiersFor(catalogue, brief, chosen),
    ...(brief.presentation === undefined ? {} : { presentation: brief.presentation }),
    softScores: scores,
    hardFiltered,
    ...(unsatisfied.length === 0 ? {} : { unsatisfied }),
    writeSet,
  };
}

/** 只有被 brief 显式写到的字段才产生 modifier（P03 §5）。 */
export function modifiersFor(catalogue: Catalogue, brief: Brief, recipe: Recipe): string[] {
  const emitted: string[] = [];
  const has = (id: string): boolean => catalogue.modifiers.some((modifier: Modifier) => modifier.modifierId === id);
  const numericCounts = brief.counts.guard !== undefined || brief.counts.normal !== undefined || brief.counts.high !== undefined;
  const isSurvive = recipe.runtimeVersion !== 'collect-chase@1';
  const goalNeedsCounts = !isSurvive && brief.goal !== undefined && (() => {
    const { counts, rules } = recipe.defaults;
    const rewards = (rules as { rewards?: { normalValue: number; highValue: number } }).rewards;
    if (rewards === undefined) return false;
    return counts.normal * rewards.normalValue + counts.high * rewards.highValue < brief.goal;
  })();
  if (numericCounts || goalNeedsCounts || brief.forbiddenKinds.length > 0) emitted.push('MOD-COUNTS');
  if (!isSurvive && (brief.normalValue !== undefined || brief.highValue !== undefined)) emitted.push('MOD-REWARDS');
  if (!isSurvive && brief.goal !== undefined) emitted.push('MOD-GOAL');
  if (!isSurvive && brief.timerLimit !== undefined) emitted.push('MOD-TIMER-LIMIT');
  if ((brief.speed !== undefined || brief.detectRadius !== undefined) && recipe.signature.guards.max >= 1) {
    emitted.push('MOD-GUARD-TUNING');
  }
  if (brief.positions.length > 0 || brief.swaps.length > 0) emitted.push('MOD-LAYOUT');
  const relaxedWanted = brief.softTags.includes('relaxed') || brief.gentlePressure;
  if (relaxedWanted && recipe.signature.guards.max >= 1 && (brief.speed === undefined || brief.detectRadius === undefined)) {
    emitted.push('MOD-RELAXED-GUARDS');
  }
  return emitted.filter(has);
}

/** 把 53 条设计预期跑成决策（供测试与自检使用）。 */
export function decideCase(catalogue: Catalogue, item: SelectionCase): Decision {
  const brief = item.input.type === 'text' ? parseBrief(item.input.text) : parseChoice(item.input.choice);
  return select(catalogue, brief);
}
