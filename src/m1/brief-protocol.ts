/**
 * M1 模型 phase 的输出合同（P03 §8）。
 *
 * 设计原则：**模型只产出"意图"，不产出作品**。
 * - 输出是严格 JSON（未知字段直接拒），由 Ajv 校验后才允许进入程序层
 * - 数量/坐标/规则最终仍由 select + materialize 决定并校验，模型说"passed"也不算数
 * - 模型可以声明 unsupported / clarify，程序照做（不允许程序替模型猜）
 */
import { Ajv } from 'ajv';

export type ModelMode = 'collect' | 'survive' | 'shooter' | 'parkour' | 'defense' | 'sokoban' | 'breakout' | 'maze'
  | 'sequence' | 'typing' | 'jumpcount' | 'unknown';

export interface ModelBrief {
  readonly mode: ModelMode;
  readonly goal?: number;
  readonly normalValue?: number;
  readonly highValue?: number;
  readonly speed?: number;
  readonly detectRadius?: number;
  readonly timerEnabled?: boolean;
  readonly timerLimit?: number;
  readonly counts?: { readonly guard?: number; readonly normal?: number; readonly high?: number };
  readonly seconds?: number;
  readonly waves?: number;
  readonly softTags?: readonly string[];
  readonly presentation?: { readonly themeId?: 'theme_snack' | 'theme_r0_contrast' };
  readonly unsupported?: string;
  readonly clarify?: string;
}

const integer = (min: number, max: number, multipleOf = 1): object =>
  ({ type: 'integer', minimum: min, maximum: max, multipleOf });
const object = (properties: Record<string, unknown>): object =>
  ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

export const modelBriefSchema = object({
  mode: { enum: ['collect', 'survive', 'shooter', 'parkour', 'defense', 'sokoban', 'breakout', 'maze', 'sequence', 'typing', 'jumpcount', 'unknown'] },
  // 可选字段：用 oneOf(有/无) 表达，避免 Ajv strict 下 required 全都要
});

/** 真正使用的宽松版 schema：mode 必填，其余可选且严格校验值域。 */
const sequentialSchema = {
  type: 'object',
  required: ['mode'],
  additionalProperties: false,
  properties: {
    mode: { enum: ['collect', 'survive', 'shooter', 'parkour', 'defense', 'sokoban', 'breakout', 'maze', 'sequence', 'typing', 'jumpcount', 'unknown'] },
    goal: { type: 'integer' },
    normalValue: { type: 'integer' },
    highValue: { type: 'integer' },
    speed: { type: 'integer' },
    detectRadius: { type: 'integer' },
    timerEnabled: { type: 'boolean' },
    timerLimit: { type: 'integer' },
    // counts 允许只写部分字段（模型常常只知道其中一两类）
    counts: {
      type: 'object',
      additionalProperties: false,
      properties: { guard: { type: 'integer' }, normal: { type: 'integer' }, high: { type: 'integer' } },
    },
    seconds: { type: 'number' },
    waves: { type: 'integer' },
    softTags: { type: 'array', maxItems: 6, uniqueItems: true,
      items: { enum: ['adventure', 'relaxed', 'dodge', 'high_rewards', 'rhythm', 'open_route'] } },
    presentation: object({ themeId: { enum: ['theme_snack', 'theme_r0_contrast'] } }),
    // 必须是受控枚举：自由文本会让程序无法归类、也无法对应到既有 reasonCode
    // walls 已不再是"不支持"：sokoban@1 / maze@1 都直接支持墙体
    unsupported: { enum: ['physics', 'network', 'publish', 'asset_upload', 'script', 'patrol'] },
    clarify: { type: 'string', minLength: 1, maxLength: 120 },
  },
} as const;

const ajv = new Ajv({ allErrors: true, strict: true, coerceTypes: false });
const validate = ajv.compile(sequentialSchema as object);

export class ModelBriefError extends Error {
  readonly code: string;
  readonly detail: string;
  constructor(code: string, detail = '') {
    super(detail === '' ? code : `${code}: ${detail}`);
    this.name = 'ModelBriefError';
    this.code = code;
    this.detail = detail;
  }
}

