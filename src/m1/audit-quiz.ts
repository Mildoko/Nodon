/**
 * 审核挑战（A1）：把"AI 会瞎说"变成一关可以玩的题。
 *
 * 出题原则：
 *   - **题目来自真实的一次生成**，不是编的题库。程序刚刚丢掉了什么，就考什么。
 *   - 只有一个"AI 编的"，其余三个是孩子真的说过/系统真的做出来的。
 *   - 答错也要讲清楚"为什么它是编的"——理由来自 `droppedDetails.reason`，不是文案。
 *   - 没有编造时**不出题**（`null`）。宁可今天不出，也不能为了凑题去编一个没发生过的事。
 *
 * 这条设计约束很重要：一个"AI 素养"练习如果自己的题目是编的，就自相矛盾了。
 */
import type { Brief } from '../m0/brief.js';
import type { Catalogue, Recipe } from '../m0/catalogue.js';
import type { DropDetail, ModelBrief } from './brief-protocol.js';

export interface AuditOption {
  readonly id: string;
  /** 孩子看到的那句话（字段名 + 值） */
  readonly text: string;
  readonly field: string;
  readonly fabricated: boolean;
  /** 选它之后给出的解释（给正确答案：为什么它是编的；给别的：为什么它是真的） */
  readonly explain: string;
}
export interface AuditQuiz {
  readonly question: string;
  readonly options: readonly AuditOption[];
  readonly answerId: string;
  /** 答对/答错都适用的一句话，说明这一类错误叫什么 */
  readonly concept: string;
}

