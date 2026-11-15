/**
 * 把"AI 的理解"变成孩子能看、能改的东西。
 *
 * 三条原则（对应 T20 的 D1 / D3 / D5）：
 *   1. **意图可见且可编辑**：`Brief` 的每个约束渲染成一枚标签，孩子点掉/改数字就重新物化。
 *      重物化**不需要再问模型**——`materialize` 已经被 83 条 brief 网格验证过，程序自己就能改。
 *   2. **理由必须来自程序的事实**，不是模型的自述：`Decision` 里已经有
 *      `softScores` / `hardFiltered` / `tieBreak` / `modifiers`，照实说就行（可审计、可断言）。
 *   3. **被丢弃的字段要说得出为什么**：`droppedDetails` 带原因，
 *      直接教孩子"AI 会瞎说，要检查"。
 */
import type { Brief } from '../m0/brief.js';
import type { Catalogue } from '../m0/catalogue.js';
import type { Decision } from '../m0/select.js';
import type { DropDetail } from './brief-protocol.js';

export type ChipKind = 'count' | 'number' | 'toggle' | 'text' | 'list';
export interface IntentChip {
  /** 稳定的编辑键：`counts.guard` / `timerLimit` / `timerEnabled` / `mode` … */
  readonly key: string;
  /** 给孩子看的名字 */
  readonly label: string;
  readonly kind: ChipKind;
  readonly value: number | boolean | string | readonly string[];
  /** 可选值（UI 渲染成下拉框，例如难度） */
  readonly options?: readonly { readonly value: string; readonly label: string }[];
  /** 数值型的合法范围（UI 用它限制输入，服务端仍会再校验一遍） */
  readonly minimum?: number;
  readonly maximum?: number;
  readonly step?: number;
  /** 删掉这枚标签对应的 brief 字段名；不可删的为 null */
  readonly removable: boolean;
}
export interface IntentView {
  readonly chips: readonly IntentChip[];
  /** 程序给出的理由（来自 Decision，不是模型） */
  readonly why: readonly string[];
  /** 模型说过但没采用的字段（带原因） */
  readonly ignored: readonly { readonly field: string; readonly text: string }[];
  /** 被程序按原文补回的字段 */
  readonly restated: readonly string[];
}

const FIELD_LABEL: Readonly<Record<string, string>> = {
  guard: '守卫', normal: '普通奖励', high: '特别奖励',
};
const MODE_LABEL: Readonly<Record<string, string>> = {
  collect: '收集达分', survive: '活够时间', shooter: '躲子弹', parkour: '跳跃过关',
  defense: '守卫战', sokoban: '推箱子', breakout: '打砖块', maze: '走迷宫', unknown: '还没看懂',
};

export interface LevelSnapshot {
  readonly boxes?: number; readonly keys?: number; readonly brickRows?: number;
  /** 当前配方的目标模式（收集类才有） */
  readonly goalMode?: 'atLeast' | 'exactly';
  /** 当前作品的画风（切换用它显示当前值） */
  readonly artStyle?: string | undefined;
}