/** 解析并校验模型输出。任何不合格都抛错——绝不"尽力而为"地修补。 */
export function parseModelBrief(raw: string | unknown): ModelBrief {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    try {
      value = JSON.parse(trimmed);
    } catch (error) {
      throw new ModelBriefError('E_MODEL_NOT_JSON', (error as Error).message);
    }
  }
  // 注意：schema 只管「结构/类型/枚举」；数值范围由 normalizeModelBrief 丢弃处理，
  // 因为约束解码（grammar）对 min/max 的支持并不可靠，而小模型确实会填越界值。
  if (!validate(value)) {
    const detail = (validate.errors ?? []).map(item => `${item.instancePath || '/'} ${item.message ?? ''}`).join('; ');
    throw new ModelBriefError('E_MODEL_SCHEMA', detail);
  }
  return value as ModelBrief;
}

/**
 * 程序侧归一（小模型的关键）。
 *
 * 实测 Gemma 4 E4B 会把 18 个字段**全部填满**（连 collect 游戏也填 seconds/waves），
 * 这不是它能"自律"的事。所以合同变成：
 *   - schema 只保证"结构合法"（未知字段/枚举/类型）
 *   - **与本玩法无关的字段一律丢弃**，越界数值也丢弃（不 clamp、不猜），交给平台默认
 *   - `unsupported` 与 `clarify` 同时出现时以 unsupported 为准（拒答优先），并记录歧义
 * 丢弃的字段名会返回给调用方，便于审计"模型多说了什么"。
 */
const APPLICABLE: Readonly<Record<ModelMode, readonly string[]>> = {
  collect: ['mode', 'goal', 'normalValue', 'highValue', 'speed', 'detectRadius', 'timerEnabled', 'timerLimit', 'counts', 'softTags', 'presentation', 'unsupported', 'clarify'],
  survive: ['mode', 'seconds', 'speed', 'detectRadius', 'counts', 'softTags', 'presentation', 'unsupported', 'clarify'],
  shooter: ['mode', 'seconds', 'speed', 'detectRadius', 'counts', 'softTags', 'presentation', 'unsupported', 'clarify'],
  parkour: ['mode', 'speed', 'softTags', 'presentation', 'unsupported', 'clarify'],
  defense: ['mode', 'waves', 'speed', 'softTags', 'presentation', 'unsupported', 'clarify'],
  sokoban: ['mode', 'speed', 'softTags', 'presentation', 'unsupported', 'clarify'],
  breakout: ['mode', 'speed', 'softTags', 'presentation', 'unsupported', 'clarify'],
  maze: ['mode', 'speed', 'softTags', 'presentation', 'unsupported', 'clarify'],
  // 逻辑/学习三族：纯机制，没有 speed/counts 这些战斗参数
  sequence: ['mode', 'softTags', 'presentation', 'unsupported', 'clarify'],
  typing: ['mode', 'softTags', 'presentation', 'unsupported', 'clarify'],
  jumpcount: ['mode', 'step', 'softTags', 'presentation', 'unsupported', 'clarify'],
  unknown: ['mode', 'unsupported', 'clarify'],
};
const RANGES: Readonly<Record<string, readonly [number, number]>> = {
  goal: [1, 99], normalValue: [1, 3], highValue: [2, 9], speed: [20, 200], detectRadius: [60, 300],
  timerLimit: [15, 120], seconds: [5, 300], waves: [1, 20],
};

export interface NormalizedBrief {
  readonly brief: ModelBrief;
  /** 被程序丢弃的字段（模型多说了什么） */
  readonly dropped: readonly string[];
  /** 丢弃原因：UI 用它说清"为什么忽略"，不靠模型自我解释 */
  readonly droppedDetails: readonly DropDetail[];
  /** 被程序按原文补回的字段（模型漏了什么） */
  readonly restated: readonly string[];
}

/** unsupported 主张必须有原文证据：模型（尤其小模型）会把这一栏当垃圾桶。 */
const UNSUPPORTED_EVIDENCE: Readonly<Record<string, RegExp>> = {
  // 跳跃/重力已经是 parkour@1 的正式机制（跑酷里就有），不能再算"不支持"；
  // 只有用户要的是"自由物理"（抛物线/物理引擎）才算。
  physics: /(抛物线|物理引擎|刚体)/,
  network: /(联网|多人|对战)/,
  publish: /(社区|发布)/,
  asset_upload: /(上传|我的画|素材)/,
  script: /(代码|脚本)/,
  patrol: /巡逻/,
};

/**
 * 从原文推断"平台做不到"的能力（文本是权威，模型只能确认）。
 * 被否定的说法（"不要迷宫"）不算——否则会把"别给我墙"当成要墙。
 */
