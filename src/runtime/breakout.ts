/**
 * 第七个玩法族：打砖块（breakout@1）。
 *
 * 与前六个都不一样：**这是第一个"球自己在动"的玩法**。之前所有实体都由玩家输入直接驱动，
 * 这里玩家只控挡板，球的速度由碰撞决定——所以验收重点变成**反弹是否确定**：
 * 同一个入射角、同一条法线，必须每次都反射到同一个方向，否则回放对不上。
 *
 * 确定性做法：
 *   - 固定 1/60，先积分再回退穿透量（不迭代、不随机）
 *   - 碰撞一律用轴分离：按穿透更浅的那根轴反射，反射后把球推回到表面外 0.001px
 *   - 挡板反弹角度按命中偏移线性插值（-60°..+60°），不做随机扰动
 *   - 球存进 projectiles[0]（复用弹药通道），已击碎的砖记进 collectedIds
 */
import { assertDocument, type BreakoutRules, type Brick, type Document } from '../domain/index.js';
import { asciiCompare, deepFreeze, FrozenMap, FrozenSet } from './immutable.js';
import { finite, RuntimeFault } from './geometry.js';
import type { Direction, Point, RunContext, RunOptions, RunResult, RunState, RuntimeDiagnostic } from './types.js';

export const BREAKOUT_MAX_TICKS = 7200;
const BALL_ID = 'ball';

/**
 * 质数砖块的判定：只有编号是质数的砖能打碎。
 * 打错砖不是"没反应"，而是扣一条命——否则孩子会一直乱撞直到全部试一遍，那就没在算质数了。
 */
export function isPrime(value: number): boolean {
  if (!Number.isInteger(value) || value < 2) return false;
  if (value % 2 === 0) return value === 2;
  for (let divisor = 3; divisor * divisor <= value; divisor += 2) {
    if (value % divisor === 0) return false;
  }
  return true;
}

interface Mechanics {
  readonly ballSpeed: number; readonly ballRadius: number; readonly paddleWidth: number;
  readonly paddleSpeed: number; readonly lives: number; readonly launchTicks: number;
  readonly match: 'any' | 'prime';
}
interface Ball { readonly x: number; readonly y: number; readonly vx: number; readonly vy: number }

export function isBreakoutRuntime(document: Document): boolean { return document.runtimeVersion === 'breakout@1'; }
export function breakoutMechanics(document: Document): Mechanics {
  if (!isBreakoutRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'not breakout');
  const rules = (document.project.rules as BreakoutRules).breakout;
  return { ...rules, match: rules.match ?? 'any' };
}
export function breakoutBricks(document: Document): readonly Brick[] {
  const scene = document.project.scene;
  return (scene as unknown as { bricks?: readonly Brick[] }).bricks ?? [];
}
/** 挡板：贴在画面底部，宽度来自规则，水平中心跟随玩家实体 */
export function paddleRect(document: Document, centerX: number): { x: number; y: number; w: number; h: number } {
  const mechanics = breakoutMechanics(document);
  const height = document.project.scene.height;
  return { x: centerX - mechanics.paddleWidth / 2, y: height - 42, w: mechanics.paddleWidth, h: 14 };
}
export function ballOf(state: RunState): Ball | null {
  const ball = state.projectiles.find(item => item.id === BALL_ID);
  if (ball === undefined) return null;
  return { x: ball.x, y: ball.y, vx: ball.vx, vy: ball.vy };
}

