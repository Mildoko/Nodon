/**
 * M1：把「一句话」交给模型解析成结构化意图，再交回既有的 select / materialize。
 *
 * 边界（与 vault 的合同一致）：
 * - 模型不可信：输出必须通过 schema 校验；不合法就报错，不修补
 * - 模型只决定"要什么"，不决定"怎么实现"：配方选择、数量补足、布局、校验全部还在程序侧
 * - 模型可以拒答（unsupported / clarify），程序照做
 * - 传输层可替换：测试用 stub，线上用 Command Code provider；两者同一份协议
 */
import { inferLevelParams, inferTimer, inferWords, type Brief, type SoftTag } from '../m0/brief.js';
import { asksQuestion, ModelBriefError, modelBriefJsonSchema, normalizeModelBrief, parseModelBrief, promptContract, type DropDetail, type ModelBrief } from './brief-protocol.js';

export { asksQuestion };
export type Transport = (request: { readonly system: string; readonly user: string }) => Promise<string>;

export interface InterpretResult {
  readonly brief: Brief;
  /** 归一后的模型输出（已丢弃与玩法无关/越界的字段） */
  readonly model: ModelBrief;
  readonly raw: string;
  /** 程序丢掉了模型的哪些字段（审计用：不代表失败） */
  readonly dropped: readonly string[];
  /** 丢弃原因（给 UI 说"为什么忽略"，不靠模型自述） */
  readonly droppedDetails: readonly DropDetail[];
  /** 被程序按原文补回的字段 */
  readonly restated: readonly string[];
}

/** 模型输出 → 既有 Brief（补全程序侧必填字段；不覆盖模型显式给出的值）。 */
export function toBrief(model: ModelBrief, text: string): Brief {
  const softTags = (model.softTags ?? []) as SoftTag[];
  const counts = {
    ...(model.counts?.guard === undefined ? {} : { guard: model.counts.guard }),
    ...(model.counts?.normal === undefined ? {} : { normal: model.counts.normal }),
    ...(model.counts?.high === undefined ? {} : { high: model.counts.high }),
  };
  const primaryExperience = softTags.includes('adventure') ? 'adventure'
    : softTags.includes('dodge') ? 'dodge'
      : softTags.includes('relaxed') ? 'relaxed'
        : undefined;
  // 关卡参数与题组**从原文里抽**，不等模型给。
  // 原来这两件事只在 M0 的 parseBrief 里做，M1 的 toBrief 从来没调过：
  // 于是「用这些词：cat dog apple」被当成字母题、「四个箱子」永远抽不出箱子数，
  // 课程里「喂什么数据」和「参数也有范围」两节课实际上什么都没发生。
  // 这两个是**数据**不是意图，程序侧能确定性地读出来，也不该指望小模型。
  const level = inferLevelParams(text);
  // 时长同理：模型漏了就按原文补（原文说"不要限时"就显式关掉）
  const textTimer = inferTimer(text);
  const words = /(打字|拼音|字母|单词|识字|题组)/.test(text) ? inferWords(text) : undefined;
  return {
    text,
    authorized: true,
    mode: model.mode,
    ...(level.boxes === undefined ? {} : { boxes: level.boxes }),
    ...(level.keys === undefined ? {} : { keys: level.keys }),
    ...(level.brickRows === undefined ? {} : { brickRows: level.brickRows }),
    ...(level.step === undefined ? {} : { step: level.step }),
    ...(words === undefined ? {} : { words }),
    // 生存族只认 seconds；模型常把"30 秒"写进 timerLimit，这里做一次显式归一
    surviveSeconds: model.seconds
      ?? ((model.mode === 'survive' || model.mode === 'shooter') ? model.timerLimit : undefined),
    waves: model.waves,
    ...(model.goal === undefined ? {} : { goal: model.goal }),
    ...(model.normalValue === undefined ? {} : { normalValue: model.normalValue }),
    ...(model.highValue === undefined ? {} : { highValue: model.highValue }),
    ...(model.speed === undefined ? {} : { speed: model.speed }),
    ...(model.detectRadius === undefined ? {} : { detectRadius: model.detectRadius }),
    ...(model.timerEnabled === undefined ? {} : { timerEnabled: model.timerEnabled }),
    ...(model.timerLimit !== undefined ? { timerLimit: model.timerLimit }
      : textTimer === null ? { timerEnabled: false }
        : textTimer === undefined ? {} : { timerLimit: textTimer, timerEnabled: true }),
    counts,
    requiresGuard: counts.guard !== undefined && counts.guard > 0,
    positions: [],
    swaps: [],
    ...(model.presentation?.themeId === undefined
      ? {}
      : { presentation: { themeId: model.presentation.themeId, playerSkinId: 'snack_player_01' as const } }),
    softTags,
    ...(primaryExperience === undefined ? {} : { primaryExperience }),
    gentlePressure: false,
    lowInformation: false,
    degreeOnly: false,
    requiredActiveKinds: [],
    forbiddenKinds: [],
    minCounts: {},
    mechanisms: { required: [], forbidden: [], optional: [], descriptive: [] },
    ambiguities: [],
    ...(model.unsupported === undefined ? {} : { unsupported: model.unsupported }),
    ...(model.clarify === undefined ? {} : { clarify: 'model_clarify' }),
  };
}

