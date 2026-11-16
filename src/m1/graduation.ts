/**
 * 结业挑战与结业卡。
 *
 * 三题都**由程序判对错**，不靠人看：
 *   C1 说清楚   ：孩子写一句话 → 规则解析器 + select → 必须正好落到目标配方
 *   C2 抓幻觉   ：题目来自一次**真实的 E4B 输出**（作为 fixture 原样保存），选项由程序构造
 *   C3 你来改   ：从"2 个箱子"改标签到"3 个箱子" → materialize → 必须落到目标配方
 *
 * 为什么第二题用 fixture 而不是现场生成：结业挑战必须**可复现**
 * （同一个孩子今天做和明天做，题目一样）。所以把一次真实输出冻结下来，
 * 而不是每次去问模型——这与"题目必须来自真实发生"并不矛盾：它真的发生过，只是被固定了。
 */
import { loadCatalogue } from '../m0/catalogue.js';
import { parseBrief } from '../m0/brief.js';
import { select } from '../m0/select.js';
import { materialize } from '../m0/materialize.js';
import { buildAuditQuiz, type AuditQuiz } from './audit-quiz.js';
import { crc32, encodeSaveCode, gameIdOf } from '../runtime/save.js';
import { normalizeModelBrief, parseModelBrief } from './brief-protocol.js';

export interface GraduationExpect {
  readonly kind: 'recipe' | 'fabricatedField';
  readonly recipeId?: string;
  readonly field?: string;
}
export interface GraduationTask {
  readonly id: string;
  readonly title: string;
  readonly prompt: string;
  readonly hint?: string;
  readonly fixtureModel?: string;
  readonly fixtureText?: string;
  readonly startText?: string;
  readonly startEdits?: Readonly<Record<string, number | boolean | string | null>>;
  readonly expect: GraduationExpect;
}
export interface Graduation {
  readonly version: 'nodon-graduation@1';
  readonly tasks: readonly GraduationTask[];
}
export interface TaskResult {
  readonly pass: boolean;
  readonly reason: string;
}

const catalogue = loadCatalogue('config/recipe-catalogue.json');

/** C1：一句话必须正好落到目标配方（说得含糊会被反问；说得偏会落到别的关） */
export function checkClearRequest(text: string, expectedRecipeId: string): TaskResult {
  const trimmed = String(text ?? '').trim();
  if (trimmed === '') return { pass: false, reason: '还没有写句子' };
  const brief = parseBrief(trimmed);
  const decision = select(catalogue, brief);
  if (decision.action !== 'proceed') {
    return { pass: false, reason: '它做不出来（' + String(decision.reasonCode ?? decision.action) + '）：再具体一点' };
  }
  if (decision.recipeId !== expectedRecipeId) {
    return { pass: false, reason: `它做出来的是 ${decision.recipeId ?? '别的关'}，不是要的那一关` };
  }
  try {
    materialize(catalogue, brief, decision);
  } catch (error) {
    return { pass: false, reason: '这一关做不出来：' + (error as Error).message.slice(0, 60) };
  }
  return { pass: true, reason: `说清楚了：正好落到 ${expectedRecipeId}` };
}

/** C2：用一段真实的模型输出构造题目，孩子必须点出那条编造的字段 */
export function buildGraduationQuiz(task: GraduationTask): AuditQuiz | null {
  if (task.fixtureModel === undefined || task.fixtureText === undefined) return null;
  const brief = parseBrief(task.fixtureText);
  const decision = select(catalogue, brief);
  const normalized = normalizeModelBrief(parseModelBrief(task.fixtureModel), task.fixtureText);
  return buildAuditQuiz({
    brief, model: normalized.brief, dropped: normalized.droppedDetails, catalogue,
    ...(decision.recipeId === undefined ? {} : { recipeId: decision.recipeId }),
  });
}
export function checkHallucination(task: GraduationTask, chosenField: string): TaskResult {
  const quiz = buildGraduationQuiz(task);
  if (quiz === null) return { pass: false, reason: '这一题没有题目（fixture 缺失）' };
  const answer = quiz.options.find(option => option.fabricated);
  if (answer === undefined) return { pass: false, reason: '这一题没有正确答案' };
  if (chosenField !== answer.field) {
    return { pass: false, reason: `不是这一条。它是真的：${quiz.options.find(option => option.field === chosenField)?.explain ?? '（未知）'}` };
  }
  return { pass: true, reason: answer.explain };
}