/** Brief → 可编辑标签。只暴露"孩子真的会想改"的字段，不是把 12 个字段全摊开。 */
export function intentChips(brief: Brief, level: LevelSnapshot = {}): IntentChip[] {
  const goalModeOf = level.goalMode;
  const chips: IntentChip[] = [{
    key: 'mode', label: '玩法', kind: 'text', value: MODE_LABEL[brief.mode] ?? brief.mode, removable: false,
  }];
  for (const [kind, count] of Object.entries(brief.counts)) {
    if (count === undefined) continue;
    chips.push({
      key: `counts.${kind}`, label: FIELD_LABEL[kind] ?? kind, kind: 'count', value: count,
      minimum: 0, maximum: kind === 'guard' ? 2 : kind === 'high' ? 3 : 12, step: 1, removable: true,
    });
  }
  if (brief.timerEnabled !== undefined) {
    chips.push({ key: 'timerEnabled', label: brief.timerEnabled ? '计时' : '不计时', kind: 'toggle', value: brief.timerEnabled, removable: true });
  }
  if (brief.timerLimit !== undefined) {
    chips.push({ key: 'timerLimit', label: '时限', kind: 'number', value: brief.timerLimit, minimum: 15, maximum: 120, step: 5, removable: true });
  }
  if (brief.goal !== undefined) {
    chips.push({ key: 'goal', label: '目标分', kind: 'number', value: brief.goal, minimum: 1, maximum: 99, step: 1, removable: true });
  }
  if (brief.surviveSeconds !== undefined) {
    chips.push({ key: 'surviveSeconds', label: '坚持', kind: 'number', value: brief.surviveSeconds, minimum: 10, maximum: 300, step: 5, removable: true });
  }
  if (brief.waves !== undefined) {
    chips.push({ key: 'waves', label: '波次', kind: 'number', value: brief.waves, minimum: 1, maximum: 20, step: 1, removable: true });
  }
  if (brief.speed !== undefined) {
    chips.push({ key: 'speed', label: brief.mode === 'breakout' ? '球速' : '速度', kind: 'number', value: brief.speed, minimum: 20, maximum: 200, step: 10, removable: true });
  }
  if (brief.detectRadius !== undefined) {
    chips.push({ key: 'detectRadius', label: '发现范围', kind: 'number', value: brief.detectRadius, minimum: 60, maximum: 300, step: 10, removable: true });
  }
  // 关卡参数：值优先取孩子的原话，其次取当前配方（这样"没说"的族也能改）
  const boxes = brief.boxes ?? level.boxes;
  if (brief.mode === 'sokoban' && boxes !== undefined) {
    chips.push({ key: 'boxes', label: '箱子', kind: 'count', value: boxes, minimum: 1, maximum: 6, step: 1, removable: true });
  }
  const keys = brief.keys ?? level.keys;
  if (brief.mode === 'maze' && keys !== undefined) {
    chips.push({ key: 'keys', label: '钥匙', kind: 'count', value: keys, minimum: 0, maximum: 3, step: 1, removable: true });
  }
  const rows = brief.brickRows ?? level.brickRows;
  if (brief.mode === 'breakout' && rows !== undefined) {
    chips.push({ key: 'brickRows', label: '砖行', kind: 'count', value: rows, minimum: 1, maximum: 6, step: 1, removable: true });
  }
  // 美术风格：四选一，改完不需要重新问模型
  const style = brief.artStyle ?? level.artStyle ?? 'blocky-pixel';
  chips.push({
    key: 'artStyle', label: '画风', kind: 'text', value: style, removable: false,
    options: [
      { value: 'blocky-pixel', label: '方块像素' },
      { value: 'doodle', label: '涂鸦' },
      { value: 'line', label: '简笔画' },
      { value: 'ink', label: '钢笔画' },
      { value: 'sketch', label: '速写' },
    ],
  });
  // 题组：孩子自己录的内容（列表型，界面上是一块多行文本框）
  if (brief.mode === 'typing' && brief.words !== undefined && brief.words.length > 0) {
    chips.push({ key: 'words', label: '题组', kind: 'list', value: [...brief.words], removable: true });
  }
  // 目标模式：凑十那种"必须正好"的关，孩子能切回"达到即可"
  const goalMode = brief.goalMode ?? goalModeOf;
  if (brief.mode === 'collect' && goalMode !== undefined) {
    chips.push({
      key: 'goalMode', label: '目标', kind: 'text', value: goalMode, removable: false,
      options: [{ value: 'atLeast', label: '达到即可' }, { value: 'exactly', label: '必须正好' }],
    });
  }
  if (brief.difficulty !== undefined) {
    chips.push({
      key: 'difficulty', label: '难度', kind: 'text', value: brief.difficulty, removable: true,
      options: [
        { value: 'easy', label: '简单' },
        { value: 'normal', label: '普通' },
        { value: 'hard', label: '难' },
      ],
    });
  }
  for (const tag of brief.softTags) {
    chips.push({ key: `softTags.${tag}`, label: softTagLabel(tag), kind: 'text', value: tag, removable: true });
  }
  return chips;
}

function softTagLabel(tag: string): string {
  const labels: Record<string, string> = {
    adventure: '冒险', relaxed: '轻松', dodge: '躲避', high_rewards: '高奖励', rhythm: '节奏', open_route: '开阔',
  };
  return labels[tag] ?? tag;
}

