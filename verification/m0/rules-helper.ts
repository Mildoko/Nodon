/**
 * 测试辅助：把 Document（可能是收集或生存）收窄成 collect-chase 规则。
 * 测试只对收集玩法断言 goal/rewards/timer 时用它；生存玩法用 surviveRules。
 */
import type { CollectChaseDocument, CollectChaseRules, Document, SurviveDocument, SurviveRules } from '../../src/domain/index.js';

export function collectRules(document: Document): CollectChaseRules {
  const typed = document as CollectChaseDocument;
  if (typed.runtimeVersion !== 'collect-chase@1') throw new Error('collectRules: 不是 collect-chase 文档');
  return typed.project.rules;
}
export function surviveRules(document: Document): SurviveRules {
  const typed = document as SurviveDocument;
  if (typed.runtimeVersion !== 'survive@1') throw new Error('surviveRules: 不是 survive 文档');
  return typed.project.rules;
}