export function inferUnsupported(text: string): ModelBrief['unsupported'] {
  const negated = (pattern: RegExp): boolean => {
    for (const match of text.matchAll(new RegExp(pattern.source, 'g'))) {
      const before = text.slice(Math.max(0, (match.index ?? 0) - 4), match.index ?? 0);
      if (/(不要|别|不需要|没有|不用)/.test(before)) return true;
    }
    return false;
  };
  for (const [reason, pattern] of Object.entries(UNSUPPORTED_EVIDENCE)) {
    if (new RegExp(pattern.source).test(text) && !negated(pattern)) return reason as ModelBrief['unsupported'];
  }
  return undefined;
}

/** 丢弃原因：给孩子看的那一栏必须说得出"为什么"，不能只列字段名 */
export type DropReason = 'not_applicable' | 'out_of_range' | 'count_out_of_range' | 'no_evidence' | 'conflict' | 'garbage';
export interface DropDetail {
  readonly field: string;
  readonly reason: DropReason;
  /** 给 UI 的一句话（如 "5 超出 1–3"），不含模板变量 */
  readonly detail?: string;
  /** 模型原始给的值：UI 用它过滤"0/false 这种占位噪音" */
  readonly value?: unknown;
}

/**
 * 这句 clarify 是不是在问孩子？
 *
 * 判据故意收紧：必须有问号，或出现"请问/你想/哪一个/要不要/还是"这类疑问标记。
 * "默认选择收集模式""已按收集处理"这种自我备注一律不算问。
 */
export function asksQuestion(text: string): boolean {
  const value = String(text ?? '');
  if (/[?？]/.test(value)) return true;
  return /(请问|请告诉|你想|你要不要|要不要|哪一个|哪一种|哪种|还是选|由你决定|告诉我)/.test(value);
}

/** 原文里是否明确否定奖励（"不要奖励/不收集"）——只有这种情况 0 才是真实诉求 */
function rewardsNegated(text: string): boolean {
  return /(不要|没有|不需要|不带|别)[^，。]{0,6}(奖励|收集|道具|果子|糖果)/.test(text);
}

export function normalizeModelBrief(input: ModelBrief, text = ''): NormalizedBrief {
  const allowed = new Set(APPLICABLE[input.mode]);
  const kept: Record<string, unknown> = {};
  const dropped: string[] = [];
  const droppedDetails: DropDetail[] = [];
  const restated: string[] = [];
  const drop = (field: string, reason: DropReason, detail?: string, value?: unknown): void => {
    dropped.push(field);
    droppedDetails.push({ field, reason, ...(detail === undefined ? {} : { detail }), ...(value === undefined ? {} : { value }) });
  };
  for (const [key, value] of Object.entries(input)) {
    if (value === undefined) continue;
    if (!allowed.has(key)) { drop(key, 'not_applicable', undefined, value); continue; }
    const range = RANGES[key];
    if (range !== undefined && (typeof value !== 'number' || value < range[0] || value > range[1])) {
      drop(key, 'out_of_range', typeof value === 'number' ? `${value} 超出 ${range[0]}–${range[1]}` : `${String(value)} 不是数字`, value);
      continue;
    }
    if (key === 'counts') {
      const counts = value as Record<string, unknown>;
      const limits: Record<string, number> = { guard: 2, normal: 12, high: 3 };
      const clean: Record<string, number> = {};
      for (const [kind, count] of Object.entries(counts)) {
        if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > (limits[kind] ?? 0)) {
          drop(`counts.${kind}`, 'count_out_of_range', `${String(count)} 超出 0–${limits[kind] ?? 0}`, count);
          continue;
        }
        clean[kind] = count;
      }
      // 小模型习惯把数字全填 0。对 normal/high 来说 0 个奖励做不出可玩的游戏，
      // 而"不要奖励"这种真实诉求会由原文（rewardsNegated）保留下来——其余按"没给值"丢弃。
      for (const kind of ['normal', 'high'] as const) {
        if (clean[kind] === 0 && !rewardsNegated(text)) {
          delete clean[kind];
          drop(`counts.${kind}`, 'garbage', '模型没给值（这个玩法必须有奖励）', 0);
        }
      }
      if (Object.keys(clean).length > 0) kept.counts = clean;
      continue;
    }
    kept[key] = value;
  }
  // 模型常把 unsupported 当垃圾桶填 "other"（已从枚举移除）；历史输出也一并丢弃
  if (kept.unsupported === 'other') { delete kept.unsupported; drop('unsupported', 'garbage', 'other 不是有效取值'); }
  // 主张"不支持"必须能在原文里找到对应关键词，否则视为幻觉丢弃；
  // 反过来，原文里有证据而模型漏了，由程序补上（文本权威）
  const inferred = inferUnsupported(text);
  if (typeof kept.unsupported === 'string') {
    const pattern = UNSUPPORTED_EVIDENCE[kept.unsupported];
    if (pattern === undefined || !pattern.test(text)) { delete kept.unsupported; drop('unsupported', 'no_evidence', '原文里没有对应说法'); }
  }
  if (kept.unsupported === undefined && inferred !== undefined) {
    kept.unsupported = inferred;
    restated.push('unsupported');
  }
  // 拒答优先：两者同时出现时只留 unsupported
  if (kept.unsupported !== undefined && kept.clarify !== undefined) { delete kept.clarify; drop('clarify', 'conflict', '已经判定不支持，不需要再问'); }
  // clarify 只有在**真的在问你**时才算澄清。
  // 小模型常把"我自己决定了"写成 clarify（例如「未指定具体玩法，默认选择收集模式」），
  // 照着它反问就会把一句本来能做的话变成做不出来——实测 E4B 对常见句式都会这样写。
  if (typeof kept.clarify === 'string' && kept.clarify !== undefined && !asksQuestion(kept.clarify)) {
    delete kept.clarify;
    drop('clarify', 'garbage', '模型只是在备注（它已经自己选了），不是在问你');
  }
  return { brief: kept as unknown as ModelBrief, dropped, droppedDetails, restated };
}