/** C3：从给定起点改标签，必须落到目标配方（程序判定，不看孩子怎么说） */
export function checkRemix(
  startText: string, edits: Readonly<Record<string, number | boolean | string | null>>, expectedRecipeId: string,
): TaskResult {
  const brief = parseBrief(startText);
  const merged = { ...brief, ...edits } as typeof brief;
  const decision = select(catalogue, merged);
  if (decision.action !== 'proceed') {
    return { pass: false, reason: '这组改动做不出来：' + String(decision.reasonCode ?? decision.action) };
  }
  if (decision.recipeId !== expectedRecipeId) {
    return { pass: false, reason: `改出来的是 ${decision.recipeId ?? '别的关'}，还不是要的那一关` };
  }
  return { pass: true, reason: `改对了：${expectedRecipeId}` };
}

// ---- 学习记录与结业卡 ----

export interface LearningRecord {
  /** 结业所属范围（例如「单元一 · AI 协作」）；省略时按整门课程算 */
  readonly scopeGroup?: string;
  /** 该范围内的已学课数 */
  readonly unitsDone: number;
  /** 该范围内的总课数 */
  readonly unitsTotal: number;
  readonly auditCaught: number;
  readonly auditTried: number;
  /** 三题是否全部通过 */
  readonly graduated: boolean;
  /** 结业时的游戏成绩（用于生成可核对的挑战码） */
  readonly scoreMoves: number;
  readonly scoreTicks: number;
  readonly gameSemanticHash: string;
}

/**
 * 校验短码：整串成绩码的 CRC32 前 8 位，写成 XXXX-XXXX。
 *
 * 它**只防抄错，不防伪造**——没有后端，任何人都能编一串码。
 * 所以它的用途是：孩子在任务单上抄这 8 位，教师把长码粘进核验页，
 * 对一眼短码是否一致，就知道"有没有抄错"。
 * （要防伪造必须有后端签名，这与"离线单文件"是互斥的，我们不假装有。）
 */
export function shortCheckOf(code: string): string {
  const crc = crc32(String(code).trim());
  return `${crc.slice(0, 4)}-${crc.slice(4, 8)}`.toUpperCase();
}

export interface GraduationCard {
  readonly title: string;
  readonly lines: readonly string[];
  /** 可粘贴给别人的码：绑定这一份游戏 + 这次结业的成绩 */
  readonly code: string;
  /** 抄在任务单上的 8 位校验短码（只防抄错） */
  readonly shortCheck: string;
  /** 卡片正文（可截图/可复制） */
  readonly text: string;
}

/**
 * 结业卡：**可核对的部分**（挑战码，绑定作品与成绩）与**自述的部分**（课程统计）分开写，
 * 因为前者能被别人粘回去验证，后者只能靠本地记录。卡片上如实标明，不混在一起冒充证据。
 */
export function buildGraduationCard(record: LearningRecord): GraduationCard {
  const accuracy = record.auditTried === 0 ? '—' : `${record.auditCaught}/${record.auditTried}`;
  const gameId = gameIdOf(record.gameSemanticHash);
  const code = encodeSaveCode({
    v: 1, kind: 'challenge', game: gameId,
    score: { moves: record.scoreMoves, ticks: record.scoreTicks, cleared: record.graduated },
  });
  const shortCheck = shortCheckOf(code);
  // 结业只针对某个单元：卡面必须写那个单元，而不是整门课程的课数
  // （曾经写成"完成全部 12 课（5 / 12）"，自相矛盾）
  const scopeLabel = record.scopeGroup ?? '整门课程';
  const lines = [
    `结业：${record.graduated ? '已通过结业挑战（3/3）' : '未通过'}`,
    `${scopeLabel}：完成 ${record.unitsDone} / ${record.unitsTotal} 课`,
    `审核挑战：抓到 ${accuracy} 次 AI 编造`,
    `成绩码：${code}`,
    `校验短码：${shortCheck}`,
  ];
  const text = [
    '—— Nodon 结业卡 ——',
    ...lines,
    '',
    '成绩码可以粘回任意一份同款游戏里核对（它绑定了这份作品与这次成绩）。',
    `把校验短码 ${shortCheck} 抄到任务单上：老师用长码在核验页里一算，就知道有没有抄错。`,
    '课程与审核次数是本地记录，没有上传、也无法被外人验证；短码只防抄错，不防伪造。',
  ].join('\n');
  return { title: record.graduated ? 'AI 素养 · 结业证书' : '尚未结业', lines, code, shortCheck, text };
}

export function canStartGraduation(unitsDone: number, unitsTotal: number): boolean {
  return unitsTotal > 0 && unitsDone >= unitsTotal;
}
