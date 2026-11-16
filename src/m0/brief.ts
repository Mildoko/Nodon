/**
 * M0 brief 解析（v2）：文字 / 组合选择 → 统一需求结构（P03 §3）。
 *
 * 设计原则（v2 重写）：
 * 1) **按句分片**：以 ，,。;； 换行 切子句，否定与极性只在同一子句内生效，不跨句吞并。
 * 2) **不确定就澄清，绝不静默反转**：被否定的数量、无法判定的单位、双重否定、句间冲突
 *    一律进 ambiguities 或 clarify，而不是猜一个方向。
 * 3) 不硬编码任何用例 id / 完整例句。M0 只覆盖冻结的 53 条输入 + 明确否定语法；
 *    自由口语的语义解析由 M1 的模型 phase 承担（P03 §8），本解析器届时降级为兜底。
 */
import type { Presentation } from '../domain/index.js';

export type SoftTag = 'adventure' | 'relaxed' | 'dodge' | 'high_rewards' | 'rhythm' | 'open_route';
export interface BriefPosition { readonly id: string; readonly x: number; readonly y: number }

export interface Brief {
  readonly text: string;
  readonly authorized: boolean;
  /** 玩法族：collect=收集追逐，survive=生存躲避 */
  readonly mode: 'collect' | 'survive' | 'shooter' | 'parkour' | 'defense' | 'sokoban' | 'breakout' | 'maze'
    | 'sequence' | 'typing' | 'jumpcount' | 'unknown';
  /** survive 模式的"活够多少秒" */
  readonly surviveSeconds: number | undefined;
  /** 守卫战：作者明确要求的波数 */
  readonly waves: number | undefined;
  readonly goal?: number;
  readonly normalValue?: number;
  readonly highValue?: number;
  readonly speed?: number;
  readonly detectRadius?: number;
  readonly timerEnabled?: boolean;
  readonly timerLimit?: number;
  readonly counts: { readonly guard?: number; readonly normal?: number; readonly high?: number };
  readonly exactGuard?: number;
  readonly requiresGuard: boolean;
  readonly positions: readonly BriefPosition[];
  readonly swaps: readonly (readonly [string, string])[];
  readonly presentation?: Presentation;
  readonly softTags: readonly SoftTag[];
  /**
   * 关卡参数：这三项决定了"同一族里哪一关"。之前只能靠难度正则猜，
   * 孩子说"三个箱子"程序其实没听进去，界面上也改不了。
   */
  readonly boxes?: number;      // 推箱子：几个箱子
  readonly keys?: number;       // 迷宫：几把钥匙
  readonly brickRows?: number;  // 打砖块：几行砖
  /** 收集类的目标模式：atLeast（达到即可）| exactly（正好达到，多拿就爆） */
  readonly goalMode?: 'atLeast' | 'exactly';
  /** 数轴跳跃：每次跳几格（1..9） */
  readonly step?: number;
  /**
   * 打字题组（孩子自己录的）。每项写法：
   *   `cat`        → 题面与答案都是 cat（英文字母/单词）
   *   `猫=mao`     → 题面"猫"，要打 mao（汉字打拼音）
   */
  readonly words?: readonly string[];
  /** 美术风格（说"简笔画/钢笔画/速写/涂鸦"时确定） */
  readonly artStyle?: 'blocky-pixel' | 'doodle' | 'line' | 'ink' | 'sketch';
  /** 难度：来自原文（难/简单…），可直接编辑。
   *  之前难度只藏在"select 里对原文跑正则"，孩子看不到也改不了；显式化之后它是一枚可编辑标签。 */
  readonly difficulty?: 'easy' | 'normal' | 'hard';
  readonly primaryExperience?: 'adventure' | 'relaxed' | 'dodge';
  readonly gentlePressure: boolean;
  readonly lowInformation: boolean;
  readonly degreeOnly: boolean;
  readonly requiredActiveKinds: readonly ('guard' | 'normal' | 'high')[];
  readonly mechanisms: {
    readonly required: readonly string[];
    readonly forbidden: readonly string[];
    readonly optional: readonly string[];
    readonly descriptive: readonly string[];
  };
  readonly forbiddenKinds: readonly ('guard' | 'normal' | 'high')[];
  readonly minCounts: { readonly normal?: number; readonly high?: number; readonly guard?: number };
  readonly ambiguities: readonly string[];
  readonly invalid?: string;
  readonly unsupported?: string;
  readonly clarify?: string;
}