function breakoutFreezeState(state: RunState): RunState {
  return Object.freeze({
    ...state,
    positions: new FrozenMap([...state.positions].map(([id, point]) => [id, deepFreeze({ x: point.x, y: point.y })] as const)),
    collectedIds: new FrozenSet([...state.collectedIds].sort(asciiCompare)),
    chasingGuardIds: new FrozenSet([...state.chasingGuardIds].sort(asciiCompare)),
    terminal: state.terminal === null ? null : deepFreeze({ ...state.terminal, caughtByEntityIds: [...state.terminal.caughtByEntityIds] }),
    projectiles: deepFreeze([...state.projectiles].map(projectile => ({ ...projectile }))),
    boxes: deepFreeze([...state.boxes].map(box => ({ ...box }))),
  });
}
function breakoutResult(state: RunState, events: GameplayEvent[] = [], diagnostics: RuntimeDiagnostic[] = []): RunResult {
  return Object.freeze({ state, events: Object.freeze(events), diagnostics: Object.freeze(diagnostics), blocked: state.budgetExhausted });
}
type GameplayEvent = RunResult['events'][number];

function breakoutEvent(state: RunState, sequence: number, tick: number, kind: string, values: Record<string, unknown>,
  ids: readonly string[], phase: 'before_move' | 'after_move'): GameplayEvent {
  const project = state.document.project;
  const entityIds = [...new Set(ids)].sort(asciiCompare);
  const positions: Record<string, Point> = {};
  for (const id of entityIds) {
    const point = state.positions.get(id);
    if (point) positions[id] = { x: point.x, y: point.y };
  }
  return deepFreeze({
    eventId: `${state.context.runId}:e${sequence}`, runId: state.context.runId,
    projectId: project.projectId, revision: project.revision, semanticHash: project.semanticHash,
    tick, kind, entityIds, causeId: null, actualValues: values,
    ruleId: kind === 'round_ended' ? 'rule.breakout.cleared@1' : null,
    positions, observationPhase: phase,
  }) as unknown as GameplayEvent;
}

export function createBreakoutRun(input: unknown, inputContext: RunContext, inputOptions?: RunOptions): RunResult {
  const document = deepFreeze(assertDocument(input));
  if (!isBreakoutRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'createBreakoutRun 只处理 breakout');
  const players = document.project.scene.entities.filter(entity => entity.kind === 'player');
  if (players.length !== 1) throw new RuntimeFault('E_RUNTIME_STATE', 'breakout 需要恰好一个玩家（挡板）');
  const bricks = breakoutBricks(document);
  if (bricks.length === 0) throw new RuntimeFault('E_NO_BRICK', 'breakout 至少需要一块砖');
  const mechanics = breakoutMechanics(document);
  const context = deepFreeze({ ...inputContext });
  const options = deepFreeze({
    eventBudget: inputOptions?.eventBudget ?? 256,
    maxTicks: inputOptions?.maxTicks ?? BREAKOUT_MAX_TICKS,
    faultInjection: inputOptions?.faultInjection ?? false,
    failAfterEvents: inputOptions?.failAfterEvents ?? null,
  });
  const entities = document.project.scene.entities;
  const player = entities[0]!;
  // 球从挡板上方出发，朝右上飞出（固定初速，不含随机）
  const ball = {
    id: BALL_ID, ownerId: player.id,
    x: player.x, y: paddleRect(document, player.x).y - 18,
    vx: mechanics.ballSpeed * 0.62, vy: -mechanics.ballSpeed * 0.78, ttl: BREAKOUT_MAX_TICKS,
  };
  const state = breakoutFreezeState({
    document, context, options, tick: 0, status: 'running',
    positions: new Map(entities.map(entity => [entity.id, { x: entity.x, y: entity.y }])),
    collectedIds: new Set(), chasingGuardIds: new Set(), projectiles: [ball],
    velocityY: 0, onGround: true, hp: mechanics.lives, wave: 0, enemies: [], towerCooldowns: {}, killedEnemies: 0, spawnedEnemies: 0, shotsFired: 0,
    boxes: [], moves: 0, pushes: 0, lastStepTick: 0, typed: '',
    score: 0, terminal: null,
    lastEventSequence: 1, lastDiagnosticSequence: 0, budgetExhausted: false,
  });
  const started = breakoutEvent(state, 1, 0, 'run_started', {
    brickCount: bricks.length, ballSpeed: mechanics.ballSpeed, ballRadius: mechanics.ballRadius,
    paddleWidth: mechanics.paddleWidth, lives: mechanics.lives, launchTicks: mechanics.launchTicks,
    ...(mechanics.match === 'prime' ? { match: 'prime' as const } : {}),
  }, entities.map(entity => entity.id), 'before_move');
  return breakoutResult(state, [started]);
}

