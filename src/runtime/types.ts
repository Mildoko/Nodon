import type { Document } from '../domain/types.js';

export interface Point { readonly x: number; readonly y: number }
export interface Direction { readonly x: -1 | 0 | 1; readonly y: -1 | 0 | 1 }
export interface RunContext {
  readonly runId: string;
  readonly generation: number;
  readonly buildHash: string;
  readonly runtimeArtifactHash: string;
  readonly environmentId: string;
  readonly evidenceSource: 'actual_author_run' | 'machine_test' | 'replay';
  readonly inputSource: 'human_keyboard' | 'machine_browser_input' | 'catalog_machine';
  readonly executionClass: 'automation_test' | 'human_operation';
}
export interface RunOptions {
  readonly eventBudget?: number;
  readonly maxTicks?: number;
  readonly faultInjection?: boolean;
  /** Deliberate verification fault after this many temporary tick events. */
  readonly failAfterEvents?: number;
}
export interface ResolvedRunOptions {
  readonly eventBudget: number; readonly maxTicks: number; readonly faultInjection: boolean;
  readonly failAfterEvents: number | null;
}
export interface ContactWitness {
  readonly entityIds: readonly [string, string];
  readonly startPositions: Readonly<Record<string, Point>>;
  readonly endPositions: Readonly<Record<string, Point>>;
  readonly closestTickFraction: number;
  readonly minCenterDistance: number;
  readonly contactThreshold: number;
  readonly endpointCenterDistance: number;
  readonly contacted: boolean;
}
export interface SokobanBoxState { readonly id: string; readonly col: number; readonly row: number }
/** 守卫战里的敌人（运行时生成，不进作品文档） */
export interface Enemy {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly hp: number;
}
export interface Projectile {
  readonly id: string;
  readonly ownerId: string;
  readonly x: number; readonly y: number;
  readonly vx: number; readonly vy: number;
  readonly ttl: number;
}
export interface Terminal {
  /** survived：生存模式活够时间 */
  readonly reason: 'caught' | 'timeout' | 'win' | 'survived' | 'hit' | 'goal' | 'fell' | 'cleared' | 'defeated';
  readonly caught: boolean; readonly timeout: boolean; readonly goalReached: boolean;
  readonly caughtByEntityIds: readonly string[]; readonly primaryGuardId: string | null;
}
export type EventValues = {
  run_started: { score: 0; targetScore: number; goalMode?: 'atLeast' | 'exactly'; timer: { enabled: boolean; limit: number }; guardCount: number; rewardCount: number };
  chase_started: { guardId: string; centerDistance: number; detectRadius: number; speed: number; chasing: true };
  chase_stopped: { guardId: string; centerDistance: number; detectRadius: number; speed: number; chasing: false };
  reward_collected: { rewardId: string; rewardKind: 'normal' | 'high'; value: number; firstCollection: true; contactWitnesses: readonly [ContactWitness] };
  score_changed: { rewardId: string; rewardKind: 'normal' | 'high'; value: number; scoreBefore: number; scoreAfter: number; delta: number };
  goal_checked: { score: number; targetScore: number; passed: boolean; contributionEventIds: readonly string[] };
  projectile_fired: { bulletId: string; ownerId: string; speed: number; radius: number; intervalTicks: number; leadTicks: number; targetX: number; targetY: number };
  projectile_hit: { bulletId: string; ownerId: string; bulletX: number; bulletY: number };
  player_jumped: { velocityY: number; x: number; y: number };
  wave_started: { wave: number; waves: number; enemies: number };
  enemy_spawned: { enemyId: string; wave: number; hp: number; speed: number };
  tower_fired: { bulletId: string; towerId: string; targetId: string; damage: number; range: number };
  tower_hit: { bulletId: string; enemyId: string; damage: number; enemyHp: number };
  enemy_killed: { enemyId: string; byTowerId: string; tick: number };
  hero_damaged: { enemyId: string; hp: number; remaining: number };
  grid_step: { fromCol: number; fromRow: number; toCol: number; toRow: number; moves: number };
  box_pushed: { boxId: string; fromCol: number; fromRow: number; toCol: number; toRow: number; onGoal: boolean; moves: number; pushes: number; boxesOnGoal: number };
  brick_hit: { brickId: string; brickX: number; brickY: number; axis: 'x' | 'y'; bricksLeft: number; ballX: number; ballY: number };
  paddle_bounce: { offset: number; angle: number; vx: number; vy: number; paddleX: number };
  ball_lost: { livesLeft: number; tick: number };
  key_typed: { key: string; typed: string; answer: string; progress: number };
  key_wrong: { expected: string; typed: string; answer: string; mistakes: number };
  key_backspace: { length: number };
  key_ignored: { reason: 'not_a_char' | 'no_more_items'; tick: number };
  item_done: { itemId: string; display: string; answer: string; done: number; total: number };
  jump_made: { from: number; to: number; step: number; jumps: number; maxJumps: number };
  jump_confirmed: { value: number; target: number; correct: boolean; jumps: number };
  jump_blocked: { value: number; desired: number; reason: 'off_line'; max: number };
  order_step: { itemId: string; label: string; index: number; total: number; progress: number };
  order_wrong: { itemId: string; label: string; expectedIndex: number; actualIndex: number; strictness: 'reset' | 'fail'; progressBefore: number };
  key_collected: { keyId: string; col: number; row: number; keysLeft: number };
  brick_rejected: { brickId: string; label: number; reason: 'not_prime'; livesLeft: number };
  move_blocked: { dirX: number; dirY: number; targetCol: number; targetRow: number; blockedBy: 'wall' | 'box'; boxId?: string; moves: number };
  round_ended: {
    reason: Terminal['reason']; result: 'fail' | 'win'; score: number; targetScore: number;
    /** 目标模式与"超过目标"（凑十收集才有意义；其它族省略） */
    goalMode?: 'atLeast' | 'exactly'; overshot?: boolean;
    goalReached: boolean; caught: boolean; timeout: boolean; caughtByEntityIds: readonly string[];
    primaryGuardId: string | null; contactWitnesses: readonly ContactWitness[];
    contributionEventIds: readonly string[]; goalCheckedEventId: string | null;
  };
};
export type EventKind = keyof EventValues;
interface EventCommon {
  readonly eventId: string; readonly runId: string; readonly projectId: string;
  readonly revision: number; readonly semanticHash: string; readonly tick: number;
  readonly entityIds: readonly string[]; readonly causeId: string | null;
  readonly ruleId: string | null; readonly positions: Readonly<Record<string, Point>>;
  readonly observationPhase: 'before_move' | 'after_move';
}
export type GameplayEvent = { [K in EventKind]: EventCommon & { readonly kind: K; readonly actualValues: Readonly<EventValues[K]> } }[EventKind];
interface DiagnosticCommon {
  readonly diagnosticId: string; readonly runId: string; readonly projectId: string;
  readonly revision: number; readonly semanticHash: string; readonly buildHash: string;
  readonly runtimeArtifactHash: string; readonly attemptedTick: number; readonly lastCommittedTick: number;
  readonly ruleId: null; readonly observationPhase: 'last_committed';
  readonly positions: Readonly<Record<string, Point>>;
}
export type RuntimeDiagnostic = DiagnosticCommon & (
  | { readonly kind: 'run_fault'; readonly actualValues: { readonly code: string; readonly message: string; readonly faultInjection: boolean } }
  | { readonly kind: 'runner_budget'; readonly actualValues: { readonly code: 'E_RUNNER_BUDGET'; readonly maxTicks: number; readonly faultInjection: boolean } }
);
export interface RunState {
  readonly document: Document;
  readonly context: RunContext;
  readonly options: ResolvedRunOptions;
  readonly tick: number;
  readonly status: 'running' | 'paused' | 'ended' | 'fault' | 'invalidated';
  readonly positions: ReadonlyMap<string, Point>;
  readonly collectedIds: ReadonlySet<string>;
  readonly chasingGuardIds: ReadonlySet<string>;
  readonly score: number;
  readonly terminal: Terminal | null;
  /** 守卫开枪玩法才有；其它玩法恒为空数组（保证状态形状统一） */
  readonly projectiles: readonly Projectile[];
  /** 跑酷才有：竖直速度与是否着地（其它玩法恒为 0/true） */
  readonly velocityY: number;
  readonly onGround: boolean;
  /** 守卫战：英雄血量、当前波次、场上敌人、炮塔冷却、累计击杀与开火数 */
  readonly hp: number;
  readonly wave: number;
  readonly enemies: readonly Enemy[];
  readonly towerCooldowns: Readonly<Record<string, number>>;
  readonly killedEnemies: number;
  readonly spawnedEnemies: number;
  readonly shotsFired: number;
  /** 推箱子才有：箱子位置、已走步数、推动次数（其它玩法恒为空数组/0） */
  readonly boxes: readonly SokobanBoxState[];
  readonly moves: number;
  readonly pushes: number;
  /** 推箱子：上一次真正尝试移动的 tick（用于节流；初值为负，保证第一次按键立刻响应） */
  readonly lastStepTick: number;
  /** 打字：当前这一条已经敲对的字符（其它玩法恒为空串） */
  readonly typed: string;
  readonly lastEventSequence: number;
  readonly lastDiagnosticSequence: number;
  readonly budgetExhausted: boolean;
}
export interface RunResult {
  readonly state: RunState; readonly events: readonly GameplayEvent[];
  readonly diagnostics: readonly RuntimeDiagnostic[]; readonly blocked: boolean;
}
