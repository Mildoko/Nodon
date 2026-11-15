export type EntityKind = 'player' | 'guard' | 'normal' | 'high';
export interface Entity { id: string; kind: EntityKind; x: number; y: number }
export interface Scene { worldId: 'rect_960_540'; width: 960; height: 540; entities: Entity[] }
/** 跑酷用的矩形平台（只属于 parkour@1 的场景） */
export interface Platform { id: string; x: number; y: number; w: number; h: number }
export interface ParkourScene extends Scene { platforms: Platform[] }
/** 守卫战里的炮塔（作者布置，运行时自动开火） */
export interface Tower { id: string; x: number; y: number }
export interface DefenseScene extends Scene { towers: Tower[] }
/** 推箱子：箱子与目标点都在网格上（col/row），墙用 "col,row" 字符串集合表示 */
export interface SokobanBox { id: string; col: number; row: number }
export interface SokobanGoal { id: string; col: number; row: number }
export interface SokobanGrid { cols: number; rows: number; cell: number }
export interface SokobanScene extends Scene { grid: SokobanGrid; walls: string[]; boxes: SokobanBox[]; goals: SokobanGoal[] }
/** 打砖块：砖块是矩形（与平台同一套 AABB），挡板也当作一个可移动的矩形 */
/** label：砖上的数字（质数砖块那关用；不写就是没编号） */
export interface Brick { id: string; x: number; y: number; w: number; h: number; label?: number }
export interface BreakoutScene extends Scene { bricks: Brick[] }
/** 迷宫：网格 + 墙体 + 出口（可选钥匙） */
export interface MazeScene extends Scene { grid: SokobanGrid; walls: string[]; exitCell: { col: number; row: number }; keys: { id: string; col: number; row: number }[] }
/** 顺序链：网格上的编号目标，必须按顺序踩 */
export interface SequenceItem { id: string; col: number; row: number; label: string }
export interface SequenceScene extends Scene { grid: SokobanGrid; walls: string[]; items: SequenceItem[] }
/** 打字：一条条题目，孩子把 answer 的字符打出来（汉字只要打拼音） */
export interface TypingItem { id: string; display: string; answer: string; hint?: string }
export interface TypingScene extends Scene { items: TypingItem[] }
/** 数轴跳跃：一条数字线，每次按固定步长跳，停在答案上确认 */
export interface JumpcountScene extends Scene { line: { max: number; step: number }; start: number; target: number; prompt: string }
export type RuntimeVersion = 'collect-chase@1' | 'survive@1' | 'survive-shooter@1' | 'parkour@1' | 'defense@1'
  | 'sokoban@1' | 'breakout@1' | 'maze@1' | 'sequence@1' | 'typing@1' | 'jumpcount@1';

/** 收集追逐（collect-chase@1）的规则 */
export interface CollectChaseRules {
  /** mode 省略 = 'atLeast'（历史行为，冻结向量不受影响）；'exactly' = 必须正好达到（多了就爆） */
  goal: { targetScore: number; mode?: 'atLeast' | 'exactly' };
  rewards: { normalValue: number; highValue: number };
  guards: { speed: number; detectRadius: number };
  timer: { enabled: boolean; limit: number };
}
/** 生存躲避（survive@1）的规则：没有奖励与目标分，只有"活够秒数" */
export interface SurviveRules {
  survive: { seconds: number };
  guards: { speed: number; detectRadius: number };
}
/** 兼容别名：现存的 AI 补丁/试验链只作用于 collect-chase */
export type Rules = CollectChaseRules;
/** 守卫开枪（survive-shooter@1）：子弹参数 */
export interface BulletRules {
  speed: number;          // 像素/秒
  radius: number;         // 子弹半径
  intervalTicks: number;  // 每多少 tick 发一发
  maxAlive: number;       // 同一守卫同时在场的子弹上限
  leadTicks: number;      // 提前量：0=瞄准当前位置，>0=按玩家速度预判
}
/** 跑酷（parkour@1）：重力 + 跳跃 + 平台，到达 goalX 即赢，掉出世界即输 */
export interface ParkourRules {
  parkour: {
    gravity: number;        // px/s²
    jumpVelocity: number;   // px/s（向上）
    moveSpeed: number;      // px/s（水平）
    goalX: number;          // 到达该 x 即胜利
    timeLimitTicks: number; // 0 = 不限时
  };
}
/** 守卫战（defense@1）：作者放炮塔，玩家操控英雄活过 N 波敌人 */
export interface DefenseRules {
  defend: {
    waves: number;
    enemiesPerWave: number;
    enemyHp: number;
    enemySpeed: number;
    spawnIntervalTicks: number;
    hp: number;
    tower: { damage: number; range: number; cooldownTicks: number; projectileSpeed: number };
  };
}
/** 推箱子（sokoban@1）：没有时间压力，只有步数上限（0=不限）与网格移动节奏 */
export interface SokobanRules {
  sokoban: {
    moveTicks: number;  // 每走一格需要多少 tick（12 ≈ 每秒 5 格）
    moveLimit: number;  // 0 = 不限步数
  };
}
/** 打砖块（breakout@1）：球速、挡板尺寸、命数 */
export interface BreakoutRules {
  breakout: {
    ballSpeed: number;      // px/s
    ballRadius: number;     // px
    paddleWidth: number;    // px
    paddleSpeed: number;    // px/s
    lives: number;
    launchTicks: number;    // 开局等多少 tick 后自动发球（0=立刻）
    /** 省略 = 'any'（打到就碎）；'prime' = 只有质数编号的砖能打碎，打错扣一条命 */
    match?: 'any' | 'prime';
  };
}
/** 迷宫（maze@1）：网格移动节奏 + 可选步数上限；有钥匙时必须先拿钥匙 */
export interface MazeRules {
  maze: {
    moveTicks: number;
    moveLimit: number;      // 0 = 不限
    requireKeys: boolean;
  };
}
/** 顺序链（sequence@1）：按编号顺序踩格子；踩错按 strictness 处理 */
export interface SequenceRules {
  sequence: {
    moveTicks: number;
    moveLimit: number;         // 0 = 不限
    strictness: 'reset' | 'fail'; // 踩错：清空重来 | 直接失败
  };
}
/** 打字（typing@1）：打满 targetCount 条即通关 */
export interface TypingRules {
  typing: {
    targetCount: number;       // 至少要打对几条
    timeLimitTicks: number;    // 0 = 不限时
    caseSensitive: boolean;    // 大小写是否要一致
  };
}
/** 数轴跳跃（jumpcount@1）：跳几次、几次之内必须停对 */
export interface JumpcountRules {
  jumpcount: {
    maxJumps: number;        // 最多跳几次（超过即失败）
    jumpTicks: number;       // 每次跳之间隔多少 tick
    timeLimitTicks: number;  // 0 = 不限时
  };
}
export interface ShooterRules {
  survive: { seconds: number };
  guards: { speed: number; detectRadius: number };
  bullets: BulletRules;
}
export type AnyRules = CollectChaseRules | SurviveRules | ShooterRules | ParkourRules | DefenseRules | SokobanRules
  | BreakoutRules | MazeRules | SequenceRules | TypingRules | JumpcountRules;