/** 轴分离反射：按穿透更浅的那根轴翻速度，并把球推回表面外。 */
function reflectAabb(ball: Ball, rect: { x: number; y: number; w: number; h: number }, radius: number):
  { ball: Ball; axis: 'x' | 'y' } | null {
  const nearestX = Math.max(rect.x, Math.min(ball.x, rect.x + rect.w));
  const nearestY = Math.max(rect.y, Math.min(ball.y, rect.y + rect.h));
  const dx = ball.x - nearestX, dy = ball.y - nearestY;
  if (dx * dx + dy * dy > radius * radius) return null;
  const insideX = ball.x > rect.x && ball.x < rect.x + rect.w;
  const insideY = ball.y > rect.y && ball.y < rect.y + rect.h;
  // 穿透深度：从哪一面穿进去更浅，就从那一面弹出去
  const overlapLeft = Math.abs(ball.x + radius - rect.x);
  const overlapRight = Math.abs(rect.x + rect.w - (ball.x - radius));
  const overlapTop = Math.abs(ball.y + radius - rect.y);
  const overlapBottom = Math.abs(rect.y + rect.h - (ball.y - radius));
  const horizontal = insideY ? (overlapLeft < overlapRight) : Math.abs(dx) > Math.abs(dy);
  if (horizontal) {
    const sign = insideY ? (overlapLeft < overlapRight ? -1 : 1) : (dx >= 0 ? 1 : -1);
    return { ball: { x: sign > 0 ? rect.x + rect.w + radius + 0.001 : rect.x - radius - 0.001, y: ball.y, vx: Math.abs(ball.vx) * sign, vy: ball.vy }, axis: 'x' };
  }
  const sign = insideX ? (overlapTop < overlapBottom ? -1 : 1) : (dy >= 0 ? 1 : -1);
  return { ball: { x: ball.x, y: sign > 0 ? rect.y + rect.h + radius + 0.001 : rect.y - radius - 0.001, vx: ball.vx, vy: Math.abs(ball.vy) * sign }, axis: 'y' };
}

