/**
 * AI 知识卡（AI 素养层）。
 *
 * 目的：让孩子**在做游戏的过程里遇到 AI 的真实特性**，而不是听一节"AI 科普课"。
 * 每一张卡都把"刚刚真发生了什么"翻译成一个 AI 概念：
 *
 *   模型说了原文里没有的东西 → 「AI 也会瞎说」
 *   系统反问了一句           → 「说清楚才算数」
 *   程序给出了选择理由       → 「可解释」
 *   同一句话两次结果一样     → 「确定性 / 可复现」
 *   只有一种字段能表达       → 「信息损耗」
 *   码可以粘回来核对         → 「可验证」
 *   词表是你填的             → 「数据决定行为」
 *
 * 硬约束：卡片上的**事实**全部来自程序（`Decision` / `droppedDetails` / `model`），
 * 不调用模型；因此卡片本身也可断言、可复现。模型的自由文本一个字都不进卡片。
 */
import type { Brief } from '../m0/brief.js';
import type { Catalogue } from '../m0/catalogue.js';
import type { Decision } from '../m0/select.js';
import { inferUnsupported, type DropDetail, type ModelBrief } from './brief-protocol.js';

export interface AiCard {
  /** 对应哪一课（config/ai-lessons.json 的 id） */
  readonly lessonId: string;
  readonly title: string;
  readonly concept: string;
  /** 刚刚真发生了什么（来自程序事实，一句话） */
  readonly evidence: string;
  /** 孩子可以马上做的小任务 */
  readonly task: string;
}

const TASK: Readonly<Record<string, string>> = {
  'AI-01': '把这句话改写成含「做什么 + 一个限制」，再生成一次。',
  'AI-02': '找出那条被忽略的字段，说出程序为什么忽略它。',
  'AI-03': '删掉一枚标签或改个数字，重新生成，说出变了什么。',
  'AI-04': '同一句话再生成一次，比较两次的结果是否一致。',
  'AI-05': '读一遍理由，指出哪一句说明了「为什么不是另一关」。',
  'AI-06': '说出你要求里有哪些是模型没法表达的。',
  'AI-07': '让同学打一遍，把他的挑战码粘进「比一比」。',
  'AI-08': '把词表换成课本上的词，重新生成。',
};

/**
 * 依据"刚刚发生的事"挑一张卡。
 *
 * 顺序有讲究：先讲"AI 出错"（最有教学价值、最容易被忽略），
 * 再讲"怎么协作"，最后讲"为什么这样设计"。
 */