/** 四种美术风格：方块像素（默认）/ 涂鸦 / 简笔 / 钢笔 / 速写 */
export type ArtStyle = 'blocky-pixel' | 'doodle' | 'line' | 'ink' | 'sketch';
export interface Presentation {
  themeId: 'theme_snack' | 'theme_r0_contrast';
  playerSkinId: 'snack_player_01';
  /** 省略 = 'blocky-pixel'（历史文档不受影响） */
  artStyle?: ArtStyle;
}
export interface ProjectBase {
  projectId: string; revision: number; title: string; instructions: string; authorNote: string;
  designIntent: string | null; sourceProject: null; scene: Scene;
  presentation: Presentation; semanticHash: string;
}
export interface CollectChaseDocument {
  formatVersion: '3.0-review.3'; runtimeVersion: 'collect-chase@1'; catalogVersion: 'workshop-core@1';
  project: ProjectBase & { rules: CollectChaseRules };
}
export interface SurviveDocument {
  formatVersion: '3.0-review.3'; runtimeVersion: 'survive@1'; catalogVersion: 'workshop-core@1';
  project: ProjectBase & { rules: SurviveRules };
}
export interface DefenseDocument {
  formatVersion: '3.0-review.3'; runtimeVersion: 'defense@1'; catalogVersion: 'workshop-core@1';
  project: Omit<ProjectBase, 'scene'> & { scene: DefenseScene; rules: DefenseRules };
}
export interface ParkourDocument {
  formatVersion: '3.0-review.3'; runtimeVersion: 'parkour@1'; catalogVersion: 'workshop-core@1';
  project: Omit<ProjectBase, 'scene'> & { scene: ParkourScene; rules: ParkourRules };
}
export interface SokobanDocument {
  formatVersion: '3.0-review.3'; runtimeVersion: 'sokoban@1'; catalogVersion: 'workshop-core@1';
  project: Omit<ProjectBase, 'scene'> & { scene: SokobanScene; rules: SokobanRules };
}
export interface BreakoutDocument {
  formatVersion: '3.0-review.3'; runtimeVersion: 'breakout@1'; catalogVersion: 'workshop-core@1';
  project: Omit<ProjectBase, 'scene'> & { scene: BreakoutScene; rules: BreakoutRules };
}
export interface MazeDocument {
  formatVersion: '3.0-review.3'; runtimeVersion: 'maze@1'; catalogVersion: 'workshop-core@1';
  project: Omit<ProjectBase, 'scene'> & { scene: MazeScene; rules: MazeRules };
}
export interface SequenceDocument {
  formatVersion: '3.0-review.3'; runtimeVersion: 'sequence@1'; catalogVersion: 'workshop-core@1';
  project: Omit<ProjectBase, 'scene'> & { scene: SequenceScene; rules: SequenceRules };
}
export interface TypingDocument {
  formatVersion: '3.0-review.3'; runtimeVersion: 'typing@1'; catalogVersion: 'workshop-core@1';
  project: Omit<ProjectBase, 'scene'> & { scene: TypingScene; rules: TypingRules };
}
export interface JumpcountDocument {
  formatVersion: '3.0-review.3'; runtimeVersion: 'jumpcount@1'; catalogVersion: 'workshop-core@1';
  project: Omit<ProjectBase, 'scene'> & { scene: JumpcountScene; rules: JumpcountRules };
}
export interface ShooterDocument {
  formatVersion: '3.0-review.3'; runtimeVersion: 'survive-shooter@1'; catalogVersion: 'workshop-core@1';
  project: ProjectBase & { rules: ShooterRules };
}
/** 作品是一族运行时里的一个：按 runtimeVersion 判别 */
export type Document = CollectChaseDocument | SurviveDocument | ShooterDocument | ParkourDocument | DefenseDocument
  | SokobanDocument | BreakoutDocument | MazeDocument | SequenceDocument | TypingDocument | JumpcountDocument;
