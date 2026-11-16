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
/**
 * 关卡参数是否对得上：孩子说"三个箱子"，就只能选真的有 3 个箱子的那一关。
 * 对不上时 select 会给 clarify/level_unsupported —— 绝不"凑一个最像的"。
 */
function levelSatisfied(recipe: Recipe, brief: Brief): boolean {
  if (brief.boxes !== undefined) {
    const level = recipe.defaults.sokoban;
    if (level === undefined) return false;
    if (level.boxes.length !== brief.boxes) return false;
  }
  if (brief.keys !== undefined) {
    const level = recipe.defaults.maze;
    if (level === undefined) return false;
    if (level.keys.length !== brief.keys) return false;
  }
  if (brief.brickRows !== undefined) {
    const bricks = recipe.defaults.bricks;
    if (bricks === undefined) return false;
    const rows = new Set(bricks.map(brick => brick.y)).size;
    if (rows !== brief.brickRows) return false;
  }
  return true;
}

/**
 * 提到"钥匙"就必须选带钥匙的那一关。
 * 否则"迷宫，要拿钥匙才能出去"会被难度规则推到最难的那关（单向迷宫），
 * 孩子要的"先拿钥匙"就丢了——这是关键词与关卡参数之间最容易打架的一处。
 */
function keyPreferenceSatisfied(recipe: Recipe, brief: Brief): boolean {
  const wantsKeys = brief.keys !== undefined || /钥匙/.test(brief.text);
  if (!wantsKeys) return true;
  if (brief.mode !== 'maze') return true;
  const level = recipe.defaults.maze;
  if (level === undefined) return false;
  if (brief.keys !== undefined) return level.keys.length === brief.keys;
  return level.keys.length > 0;
}

/**
 * 目标模式是"点单式"的：exactly 的关只有孩子明确说要"正好"时才会被选中。
 *
 * 为什么必须这样：新配方一旦进入候选池，就会按"守卫更少"的平局规则把历史用例抢走
 * （RM-CASE-22/29 当场变红）。规约是"新增机制只在新说法下生效，不改变已有选择的含义"。
 */
function goalModeSatisfied(recipe: Recipe, brief: Brief): boolean {
  const goal = (recipe.defaults.rules as { goal?: { mode?: 'atLeast' | 'exactly' } }).goal;
  if (goal === undefined) return true;
  const recipeMode = goal.mode ?? 'atLeast';
  if (brief.goalMode !== undefined) return recipeMode === brief.goalMode;
  return recipeMode === 'atLeast';
}

