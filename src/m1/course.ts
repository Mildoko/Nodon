/**
 * 课程推进逻辑（纯函数，可被脚本断言）。
 *
 * 为什么要单独成模块：界面上"下一步"该不该亮，是产品里最容易做错的东西——
 * 亮了但没做完，孩子会一路点过去；永远不亮，孩子会卡死。
 * 所以门控规则必须是数据 + 纯函数，而不是散在页面里的一堆 if。
 */
import type { Brief } from '../m0/brief.js';
import { parseBrief } from '../m0/brief.js';

export type StepType = 'read' | 'do' | 'reflect';
export type StepAction = 'generate' | 'remix' | 'audit' | 'play';

export interface CourseStep {
  readonly id: string;
  readonly type: StepType;
  readonly title?: string;
  readonly body?: string;
  /** do 步骤要做的动作 */
  readonly action?: StepAction;
  /** generate 步骤预填的那句话 */
  readonly text?: string;
  readonly prompt?: string;
  readonly button?: string;
  /** 这一步预期"做不成"（用来说明反例，例如含糊需求会被反问） */
  readonly expectFailure?: boolean;
  readonly feedback: string;
}
export interface CourseUnit {
  readonly id: string;
  readonly title: string;
  readonly subject: string;
  readonly goal: string;
  readonly steps: readonly CourseStep[];
}
export interface Course {
  readonly courseVersion: 'nodon-course@1';
  readonly units: readonly CourseUnit[];
}

/** 界面发给推进逻辑的"刚刚发生了什么" */
export type CourseEvent =
  | { readonly kind: 'click' }
  | { readonly kind: 'generate'; readonly ok: boolean }
  | { readonly kind: 'remix'; readonly ok: boolean }
  | { readonly kind: 'audit' }
  | { readonly kind: 'play' };

export interface CourseState {
  readonly unitIndex: number;
  readonly stepIndex: number;
  readonly done: readonly string[];
}

export function initialCourseState(): CourseState {
  return { unitIndex: 0, stepIndex: 0, done: [] };
}

export function currentStep(course: Course, state: CourseState): { unit: CourseUnit; step: CourseStep } | null {
  const unit = course.units[state.unitIndex];
  if (unit === undefined) return null;
  const step = unit.steps[state.stepIndex];
  if (step === undefined) return null;
  return { unit, step };
}

/**
 * 门控：这一步允许不允许进入下一步。
 *
 * - read / reflect：点一下就算完成（它们是讲解，没有可验证的动作）
 * - do + generate：必须真的生成成功；标了 expectFailure 的必须真的失败
 * - do + remix：必须真的重新生成成功
 * - do + audit：必须真的答了题（对错不重要，重要的是真的看了一遍）
 * - do + play：孩子自己确认玩过（无法自动判定，明确标注为自述）
 */
export function stepSatisfied(step: CourseStep, event: CourseEvent, context: { readonly auditAnswered?: boolean } = {}): boolean {
  if (step.type === 'read' || step.type === 'reflect') return event.kind === 'click';
  switch (step.action) {
    case 'generate': {
      if (event.kind !== 'generate') return false;
      return step.expectFailure === true ? event.ok === false : event.ok === true;
    }
    case 'remix': return event.kind === 'remix' && event.ok === true;
    case 'audit': return event.kind === 'audit' && context.auditAnswered === true;
    case 'play': return event.kind === 'play';
    default: return false;
  }
}

/** 推进一步；不满足门控就原地不动（返回同一个 state，便于断言"点不动"） */
export function advanceCourse(course: Course, state: CourseState, event: CourseEvent, context: { readonly auditAnswered?: boolean } = {}): CourseState {
  const current = currentStep(course, state);
  if (current === null) return state;
  if (!stepSatisfied(current.step, event, context)) return state;
  const done = state.done.includes(current.step.id) ? state.done : [...state.done, current.step.id];
  const nextStepIndex = state.stepIndex + 1;
  if (nextStepIndex < current.unit.steps.length) {
    return { unitIndex: state.unitIndex, stepIndex: nextStepIndex, done };
  }
  const nextUnitIndex = state.unitIndex + 1;
  if (nextUnitIndex < course.units.length) {
    return { unitIndex: nextUnitIndex, stepIndex: 0, done };
  }
  // 全部完成：停在最后一步（界面据此显示"课程完成"）
  return { unitIndex: state.unitIndex, stepIndex: state.stepIndex, done };
}

export function isCourseComplete(course: Course, state: CourseState): boolean {
  const total = course.units.reduce((sum, unit) => sum + unit.steps.length, 0);
  return state.done.length >= total;
}

export function progressText(course: Course, state: CourseState): string {
  const total = course.units.reduce((sum, unit) => sum + unit.steps.length, 0);
  return `${Math.min(state.done.length + 1, total)} / ${total}`;
}

/**
 * 课程里出现的句子必须能被识别（否则孩子照着做也做不出来）。
 * `expectFailure` 的步骤反过来要求：这句话必须真的落不了地。
 */
export function validateCourse(course: Course): string[] {
  const problems: string[] = [];
  if (course.courseVersion !== 'nodon-course@1') problems.push(`未知的课程版本 ${String(course.courseVersion)}`);
  if (course.units.length === 0) problems.push('课程没有单元');
  const ids = new Set<string>();
  for (const [unitIndex, unit] of course.units.entries()) {
    if (!unit.id || !unit.title || !unit.goal) problems.push(`第 ${unitIndex + 1} 单元缺少 id/title/goal`);
    if (unit.steps.length === 0) problems.push(`${unit.id} 没有步骤`);
    // 每一课都要以"回味一句"收尾，这是教案的固定结构
    const last = unit.steps[unit.steps.length - 1];
    if (last !== undefined && last.type !== 'reflect') problems.push(`${unit.id} 最后一步必须是 reflect（这一课记住一句）`);
    for (const step of unit.steps) {
      if (ids.has(step.id)) problems.push(`步骤 id 重复：${step.id}`);
      ids.add(step.id);
      if (!step.feedback) problems.push(`${step.id} 缺少反馈文本（每步都必须有反馈）`);
      if (step.type === 'do' && step.action === undefined) problems.push(`${step.id} 是 do 但没有 action`);
      if (step.type === 'do' && step.action === 'generate' && step.text === undefined) problems.push(`${step.id} 要生成但没有给句子`);
      if (step.type === 'read' || step.type === 'reflect') {
        if (!step.title || !step.body) problems.push(`${step.id} 讲解步骤缺 title/body`);
      }
    }
  }
  return problems;
}

/** 课程里所有"要生成"的句子，配合 expectFailure 一起给测试用 */
export function courseSentences(course: Course): { stepId: string; text: string; expectFailure: boolean }[] {
  const output: { stepId: string; text: string; expectFailure: boolean }[] = [];
  for (const unit of course.units) {
    for (const step of unit.steps) {
      if (step.action === 'generate' && step.text !== undefined) {
        output.push({ stepId: step.id, text: step.text, expectFailure: step.expectFailure === true });
      }
    }
  }
  return output;
}

/** 课程句子与规则解析器的一致性（只做粗判：能不能解析出授权与模式） */
export function briefOfCourseStep(text: string): Brief {
  return parseBrief(text);
}