/** 给模型的合同说明（与 schema 同源，避免两份事实）。 */
/** 原始 JSON Schema（给约束解码用：ollama 的 format / llama.cpp 的 json_schema）。 */
export function modelBriefJsonSchema(): object { return sequentialSchema as unknown as object; }

export function promptContract(): string {
  return [
    '你是儿童游戏创作平台的意图解析器。只输出 JSON，不要解释、不要 markdown。',
    '把作者的中文需求解析成下面这个结构（未知字段一律不许出现）：',
    JSON.stringify(sequentialSchema, null, 0),
    '规则：',
    '- mode：collect=收集达分，survive=坚持N秒不被抓，shooter=守卫开枪（坚持N秒），parkour=跳跃到终点，defense=守卫战（活过波次），sokoban=推箱子（把箱子推到目标格，只能推不能拉），breakout=打砖块（挡板接球打碎砖块），maze=迷宫（走到出口，可能要拿钥匙），sequence=按顺序走（按编号/顺序经过格子，踩错就重来），typing=打字（打出字母/拼音/单词），jumpcount=数轴跳（在数字线上跳格子做加法或除法），unknown=无法归类',
    '- 只要出现"子弹/开枪/射击/弹幕"就是 shooter（哪怕作者同时说要躲）',
    '- "坚持N秒/活N秒/撑N秒" → seconds=N（survive/shooter 用）；"限时N秒" → timerLimit=N（collect 用）',
    '- 作者说"别太难/轻松" → softTags 加 relaxed；说"要高点回报/高分奖励" → high_rewards；说"冒险" → adventure',
    '- 只有作者明确说出的数值才填；没说的不要猜，交给程序补默认',
    '- 只有「平台根本不支持」的能力才用 unsupported，取值只能是：physics(物理) / network(联网) / publish(发布社区) / asset_upload(上传素材) / script(写代码) / patrol(巡逻)。注意：墙、迷宫、推箱子、打砖块都是**支持**的，不要写进 unsupported。不确定就**不要**写 unsupported',
    '- 作者说「不要X」是硬约束（「不要守卫」→ counts.guard=0；「不限时」→ timerEnabled=false），绝不能用 unsupported 表达',
    '- 未指定的数量/分值/布局/刷新节奏由平台按默认补全，**不要**为此澄清',
    '- 只有两种情况才 clarify：会改变玩法族的歧义，或作者的要求互相冲突',
    '- 作者说"越难越好/更难"时选更难的配方（不要 clarify）',
    '- 不要输出坐标、不要输出实体数量以外的结构、不要输出通过/成功之类的结论',
  ].join('\n');
}
