/**
 * M1 模型 phase 的输出合同（P03 §8）。
 *
 * 设计原则：**模型只产出"意图"，不产出作品**。
 * - 输出是严格 JSON（未知字段直接拒），由 Ajv 校验后才允许进入程序层
 * - 数量/坐标/规则最终仍由 select + materialize 决定并校验，模型说"passed"也不算数
 * - 模型可以声明 unsupported / clarify，程序照做（不允许程序替模型猜）
 */
import { Ajv } from 'ajv';

export type ModelMode = 'collect' | 'survive' | 'shooter' | 'parkour' | 'defense' | 'unknown';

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
  mode: { enum: ['collect', 'survive', 'shooter', 'parkour', 'defense', 'unknown'] },
  // 可选字段：用 oneOf(有/无) 表达，避免 Ajv strict 下 required 全都要
});

/** 真正使用的宽松版 schema：mode 必填，其余可选且严格校验值域。 */
const sequentialSchema = {
  type: 'object',
  required: ['mode'],
  additionalProperties: false,
  properties: {
    mode: { enum: ['collect', 'survive', 'shooter', 'parkour', 'defense', 'unknown'] },
    goal: integer(1, 99),
    normalValue: integer(1, 3),
    highValue: integer(2, 9),
    speed: integer(20, 200),
    detectRadius: integer(60, 300),
    timerEnabled: { type: 'boolean' },
    timerLimit: integer(15, 120),
    // counts 允许只写部分字段（模型常常只知道其中一两类）
    counts: {
      type: 'object',
      additionalProperties: false,
      properties: { guard: integer(0, 2), normal: integer(0, 12), high: integer(0, 3) },
    },
    seconds: { type: 'number', minimum: 5, maximum: 300 },
    waves: { type: 'integer', minimum: 1, maximum: 20 },
    softTags: { type: 'array', maxItems: 6, uniqueItems: true,
      items: { enum: ['adventure', 'relaxed', 'dodge', 'high_rewards', 'rhythm', 'open_route'] } },
    presentation: object({ themeId: { enum: ['theme_snack', 'theme_r0_contrast'] } }),
    // 必须是受控枚举：自由文本会让程序无法归类、也无法对应到既有 reasonCode
    unsupported: { enum: ['walls', 'physics', 'network', 'publish', 'asset_upload', 'script', 'patrol', 'other'] },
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
  if (!validate(value)) {
    const detail = (validate.errors ?? []).map(item => `${item.instancePath || '/'} ${item.message ?? ''}`).join('; ');
    throw new ModelBriefError('E_MODEL_SCHEMA', detail);
  }
  const brief = value as ModelBrief;
  // 语义一致性：自相矛盾的输出直接拒（不是"取其一"）
  if (brief.mode === 'parkour' || brief.mode === 'defense') {
    if (brief.counts?.guard !== undefined || brief.timerEnabled !== undefined) {
      throw new ModelBriefError('E_MODEL_CONTRADICTION', `${brief.mode} 不接受守卫/计时`);
    }
  }
  if (brief.unsupported !== undefined && brief.clarify !== undefined) {
    throw new ModelBriefError('E_MODEL_CONTRADICTION', 'unsupported 与 clarify 不能同时出现');
  }
  return brief;
}

/** 给模型的合同说明（与 schema 同源，避免两份事实）。 */
export function promptContract(): string {
  return [
    '你是儿童游戏创作平台的意图解析器。只输出 JSON，不要解释、不要 markdown。',
    '把作者的中文需求解析成下面这个结构（未知字段一律不许出现）：',
    JSON.stringify(sequentialSchema, null, 0),
    '规则：',
    '- mode：collect=收集达分，survive=坚持N秒不被抓，shooter=守卫开枪（坚持N秒），parkour=跳跃到终点，defense=守卫战（活过波次），unknown=无法归类',
    '- 只有作者明确说出的数值才填；没说的不要猜，交给程序补默认',
    '- 只有「平台根本不支持」的能力才用 unsupported，取值只能是：walls(墙/迷宫) / physics(物理) / network(联网) / publish(发布社区) / asset_upload(上传素材) / script(写代码) / patrol(巡逻) / other',
    '- 作者说「不要X」是硬约束（「不要守卫」→ counts.guard=0；「不限时」→ timerEnabled=false），绝不能用 unsupported 表达',
    '- 未指定的数量/分值/布局/刷新节奏由平台按默认补全，**不要**为此澄清',
    '- 只有两种情况才 clarify：会改变玩法族的歧义，或作者的要求互相冲突',
    '- 作者说"越难越好/更难"时选更难的配方（不要 clarify）',
    '- 不要输出坐标、不要输出实体数量以外的结构、不要输出通过/成功之类的结论',
  ].join('\n');
}
