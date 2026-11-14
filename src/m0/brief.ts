/**
 * M0 brief 解析：文字 / 组合选择 → 统一需求结构（P03 §3）。
 * 纯确定性规则，不调用模型。输出只描述「作者说了什么」，不做配方选择。
 */
import type { Presentation } from '../domain/index.js';

export type SoftTag = 'adventure' | 'relaxed' | 'dodge' | 'high_rewards' | 'rhythm' | 'open_route';

export interface BriefPosition { readonly id: string; readonly x: number; readonly y: number }
export interface Brief {
  readonly text: string;
  readonly authorized: boolean;
  /** 硬：目标分 */
  readonly goal?: number;
  readonly normalValue?: number;
  readonly highValue?: number;
  readonly speed?: number;
  readonly detectRadius?: number;
  readonly timerEnabled?: boolean;
  readonly timerLimit?: number;
  /** 数字写明的数量（会派生 MOD-COUNTS） */
  readonly counts: { readonly guard?: number; readonly normal?: number; readonly high?: number };
  /** 硬：守卫存在性（无守卫=0；要守卫=1 表示至少一个） */
  readonly exactGuard?: number;
  readonly requiresGuard: boolean;
  readonly positions: readonly BriefPosition[];
  readonly swaps: readonly (readonly [string, string])[];
  readonly presentation?: Presentation;
  readonly softTags: readonly SoftTag[];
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
const firstInt = (match: RegExpMatchArray | null): number | null => (match === null ? null : toInt(match[1]));

const GREETING = /^(你好|您好|hi|hello|嗨|在吗|谢谢|测试|ok)$/i;
const NEGATION = /(不要|不需要|不用|不想要|别|无|没有|取消|不得)/;

const MECHANISM_RULES: readonly { readonly id: string; readonly pattern: RegExp }[] = [
  { id: 'survival_win', pattern: /(坚持|撑住|生存|活下去)/ },
  { id: 'walls', pattern: /(迷宫|墙壁|墙体|碰撞墙)/ },
  { id: 'physics', pattern: /(跳跃|重力|抛物线)/ },
  { id: 'network', pattern: /(联网|多人|对战|pvp)/i },
  { id: 'publish', pattern: /(社区|公开发布|发布到|分享到)/ },
  { id: 'asset_upload', pattern: /(上传|我的画|换成我的|自定义素材)/ },
  { id: 'script', pattern: /(代码|脚本|javascript|函数)/i },
];

export function parseChoice(choice: Readonly<Record<string, string>>): Brief {
  const joined = Object.values(choice).join(' ');
  return parseBrief(joined, joined);
}

export function parseBrief(input: string, rawText: string = input): Brief {
  const text = rawText.trim();
  const authorized = text.length > 0 && !GREETING.test(text);

  const required: string[] = [];
  const forbidden: string[] = [];
  const optional: string[] = [];
  const descriptive: string[] = [];
  let unsupported: string | undefined;

  // 巡逻：可选 > 禁止 > 请求 > 描述性（P03 §3 极性）
  const patrol = /(巡逻|来回走)/.test(text);
  if (patrol) {
    if (/(没有也行|也可以没有|可有可无)/.test(text)) optional.push('patrol');
    else if (/(不要|别|不需要)[^，。]{0,4}(巡逻|来回走)/.test(text)) forbidden.push('patrol');
    else if (/(要|想|加|让|给我|增加|需要)[^，。]{0,6}(巡逻|来回走)/.test(text)) required.push('patrol');
    else descriptive.push('patrol');
  }
  for (const rule of MECHANISM_RULES) {
    if (!rule.pattern.test(text)) continue;
    const index = text.search(rule.pattern);
    const before = text.slice(Math.max(0, index - 3), index);
    if (NEGATION.test(before)) forbidden.push(rule.id);
    else required.push(rule.id);
  }
  if (required.includes('patrol')) unsupported = 'patrol';
  const firstUnsupported = required.find(id => id !== 'patrol');
  if (firstUnsupported !== undefined) unsupported = firstUnsupported;

  // 数值
  const goal = firstInt(text.match(new RegExp(String.raw`目标[^0-9一二两三四五六七八九十]{0,4}${NUM}\s*分`)));
  const speed = firstInt(text.match(new RegExp(String.raw`速度[^0-9一二两三四五六七八九十]{0,4}${NUM}`)));
  const detectRadius = firstInt(text.match(new RegExp(String.raw`(?:发现|探测|视野)[^0-9一二两三四五六七八九十]{0,4}${NUM}`)));
  const timerLimit = firstInt(text.match(new RegExp(String.raw`${NUM}\s*秒`)));
  const guardCount = firstInt(text.match(new RegExp(String.raw`${NUM}\s*个?\s*守卫`)));
  const guardCountNegated = /(不要|别|不需要|没有|无|没)\s*(\d+|[一二两三四五六七八九十]+)\s*个?\s*守卫/.test(text);
  const normalCount = firstInt(text.match(new RegExp(String.raw`${NUM}\s*个?\s*普通`)));
  const highCount = firstInt(text.match(new RegExp(String.raw`${NUM}\s*个?\s*特别`)));
  const highValueExplicit = firstInt(text.match(new RegExp(String.raw`(?:特别|高分)[^0-9一二两三四五六七八九十]{0,6}${NUM}\s*分`)));
  const normalValueExplicit = firstInt(text.match(new RegExp(String.raw`普通[^0-9一二两三四五六七八九十]{0,4}${NUM}\s*分`)));
  // 「每个N分」只有前文能判定类别时才归属，否则不猜
  const perUnitMatch = text.match(new RegExp(String.raw`每个\s*${NUM}\s*分`));
  const perUnitContext = perUnitMatch === null ? '' : text.slice(0, text.indexOf(perUnitMatch[0]));
  const perUnitValue = firstInt(perUnitMatch);
  const perUnitIsHigh = /(?:特别|高分)/.test(perUnitContext);
  const highValue = highValueExplicit ?? (perUnitIsHigh ? perUnitValue : null);
  const normalValue = normalValueExplicit ?? (!perUnitIsHigh && /普通/.test(perUnitContext) ? perUnitValue : null);

  const unlimited = /(不限时|不计时|不要计时|不要限时|别计时|别限时|不想要计时|没有计时|时间不限制|不限制时间|别设时间|没有时间限制)/.test(text);
  const timed = /(限时|计时|倒计时)/.test(text) || timerLimit !== null;
  // “不能失败”= 既不能被守卫抓、也不能超时（P03 §3 硬约束）
  const noFail = /(不能失败|不会失败|失败不了|不能被?抓)/.test(text);
  const timerConflict = unlimited && timerLimit !== null;
  const timerEnabled = unlimited || noFail ? false : timed ? true : undefined;

  const guardZero = /(无守卫|不要守卫|没有守卫|不加守卫|不需要守卫|没守卫)/.test(text)
    || /(不要|别|不需要|没有|无|没)[^，。]{0,6}(卫|追兵|追着|被抓)/.test(text)
    || /(不要|别|不需要|没有|无|没)\s*(\d+|[一二两三四五六七八九十]+)\s*个?\s*守卫/.test(text);
  const guardMentioned = /(守卫|追|被抓|压力)/.test(text) && !guardZero;
  // 速度/发现半径/巡逻都只在有守卫时才有意义 ⇒ 派生 guard>=1
  const guardImplied = speed !== null || detectRadius !== null || patrol;
  const exactGuard = guardCountNegated ? 0 : (guardCount ?? (guardZero || noFail ? 0 : undefined));
  const requiresGuard = guardMentioned || guardImplied || (exactGuard !== undefined && exactGuard > 0);

  // 位置
  const positions: BriefPosition[] = [];
  const positionPattern = new RegExp(String.raw`(?:把|将)\s*([nhg]\d+)\s*(?:移动|移|放|摆|挪)?(?:到|在)?\s*[（(]?\s*(\d+)\s*[,，]\s*(\d+)\s*[)）]?`);
  const positionMatch = text.match(positionPattern);
  if (positionMatch !== null) {
    positions.push({ id: positionMatch[1] as string, x: Number(positionMatch[2]), y: Number(positionMatch[3]) });
  }
  const swaps: (readonly [string, string])[] = [];
  const swapMatch = text.match(/([nhg]\d+)\s*(?:与|和|跟)\s*([nhg]\d+)\s*的?位置/);
  if (swapMatch !== null) swaps.push([swapMatch[1] as string, swapMatch[2] as string]);

  // 软偏好
  const softTags: SoftTag[] = [];
  const adventureNegated = /不冒险|别冒险/.test(text);
  if (!adventureNegated && /(冒险|探险)/.test(text)) softTags.push('adventure');
  if (/(轻松|放松|休闲|慢慢)/.test(text)) softTags.push('relaxed');
  if (/(躲避|躲开)/.test(text)) softTags.push('dodge');
  if (/(高分|高回报|大奖|更大分数)/.test(text)) softTags.push('high_rewards');
  if (/(节奏|紧张|刺激)/.test(text)) softTags.push('rhythm');
  if (/(探索|开放|自由路线|多条路线)/.test(text)) softTags.push('open_route');

  const gentlePressure = /(别太难|不要太难|一点压力|温和|别太凶|不要有难度|不要难度|没难度)/.test(text);
  const degreeOnly = /((不太难|别太难|不要太难).{0,8}(不太简单|别太简单|不要太简单))|也别太简单/.test(text);
  const lowInformation = /(更好玩|好玩一点|优化|改进|完善|改好一点)/.test(text) && softTags.length === 0 && !gentlePressure;

  const primaryExperience = adventureNegated ? undefined
    : softTags.includes('adventure') ? 'adventure'
      : softTags.includes('dodge') ? 'dodge'
        : softTags.includes('relaxed') ? 'relaxed'
          : undefined;

  const requiredActiveKinds: ('guard' | 'normal' | 'high')[] = [];
  if (/(要|加|来)[^，。]{0,6}(特别|高分)/.test(text) || /特别奖励/.test(text)) requiredActiveKinds.push('high');
  const referencesHigh = positions.some(position => position.id.startsWith('h')) || swaps.some(pair => pair.some(id => id.startsWith('h')));
  if (referencesHigh && !requiredActiveKinds.includes('high')) requiredActiveKinds.push('high');
  if (/(要|加)[^，。]{0,6}普通/.test(text)) requiredActiveKinds.push('normal');
  if (requiresGuard) requiredActiveKinds.push('guard');

  const presentation: Presentation | undefined = /(验证配色|高对比|对比色)/.test(text)
    ? { themeId: 'theme_r0_contrast', playerSkinId: 'snack_player_01' }
    : undefined;

  // 值域拒绝（P03 §3 硬冲突/越界）
  let invalid: string | undefined;
  if (goal !== null && (goal < 1 || goal > 99)) invalid = 'goal_range';
  if (invalid === undefined && speed !== null && (speed < 20 || speed > 180 || speed % 10 !== 0)) invalid = 'speed_range';
  if (invalid === undefined && detectRadius !== null && (detectRadius < 60 || detectRadius > 300 || detectRadius % 10 !== 0)) invalid = 'detect_range';
  if (invalid === undefined && timerLimit !== null && (timerLimit < 15 || timerLimit > 120 || timerLimit % 5 !== 0)) invalid = 'timer_step';
  if (invalid === undefined && normalCount !== null && (normalCount < 0 || normalCount > 12)) invalid = 'normal_count';
  if (invalid === undefined && highCount !== null && (highCount < 0 || highCount > 3)) invalid = 'high_count';
  if (invalid === undefined && guardCount !== null && (guardCount < 0 || guardCount > 2)) invalid = 'guard_count';
  if (invalid === undefined && highValue !== null && (highValue < 2 || highValue > 9)) invalid = 'high_value_range';
  if (invalid === undefined && normalValue !== null && (normalValue < 1 || normalValue > 3)) invalid = 'normal_value_range';
  if (invalid === undefined && highValue !== null && normalValue !== null && highValue <= normalValue) invalid = 'reward_order';
  if (invalid === undefined && /(一样多分|相等分)/.test(text)) invalid = 'reward_order';
  for (const position of positions) {
    if (position.x < 20 || position.x > 940 || position.y < 20 || position.y > 520 || position.x % 10 !== 0 || position.y % 10 !== 0) {
      invalid = 'out_of_bounds';
    }
  }

  const counts: { guard?: number; normal?: number; high?: number } = {
    ...(guardCount === null || guardCountNegated ? {} : { guard: guardCount }),
    ...(normalCount === null ? {} : { normal: normalCount }),
    ...(highCount === null ? {} : { high: highCount }),
  };
  const clarifications = timerConflict ? 'contradiction'
    : degreeOnly ? 'degree_only' : lowInformation ? 'low_information' : null;
  return {
    text, authorized,
    ...(goal === null ? {} : { goal }),
    ...(normalValue === null ? {} : { normalValue }),
    ...(highValue === null ? {} : { highValue }),
    ...(speed === null ? {} : { speed }),
    ...(detectRadius === null ? {} : { detectRadius }),
    ...(timerEnabled === undefined ? {} : { timerEnabled }),
    ...(timerLimit === null ? {} : { timerLimit }),
    counts, ...(exactGuard === undefined ? {} : { exactGuard }), requiresGuard, positions, swaps,
    ...(presentation === undefined ? {} : { presentation }),
    softTags, ...(primaryExperience === undefined ? {} : { primaryExperience }), gentlePressure,
    lowInformation, degreeOnly, requiredActiveKinds,
    mechanisms: { required, forbidden, optional, descriptive },
    ...(invalid === undefined ? {} : { invalid }),
    ...(unsupported === undefined ? {} : { unsupported }),
    ...(clarifications === null ? {} : { clarify: clarifications }),
  };
}
