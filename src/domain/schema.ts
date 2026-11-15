import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv';
import { assertJson, escapePointer } from './json.js';
import { DomainError, type ValidationError } from './types.js';

const ajv = new Ajv({ allErrors: true, strict: true, coerceTypes: false, useDefaults: false, removeAdditional: false });
const object = (properties: Record<string, unknown>): object => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
/** 可选字段版本：required 只列必填项（用来给历史文档加新字段而不破兼容） */
const partialObject = (properties: Record<string, unknown>, required: readonly string[]): object =>
  ({ type: 'object', properties, required: [...required], additionalProperties: false });
const integer = (minimum: number, maximum: number, multipleOf = 1): object => ({ type: 'integer', minimum, maximum, multipleOf });
export const idSchema = { type: 'string', minLength: 1, maxLength: 96, pattern: '^[A-Za-z0-9][A-Za-z0-9._:-]*(?![\\s\\S])' };
export const uuidSchema = { type: 'string', pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?![\\s\\S])' };
export const revisionSchema = integer(0, Number.MAX_SAFE_INTEGER);
export const hashSchema = { type: 'string', pattern: '^sha256:[0-9a-f]{64}(?![\\s\\S])' };
export const coordinates = { x: integer(20, 940, 10), y: integer(20, 520, 10) };
const target = integer(1, 99); const speed = integer(20, 180, 10); const radius = integer(60, 300, 10);
export const rewardsSchema = object({ normalValue: integer(1, 3), highValue: integer(2, 9) });
export const timerSchema = object({ enabled: { type: 'boolean' }, limit: integer(15, 120, 5) });
export const presentationSchema = partialObject({ themeId: { enum: ['theme_snack', 'theme_r0_contrast'] }, playerSkinId: { const: 'snack_player_01' },
  artStyle: { enum: ['blocky-pixel', 'doodle', 'line', 'ink', 'sketch'] } }, ['themeId', 'playerSkinId']);
export const sceneSchema = object({ worldId: { const: 'rect_960_540' }, width: { const: 960 }, height: { const: 540 }, entities: {
  type: 'array', minItems: 1, maxItems: 18, items: object({ id: idSchema, kind: { enum: ['player', 'guard', 'normal', 'high'] }, ...coordinates }),
} });
export const guardsSchema = object({ speed, detectRadius: radius });
// goal.mode 可选：省略时等价于 'atLeast'，保证历史文档与冻结向量仍能通过校验
export const rulesSchema = { type: 'object', additionalProperties: false,
  required: ['goal', 'rewards', 'guards', 'timer'],
  properties: {
    goal: { type: 'object', additionalProperties: false, required: ['targetScore'],
      properties: { targetScore: target, mode: { enum: ['atLeast', 'exactly'] } } },
    rewards: rewardsSchema, guards: guardsSchema, timer: timerSchema,
  } };