/**
 * 把孩子改过的标签应用回 Brief。
 *
 * 注意：**不做任何数值裁剪来"让它能过"**——超范围的值原样带进去，
 * 让 `select` / `materialize` 按合同给出 clarify 或错误。界面上"能点"不等于"一定成立"。
 */
export type ChipEdit = number | boolean | string | readonly string[] | null;
export function applyChipEdits(brief: Brief, edits: Readonly<Record<string, ChipEdit>>): Brief {
  const next: Record<string, unknown> = { ...brief, counts: { ...brief.counts } };
  const counts = next['counts'] as Record<string, number>;
  const tags = new Set<string>(brief.softTags);
  for (const [key, value] of Object.entries(edits)) {
    if (key.startsWith('counts.')) {
      const kind = key.slice('counts.'.length);
      if (value === null) delete counts[kind];
      else counts[kind] = Number(value);
      continue;
    }
    if (key.startsWith('softTags.')) {
      const tag = key.slice('softTags.'.length);
      if (value === null) tags.delete(tag);
      else tags.add(tag);
      continue;
    }
    if (value === null) { delete next[key]; continue; }
    if (key === 'artStyle') {
      // 只写 brief.artStyle：presentation 的完整形状（themeId/playerSkinId）由 materialize 补齐，
      // 这里擅自拼一个半成品 presentation 会撞上 schema（required: themeId）
      next['artStyle'] = value;
      continue;
    }
    next[key] = value;
  }
  next['softTags'] = [...tags];
  // counts / softTags 永远保留成对象与数组：下游（select/materialize）按"一定有"来读，
  // 删掉字段会让它们读到 undefined（"Cannot read properties of undefined"就是这么来的）
  next['counts'] = counts;
  return next as unknown as Brief;
}

/**
 * 带白名单的编辑应用：只接受"当前 brief 真的给出过"的标签键。
 *
 * 为什么需要：界面只渲染 `intentChips` 给出的键，但请求是可以手写的。
 * 一个不属于这个玩法族的键（例如给推箱子塞 `counts.guard`）如果照单全收，
 * 就会一路走到 materialize 抛 `E_MODIFIER_WRITE_PATH`——那对孩子是一句天书。
 * 这里直接忽略，并把忽略的键返回给调用方说明。
 */
export function applyChipEditsSafe(
  brief: Brief, edits: Readonly<Record<string, ChipEdit>>, level: LevelSnapshot = {},
): { readonly brief: Brief; readonly ignored: readonly string[] } {
  const allowed = new Set(intentChips(brief, level).map(chip => chip.key));
  const accepted: Record<string, ChipEdit> = {};
  const ignored: string[] = [];
  for (const [key, value] of Object.entries(edits)) {
    // 加了难度标签之后 difficulty 一定在 chips 里；未出现说明这族没有可调难度
    if (allowed.has(key)) accepted[key] = value;
    else ignored.push(key);
  }
  return { brief: applyChipEdits(brief, accepted), ignored };
}