export function buildAiCard(input: {
  readonly brief: Brief;
  readonly decision: Decision;
  readonly model: ModelBrief | null;
  readonly dropped: readonly DropDetail[];
  readonly restated: readonly string[];
  readonly catalogue: Catalogue;
}): AiCard {
  const { brief, decision, model, dropped, restated } = input;
  const concepts: Readonly<Record<string, readonly [string, string]>> = {
    'AI-01': ['说清楚才算数', 'AI 不会读心：你给的信息越具体，它越能落地'],
    'AI-02': ['AI 也会瞎说', '模型会自信地编出并不存在的东西；程序要能识别并丢掉'],
    'AI-03': ['AI 起草，你来决定', '人机协作：AI 给草稿，人保留最终决定权'],
    'AI-04': ['同一句话，同一个游戏', '确定性：同样的输入必须得到同样的结果，否则不能被信任'],
    'AI-05': ['为什么是这一关', '可解释：系统的选择要说得清依据'],
    'AI-06': ['你说的话，AI 只听到一部分', '信息损耗：模型只输出它被允许输出的那几种字段'],
    'AI-07': ['把 AI 的判断变成能检查的东西', '可验证：让机器的每一步都能被人核对'],
    'AI-08': ['你也能训练它', '数据决定行为：给它什么例子，它就学什么'],
  };
  const make = (lessonId: string, evidence: string): AiCard => {
    const [title, concept] = concepts[lessonId]!;
    return { lessonId, title, concept, evidence, task: TASK[lessonId] ?? '' };
  };

  // 0) 孩子要的东西超出平台能力（"会飞""联网"这类）：先讲"AI 只能听到一部分"
  const beyondCapability = inferUnsupported(brief.text);
  if (beyondCapability !== null && beyondCapability !== undefined) {
    const label: Record<string, string> = {
      physics: '自由物理（抛物线/刚体）', network: '联网对战', publish: '发布到社区',
      asset_upload: '上传自己的素材', script: '写代码', patrol: '巡逻的敌人',
    };
    return make('AI-06', `你要的是「${label[beyondCapability] ?? beyondCapability}」—— 这个平台表达不了，所以它不会假装能做。能力边界是设计出来的，不是模型笨。`);
  }
  // 1) 模型编了**实质性**字段：给了非零数值，但那个字段对这句需求毫无依据
  //    （小模型习惯把每个字段都填一遍；0/false 的占位已在归一化时当噪音过滤）
  //    它习惯性塞的 unsupported 单独降级成 AI-06，否则每张卡都长一样
  const fabricated = dropped.filter(item =>
    item.field !== 'unsupported'
    && (item.reason === 'no_evidence' || item.reason === 'not_applicable' || item.reason === 'out_of_range'));
  if (fabricated.length > 0) {
    const field = fabricated[0]!.field;
    return make('AI-02', `模型凭空给出了「${field}」${fabricated[0]!.detail === undefined ? '' : '（' + fabricated[0]!.detail + '）'}，但你的原话里没有这个要求 —— 程序把它丢掉了。`);
  }
  // 2) 程序按原文补了模型漏掉的东西（反向的不可靠）
  if (restated.length > 0) {
    return make('AI-02', '模型漏掉了你明确说过的要求，程序照着原文替你补上了 —— AI 的输出不是权威，原文才是。');
  }
  // 3) 系统反问而不是硬编一个游戏
  if (decision.action === 'clarify' || brief.clarify !== undefined) {
    const reason = decision.reasonCode === 'low_information' ? '这句话里没有能落地的约束'
      : decision.reasonCode === 'contradiction' ? '这条要求内部互相冲突'
        : decision.reasonCode === 'level_unsupported' ? '你要的关卡库里没有'
          : '还缺关键信息';
    return make('AI-01', `${reason}，所以系统反问你，而不是随便做一个游戏糊弄你。`);
  }
  // 3.5) 模型习惯性声称"不支持"（占位），但原文没有任何依据
  if (dropped.some(item => item.reason === 'no_evidence' && item.field === 'unsupported')) {
    return make('AI-06', '模型说这个玩法"不支持"什么，但你的原话里根本没有这个要求 —— 它只是在填空，程序没听。');
  }
  // 4) 给的字段超出能力范围（模型或文本说了它表达不了的东西）
  const notApplicable = dropped.filter(item => item.reason === 'not_applicable' && item.value !== 0 && item.value !== false);
  if (notApplicable.length > 0) {
    const field = notApplicable[0]?.field ?? '这个要求';
    return make('AI-06', `「${field}」这个玩法表达不了 —— 模型只能在同一批字段里说话，超出范围的就传不过来。`);
  }
  // 5) 有明确的"为什么是它"
  if ((decision.hardFiltered ?? []).length > 0 || (decision.modifiers ?? []).length > 0) {
    const excluded = (decision.hardFiltered ?? []).length;
    const changed = (decision.modifiers ?? []).length;
    return make('AI-05', `程序给出了理由：排除了 ${excluded} 个不合适的配方，按你的说法改了 ${changed} 处 —— 这些理由都可以被你核对。`);
  }
  // 6) 用默认值落地（最普通的一次）
  return make('AI-03', `AI 读出了「${decision.recipeId ?? brief.mode}」并直接做出来了 —— 但你可以改它：下面的标签就是 editable 的部分。`);
}

/** 一局结束后的卡：讲"可验证"与"数据"（这两件事只在玩完之后才看得见） */
export function buildResultAiCard(input: { readonly cleared: boolean; readonly moves: number }): AiCard {
  const concepts: Readonly<Record<string, readonly [string, string]>> = {
    'AI-07': ['把 AI 的判断变成能检查的东西', '可验证：让机器的每一步都能被人核对'],
    'AI-08': ['你也能训练它', '数据决定行为：给它什么例子，它就学什么'],
  };
  if (input.cleared) {
    const [title, concept] = concepts['AI-07']!;
    return {
      lessonId: 'AI-07', title, concept,
      evidence: `你用了 ${input.moves} 步通关。这段成绩可以变成一串码，别人粘回去看到的数和你一模一样 —— 因为它绑定了这一份游戏。`,
      task: TASK['AI-07'] ?? '',
    };
  }
  const [title, concept] = concepts['AI-08']!;
  return {
    lessonId: 'AI-08', title, concept,
    evidence: '这一局的题目来自一份"数据"（词表或关卡参数）。换一份数据，同一套规则就会出完全不同的题。',
    task: TASK['AI-08'] ?? '',
  };
}