/** 生存躲避：没有目标分/奖励，只有"活够 seconds 秒" */
export const surviveRulesSchema = object({ survive: object({ seconds: integer(10, 300, 5) }), guards: guardsSchema });
const bulletsSchema = object({
  speed: integer(80, 600, 10),
  radius: integer(2, 12),
  intervalTicks: integer(15, 300, 5),
  maxAlive: integer(1, 12),
  leadTicks: integer(0, 60),
});
export const shooterRulesSchema = object({ survive: object({ seconds: integer(10, 300, 5) }), guards: guardsSchema, bullets: bulletsSchema });
const platformSchema = object({
  id: idSchema,
  x: integer(0, 960 - 20),
  y: integer(0, 540 - 10),
  w: integer(20, 480),
  h: integer(10, 120),
});
export const parkourRulesSchema = object({
  parkour: object({
    gravity: integer(400, 3000, 50),
    jumpVelocity: integer(200, 900, 10),
    moveSpeed: integer(80, 420, 10),
    goalX: integer(100, 940, 10),
    timeLimitTicks: integer(0, 7200),
  }),
});
const parkourSceneSchema = object({ worldId: { const: 'rect_960_540' }, width: { const: 960 }, height: { const: 540 }, entities: { type: 'array', minItems: 1, maxItems: 18, items: object({ id: idSchema, kind: { enum: ['player', 'guard', 'normal', 'high'] }, ...coordinates }) }, platforms: { type: 'array', minItems: 1, maxItems: 40, items: platformSchema } });
export const defenseRulesSchema = object({
  defend: object({
    waves: integer(1, 20),
    enemiesPerWave: integer(1, 12),
    enemyHp: integer(1, 20),
    enemySpeed: integer(40, 200, 10),
    spawnIntervalTicks: integer(15, 180, 5),
    hp: integer(1, 10),
    tower: object({ damage: integer(1, 10), range: integer(80, 420, 10), cooldownTicks: integer(15, 240, 5), projectileSpeed: integer(120, 720, 20) }),
  }),
});
const towerSchema = object({ id: idSchema, x: integer(20, 940, 10), y: integer(20, 520, 10) });
const defenseSceneSchema = object({ worldId: { const: 'rect_960_540' }, width: { const: 960 }, height: { const: 540 }, entities: { type: 'array', minItems: 1, maxItems: 4, items: object({ id: idSchema, kind: { enum: ['player', 'guard', 'normal', 'high'] }, ...coordinates }) }, towers: { type: 'array', minItems: 1, maxItems: 12, items: towerSchema } });
const sokobanRulesSchema = object({
  sokoban: object({ moveTicks: integer(4, 40), moveLimit: integer(0, 400) }),
});
const cellCoord = (maximum: number): object => ({ type: 'integer', minimum: 0, maximum });
const sokobanBoxSchema = object({ id: idSchema, col: cellCoord(15), row: cellCoord(8) });
/** 网格固定 16×9、格宽 60 ⇒ 正好 960×540（世界尺寸不变，渲染不用缩放换算） */
const sokobanSceneSchema = object({
  worldId: { const: 'rect_960_540' }, width: { const: 960 }, height: { const: 540 },
  entities: { type: 'array', minItems: 1, maxItems: 1, items: object({ id: idSchema, kind: { const: 'player' }, ...coordinates }) },
  grid: object({ cols: { const: 16 }, rows: { const: 9 }, cell: { const: 60 } }),
  walls: { type: 'array', minItems: 8, maxItems: 120, items: { type: 'string', pattern: '^([0-9]|1[0-5]),[0-8](?![\s\S])' }, uniqueItems: true },
  boxes: { type: 'array', minItems: 1, maxItems: 6, items: sokobanBoxSchema },
  goals: { type: 'array', minItems: 1, maxItems: 6, items: sokobanBoxSchema },
});
const breakoutRulesSchema = object({
  breakout: partialObject({
    ballSpeed: integer(160, 720, 20),
    ballRadius: integer(4, 16),
    paddleWidth: integer(60, 240, 10),
    paddleSpeed: integer(180, 720, 20),
    lives: integer(1, 5),
    launchTicks: integer(0, 180, 10),
    match: { enum: ['any', 'prime'] },
  }, ['ballSpeed', 'ballRadius', 'paddleWidth', 'paddleSpeed', 'lives', 'launchTicks']),
});
// 砖块的宽高不要求 10 的倍数：砖阵按列宽 60 留 1px 间隙自然就是 58/24
const brickSchema = { type: 'object', additionalProperties: false,
  required: ['id', 'x', 'y', 'w', 'h'],
  properties: {
    id: idSchema, x: integer(0, 940), y: integer(0, 520),
    w: integer(20, 240), h: integer(10, 60),
    label: integer(1, 99),
  } };