/** 程序给出的理由（全部来自 Decision 的真实字段，改一句都能被测试对上） */
export function explainDecision(catalogue: Catalogue, brief: Brief, decision: Decision): string[] {
  const reasons: string[] = [];
  const name = (recipeId: string): string => {
    const recipe = catalogue.recipes.find(item => item.recipeId === recipeId);
    return recipe === undefined ? recipeId : recipe.name;
  };
  if (decision.action !== 'proceed' || decision.recipeId === undefined) {
    if (decision.reasonCode === 'low_information') reasons.push('这句话里没有能落地的约束（目标、时间、数量都没提到），所以先问你一句，而不是随便生成一个。');
    else if (decision.reasonCode === 'contradiction') reasons.push('你要的两个条件互相排斥，任何一个配方都满足不了。');
    else if (decision.reasonCode === 'unreachable' || decision.reasonCode === 'locked_unreachable') reasons.push('按现在的奖励数量，目标分根本拿不到。');
    else if (decision.reasonCode === 'no_base' || decision.reasonCode === 'survive_unsupported') reasons.push('按你的限制筛下来，没有能用的配方。');
    else if (decision.reasonCode === 'unsupported' || decision.action === 'unsupported') reasons.push('这个能力平台还做不到（例如联网、发布社区、物理引擎）。');
    else if (decision.reasonCode === 'model_clarify') reasons.push('AI 觉得这句还不够清楚，想先问你一句，所以没有直接生成。');
    else reasons.push('这一版没生成，原因：' + String(decision.reasonCode ?? decision.action));
    return reasons;
  }
  const chosen = decision.recipeId;
  // 1) 命中哪几个偏好
  const scores = decision.softScores ?? {};
  const positives = (brief.softTags.length > 0 ? brief.softTags : [])
    .filter(tag => (scores[chosen] ?? 0) > 0);
  if (positives.length > 0) reasons.push('你要「' + positives.map(softTagLabel).join('、') + '」，' + name(chosen) + '正好对上。');
  // 2) 被硬条件筛掉的
  // 只解释"同一个玩法族里被筛掉的兄弟"：把 17 个别的玩法族都列出来对孩子没有意义
  const chosenRuntime = catalogue.recipes.find(item => item.recipeId === chosen)?.runtimeVersion;
  const filtered = (decision.hardFiltered ?? []).filter(recipeId => {
    const recipe = catalogue.recipes.find(item => item.recipeId === recipeId);
    return recipe !== undefined && recipe.runtimeVersion === chosenRuntime;
  });
  if (filtered.length > 0) {
    // 只说得出"为什么被排除"的那些；说不出具体原因就整个不提
    // （宁可少一句，也不要给孩子一句编出来的解释）
    const examples = filtered.slice(0, 3).map((recipeId: string) => {
      const recipe = catalogue.recipes.find(item => item.recipeId === recipeId);
      if (recipe === undefined) return null;
      if (brief.counts.guard !== undefined && recipe.signature.guards.min > brief.counts.guard) return name(recipeId) + '（最少 ' + recipe.signature.guards.min + ' 个守卫）';
      if (brief.timerEnabled === false && recipe.signature.timer) return name(recipeId) + '（必须计时）';
      if (brief.timerEnabled === true && !recipe.signature.timer) return name(recipeId) + '（没有计时）';
      return null;
    }).filter((text): text is string => text !== null);
    if (examples.length > 0) reasons.push('同族的这些没选：' + examples.join('；') + '。');
  }
  // 3) 改了哪几个字段
  const modifiers = decision.modifiers ?? [];
  if (modifiers.length > 0) reasons.push('按你的说法改了 ' + modifiers.length + ' 处（' + modifiers.join('、') + '）。');
  // 4) 这份配方到底给了什么（从目录真实读取，不是模型编的）
  const facts = recipeFacts(catalogue, chosen);
  if (facts.length > 0) reasons.push('「' + name(chosen) + '」：' + facts.join('、') + '。');
  // 5) 用的是默认值
  if (positives.length === 0 && filtered.length === 0 && modifiers.length === 0) {
    reasons.push('你没有特别指定，所以用了默认设置。');
  }
  return reasons;
}

/** 从配方的 defaults 里读出"这份游戏到底给了什么"——全部是目录里的真实数值 */
export function recipeFacts(catalogue: Catalogue, recipeId: string): string[] {
  const recipe = catalogue.recipes.find(item => item.recipeId === recipeId);
  if (recipe === undefined) return [];
  const facts: string[] = [];
  const counts = recipe.defaults.counts;
  if (counts.guard > 0) facts.push(counts.guard + ' 个守卫');
  if (counts.normal + counts.high > 0) facts.push((counts.normal + counts.high) + ' 个奖励');
  const sokoban = recipe.defaults.sokoban;
  if (sokoban !== undefined) {
    facts.push(sokoban.boxes.length + ' 个箱子');
    const limit = (recipe.defaults.rules as { sokoban?: { moveLimit?: number } }).sokoban?.moveLimit ?? 0;
    facts.push(limit > 0 ? '最多 ' + limit + ' 步' : '步数不限');
  }
  const bricks = recipe.defaults.bricks;
  if (bricks !== undefined) facts.push(bricks.length + ' 块砖');
  const maze = recipe.defaults.maze;
  if (maze !== undefined) {
    if (maze.keys.length > 0) facts.push(maze.keys.length + ' 把钥匙');
    const limit = (recipe.defaults.rules as { maze?: { moveLimit?: number } }).maze?.moveLimit ?? 0;
    if (limit > 0) facts.push('最多 ' + limit + ' 步');
  }
  const rules = recipe.defaults.rules as {
    survive?: { seconds?: number }; defend?: { waves?: number }; timer?: { enabled?: boolean; limit?: number };
  };
  if (rules.survive?.seconds !== undefined) facts.push('坚持 ' + rules.survive.seconds + ' 秒');
  if (rules.defend?.waves !== undefined) facts.push(rules.defend.waves + ' 波敌人');
  if (rules.timer?.enabled === true && rules.timer.limit !== undefined) facts.push('限时 ' + rules.timer.limit + ' 秒');
  if (rules.timer?.enabled === false) facts.push('不限时');
  return facts;
}