export const isCollectChase = (document: Document): document is CollectChaseDocument =>
  document.runtimeVersion === 'collect-chase@1';
export const isSurvive = (document: Document): document is SurviveDocument =>
  document.runtimeVersion === 'survive@1';
export const isShooter = (document: Document): document is ShooterDocument =>
  document.runtimeVersion === 'survive-shooter@1';
/** 生存族（含开枪版）共用同一套状态机 */
export const isDefense = (document: Document): document is DefenseDocument =>
  document.runtimeVersion === 'defense@1';
export const isParkour = (document: Document): document is ParkourDocument =>
  document.runtimeVersion === 'parkour@1';
export const isBreakout = (document: Document): document is BreakoutDocument =>
  document.runtimeVersion === 'breakout@1';
export const isMaze = (document: Document): document is MazeDocument =>
  document.runtimeVersion === 'maze@1';
export const isJumpcount = (document: Document): document is JumpcountDocument =>
  document.runtimeVersion === 'jumpcount@1';
export const isSequence = (document: Document): document is SequenceDocument =>
  document.runtimeVersion === 'sequence@1';
export const isTyping = (document: Document): document is TypingDocument =>
  document.runtimeVersion === 'typing@1';
export const isSokoban = (document: Document): document is SokobanDocument =>
  document.runtimeVersion === 'sokoban@1';
export const isSurviveFamily = (document: Document): boolean =>
  document.runtimeVersion === 'survive@1' || document.runtimeVersion === 'survive-shooter@1';
export interface ValidationError { code: string; path: string; message: string }
export class DomainError extends Error {
  readonly code: string;
  readonly errors: ValidationError[];
  constructor(code: string, errors: ValidationError[] = [{ code, path: '', message: code }]) {
    super(errors.map(error => `${error.path}: ${error.message}`).join('; '));
    this.name = 'DomainError'; this.code = code; this.errors = errors;
  }
}
export type Operation =
  | { op: 'set_goal'; expectedValue: number; value: number }
  | { op: 'set_reward_values'; expectedValue: Rules['rewards']; value: Rules['rewards'] }
  | { op: 'set_guard_speed' | 'set_detect_radius'; expectedValue: number; value: number }
  | { op: 'set_timer'; expectedValue: Rules['timer']; value: Rules['timer'] }
  | { op: 'move_entity'; entityId: string; expectedValue: { x: number; y: number }; value: { x: number; y: number } }
  | { op: 'set_theme'; expectedValue: Presentation; value: Presentation };
export interface CandidateHashInput {
  projectId: string; requestId: string; baseRevision: number; baseSemanticHash: string;
  runtimeVersion: RuntimeVersion; catalogVersion: 'workshop-core@1';
  ruleRegistryVersion: 'collect-chase-rules@1'; trialPolicyVersion: 'collect-chase-candidate-trial@2';
  operations: Operation[]; candidateState: { scene: Scene; rules: Rules; presentation: Presentation };
}
export type ManualCommand =
  | { type: 'set_text'; field: 'title' | 'instructions' | 'authorNote' | 'designIntent'; value: string | null }
  | { type: 'set_goal' | 'set_guard_speed' | 'set_detect_radius'; value: number }
  | { type: 'set_reward_values'; value: Rules['rewards'] }
  | { type: 'set_timer'; value: Rules['timer'] }
  | { type: 'set_theme'; value: Presentation }
  | { type: 'move_entity'; entityId: string; x: number; y: number }
  | { type: 'add_entity'; kind: Exclude<EntityKind, 'player'>; x: number; y: number }
  | { type: 'copy_entity'; entityId: string; x: number; y: number }
  | { type: 'remove_entity'; entityId: string }
  | { type: 'undo' };
export interface CommandEnvelope {
  commandId: string; sessionId: string; writerToken: string; projectId: string;
  expectedRevision: number; command: ManualCommand;
}
export type CommandResult =
  | { ok: true; changed: true; revision: number; semanticHash: string; allocatedEntityId?: string }
  | { ok: false; code: string; errors: ValidationError[]; currentRevision: number };