/** 同理：质数砖块只有孩子提到质数/编号时才是候选 */
function brickMatchSatisfied(recipe: Recipe, brief: Brief): boolean {
  const rules = (recipe.defaults.rules as { breakout?: { match?: 'any' | 'prime' } }).breakout;
  if (rules === undefined) return true;
  if ((rules.match ?? 'any') !== 'prime') return true;
  return /(质数|素数|数字砖|编号)/.test(brief.text);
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
  // 无守卫的玩法族里要"2 个守卫"是自相矛盾（推箱子/迷宫/跑酷/守卫战/打砖块都没有守卫实体）。
  // 不拦住的话会一路走到 materialize 抛 E_MODIFIER_WRITE_PATH——那对孩子就是一句天书。
  const GUARDLESS_MODES = new Set(['parkour', 'defense', 'sokoban', 'breakout', 'maze', 'sequence', 'typing', 'jumpcount']);
  if (GUARDLESS_MODES.has(brief.mode) && (brief.counts.guard ?? 0) > 0) {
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
    if (brief.mode === 'sequence') return recipe.runtimeVersion === 'sequence@1';
    if (brief.mode === 'typing') return recipe.runtimeVersion === 'typing@1';
    if (brief.mode === 'jumpcount') return recipe.runtimeVersion === 'jumpcount@1';
    if (brief.mode === 'survive') return recipe.runtimeVersion === 'survive@1';
    return recipe.runtimeVersion === 'collect-chase@1';
  };
  let surviving = catalogue.recipes.filter(recipe => modeMatches(recipe)
    && guardBoundsSatisfied(recipe, brief) && timerSatisfied(recipe, brief) && requiredKindsSatisfied(recipe, brief)
    && rewardSourceSatisfied(recipe, brief) && levelSatisfied(recipe, brief) && keyPreferenceSatisfied(recipe, brief)
    && goalModeSatisfied(recipe, brief) && brickMatchSatisfied(recipe, brief));
  /**
   * 难度筛选：显式字段优先（`brief.difficulty`，界面上是可编辑标签），
   * 其次才是原文关键词——正则只是兜底，不再替孩子做看不见的决定。
   */
  const wantsHarder = brief.difficulty === 'hard' || /(虫潮|更多|海量|密集|更险|空档)/.test(brief.text);
  const wantsEasier = brief.difficulty === 'easy';
  const pickByDifficulty = (runtimeVersion: string, harder: boolean): void => {
    if (!harder && !wantsEasier) return;
    const family = surviving.filter(recipe => recipe.runtimeVersion === runtimeVersion);
    if (family.length < 2) return;
    const target = harder ? Math.max(...family.map(item => item.stableOrder)) : Math.min(...family.map(item => item.stableOrder));
    surviving = surviving.filter(recipe => recipe.runtimeVersion !== runtimeVersion || recipe.stableOrder === target);
  };
  pickByDifficulty('parkour@1', wantsHarder && brief.mode === 'parkour');
  pickByDifficulty('defense@1', wantsHarder && brief.mode === 'defense');
  // 学习向关卡直呼其名：说"质数"就要那关带编号的砖
  if (brief.mode === 'breakout' && /(质数|素数|数字砖|编号)/.test(brief.text)) {
    const prime = surviving.find(recipe => recipe.recipeId === 'RCP-PRIME-BRICKS');
    if (prime !== undefined) surviving = surviving.filter(recipe => recipe.runtimeVersion !== 'breakout@1' || recipe.recipeId === prime.recipeId);
  }
  // 学习向关卡的直呼其名：说"一步三思"要的是那关"推错就救不回来"，不是难度
  if (brief.mode === 'sokoban' && /(一步三思|推错|想清楚|救不回来)/.test(brief.text)) {
    const tight = surviving.find(recipe => recipe.recipeId === 'RCP-SOKOBAN-TIGHT');
    if (tight !== undefined) surviving = surviving.filter(recipe => recipe.runtimeVersion !== 'sokoban@1' || recipe.recipeId === tight.recipeId);
  }
  // 说"对称/镜像"就选对称关：这是学习向的关卡选择，不该被难度规则覆盖
  if (brief.mode === 'sokoban' && /(对称|镜像|翻过来)/.test(brief.text)) {
    const symmetric = surviving.find(recipe => recipe.recipeId === 'RCP-SOKOBAN-SYMMETRY');
    if (symmetric !== undefined) surviving = surviving.filter(recipe => recipe.runtimeVersion !== 'sokoban@1' || recipe.recipeId === symmetric.recipeId);
  }
  pickByDifficulty('sokoban@1', wantsHarder && brief.mode === 'sokoban');
  pickByDifficulty('breakout@1', wantsHarder && brief.mode === 'breakout');
  pickByDifficulty('maze@1', wantsHarder && brief.mode === 'maze');
  // 打字的三组内容（字母/拼音/单词）不是难度差，而是"练什么"：按关键词直选
  if (brief.mode === 'typing') {
    // 顺序要紧：「英文字母」里有"英文"，但练的是字母，不是单词。
    // 给了题组就直接看题组的形状——「用这些词：cat dog」里没有"单词"两个字，
    // 但它显然是单词题（以前这里落到默认的字母题，课程「喂什么数据」于是白讲）。
    const words = brief.words ?? [];
    const pinyinPairs = words.some(word => word.includes('='));
    const singleLetters = words.length > 0 && words.every(word => /^[a-zA-Z]$/.test(word));
    const wanted = pinyinPairs ? 'RCP-TYPING-PINYIN'
      : singleLetters ? 'RCP-TYPING-LETTER'
        : words.length > 0 ? 'RCP-TYPING-WORD'
          : /(拼音|汉字|识字)/.test(brief.text) ? 'RCP-TYPING-PINYIN'
            : /(字母|键盘|敲字)/.test(brief.text) ? 'RCP-TYPING-LETTER'
              : /(单词|英语|英文)/.test(brief.text) ? 'RCP-TYPING-WORD' : undefined;
    if (wanted !== undefined) {
      const recipe = surviving.find(item => item.recipeId === wanted);
      if (recipe !== undefined) surviving = surviving.filter(item => item.runtimeVersion !== 'typing@1' || item.recipeId === wanted);
    }
  }
  // 迷宫：说了"窄通道"就要窄通道那关（也是"点单式"——不说就不改变已有选择）
  if (brief.mode === 'maze' && /(窄通道|窄走廊|通道窄|走廊窄)/.test(brief.text)) {
    const narrow = surviving.find(item => item.recipeId === 'RCP-MAZE-ONEWAY');
    if (narrow !== undefined) surviving = surviving.filter(item => item.runtimeVersion !== 'maze@1' || item.recipeId === 'RCP-MAZE-ONEWAY');
  }
  // 数轴：说了步长就要对得上的那关
  if (brief.mode === 'jumpcount' && brief.step !== undefined) {
    const match = surviving.filter(recipe => (recipe.defaults.jumpcount?.line.step ?? -1) === brief.step);
    if (match.length > 0) surviving = match;
  }
  // 顺序链的"不许错"是难度：撞墙就失败比"清空重来"更狠
  if (brief.mode === 'sequence' && /(不许错|不能错|一次机会)/.test(brief.text)) {
    const strict = surviving.find(item => item.recipeId === 'RCP-SEQUENCE-STRICT');
    if (strict !== undefined) surviving = surviving.filter(item => item.runtimeVersion !== 'sequence@1' || item.recipeId === 'RCP-SEQUENCE-STRICT');
  }
  const hardFiltered = catalogue.recipes.filter(recipe => !surviving.includes(recipe))
    .map(recipe => recipe.recipeId).sort();
  if (surviving.length === 0) {
    // 明确是"关卡参数对不上"时给专门的reason：孩子要知道"没有 4 个箱子的关"
    const withoutLevel: Brief = { ...brief };
    delete (withoutLevel as { boxes?: number }).boxes;
    delete (withoutLevel as { keys?: number }).keys;
    delete (withoutLevel as { brickRows?: number }).brickRows;
    const levelMismatch = (brief.boxes !== undefined || brief.keys !== undefined || brief.brickRows !== undefined)
      && catalogue.recipes.some(recipe => modeMatches(recipe) && levelSatisfied(recipe, withoutLevel));
    if (levelMismatch) return { action: 'clarify', reasonCode: 'level_unsupported', hardFiltered };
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