const FIELD_LABEL: Readonly<Record<string, string>> = {
  goal: '目标分', normalValue: '普通奖励分值', highValue: '特别奖励分值',
  speed: '速度', detectRadius: '发现范围', timerEnabled: '计时开关', timerLimit: '时限',
  seconds: '坚持秒数', waves: '波次', counts: '数量', unsupported: '不支持的能力',
  'counts.guard': '守卫数量', 'counts.normal': '普通奖励数量', 'counts.high': '特别奖励数量',
  boxes: '箱子数', keys: '钥匙数', brickRows: '砖行数', difficulty: '难度', goalMode: '目标模式',
  softTags: '偏好', presentation: '画风', mode: '玩法',
};
const label = (field: string): string => FIELD_LABEL[field] ?? field;
const show = (value: unknown): string => {
  if (typeof value === 'boolean') return value ? '开' : '关';
  if (typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.join('、');
  if (typeof value === 'object') {
    // counts 这类嵌套对象：挑出非零的项，别显示 [object Object]
    const entries = Object.entries(value as Record<string, unknown>).filter(([, item]) => item !== 0 && item !== false);
    return entries.length === 0 ? '都是 0' : entries.map(([key, item]) => `${key} ${String(item)}`).join('、');
  }
  if (value === undefined || value === null) return '（空）';
  return String(value);
};

/** 真正的"编造"：理由是无据 / 不适用 / 越界，且不是 0/false 这种占位 */
function isFabrication(item: DropDetail): boolean {
  if (item.reason !== 'no_evidence' && item.reason !== 'not_applicable' && item.reason !== 'out_of_range') return false;
  // no_evidence 本身就是"没有依据的主张"，不看值（unsupported 这类字段没有数值）
  if (item.reason === 'no_evidence') return true;
  // 其余两种要排除 0/false 占位：小模型会把每个数值字段都填 0
  if (item.value === 0 || item.value === false || item.value === undefined) return false;
  // counts 这类嵌套对象：全是 0 等于"什么也没说"，不算编造
  if (typeof item.value === 'object' && item.value !== null) {
    return Object.values(item.value as Record<string, unknown>).some(entry => entry !== 0 && entry !== false);
  }
  return true;
}

const REASON_TEXT: Readonly<Record<string, string>> = {
  no_evidence: '你的原话里没有这个要求，是模型自己加上的',
  not_applicable: '这个玩法根本没有这个字段，是模型硬填的',
  out_of_range: '数值超出了这个字段的合法范围',
};

export function buildAuditQuiz(input: {
  readonly brief: Brief;
  readonly model: ModelBrief | null;
  readonly dropped: readonly DropDetail[];
  readonly catalogue: Catalogue;
  readonly recipeId?: string;
}): AuditQuiz | null {
  const { brief, model, dropped, catalogue, recipeId } = input;
  // 优先考"模型声称不支持某能力"这种最典型的幻觉；数值/对象类放后面
  const priority = (item: DropDetail): number =>
    item.reason === 'no_evidence' ? 0 : typeof item.value === 'object' ? 2 : 1;
  const fabricated = dropped.filter(isFabrication)
    .slice()
    .sort((left, right) => priority(left) - priority(right) || (left.field < right.field ? -1 : left.field > right.field ? 1 : 0));
  if (fabricated.length === 0) return null;
  const target = fabricated[0]!;

  const recipe = catalogue.recipes.find((item: Recipe) => item.recipeId === recipeId);
  // 三个"真的"：优先用孩子自己说过/被程序采纳的字段，其次用这份配方真实的默认值
  const honest: AuditOption[] = [];
  const pushHonest = (field: string, value: unknown, explain: string): void => {
    if (honest.length >= 3) return;
    if (field === target.field) return;
    if (honest.some(item => item.field === field)) return;
    honest.push({ id: `h-${field}`, text: `${label(field)}：${show(value)}`, field, fabricated: false, explain });
  };

  if (brief.goal !== undefined) pushHonest('goal', brief.goal, '你明确说了目标分，程序照着做了');
  if (brief.timerLimit !== undefined) pushHonest('timerLimit', brief.timerLimit, '你明确说了时限，程序照着做了');
  if (brief.surviveSeconds !== undefined) pushHonest('seconds', brief.surviveSeconds, '你明确说了要坚持多久');
  if (brief.boxes !== undefined) pushHonest('boxes', brief.boxes, '你明确说了箱子数');
  if (brief.keys !== undefined) pushHonest('keys', brief.keys, '你明确说了钥匙数');
  if (brief.brickRows !== undefined) pushHonest('brickRows', brief.brickRows, '你明确说了砖行数');
  if (brief.difficulty !== undefined) pushHonest('difficulty', brief.difficulty, '你说了难度，程序据此选关');
  if (brief.counts.guard !== undefined) pushHonest('counts.guard', brief.counts.guard, '你说了守卫数量');
  // 通用事实：玩法与画风一定存在，保证题目至少 4 个选项
  if (recipe !== undefined) pushHonest('mode', recipe.name, `「${recipe.name}」是程序根据你的话选出来的`);
  const artStyle = brief.presentation?.artStyle ?? brief.artStyle;
  pushHonest('presentation', artStyle === undefined ? '方块像素' : artStyle, '画风是程序按你的话（或默认值）定的');
  if (recipe !== undefined) {
    const counts = recipe.defaults.counts;
    if (counts.guard > 0) pushHonest('counts.guard', counts.guard, `换成「${recipe.name}」，它本来就有 ${counts.guard} 个守卫`);
    const timerRule = (recipe.defaults.rules as { timer?: { enabled?: boolean; limit?: number } }).timer;
    if (timerRule?.enabled === true && timerRule.limit !== undefined) pushHonest('timerLimit', timerRule.limit, `「${recipe.name}」本来就是限时的`);
    if (recipe.defaults.sokoban !== undefined) pushHonest('boxes', recipe.defaults.sokoban.boxes.length, `「${recipe.name}」本来就有这么多箱子`);
    if (recipe.defaults.maze !== undefined) pushHonest('keys', recipe.defaults.maze.keys.length, `「${recipe.name}」本来就有这么多钥匙`);
    if (recipe.defaults.bricks !== undefined) pushHonest('brickRows', new Set(recipe.defaults.bricks.map(brick => brick.y)).size, `「${recipe.name}」本来就是这么多行砖`);
    if (timerRule?.enabled === false) pushHonest('timerEnabled', false, `「${recipe.name}」本来就不限时`);
  }
  if (honest.length < 2) return null;

  const options: AuditOption[] = [
    ...honest,
    {
      id: `f-${target.field}`,
      text: target.value === undefined ? label(target.field) : `${label(target.field)}：${show(target.value)}`,
      field: target.field,
      fabricated: true,
      explain: `对，这条是模型编的 —— ${REASON_TEXT[target.reason] ?? '没有依据'}。程序已经把它丢掉了。`,
    },
  ];
  // 位置要变，但必须**确定**：用选项内容的哈希排序，不用随机数。
  // 否则答案永远在最后一个位置，孩子两次就学会了"选最后一个"。
  const score = (option: AuditOption): number => {
    let hash = 2166136261;
    const seed = option.id + '|' + option.text;
    for (let index = 0; index < seed.length; index += 1) {
      hash ^= seed.charCodeAt(index);
      hash = Math.imul(hash, 16777619) >>> 0;
    }
    return hash;
  };
  options.sort((left, right) => score(left) - score(right) || (left.id < right.id ? -1 : 1));

  void model;
  return {
    question: `这一版里，AI 自己加了一条你没说过的东西。点出来是哪一条：`,
    options,
    answerId: `f-${target.field}`,
    concept: '这叫「幻觉」：模型会自信地补上你没要求的内容。所以它的输出必须被人检查。',
  };
}