const breakoutSceneSchema = object({
  worldId: { const: 'rect_960_540' }, width: { const: 960 }, height: { const: 540 },
  entities: { type: 'array', minItems: 1, maxItems: 1, items: object({ id: idSchema, kind: { const: 'player' }, ...coordinates }) },
  bricks: { type: 'array', minItems: 1, maxItems: 80, items: brickSchema },
});
const mazeRulesSchema = object({
  maze: object({ moveTicks: integer(4, 40), moveLimit: integer(0, 400), requireKeys: { type: 'boolean' } }),
});
const gridCell = object({ col: cellCoord(15), row: cellCoord(8) });
const mazeSceneSchema = object({
  worldId: { const: 'rect_960_540' }, width: { const: 960 }, height: { const: 540 },
  entities: { type: 'array', minItems: 1, maxItems: 1, items: object({ id: idSchema, kind: { const: 'player' }, ...coordinates }) },
  grid: object({ cols: { const: 16 }, rows: { const: 9 }, cell: { const: 60 } }),
  walls: { type: 'array', minItems: 8, maxItems: 120, items: { type: 'string', pattern: '^([0-9]|1[0-5]),[0-8](?![\s\S])' }, uniqueItems: true },
  exitCell: gridCell,
  keys: { type: 'array', minItems: 0, maxItems: 3, items: object({ id: idSchema, col: cellCoord(15), row: cellCoord(8) }) },
});
const sequenceRulesSchema = object({
  sequence: object({ moveTicks: integer(4, 40), moveLimit: integer(0, 400), strictness: { enum: ['reset', 'fail'] } }),
});
const sequenceSceneSchema = object({
  worldId: { const: 'rect_960_540' }, width: { const: 960 }, height: { const: 540 },
  entities: { type: 'array', minItems: 1, maxItems: 1, items: object({ id: idSchema, kind: { const: 'player' }, ...coordinates }) },
  grid: object({ cols: { const: 16 }, rows: { const: 9 }, cell: { const: 60 } }),
  walls: { type: 'array', minItems: 0, maxItems: 120, items: { type: 'string', pattern: '^([0-9]|1[0-5]),[0-8](?![\s\S])' }, uniqueItems: true },
  items: { type: 'array', minItems: 1, maxItems: 12, items: object({ id: idSchema, col: cellCoord(15), row: cellCoord(8), label: { type: 'string', minLength: 1, maxLength: 8 } }) },
});
const typingRulesSchema = object({
  typing: object({ targetCount: integer(1, 40), timeLimitTicks: integer(0, 7200), caseSensitive: { type: 'boolean' } }),
});
const typingSceneSchema = object({
  worldId: { const: 'rect_960_540' }, width: { const: 960 }, height: { const: 540 },
  entities: { type: 'array', minItems: 1, maxItems: 1, items: object({ id: idSchema, kind: { const: 'player' }, ...coordinates }) },
  items: { type: 'array', minItems: 1, maxItems: 40, items: partialObject({
    id: idSchema,
    display: { type: 'string', minLength: 1, maxLength: 24 },
    answer: { type: 'string', minLength: 1, maxLength: 24, pattern: '^[A-Za-z0-9 ]+$' },
    hint: { type: 'string', maxLength: 24 },
  }, ['id', 'display', 'answer']) },
});
const jumpcountRulesSchema = object({
  jumpcount: object({ maxJumps: integer(1, 20), jumpTicks: integer(4, 40), timeLimitTicks: integer(0, 7200) }),
});
const jumpcountSceneSchema = object({
  worldId: { const: 'rect_960_540' }, width: { const: 960 }, height: { const: 540 },
  entities: { type: 'array', minItems: 1, maxItems: 1, items: object({ id: idSchema, kind: { const: 'player' }, ...coordinates }) },
  line: object({ max: integer(4, 20), step: integer(1, 9) }),
  start: integer(0, 20),
  target: integer(0, 20),
  prompt: { type: 'string', minLength: 1, maxLength: 40 },
});
const projectBase = {
  projectId: idSchema, revision: revisionSchema, title: { type: 'string', minLength: 1 }, instructions: { type: 'string' },
  authorNote: { type: 'string' }, designIntent: { type: ['string', 'null'] }, sourceProject: { type: 'null' },
  scene: sceneSchema, presentation: presentationSchema, semanticHash: hashSchema,
};
const documentOf = (runtimeVersion: string, rules: object): object => object({
  formatVersion: { const: '3.0-review.3' }, runtimeVersion: { const: runtimeVersion }, catalogVersion: { const: 'workshop-core@1' },
  project: object({ ...projectBase, rules }),
});
/** 一族运行时：按 runtimeVersion 分支（新增玩法在这里加一支） */
export const documentSchema = { oneOf: [
  object({
    formatVersion: { const: '3.0-review.3' }, runtimeVersion: { const: 'jumpcount@1' }, catalogVersion: { const: 'workshop-core@1' },
    project: object({ ...projectBase, scene: jumpcountSceneSchema, rules: jumpcountRulesSchema }),
  }),
  object({
    formatVersion: { const: '3.0-review.3' }, runtimeVersion: { const: 'sequence@1' }, catalogVersion: { const: 'workshop-core@1' },
    project: object({ ...projectBase, scene: sequenceSceneSchema, rules: sequenceRulesSchema }),
  }),
  object({
    formatVersion: { const: '3.0-review.3' }, runtimeVersion: { const: 'typing@1' }, catalogVersion: { const: 'workshop-core@1' },
    project: object({ ...projectBase, scene: typingSceneSchema, rules: typingRulesSchema }),
  }),
  object({
    formatVersion: { const: '3.0-review.3' }, runtimeVersion: { const: 'breakout@1' }, catalogVersion: { const: 'workshop-core@1' },
    project: object({ ...projectBase, scene: breakoutSceneSchema, rules: breakoutRulesSchema }),
  }),
  object({
    formatVersion: { const: '3.0-review.3' }, runtimeVersion: { const: 'maze@1' }, catalogVersion: { const: 'workshop-core@1' },
    project: object({ ...projectBase, scene: mazeSceneSchema, rules: mazeRulesSchema }),
  }),
  object({
    formatVersion: { const: '3.0-review.3' }, runtimeVersion: { const: 'sokoban@1' }, catalogVersion: { const: 'workshop-core@1' },
    project: object({ ...projectBase, scene: sokobanSceneSchema, rules: sokobanRulesSchema }),
  }),
  object({
    formatVersion: { const: '3.0-review.3' }, runtimeVersion: { const: 'defense@1' }, catalogVersion: { const: 'workshop-core@1' },
    project: object({ ...projectBase, scene: defenseSceneSchema, rules: defenseRulesSchema }),
  }),
  object({
    formatVersion: { const: '3.0-review.3' }, runtimeVersion: { const: 'parkour@1' }, catalogVersion: { const: 'workshop-core@1' },
    project: object({ ...projectBase, scene: parkourSceneSchema, rules: parkourRulesSchema }),
  }),
  documentOf('collect-chase@1', rulesSchema),
  documentOf('survive@1', surviveRulesSchema),
  documentOf('survive-shooter@1', shooterRulesSchema),
] };
const op = (name: string, shape: object, extra = {}): object => object({ op: { const: name }, expectedValue: shape, value: shape, ...extra });
export const operationsSchema = { type: 'array', minItems: 1, maxItems: 3, items: { oneOf: [
  op('set_goal', target), op('set_reward_values', rewardsSchema), op('set_guard_speed', speed), op('set_detect_radius', radius),
  op('set_timer', timerSchema), op('move_entity', object(coordinates), { entityId: idSchema }), op('set_theme', presentationSchema),
] } };
const command = (name: string, props = {}): object => object({ type: { const: name }, ...props });
export const manualCommandSchema = { oneOf: [
  ...['title', 'instructions', 'authorNote'].map(field => command('set_text', { field: { const: field }, value: { type: 'string' } })),
  command('set_text', { field: { const: 'designIntent' }, value: { type: ['string', 'null'] } }),
  command('set_goal', { value: target }), command('set_reward_values', { value: rewardsSchema }), command('set_guard_speed', { value: speed }),
  command('set_detect_radius', { value: radius }), command('set_timer', { value: timerSchema }), command('set_theme', { value: presentationSchema }),
  command('move_entity', { entityId: idSchema, ...coordinates }), command('add_entity', { kind: { enum: ['guard', 'normal', 'high'] }, ...coordinates }),
  command('copy_entity', { entityId: idSchema, ...coordinates }), command('remove_entity', { entityId: idSchema }), command('undo'),
] };
export const envelopeSchema = object({ commandId: uuidSchema, sessionId: { type: 'string', minLength: 1 }, writerToken: { type: 'string', minLength: 1 },
  projectId: idSchema, expectedRevision: revisionSchema, command: manualCommandSchema });