const CN_DIGITS: Readonly<Record<string, number>> = {
  零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
export function toInt(token: string | undefined): number | null {
  if (token === undefined) return null;
  if (/^\d+$/.test(token)) return Number(token);
  if (token === '十') return 10;
  if (/^十[一二三四五六七八九]$/.test(token)) return 10 + (CN_DIGITS[token[1] as string] ?? 0);
  if (/^[一二两三四五六七八九]十$/.test(token)) return (CN_DIGITS[token[0] as string] ?? 0) * 10;
  if (/^[一二两三四五六七八九]十[一二三四五六七八九]$/.test(token)) {
    return (CN_DIGITS[token[0] as string] ?? 0) * 10 + (CN_DIGITS[token[2] as string] ?? 0);
  }
  return CN_DIGITS[token] ?? null;
}
const NUM = String.raw`(\d+|[一二两三四五六七八九十]{1,3})`;
const GREETING = /^(你好|您好|hi|hello|嗨|在吗|谢谢|测试|ok)$/i;
const NEGATION = /(不要|不需要|不想要|不用|别要|别加|别设|别建|别放|别搞|别来|别给|别让|别弄|别做|不想|去掉|没有|没|取消|不得|不是|无(?!敌|论|数|限|比|法))/;
const HARD_SEPARATORS = /[，,。;；、！？!?：:\n]/;
const CJK = /[\u3400-\u9FFF\u3000-\u303F\uFF00-\uFFEF]/;

export interface Clause { readonly text: string; readonly start: number }
export function splitClauses(text: string): Clause[] {
  const clauses: Clause[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index++) {
    const char = text[index] as string;
    if (char === '(' || char === '（') depth++;
    else if (char === ')' || char === '）') depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      const previous = text[index - 1] ?? '';
      const next = text[index + 1] ?? '';
      const whitespaceBoundary = /\s/.test(char) && CJK.test(previous) && CJK.test(next);
      const symbolicBoundary = HARD_SEPARATORS.test(char);
      if (!whitespaceBoundary && !symbolicBoundary) continue;
      const piece = text.slice(start, index).trim();
      if (piece.length > 0) clauses.push({ text: piece, start });
      start = index + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail.length > 0) clauses.push({ text: tail, start });
  return clauses;
}
/** 同句内、关键词前 8 个字符内出现否定词 ⇒ 该关键词被否定。 */
function negatedBefore(clause: string, index: number): boolean {
  return NEGATION.test(clause.slice(Math.max(0, index - 8), index));
}
/** 时长等数值只认「紧邻前置否定」，避免“无守卫30秒”被 8 字窗误伤。 */
function directlyNegatedBefore(clause: string, index: number): boolean {
  return /(不要|不需要|不想要|不用|别|没有|没)\s*$/.test(clause.slice(Math.max(0, index - 6), index));
}
function suffixedByNegation(clause: string, index: number, length: number): boolean {
  return /^[^，。]{0,4}(不要了|不要|不用了|不需要|取消)/.test(clause.slice(index + length, index + length + 8));
}
function categoryNegated(clause: string, index: number, length: number): boolean {
  if (negatedBefore(clause, index)) return true;
  // 后置否定不得跨越转折词（「要特别奖励但不要特别奖励」里前一个“特别”是正向的）
  return /^[^，。但而却]{0,4}(不要|不需要|也不用|别要|取消)/.test(clause.slice(index + length, index + length + 10));
}
function clauseHasCategory(clause: string, pattern: RegExp): boolean {
  const scan = new RegExp(pattern.source.includes('g') ? pattern.source : `${pattern.source}`, 'g');
  let match: RegExpExecArray | null;
  while ((match = scan.exec(clause)) !== null) {
    if (!categoryNegated(clause, match.index, match[0].length)) return true;
  }
  return false;
}
interface Hit { readonly clause: Clause; readonly match: RegExpMatchArray; readonly index: number }
function firstHit(clauses: readonly Clause[], pattern: RegExp, options: { readonly skipNegated?: boolean } = {}): Hit | null {
  for (const clause of clauses) {
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
    const scan = new RegExp(pattern.source, flags);
    let match: RegExpExecArray | null;
    while ((match = scan.exec(clause.text)) !== null) {
      if (options.skipNegated === true && negatedBefore(clause.text, match.index)) continue;
      return { clause, match, index: match.index };
    }
  }
  return null;
}
const num = (hit: Hit | null): number | null => (hit === null ? null : toInt(hit.match[1]));

interface CueState { readonly positive: boolean; readonly negated: boolean }
/** 在一组子句里检测某个提示词的正向/否定出现。 */
function cueState(clauses: readonly Clause[], pattern: RegExp): CueState {
  let positive = false;
  let negated = false;
  for (const clause of clauses) {
    const scan = new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`);
    let match: RegExpExecArray | null;
    while ((match = scan.exec(clause.text)) !== null) {
      if (negatedBefore(clause.text, match.index) || suffixedByNegation(clause.text, match.index, match[0].length)) negated = true;
      else positive = true;
    }
  }
  return { positive, negated };
}

const MECHANISM_RULES: readonly { readonly id: string; readonly pattern: RegExp }[] = [
  { id: 'physics', pattern: /(跳跃|重力|抛物线)/ },
  { id: 'network', pattern: /(联网|多人|对战|pvp)/i },
  { id: 'publish', pattern: /(社区|公开发布|发布到|分享到)/ },
  { id: 'asset_upload', pattern: /(上传|我的画|换成我的|自定义素材)/ },
  { id: 'script', pattern: /(代码|脚本|javascript|函数)/i },
];

export function parseChoice(choice: Readonly<Record<string, string>>): Brief {
  const joined = Object.values(choice).join('，');
  return parseBrief(joined, joined);
}

const CN_NUMBERS: Readonly<Record<string, number>> = {
  零: 0, 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};
function toNumber(raw: string): number | null {
  if (/^[0-9]+$/.test(raw)) return Number(raw);
  const value = CN_NUMBERS[raw];
  return value === undefined ? null : value;
}

/**
 * 从原文里抽出关卡参数（箱子数 / 钥匙数 / 砖行数）。
 *
 * 只在对应玩法族出现时才认：说"三个箱子"但做的是收集游戏，那"三个"不关箱子的事。
 * 这些参数直接决定"同族里选哪一关"（select 的硬过滤），所以必须能被原文和界面同时表达。
 */
/**
 * 从原文读"限时多少秒"。
 *
 * 和箱子数一样，这是**数据**不是意图：句子写得明明白白，不该靠模型抽。
 * 返回 undefined 表示原文没说（这时才用模型的 timerLimit）。
 * 反面词（不限时/不要限时）返回 null，调用方据此显式关掉计时。
 */
export function inferTimer(text: string): number | null | undefined {
  if (/(不限时|不计时|不要计时|不要限时|别计时|别限时|不限制时间)/.test(text)) return null;
  if (!/(限时|计时|倒计时)/.test(text)) return undefined;
  const match = /([0-9]+|[零一二两三四五六七八九十]+)\s*(?:秒|s)/.exec(text);
  if (match === null) return undefined;
  const value = /^[0-9]+$/.test(match[1]!) ? Number(match[1]) : toNumber(match[1]!);
  return value === null || value < 5 || value > 300 ? undefined : value;
}

export function inferLevelParams(text: string): { boxes?: number; keys?: number; brickRows?: number; step?: number } {
  const out: { boxes?: number; keys?: number; brickRows?: number; step?: number } = {};
  // "对称的推箱子"要的是那关镜像关卡，不是难度——用 theme 关键词直接点关
  if (/(推箱子|推箱|箱子)/.test(text) && /(对称|镜像|翻过来)/.test(text) && !/[0-9零一二两三四五六]个?箱子/.test(text)) {
    out.boxes = 2;
  }
  if (/(推箱子|推箱|仓库番|箱子)/.test(text)) {
    const match = text.match(/([0-9]+|[零一二两三四五六])个?箱子/);
    const value = match === null ? null : toNumber(match[1]!);
    if (value !== null && value >= 1 && value <= 6) out.boxes = value;
  }
  if (/(迷宫|钥匙)/.test(text)) {
    const match = text.match(/([0-9]+|[零一二两三四五六])把钥匙/);
    const value = match === null ? null : toNumber(match[1]!);
    if (value !== null && value >= 0 && value <= 3) out.keys = value;
  }
  if (/(数轴|跳格|每次跳)/.test(text)) {
    const match = text.match(/([0-9]+|[一二两三四五六七八九])格/);
    const value = match === null ? null : toNumber(match[1]!);
    if (value !== null && value >= 1 && value <= 9) out.step = value;
  }
  if (/(打砖块|砖块|砖)/.test(text)) {
    const match = text.match(/([0-9]+|[零一二两三四五六])行砖/);
    const value = match === null ? null : toNumber(match[1]!);
    if (value !== null && value >= 1 && value <= 6) out.brickRows = value;
  }
  return out;
}

/**
 * 从原文里抽出孩子给的题组。
 *
 * 触发词：用这些词 / 单词表 / 题组 / 这些字 / 内容如下，后面用顿号、逗号、空格或换行分隔。
 * 也支持 `汉字=拼音` 的形式——汉字不要求输入法，打的永远是 ASCII。
 */
export function inferWords(text: string): readonly string[] | undefined {
  const marker = /(?:用|练|打|做成)?(?:这些词|这些字|单词表|题组|词表|内容如下)[：:\s]*([\s\S]+)$/.exec(text)
    ?? /(?:单词|词语)[:：]\s*([\s\S]+)$/.exec(text);
  if (marker === null) return undefined;
  const raw = marker[1] ?? '';
  const tokens = raw
    .split(/[、,，;；\s\/]+/)
    .map(token => token.trim())
    .filter(token => token.length > 0);
  // 过滤掉句子里残留的普通词（"要好玩"这种），只留能作为题目的短片段
  const cleaned = tokens.filter(token => {
    if (token.length > 24) return false;
    if (/^(要|不要|然后|最后|一点|好玩|简单|难)/.test(token)) return false;
    return /^[A-Za-z0-9 ]+(=[A-Za-z0-9 ]+)?$/.test(token) || /^[^=]+=[A-Za-z0-9 ]+$/.test(token);
  });
  return cleaned.length === 0 ? undefined : cleaned;
}

export function parseBrief(input: string, rawText: string = input): Brief {
  // 先把括号坐标归一化（去掉内部空格/全角逗号），再做分句，避免被逗号或空格切开
  const text = rawText.trim().replace(/\s*[（(]\s*(\d+)\s*[,，]\s*(\d+)\s*[)）]/g, '($1,$2)');
  const clauses = splitClauses(text);
  const authorized = text.length > 0 && !GREETING.test(text);
  const ambiguities: string[] = [];

  // ---- 玩法族意图（守卫战 / 跑酷 / 开枪 / 生存）----
  const sokobanIntent = /(推箱子|推箱|仓库番|箱子.{0,4}推到|把.{0,4}箱子?推)/.test(text);
  const breakoutIntent = /(打砖块|砖块|弹球|挡板|接球|反弹球|砖头)/.test(text);
  const mazeIntent = /(迷宫|走出|找出口|走迷宫|绕来绕去|走不出去)/.test(text);
  const typingIntent = /(打字|键盘|敲字|拼音|字母|单词|拼写)/.test(text);
  const jumpcountIntent = /(数轴|跳格|每次跳|跳几下|数一数跳)/.test(text);
  const sequenceIntent = /(按顺序|顺序|先.{0,6}再.{0,6}(最后|然后)|步骤|流程|食物链)/.test(text);
  const defenseIntent = /(塔防|守卫战|防守|炮塔|保卫|守住|活过.{0,3}波|敌人波次)/.test(text);
  const parkourIntent = /(跑酷|平台|过关|到达终点|断桥|跳到|跳上|跳过)/.test(text);
  const shooterIntent = /(子弹|开枪|射击|发射|弹幕|扫射|打枪)/.test(text);
  const surviveIntent = /(生存|活下去|活下来|活够|坚持|撑住|不被抓|别被抓|活过)/.test(text)
    || /(躲|逃)[^，。]{0,6}(d+|[一二两三四五六七八九十]+)s*秒/.test(text);
  const surviveSecondsMatch = text.match(new RegExp(String.raw`(?:坚持|活够|活|生存|撑住|躲|逃)[^0-9一二两三四五六七八九十]{0,4}${NUM}s*秒`));
  const surviveSecondsValue = surviveSecondsMatch === null ? null : toInt(surviveSecondsMatch[1]);
  const surviveSeconds = surviveSecondsValue === null ? undefined : surviveSecondsValue;
  // 规则解析器的默认玩法族是 collect（它认不出时不该让下游以为没听懂）；
  // 真正的"无法归类"只由模型显式返回 unknown 时出现
  // 这些词在现有关卡库里都对应"更难的兄弟配方"（三重/断桥/虫潮/钥匙门…），
  // 所以统一归到 difficulty='hard'，不再让每个玩法族各写一条看不见的正则
  const hardIntent = /(难|挑战|复杂|密集|满屏|急促|三重|断桥|悬空|空档|虫潮|钥匙|机关)/.test(text);
  const level = inferLevelParams(text);
  // 题组只在打字/识字场景里认：别的玩法里"这些词"没有意义
  const words = /(打字|拼音|字母|单词|识字|题组)/.test(text) ? inferWords(text) : undefined;
  // 美术风格：这些词都很具体，命中就切换（"钢笔画"要在"简笔画"之前判，否则被子串抢走）
  const artStyle: Brief['artStyle'] =
    /(钢笔画|钢笔风|钢笔速写|铜版画)/.test(text) ? 'ink'
      : /(速写|素描|铅笔|手绘草稿)/.test(text) ? 'sketch'
        : /(涂鸦|马克笔|蜡笔|水彩笔)/.test(text) ? 'doodle'
          : /(简笔画|线条画|白描|只画轮廓)/.test(text) ? 'line'
            : undefined;
  // "凑十/恰好/正好/不能多"这类说法要的是"正好达到"
  const goalMode: Brief['goalMode'] = /(凑十|凑够|恰好|正好|不能多|多一个就)/.test(text) ? 'exactly' : undefined;
  const easyIntent = /(简单|容易|轻松|入门|别太|不要太难)/.test(text);
  const difficulty: Brief['difficulty'] = hardIntent ? 'hard' : easyIntent ? 'easy' : undefined;
  const mode: Brief['mode'] = jumpcountIntent ? 'jumpcount' : typingIntent ? 'typing' : sokobanIntent ? 'sokoban' : breakoutIntent ? 'breakout'
    : mazeIntent ? 'maze' : sequenceIntent ? 'sequence'
    : defenseIntent ? 'defense' : parkourIntent ? 'parkour'
    : shooterIntent ? 'shooter' : surviveIntent ? 'survive' : 'collect';
  // 跑酷 / 守卫战 里没有「守卫」实体
  const guardlessMode = mode === 'parkour' || mode === 'defense' || mode === 'sokoban'
    || mode === 'breakout' || mode === 'maze' || mode === 'sequence' || mode === 'typing' || mode === 'jumpcount';



  // ---- 机制极性与不支持项（逐句判定） ----
  const required: string[] = [];
  const forbidden: string[] = [];
  const optional: string[] = [];
  const descriptive: string[] = [];
  let unsupported: string | undefined;
  let patrolMentioned = false;
  for (const clause of clauses) {
    if (/(巡逻|来回走)/.test(clause.text)) {
      patrolMentioned = true;
      const index = clause.text.search(/(巡逻|来回走)/);
      if (/(没有也行|也可以没有|可有可无)/.test(text)) optional.push('patrol');
      else if (negatedBefore(clause.text, index)) forbidden.push('patrol');
      else if (/(要|想|加|让|给我|增加|需要)[^，。]{0,8}(巡逻|来回走)/.test(clause.text)) required.push('patrol');
      else descriptive.push('patrol');
    }
    for (const rule of MECHANISM_RULES) {
      // 跑酷与数轴跳跃都是正式支持"跳跃"的玩法族，不能因为说了"跳"就判成不支持物理
      if (rule.id === 'physics' && (parkourIntent || jumpcountIntent)) continue;
      const index = clause.text.search(rule.pattern);
      if (index < 0) continue;
      if (negatedBefore(clause.text, index)) { if (!forbidden.includes(rule.id)) forbidden.push(rule.id); }
      else if (!required.includes(rule.id)) required.push(rule.id);
    }
  }
  if (required.includes('patrol')) unsupported = 'patrol';
  const firstUnsupported = required.find(id => id !== 'patrol');
  if (firstUnsupported !== undefined) unsupported = firstUnsupported;

  // ---- 数值（逐句、跳过否定） ----
  const goal = num(firstHit(clauses, new RegExp(String.raw`目标[^0-9一二两三四五六七八九十]{0,4}${NUM}\s*分`), { skipNegated: true }));
  const speed = num(firstHit(clauses, new RegExp(String.raw`速度[^0-9一二两三四五六七八九十]{0,4}${NUM}`), { skipNegated: true }));
  const detectRadius = num(firstHit(clauses, new RegExp(String.raw`(?:发现|探测|视野)[^0-9一二两三四五六七八九十]{0,4}${NUM}`), { skipNegated: true }));
/** 同类别既有否定又有明确正数时，以正数为准；只有否定时才进歧义。 */
function countOf(kind: '守卫' | '普通' | '特别', ambiguity: string): number | null {
  const pattern = new RegExp(String.raw`${NUM}\s*个?\s*(?:${kind}${kind === '守卫' ? '' : '|小奖励'})`, 'g');
  let positive: number | null = null;
  let negatedSeen = false;
  for (const clause of clauses) {
    let match: RegExpExecArray | null;
    const scan = new RegExp(pattern.source, 'g');
    while ((match = scan.exec(clause.text)) !== null) {
      const value = toInt(match[1]);
      const negated = negatedBefore(clause.text, match.index) || suffixedByNegation(clause.text, match.index, match[0].length);
      if (negated) negatedSeen = true;
      else if (positive === null) positive = value;
    }
  }
  if (positive !== null) return positive;
  if (negatedSeen) { ambiguities.push(ambiguity); return null; }
  return null;
}
  const guardCountRaw = countOf('守卫', 'negated_guard_count');
  // 「不要2个守卫，要1个」这类：后文“要N个”在守卫语境下即明确正数
  const positiveGuardless = guardCountRaw === null && /守卫|追/.test(text)
    ? firstHit(clauses, new RegExp(String.raw`(?<![不别没想需])要\s*${NUM}\s*个(?!\s*(?:普通|特别|高分))`))
    : null;
  if (positiveGuardless !== null) {
    const index = ambiguities.indexOf('negated_guard_count');
    if (index >= 0) ambiguities.splice(index, 1);
  }
  const guardCount = guardCountRaw ?? num(positiveGuardless);
  const normalCount = countOf('普通', 'negated_normal_count');
  const highCount = countOf('特别', 'negated_high_count');

  // 分值：显式类别优先；「每个N分」要求同句出现类别
  const highValueExplicit = num(firstHit(clauses, new RegExp(String.raw`(?:特别|高分)[^0-9一二两三四五六七八九十]{0,6}${NUM}\s*分`), { skipNegated: true }));
  const normalValueExplicit = num(firstHit(clauses, new RegExp(String.raw`普通[^0-9一二两三四五六七八九十]{0,4}${NUM}\s*分`), { skipNegated: true }));
  const perUnit = firstHit(clauses, new RegExp(String.raw`每个\s*${NUM}\s*分`), { skipNegated: true });
  let highValue = highValueExplicit;
  let normalValue = normalValueExplicit;
  if (perUnit !== null) {
    const clauseIndex = clauses.findIndex(clause => clause.text === perUnit.clause.text);
    const previous = clauseIndex > 0 ? (clauses[clauseIndex - 1]?.text ?? '') : '';
    const ownPrefix = perUnit.clause.text.slice(0, perUnit.index);
    const highScope = clauseHasCategory(previous, /(特别|高分)/) || clauseHasCategory(ownPrefix, /(特别|高分)/);
    const normalScope = clauseHasCategory(previous, /普通/) || clauseHasCategory(ownPrefix, /普通/);
    const value = toInt(perUnit.match[1]);
    if (highScope) { if (highValue === null) highValue = value; }
    else if (normalScope) { if (normalValue === null) normalValue = value; }
    else ambiguities.push('per_unit_category');
  }

  // ---- 时长 / 计时 ----
  const unlimitedDoubleNegated = /(不能不限时|不能不计时|不是不限时|并非不限时|不能不设时间)/.test(text);
  const rawTimerCue = cueState(clauses, /(限时|计时|倒计时)/);
  const timerCue: CueState = /(不是不限时|不能不限时|并非不限时)/.test(text)
    ? { positive: true, negated: false }
    : rawTimerCue;
  const unlimitedWhitelist = /(不限时|不计时|不要计时|不要限时|别计时|别限时|不想要计时|没有计时|时间不限制|不限制时间|别设时间|没有时间限制)/.test(text);
  const unlimited = !unlimitedDoubleNegated && (unlimitedWhitelist || timerCue.negated);

  // 时长：取第一个**未被否定**的时长
  const durationHit = (() => {
    for (const clause of clauses) {
      const scan = /(\d+(?:\.\d+)?)\s*(分钟|秒)/g;
      let match: RegExpExecArray | null;
      while ((match = scan.exec(clause.text)) !== null) {
        if (directlyNegatedBefore(clause.text, match.index) || suffixedByNegation(clause.text, match.index, match[0].length)) continue;
        return { raw: match[1] as string, unit: match[2] as string, clause };
      }
    }
    return null;
  })();
  const durationIsTimer = durationHit !== null && (
    durationHit.unit === '分钟'
    || /(限时|计时|倒计时|内|完成|收集|挑战)/.test(durationHit.clause.text)
    || new RegExp(String.raw`^\s*\d+(?:\.\d+)?\s*秒\s*$`).test(durationHit.clause.text));
  let timerLimit: number | null = null;
  if (durationIsTimer && durationHit !== null) {
    const raw = durationHit.raw;
    const value = raw.includes('.') ? Math.round(Number(raw) * 60) : (toInt(raw) === null ? null : (toInt(raw) as number) * (durationHit.unit === '分钟' ? 60 : 1));
    if (value === null || !Number.isFinite(value)) ambiguities.push('unknown_duration');
    else timerLimit = value;
  }

  const noFail = /(不能失败|不会失败|失败不了|不能被?抓)/.test(text);
  // 冲突只认「同一次请求里既有被否定的计时提示、又有正向的计时提示」
  const timerConflict = timerCue.negated && timerCue.positive;
  // 计时被关掉时，被丢弃的时长不得再产出 MOD-TIMER-LIMIT
  let effectiveLimit = timerLimit;
  if ((unlimited || noFail) && !timerConflict) effectiveLimit = null;
  const timerEnabled = unlimited || noFail ? false : (timerCue.positive || effectiveLimit !== null) ? true : undefined;

  // 「不能失败」同时又要求限时 ⇒ 硬冲突，合并澄清
  const noFailTimerConflict = noFail && timerLimit !== null;

  // ---- 守卫存在性 ----
  const guardZero = /(无守卫|不要守卫|没有守卫|不加守卫|不需要守卫|没守卫)/.test(text)
    || clauses.some(clause => {
      const index = clause.text.search(/(守卫|追兵|追着|追)/);
      return index >= 0 && negatedBefore(clause.text, index);
    });
  const guardMentioned = clauses.some(clause => {
    const index = clause.text.search(/(守卫|追|被抓|压力)/);
    return index >= 0 && !negatedBefore(clause.text, index);
  });
  const guardImplied = speed !== null || detectRadius !== null || patrolMentioned;
  // 「不要2个守卫，要1个」不算冲突（后文正数覆盖）；「不要有追兵，2个守卫」才算
  const guardCountSuffixNegated = clauses.some(clause => {
    const match = clause.text.match(new RegExp(String.raw`${NUM}\s*个?\s*守卫`));
    return match !== null && suffixedByNegation(clause.text, match.index ?? 0, match[0].length);
  });
  // 「不是没有守卫 / 不是不要守卫」= 双否定，等于要守卫
  const guardDoubleNegated = /(不是没有守卫|不是不要守卫|不是不加守卫|不是不需要守卫)/.test(text);
  const guardAbsent = !guardDoubleNegated && (guardZero || guardCountSuffixNegated);
  const exactGuard = guardlessMode ? undefined : (guardCount ?? (guardAbsent || noFail ? 0 : undefined));
  const contradictoryGuard = guardAbsent && guardCount !== null && guardCount > 0 && positiveGuardless === null;
  const requiresGuard = guardlessMode ? false : (guardDoubleNegated || (!guardAbsent && (guardMentioned || guardImplied)));

  // ---- 位置（逐句） ----
  const positions: BriefPosition[] = [];
  const positionPattern = new RegExp(String.raw`(?:把|将)\s*([nhg]\d+)\s*(?:移动|移|放|摆|挪)?(?:到|在)?\s*[（(]?\s*(\d+)\s*[,，]\s*(\d+)\s*[)）]?`);
  for (const clause of clauses) {
    const match = clause.text.match(positionPattern);
    if (match !== null) positions.push({ id: match[1] as string, x: Number(match[2]), y: Number(match[3]) });
  }
  const swaps: (readonly [string, string])[] = [];
  for (const match of text.matchAll(/(p|[nhg]\d+)\s*(?:与|和|跟)\s*(p|[nhg]\d+)\s*的?位置/g)) {
    swaps.push([match[1] as string, match[2] as string] as const);
  }

  // ---- 软偏好（逐句、跳过否定） ----
  const softTags: SoftTag[] = [];
  const adventureNegated = clauses.some(clause => {
    const index = clause.text.search(/(冒险|探险)/);
    return index >= 0 && negatedBefore(clause.text, index);
  });
  const addSoft = (tag: SoftTag, pattern: RegExp): void => {
    if (softTags.includes(tag)) return;
    if (firstHit(clauses, pattern, { skipNegated: true }) !== null) softTags.push(tag);
  };
  if (!adventureNegated) addSoft('adventure', /(冒险|探险)/);
  addSoft('relaxed', /(轻松|放松|休闲|慢慢)/);
  addSoft('dodge', /(躲避|躲开)/);
  addSoft('high_rewards', /(高分|高回报|大奖|更大分数)/);
  addSoft('rhythm', /(节奏|紧张|刺激)/);
  addSoft('open_route', /(探索|开放|自由路线|多条路线)/);

  const gentlePressure = /(别太难|不要太难|一点压力|温和|别太凶|不要有难度|不要难度|没难度)/.test(text);
  const degreeOnly = /((不太难|别太难|不要太难).{0,8}(不太简单|别太简单|不要太简单))|也别太简单/.test(text);
  const hasHardSpec = goal !== null || timerLimit !== null || timerEnabled !== undefined || speed !== null
    || detectRadius !== null || guardCount !== null || normalCount !== null || highCount !== null
    || highValue !== null || normalValue !== null || positions.length > 0 || softTags.length > 0 || gentlePressure;
  const lowInformation = /(更好玩|好玩一点|优化|改进|完善|改好一点)/.test(text) && !hasHardSpec;

  const primaryExperience = adventureNegated ? undefined
    : softTags.includes('adventure') ? 'adventure'
      : softTags.includes('dodge') ? 'dodge'
        : softTags.includes('relaxed') ? 'relaxed'
          : undefined;

  const requiredActiveKinds: ('guard' | 'normal' | 'high')[] = [];
  const highRequested = clauses.some(clause => {
    const scan = /(?:特别|高分)/g;
    let match: RegExpExecArray | null;
    while ((match = scan.exec(clause.text)) !== null) {
      const before = clause.text.slice(0, match.index);
      if (/(要|加|来)[^，。]{0,4}$/.test(before) && !categoryNegated(clause.text, match.index, match[0].length)) return true;
    }
    return false;
  });
  if (highValue !== null || (highCount !== null && highCount > 0) || highRequested) {
    requiredActiveKinds.push('high');
  }
  if (positions.some(position => position.id.startsWith('h')) || swaps.some(pair => pair.some(id => id.startsWith('h')))) {
    if (!requiredActiveKinds.includes('high')) requiredActiveKinds.push('high');
  }
  // P03 §3：引用 n<k>/h<k>/g<k> ⇒ 派生该类 count>=k（平台补全，不是静默改数）
  const minCounts: { normal?: number; high?: number; guard?: number } = {};
  for (const id of [...positions.map(position => position.id), ...swaps.flat()]) {
    const prefix = id[0];
    const index = Number(id.slice(1));
    if (!Number.isSafeInteger(index) || index < 1) continue;
    if (prefix === 'n') minCounts.normal = Math.max(minCounts.normal ?? 0, index);
    if (prefix === 'h') minCounts.high = Math.max(minCounts.high ?? 0, index);
    if (prefix === 'g') minCounts.guard = Math.max(minCounts.guard ?? 0, index);
  }
  if ((minCounts.normal ?? 0) > 0 && !requiredActiveKinds.includes('normal')) requiredActiveKinds.push('normal');
  if ((minCounts.high ?? 0) > 0 && !requiredActiveKinds.includes('high')) requiredActiveKinds.push('high');
  if ((minCounts.guard ?? 0) > 0 && !requiredActiveKinds.includes('guard')) requiredActiveKinds.push('guard');
  // 交换/移动 g* 需要该类存在
  if (positions.some(position => position.id.startsWith('g')) || swaps.some(pair => pair.some(id => id.startsWith('g')))) {
    if (!requiredActiveKinds.includes('guard')) requiredActiveKinds.push('guard');
  }
  const normalRequested = clauses.some(clause => {
    const scan = /普通/g;
    let match: RegExpExecArray | null;
    while ((match = scan.exec(clause.text)) !== null) {
      const before = clause.text.slice(0, match.index);
      if (/(要|加)[^，。]{0,4}$/.test(before) && !categoryNegated(clause.text, match.index, match[0].length)) return true;
    }
    return false;
  });
  if (normalValue !== null || (normalCount !== null && normalCount > 0) || normalRequested) {
    requiredActiveKinds.push('normal');
  }
  if (requiresGuard) requiredActiveKinds.push('guard');
  if (guardlessMode) {
    for (let index = requiredActiveKinds.length - 1; index >= 0; index -= 1) {
      if (requiredActiveKinds[index] === 'guard') requiredActiveKinds.splice(index, 1);
    }
  }

  const forbiddenKinds: ('guard' | 'normal' | 'high')[] = [];
  for (const [kind, pattern] of [['high', /(特别|高分)/], ['normal', /普通/]] as const) {
    for (const clause of clauses) {
      const scan = new RegExp(pattern.source, 'g');
      let match: RegExpExecArray | null;
      while ((match = scan.exec(clause.text)) !== null) {
        if (!categoryNegated(clause.text, match.index, match[0].length)) continue;
        // 被否定且**没有**明确正数时才禁止该类（有正数走 countOf 覆盖逻辑）
        const hasPositiveCount = new RegExp(String.raw`(?<![不别没想需])\d+\s*个?\s*${pattern.source}`).test(clause.text);
        if (!hasPositiveCount && !forbiddenKinds.includes(kind)) forbiddenKinds.push(kind);
      }
    }
  }
  // 题目内自冲突：同一实体锁两次不同坐标 / 两个实体锁同一坐标 / 锁点又被交换
  let positionConflict = false;
  const seenPosition = new Map<string, string>();
  for (const position of positions) {
    const key = `${position.x},${position.y}`;
    const previousId = seenPosition.get(key);
    if (previousId !== undefined && previousId !== position.id) positionConflict = true;
    seenPosition.set(key, position.id);
  }
  if (new Set(positions.map(position => position.id)).size !== positions.length) positionConflict = true;
  if (swaps.some(pair => pair.some(id => positions.some(position => position.id === id)))) positionConflict = true;
  // 显式数量与槽位引用互斥：0 个却引用 n1 / 只要 3 个却引用 n12，都属自相矛盾
  const explicitCounts: Record<'normal' | 'high' | 'guard', number | null> = {
    normal: normalCount, high: highCount, guard: guardCount,
  };
  for (const [kind, minimum] of [['normal', minCounts.normal], ['high', minCounts.high], ['guard', minCounts.guard]] as const) {
    if (minimum === undefined) continue;
    const explicit = explicitCounts[kind];
    if (explicit !== null && explicit < minimum) positionConflict = true;
  }
  const presentation: Presentation | undefined = /(验证配色|高对比|对比色)/.test(text)
    ? { themeId: 'theme_r0_contrast', playerSkinId: 'snack_player_01' }
    : undefined;

  // ---- 值域拒绝 ----
  let invalid: string | undefined;
  if (goal !== null && (goal < 1 || goal > 99)) invalid = 'goal_range';
  if (invalid === undefined && speed !== null && (speed < 20 || speed > 180 || speed % 10 !== 0)) invalid = 'speed_range';
  if (invalid === undefined && detectRadius !== null && (detectRadius < 60 || detectRadius > 300 || detectRadius % 10 !== 0)) invalid = 'detect_range';
  if (invalid === undefined && effectiveLimit !== null && (effectiveLimit < 15 || effectiveLimit > 120 || effectiveLimit % 5 !== 0)) invalid = 'timer_step';
  if (invalid === undefined && normalCount !== null && (normalCount < 0 || normalCount > 12)) invalid = 'normal_count';
  if (invalid === undefined && highCount !== null && (highCount < 0 || highCount > 3)) invalid = 'high_count';
  if (invalid === undefined && guardCount !== null && (guardCount < 0 || guardCount > 2)) invalid = 'guard_count';
  if (invalid === undefined && highValue !== null && (highValue < 2 || highValue > 9)) invalid = 'high_value_range';
  if (invalid === undefined && normalValue !== null && (normalValue < 1 || normalValue > 3)) invalid = 'normal_value_range';
  if (invalid === undefined && highValue !== null && normalValue !== null && highValue <= normalValue) invalid = 'reward_order';
  if (invalid === undefined && /(一样多分|相等分)/.test(text)) invalid = 'reward_order';
  const slotLimits: Readonly<Record<string, number>> = { n: 12, h: 3, g: 2 };
  for (const position of positions) {
    if (position.x < 20 || position.x > 940 || position.y < 20 || position.y > 520 || position.x % 10 !== 0 || position.y % 10 !== 0) {
      invalid = 'out_of_bounds';
    }
    const prefix = position.id[0] ?? '';
    const index = Number(position.id.slice(1));
    const limit = slotLimits[prefix];
    if (invalid === undefined && (limit === undefined || !Number.isSafeInteger(index) || index < 1 || index > limit)) {
      invalid = 'entity_not_found';
    }
  }

  const kindSelfContradiction = forbiddenKinds.some(kind =>
    (kind === 'high' && (highValue !== null || (highCount ?? 0) > 0))
    || (kind === 'normal' && (normalValue !== null || (normalCount ?? 0) > 0)));
  const clarify = contradictoryGuard || noFailTimerConflict || timerConflict || kindSelfContradiction || positionConflict ? 'contradiction'
    : ambiguities.length > 0 ? 'ambiguous_input'
      : degreeOnly ? 'degree_only'
        : lowInformation ? 'low_information' : undefined;

  // 无守卫的玩法族（跑酷/守卫战/推箱子/打砖块/迷宫）根本没有守卫与奖励实体：
  // 这时候 counts 是空话，留着只会变成一条改不动的写路径（E_MODIFIER_WRITE_PATH）。
  const counts: { guard?: number; normal?: number; high?: number } = guardlessMode ? {} : {
    ...(guardCount === null ? {} : { guard: guardCount }),
    ...(normalCount === null ? {} : { normal: normalCount }),
    ...(highCount === null ? {} : { high: highCount }),
  };
  return {
    text, authorized, mode,
    surviveSeconds,
    waves: undefined,
    ...(goal === null ? {} : { goal }),
    ...(normalValue === null ? {} : { normalValue }),
    ...(highValue === null ? {} : { highValue }),
    ...(speed === null ? {} : { speed }),
    ...(detectRadius === null ? {} : { detectRadius }),
    ...(timerEnabled === undefined ? {} : { timerEnabled }),
    ...(effectiveLimit === null ? {} : { timerLimit: effectiveLimit }),
    counts, ...(exactGuard === undefined ? {} : { exactGuard }), requiresGuard, positions, swaps,
    ...(presentation === undefined ? {} : { presentation }),
    softTags, ...(primaryExperience === undefined ? {} : { primaryExperience }), gentlePressure,
    ...(difficulty === undefined ? {} : { difficulty }),
    ...(goalMode === undefined ? {} : { goalMode }),
    ...(level.boxes === undefined ? {} : { boxes: level.boxes }),
    ...(level.keys === undefined ? {} : { keys: level.keys }),
    ...(level.brickRows === undefined ? {} : { brickRows: level.brickRows }),
    ...(level.step === undefined ? {} : { step: level.step }),
    ...(words === undefined ? {} : { words }),
    ...(artStyle === undefined ? {} : { artStyle }),
    lowInformation, degreeOnly, requiredActiveKinds,
    mechanisms: { required, forbidden, optional, descriptive },
    forbiddenKinds,
    minCounts,
    ambiguities,
    ...(invalid === undefined ? {} : { invalid }),
    ...(unsupported === undefined ? {} : { unsupported }),
    ...(clarify === undefined ? {} : { clarify }),
  };
}