/** 把 droppedDetails 翻成孩子能读的一句话 */
export function describeIgnored(details: readonly DropDetail[]): { field: string; text: string }[] {
  const FIELD_TEXT: Readonly<Record<string, string>> = {
    unsupported: '不支持的能力', clarify: '追问', goal: '目标分', normalValue: '普通奖励分值', highValue: '特别奖励分值',
    speed: '速度', detectRadius: '发现范围', timerEnabled: '计时', timerLimit: '时限', counts: '数量',
    'counts.guard': '守卫数量', 'counts.normal': '普通奖励数量', 'counts.high': '特别奖励数量',
    seconds: '坚持秒数', waves: '波次', softTags: '偏好', presentation: '外观',
  };
  // 模型常把每个字段都填一遍（0/false 占位）。这类不是"它说了什么"，列出来只会淹没真正的信息。
  const substantive = details.filter(item => {
    if (item.reason === 'not_applicable') return item.value !== undefined && item.value !== 0 && item.value !== false;
    if (item.reason === 'out_of_range' || item.reason === 'count_out_of_range') return item.value !== 0 && item.value !== false;
    return true;
  });
  const shown = substantive.slice(0, 3);
  const hidden = substantive.length - shown.length;
  const lines = shown.map(item => {
    const name = FIELD_TEXT[item.field] ?? item.field;
    const reason = item.reason === 'not_applicable' ? '这个玩法用不上'
      : item.reason === 'out_of_range' ? '超出范围'
        : item.reason === 'count_out_of_range' ? '数量超出上限'
          : item.reason === 'no_evidence' ? '你并没有这样要求'
            : item.reason === 'conflict' ? '和另一条冲突'
              : '不是有效取值';
    const detail = item.detail === undefined ? '' : '：' + item.detail;
    return { field: item.field, text: 'AI 说过「' + name + '」，但 ' + reason + detail + '，已忽略' };
  });
  if (hidden > 0) lines.push({ field: '', text: '还有 ' + hidden + ' 条类似的多余字段，已忽略' });
  return lines;
}

/** 当前配方给了哪个关卡（箱子数/钥匙数/砖行数），用来补齐"孩子没说"的标签值 */
export function levelSnapshotOf(catalogue: Catalogue, recipeId: string | undefined): LevelSnapshot {
  const recipe = catalogue.recipes.find(item => item.recipeId === recipeId);
  if (recipe === undefined) return {};
  const boxes = recipe.defaults.sokoban?.boxes.length;
  const keys = recipe.defaults.maze?.keys.length;
  const brickRows = recipe.defaults.bricks === undefined ? undefined : new Set(recipe.defaults.bricks.map(brick => brick.y)).size;
  const goal = (recipe.defaults.rules as { goal?: { mode?: 'atLeast' | 'exactly' } }).goal;
  return {
    ...(goal === undefined ? {} : { goalMode: goal.mode ?? 'atLeast' }),
    ...(boxes === undefined ? {} : { boxes }),
    ...(keys === undefined ? {} : { keys }),
    ...(brickRows === undefined ? {} : { brickRows }),
  };
}

export function artStyleOf(presentation: { readonly artStyle?: string } | undefined): string {
  return presentation?.artStyle ?? 'blocky-pixel';
}

export function buildIntentView(
  catalogue: Catalogue, brief: Brief, decision: Decision,
  modelDropped: readonly DropDetail[], restated: readonly string[],
): IntentView {
  return {
    chips: intentChips(brief, { ...levelSnapshotOf(catalogue, decision.recipeId), artStyle: brief.artStyle }),
    why: explainDecision(catalogue, brief, decision),
    ignored: describeIgnored(modelDropped),
    restated: [...restated],
  };
}