export const candidateSchema = object({ projectId: idSchema, requestId: uuidSchema, baseRevision: revisionSchema, baseSemanticHash: hashSchema,
  runtimeVersion: { const: 'collect-chase@1' }, catalogVersion: { const: 'workshop-core@1' }, ruleRegistryVersion: { const: 'collect-chase-rules@1' },
  trialPolicyVersion: { const: 'collect-chase-candidate-trial@2' }, operations: operationsSchema,
  candidateState: object({ scene: sceneSchema, rules: rulesSchema, presentation: presentationSchema }),
});
export const checkDocument = ajv.compile(documentSchema);
export const checkOperations = ajv.compile(operationsSchema);
export const checkEnvelope = ajv.compile(envelopeSchema);
export const checkCandidate = ajv.compile(candidateSchema);
export function schemaErrors(errors: ErrorObject[] | null | undefined): ValidationError[] {
  return (errors ?? []).map(error => ({ code: 'E_SCHEMA', path: error.instancePath +
    (error.keyword === 'required' ? `/${escapePointer(String(error.params['missingProperty']))}` :
      error.keyword === 'additionalProperties' ? `/${escapePointer(String(error.params['additionalProperty']))}` : ''), message: error.message ?? 'Invalid value' }));
}
export function assertSchema(check: ValidateFunction, input: unknown): void {
  assertJson(input);
  if (!check(input)) throw new DomainError('E_SCHEMA', schemaErrors(check.errors));
}