export function stepBreakout(state: RunState, input: Direction): RunResult {
  if (state.status !== 'running' || state.budgetExhausted) return breakoutResult(state);
  const tick = state.tick + 1;
  const mechanics = breakoutMechanics(state.document);
  const bricks = breakoutBricks(state.document);
  const world = { width: state.document.project.scene.width, height: state.document.project.scene.height };
  try {
    if (input === null || typeof input !== 'object' || Object.keys(input).length !== 2
      || !Object.hasOwn(input, 'x') || !Object.hasOwn(input, 'y')
      || ![-1, 0, 1].includes(input.x) || ![-1, 0, 1].includes(input.y)) {
      throw new RuntimeFault('E_RUNTIME_INPUT', 'Direction requires x/y in -1,0,1');
    }
    const player = state.document.project.scene.entities.find(entity => entity.kind === 'player');
    if (!player) throw new RuntimeFault('E_RUNTIME_STATE', 'Missing player');
    const playerPoint = state.positions.get(player.id);
    if (!playerPoint) throw new RuntimeFault('E_RUNTIME_STATE', 'Missing player position');
    const previousBall = ballOf(state);
    if (previousBall === null) throw new RuntimeFault('E_RUNTIME_STATE', 'Missing ball');
    const events: GameplayEvent[] = [];
    const emit = (kind: string, values: Record<string, unknown>, ids: readonly string[], phase: 'before_move' | 'after_move'): void => {
      events.push(breakoutEvent(state, state.lastEventSequence + events.length + 1, tick, kind, values, ids, phase));
      if (events.length > state.options.eventBudget) throw new RuntimeFault('E_TICK_EVENT_BUDGET', 'Per-tick event budget exceeded');
    };

    // 1) 挡板：只受玩家输入驱动，夹在世界内
    const half = mechanics.paddleWidth / 2;
    const paddleX = Math.min(world.width - half, Math.max(half, playerPoint.x + input.x * mechanics.paddleSpeed / 60));
    const paddle = paddleRect(state.document, paddleX);
    const positions = new Map(state.positions);
    positions.set(player.id, { x: paddleX, y: paddle.y });

    // 2) 球：积分 → 撞墙 → 撞砖 → 撞挡板
    let ball: Ball = { ...previousBall };
    if (tick > mechanics.launchTicks) {
      ball = { ...ball, x: ball.x + ball.vx / 60, y: ball.y + ball.vy / 60 };
    }
    const radius = mechanics.ballRadius;
    const collected = new Set(state.collectedIds);
    let score = state.score;
    let lives = state.hp;
    let terminalExhausted = false;
    // 左右墙
    if (ball.x - radius < 0) ball = { ...ball, x: radius + 0.001, vx: Math.abs(ball.vx) };
    if (ball.x + radius > world.width) ball = { ...ball, x: world.width - radius - 0.001, vx: -Math.abs(ball.vx) };
    // 天花板
    if (ball.y - radius < 0) ball = { ...ball, y: radius + 0.001, vy: Math.abs(ball.vy) };
    // 砖块：一 tick 最多碎一块（避免同一 tick 连碎多块导致反射链不确定）
    let lostLife = false;
    for (const brick of bricks) {
      if (collected.has(brick.id)) continue;
      const hit = reflectAabb(ball, brick, radius);
      if (hit === null) continue;
      ball = hit.ball;
      // 质数模式：打错砖要扣命（但砖不碎），否则"算质数"这件事就没有代价
      if (mechanics.match === 'prime' && brick.label !== undefined && !isPrime(brick.label)) {
        lives -= 1;
        lostLife = true;
        emit('brick_rejected', { brickId: brick.id, label: brick.label, reason: 'not_prime', livesLeft: lives }, [player.id], 'after_move');
        if (lives <= 0) {
          terminalExhausted = true;
        }
        break;
      }
      collected.add(brick.id);
      score += 1;
      emit('brick_hit', { brickId: brick.id, brickX: brick.x, brickY: brick.y, axis: hit.axis, bricksLeft: bricks.length - collected.size, ballX: ball.x, ballY: ball.y }, [player.id], 'after_move');
      break;
    }
    // 挡板：命中位置决定反弹角（-60°..+60°），保证"打哪里弹哪里"是确定的
    const paddleHit = reflectAabb(ball, paddle, radius);
    if (paddleHit !== null && ball.vy > 0) {
      const offset = Math.max(-1, Math.min(1, (ball.x - (paddle.x + paddle.w / 2)) / (paddle.w / 2)));
      const angle = offset * (Math.PI / 3);
      ball = {
        x: ball.x, y: paddle.y - radius - 0.001,
        vx: Math.sin(angle) * mechanics.ballSpeed,
        vy: -Math.abs(Math.cos(angle) * mechanics.ballSpeed),
      };
      emit('paddle_bounce', { offset, angle, vx: ball.vx, vy: ball.vy, paddleX }, [player.id], 'after_move');
    }
    finite(ball.x, ball.y, ball.vx, ball.vy);

    // 3) 球掉出底部：扣一条命，命用完即输
    let terminal: RunState['terminal'] = null;
    if (terminalExhausted && lives <= 0) {
      terminal = { reason: 'defeated', caught: false, timeout: false, goalReached: false, caughtByEntityIds: [], primaryGuardId: null };
    }
    let projectiles: readonly { id: string; ownerId: string; x: number; y: number; vx: number; vy: number; ttl: number }[] = [
      { id: BALL_ID, ownerId: player.id, x: ball.x, y: ball.y, vx: ball.vx, vy: ball.vy, ttl: BREAKOUT_MAX_TICKS },
    ];
    if (terminal === null && ball.y - radius > world.height) {
      lives -= 1;
      emit('ball_lost', { livesLeft: lives, tick }, [player.id], 'after_move');
      if (lives <= 0) {
        terminal = { reason: 'defeated', caught: false, timeout: false, goalReached: false, caughtByEntityIds: [], primaryGuardId: null };
      } else {
        // 重新发球：回到挡板上方，仍然固定初速
        projectiles = [{ id: BALL_ID, ownerId: player.id, x: paddleX, y: paddle.y - 18, vx: mechanics.ballSpeed * 0.62, vy: -mechanics.ballSpeed * 0.78, ttl: BREAKOUT_MAX_TICKS }];
      }
    }
    if (terminal === null && collected.size >= bricks.length) {
      terminal = { reason: 'cleared', caught: false, timeout: false, goalReached: true, caughtByEntityIds: [], primaryGuardId: null };
    }
    if (terminal !== null) {
      emit('round_ended', { ...terminal, bricksLeft: bricks.length - collected.size, livesLeft: lives, score }, [player.id], 'after_move');
    }

    const budgetExhausted = terminal === null && tick === state.options.maxTicks;
    const next = breakoutFreezeState({
      ...state, tick, status: terminal === null ? 'running' : 'ended', positions,
      collectedIds: collected, projectiles, hp: lives, score, terminal,
      lastEventSequence: state.lastEventSequence + events.length,
      budgetExhausted, lastDiagnosticSequence: state.lastDiagnosticSequence + (budgetExhausted ? 1 : 0),
    });
    if (budgetExhausted) {
      const diagnostic = deepFreeze({
        diagnosticId: `${state.context.runId}:d${state.lastDiagnosticSequence + 1}`, runId: state.context.runId,
        projectId: state.document.project.projectId, revision: state.document.project.revision,
        semanticHash: state.document.project.semanticHash, buildHash: state.context.buildHash,
        runtimeArtifactHash: state.context.runtimeArtifactHash, attemptedTick: tick + 1,
        lastCommittedTick: tick, ruleId: null, observationPhase: 'last_committed',
        positions: Object.fromEntries([...next.positions].map(([id, point]) => [id, { x: point.x, y: point.y }])),
        kind: 'runner_budget', actualValues: { code: 'E_RUNNER_BUDGET', maxTicks: state.options.maxTicks, faultInjection: state.options.faultInjection },
      }) as RuntimeDiagnostic;
      return breakoutResult(next, events, [diagnostic]);
    }
    return breakoutResult(next, events);
  } catch (error) {
    const code = error instanceof RuntimeFault ? error.code : 'E_RUNTIME_ASSERTION';
    const message = error instanceof RuntimeFault ? error.message : 'Runtime tick assertion failed';
    const diagnostic = deepFreeze({
      diagnosticId: `${state.context.runId}:d${state.lastDiagnosticSequence + 1}`, runId: state.context.runId,
      projectId: state.document.project.projectId, revision: state.document.project.revision,
      semanticHash: state.document.project.semanticHash, buildHash: state.context.buildHash,
      runtimeArtifactHash: state.context.runtimeArtifactHash, attemptedTick: tick, lastCommittedTick: state.tick,
      ruleId: null, observationPhase: 'last_committed',
      positions: Object.fromEntries([...state.positions].map(([id, point]) => [id, { x: point.x, y: point.y }])),
      kind: 'run_fault', actualValues: { code, message, faultInjection: state.options.faultInjection },
    }) as RuntimeDiagnostic;
    return breakoutResult(breakoutFreezeState({ ...state, status: 'fault', lastDiagnosticSequence: state.lastDiagnosticSequence + 1 }), [], [diagnostic]);
  }
}