export function buildRequest(text: string): { system: string; user: string } {
  return { system: promptContract(), user: `作者的需求：${text}` };
}

/** 一次 phase：调用传输层 → 校验 → 转 Brief。任何一步失败都抛错，不降级猜测。 */
export async function interpret(transport: Transport, text: string): Promise<InterpretResult> {
  const raw = await transport(buildRequest(text));
  const parsed = parseModelBrief(raw);
  const { brief: model, dropped, droppedDetails, restated } = normalizeModelBrief(parsed, text);
  const brief = toBrief(model, text);
  if (model.clarify !== undefined) {
    return { brief: { ...brief, ambiguities: ['model_clarify'] }, model, raw, dropped, droppedDetails, restated };
  }
  return { brief, model, raw, dropped, droppedDetails, restated };
}

/** 离线传输层：按输入文本查表，用于测试与无网络环境。 */
export function stubTransport(table: Readonly<Record<string, string>>): Transport {
  return async request => {
    const text = request.user.replace(/^作者的需求：/, '').trim();
    const reply = table[text];
    if (reply === undefined) throw new ModelBriefError('E_STUB_MISS', text);
    return reply;
  };
}

/**
 * 本地传输层（Ollama 原生 /api/chat）：**约束解码** + 关闭 thinking。
 *
 * 两个都必须开：
 * - `format: <json schema>` 让解码器只生成合法 JSON（小模型的关键，裸跑 schema 合规率只有三成）
 * - `think: false` 关掉思考链，否则 token 预算会被 thinking 吃光、content 返回空串
 */
export function ollamaTransport(options: {
  readonly baseUrl?: string; readonly model?: string; readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}): Transport {
  const baseUrl = (options.baseUrl ?? process.env.NODON_MODEL_BASE_URL ?? 'http://127.0.0.1:11434').replace(/\/$/, '');
  const model = options.model ?? process.env.NODON_MODEL_ID ?? '';
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 90_000;
  if (model === '') throw new ModelBriefError('E_MODEL_ENV', '需要 NODON_MODEL_ID（如 gemma4:e4b-it-qat）');
  return async request => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await doFetch(`${baseUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          stream: false,
          think: false,
          format: modelBriefJsonSchema(),
          options: { temperature: 0, num_predict: 1200, seed: 42 },
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.user },
          ],
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new ModelBriefError('E_MODEL_HTTP', String(response.status));
      const payload = await response.json() as { message?: { content?: string } };
      const content = payload.message?.content;
      if (typeof content !== 'string' || content.length === 0) throw new ModelBriefError('E_MODEL_EMPTY');
      return content;
    } finally {
      clearTimeout(timer);
    }
  };
}

/** 线上传输层：OpenAI 兼容的 chat completions（默认指向 Command Code provider）。 */
export function httpTransport(options: {
  readonly baseUrl?: string; readonly apiKey?: string; readonly model?: string;
  readonly fetchImpl?: typeof fetch; readonly timeoutMs?: number;
}): Transport {
  const baseUrl = (options.baseUrl ?? process.env.NODON_MODEL_BASE_URL ?? '').replace(/\/$/, '');
  const apiKey = options.apiKey ?? process.env.NODON_MODEL_API_KEY ?? '';
  const model = options.model ?? process.env.NODON_MODEL_ID ?? '';
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 45_000;
  if (baseUrl === '' || apiKey === '' || model === '') {
    throw new ModelBriefError('E_MODEL_ENV', '需要 NODON_MODEL_BASE_URL / NODON_MODEL_API_KEY / NODON_MODEL_ID');
  }
  return async request => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await doFetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          temperature: 0,
          stream: false,
          // 该模型会先输出 reasoning_content；预算太小会导致 content 为空
          max_tokens: 1200,
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.user },
          ],
        }),
        signal: controller.signal,
      });
      if (!response.ok) throw new ModelBriefError('E_MODEL_HTTP', String(response.status));
      const payload = await response.json() as { choices?: { message?: { content?: string } }[] };
      const content = payload.choices?.[0]?.message?.content;
      if (typeof content !== 'string' || content.length === 0) throw new ModelBriefError('E_MODEL_EMPTY');
      return content;
    } finally {
      clearTimeout(timer);
    }
  };
}
