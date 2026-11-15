import { assertJson, cloneJson, parseStrictJson } from './json.js';
import { semanticHash } from './hash.js';
import { checkDocument, schemaErrors } from './schema.js';
import { DomainError, type Document, type EntityKind, type ValidationError } from './types.js';

export type DocumentValidation = { valid: true; document: Document; errors: [] } | { valid: false; errors: ValidationError[] };
export const ENTITY_RADII: Readonly<Record<EntityKind, number>> = Object.freeze({ player: 12, guard: 14, normal: 10, high: 10 });
export function validateDocument(input: unknown): DocumentValidation {
  try { assertJson(input); } catch (error) {
    if (error instanceof DomainError) return { valid: false, errors: error.errors };
    throw error;
  }
  if (!checkDocument(input)) return { valid: false, errors: schemaErrors(checkDocument.errors) };
  const doc = input as Document; const errors: ValidationError[] = [];
  const add = (code: string, path: string, message: string): void => { errors.push({ code, path, message }); };
  for (const [field, maximum] of [['title', 40], ['instructions', 200], ['authorNote', 120], ['designIntent', 120]] as const) {
    const text = doc.project[field];
    if (text !== null && text.length > maximum) add('E_TEXT_LENGTH', `/project/${field}`, `Maximum ${maximum} UTF-16 code units`);
  }
  const counts: Record<EntityKind, number> = { player: 0, guard: 0, normal: 0, high: 0 }; const ids = new Set<string>();
  const entities = doc.project.scene.entities;
  entities.forEach((entity, index) => {
    counts[entity.kind]++;
    if (ids.has(entity.id)) add('E_DUPLICATE_ID', `/project/scene/entities/${index}/id`, 'Entity ID must be unique');
    ids.add(entity.id);
    for (let j = 0; j < index; j++) {
      const other = entities[j]; if (!other) continue;
      const minimum = ENTITY_RADII[entity.kind] + ENTITY_RADII[other.kind] + 4;
      if ((entity.x - other.x) ** 2 + (entity.y - other.y) ** 2 < minimum ** 2) add('E_ENTITY_SPACING', `/project/scene/entities/${index}`, `Too close to ${other.id}`);
    }
  });
  if (counts.player !== 1) add('E_ENTITY_COUNT', '/project/scene/entities', 'Exactly one player required');
  for (const [kind, maximum] of [['guard', 2], ['normal', 12], ['high', 3]] as const) {
    if (counts[kind] > maximum) add('E_ENTITY_COUNT', '/project/scene/entities', `${kind} count exceeds ${maximum}`);
  }
  if (doc.runtimeVersion === 'collect-chase@1') {
    const rules = doc.project.rules;
    if (rules.rewards.highValue <= rules.rewards.normalValue) {
      add('E_REWARD_ORDER', '/project/rules/rewards/highValue', 'highValue must exceed normalValue');
    }
    if (rules.goal.targetScore > rules.rewards.highValue * counts.high + rules.rewards.normalValue * counts.normal && counts.normal + counts.high === 0) {
      // 无奖励时目标分必然不可达，交给 playability 报 E_NO_REWARD
    }
  } else if (doc.runtimeVersion === 'defense@1') {
    const scene = doc.project.scene as { towers?: { id: string; x: number; y: number }[] };
    const towers = scene.towers ?? [];
    if (towers.length === 0) add('E_NO_TOWER', '/project/scene/towers', 'defense 至少需要一座炮塔');
    const towerIds = new Set<string>();
    for (const [index, tower] of towers.entries()) {
      if (towerIds.has(tower.id)) add('E_DUPLICATE_ID', `/project/scene/towers/${index}/id`, 'Tower ID must be unique');
      towerIds.add(tower.id);
    }
    if (counts.guard + counts.normal + counts.high > 0) add('E_DEFENSE_ENTITIES', '/project/scene/entities', 'defense 只允许玩家实体');
  } else if (doc.runtimeVersion === 'parkour@1') {
    const scene = doc.project.scene as { platforms?: { id: string; x: number; y: number; w: number; h: number }[] };
    const platforms = scene.platforms ?? [];
    if (platforms.length === 0) add('E_NO_PLATFORM', '/project/scene/platforms', 'parkour 至少需要一个平台');
    const ids = new Set<string>();
    for (const [index, platform] of platforms.entries()) {
      if (ids.has(platform.id)) add('E_DUPLICATE_ID', `/project/scene/platforms/${index}/id`, 'Platform ID must be unique');
      ids.add(platform.id);
      if (![platform.x, platform.y, platform.w, platform.h].every(Number.isSafeInteger)) {
        add('E_PLATFORM_SHAPE', `/project/scene/platforms/${index}`, 'Platform must use safe integers');
      }
      if (platform.w <= 0 || platform.h <= 0) add('E_PLATFORM_SHAPE', `/project/scene/platforms/${index}`, 'Platform size must be positive');
    }
    if (counts.normal + counts.high + counts.guard > 0) add('E_PARKOUR_ENTITIES', '/project/scene/entities', 'parkour 只允许玩家实体');
  } else if (doc.runtimeVersion === 'survive@1' || doc.runtimeVersion === 'survive-shooter@1') {
    // 生存模式：必须有威胁，否则"活下来"没有意义
    if (counts.guard < 1) add('E_NO_THREAT', '/project/scene/entities', 'survive 模式至少需要 1 个守卫');
    if (counts.normal + counts.high > 0) add('E_SURVIVE_NO_REWARD', '/project/scene/entities', 'survive 模式不领取奖励');
  }
  if (errors.length) return { valid: false, errors };
  const document = cloneJson(doc); document.project.semanticHash = semanticHash(document);
  return { valid: true, document, errors: [] };
}
export function assertDocument(input: unknown): Document {
  const result = validateDocument(input);
  if (!result.valid) throw new DomainError(result.errors[0]?.code ?? 'E_DOCUMENT', result.errors);
  return result.document;
}
export function parseDocument(text: string): Document { return assertDocument(parseStrictJson(text)); }
export function validatePlayability(doc: Document): { playable: boolean; totalScore: number; rewardCount: number; errors: ValidationError[] } {
  const valid = validateDocument(doc);
  if (!valid.valid) return { playable: false, totalScore: 0, rewardCount: 0, errors: valid.errors };
  const { entities } = valid.document.project.scene;
  const errors: ValidationError[] = [];
  let totalScore = 0, rewardCount = 0;
  if (valid.document.runtimeVersion === 'defense@1') {
    const towers = (valid.document.project.scene as { towers?: unknown[] }).towers ?? [];
    if (towers.length === 0) errors.push({ code: 'E_NO_TOWER', path: '/project/scene/towers', message: '守卫战至少需要一座炮塔' });
    return { playable: errors.length === 0, totalScore: 0, rewardCount: 0, errors };
  }
  if (valid.document.runtimeVersion === 'parkour@1') {
    const platforms = (valid.document.project.scene as { platforms?: unknown[] }).platforms ?? [];
    if (platforms.length === 0) errors.push({ code: 'E_NO_PLATFORM', path: '/project/scene/platforms', message: '跑酷至少需要一个平台' });
    return { playable: errors.length === 0, totalScore: 0, rewardCount: 0, errors };
  }
  if (valid.document.runtimeVersion === 'survive@1' || valid.document.runtimeVersion === 'survive-shooter@1') {
    // 生存模式的可玩性 = 有威胁（守卫数量已由结构校验保证）
    return { playable: true, totalScore: 0, rewardCount: 0, errors };
  }
  const { rules } = valid.document.project;
  for (const entity of entities) {
    if (entity.kind === 'normal' || entity.kind === 'high') { rewardCount++; totalScore += entity.kind === 'normal' ? rules.rewards.normalValue : rules.rewards.highValue; }
  }
  if (!rewardCount) errors.push({ code: 'E_NO_REWARD', path: '/project/scene/entities', message: 'At least one reward required for play' });
  if (rules.goal.targetScore > totalScore) errors.push({ code: 'E_UNREACHABLE_GOAL', path: '/project/rules/goal/targetScore', message: 'Target exceeds total reward score' });
  return { playable: errors.length === 0, totalScore, rewardCount, errors };
}
