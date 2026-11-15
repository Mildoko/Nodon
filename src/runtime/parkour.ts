/**
 * 第四个玩法族：跑酷（parkour@1）。
 *
 * 与前三个根本不同：**竖直物理 + 矩形平台碰撞**（之前都是俯视圆碰圆）。
 *   - 重力把玩家往下拉；按"上"在着地时起跳
 *   - 平台是矩形（AABB），用圆-矩形分离轴推出，贴着墙走不会卡住
 *   - 到达 goalX 即赢（reason='goal'）；掉出世界即输（reason='fell'）；可选时限（'timeout'）
 *
 * 确定性：固定 1/60，先水平后竖直分轴积分，每轴单独推出；无随机、无墙钟。
 * 输入沿用 Direction：x = 左右，y = -1 表示"请求起跳"（由播放器做按键沿检测，避免按住连跳）。
 */
import { assertDocument, ENTITY_RADII, type Document, type ParkourRules, type Platform } from '../domain/index.js';
import { asciiCompare, deepFreeze, FrozenMap, FrozenSet } from './immutable.js';
import { finite, RuntimeFault } from './geometry.js';
import type { Direction, Point, RunContext, RunOptions, RunResult, RunState, RuntimeDiagnostic } from './types.js';

export const PARKOUR_MAX_TICKS = 7200;

interface Mechanics { readonly gravity: number; readonly jumpVelocity: number; readonly moveSpeed: number; readonly goalX: number; readonly timeLimitTicks: number }

export function isParkourRuntime(document: Document): boolean { return document.runtimeVersion === 'parkour@1'; }

export function parkourMechanics(document: Document): Mechanics {
  if (!isParkourRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'not parkour');
  const rules = document.project.rules as ParkourRules;
  return { ...rules.parkour };
}
export function parkourPlatforms(document: Document): readonly Platform[] {
  const scene = document.project.scene as { platforms?: readonly Platform[] };
  return scene.platforms ?? [];
}

function parkourReject(code: string, message: string): never { throw new RuntimeFault(code, message); }

function parkourFreezeState(state: RunState): RunState {
  return Object.freeze({
    ...state,
    positions: new FrozenMap([...state.positions].map(([id, point]) => [id, deepFreeze({ x: point.x, y: point.y })] as const)),
    collectedIds: new FrozenSet([...state.collectedIds].sort(asciiCompare)),
    chasingGuardIds: new FrozenSet([...state.chasingGuardIds].sort(asciiCompare)),
    terminal: state.terminal === null ? null : deepFreeze({ ...state.terminal, caughtByEntityIds: [...state.terminal.caughtByEntityIds] }),
    projectiles: deepFreeze([...state.projectiles].map(projectile => ({ ...projectile }))),
  });
}
function parkourResult(state: RunState, events: GameplayEvent[] = [], diagnostics: RuntimeDiagnostic[] = []): RunResult {
  return Object.freeze({ state, events: Object.freeze(events), diagnostics: Object.freeze(diagnostics), blocked: state.budgetExhausted });
}
type GameplayEvent = RunResult['events'][number];

function parkourEvent(state: RunState, sequence: number, tick: number, kind: string, values: Record<string, unknown>,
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
    ruleId: kind === 'round_ended' ? 'rule.parkour.goal@1' : null,
    positions, observationPhase: phase,
  }) as unknown as GameplayEvent;
}

export function createParkourRun(input: unknown, inputContext: RunContext, inputOptions?: RunOptions): RunResult {
  const document = deepFreeze(assertDocument(input));
  if (!isParkourRuntime(document)) parkourReject('E_RUNTIME_UNSUPPORTED', 'createParkourRun 只处理 parkour');
  const players = document.project.scene.entities.filter(entity => entity.kind === 'player');
  if (players.length !== 1) parkourReject('E_RUNTIME_STATE', 'parkour 需要恰好一个玩家');
  if (parkourPlatforms(document).length === 0) parkourReject('E_NO_PLATFORM', 'parkour 至少需要一个平台');
  const mechanics = parkourMechanics(document);
  const context = deepFreeze({ ...inputContext });
  const options = deepFreeze({
    eventBudget: inputOptions?.eventBudget ?? 256,
    maxTicks: inputOptions?.maxTicks ?? PARKOUR_MAX_TICKS,
    faultInjection: inputOptions?.faultInjection ?? false,
    failAfterEvents: inputOptions?.failAfterEvents ?? null,
  });
  const entities = document.project.scene.entities;
  const state = parkourFreezeState({
    document, context, options, tick: 0, status: 'running',
    positions: new Map(entities.map(entity => [entity.id, { x: entity.x, y: entity.y }])),
    collectedIds: new Set(), chasingGuardIds: new Set(), projectiles: [],
    velocityY: 0, onGround: false, hp: 0, wave: 0, enemies: [], towerCooldowns: {}, killedEnemies: 0, spawnedEnemies: 0, shotsFired: 0,
    boxes: [], moves: 0, pushes: 0, lastStepTick: 0, typed: '',
    score: 0, terminal: null,
    lastEventSequence: 1, lastDiagnosticSequence: 0, budgetExhausted: false,
  });
  const started = parkourEvent(state, 1, 0, 'run_started', {
    gravity: mechanics.gravity, jumpVelocity: mechanics.jumpVelocity, moveSpeed: mechanics.moveSpeed,
    goalX: mechanics.goalX, platformCount: parkourPlatforms(document).length,
  }, entities.map(entity => entity.id), 'before_move');
  return parkourResult(state, [started]);
}

/** 圆 vs AABB：返回把圆推出矩形所需的最小位移。 */
function resolveCircleRect(center: Point, radius: number, rect: Platform): { dx: number; dy: number } | null {
  const nearestX = Math.max(rect.x, Math.min(center.x, rect.x + rect.w));
  const nearestY = Math.max(rect.y, Math.min(center.y, rect.y + rect.h));
  const dx = center.x - nearestX, dy = center.y - nearestY;
  const distanceSquared = dx * dx + dy * dy;
  if (distanceSquared > radius * radius) return null;
  if (distanceSquared > 1e-9) {
    const distance = Math.sqrt(distanceSquared);
    return { dx: dx / distance * (radius - distance), dy: dy / distance * (radius - distance) };
  }
  // 圆心在矩形内部：沿最浅的一侧推出
  const left = center.x - rect.x, right = rect.x + rect.w - center.x;
  const top = center.y - rect.y, bottom = rect.y + rect.h - center.y;
  const minimum = Math.min(left, right, top, bottom);
  if (minimum === left) return { dx: -(left + radius), dy: 0 };
  if (minimum === right) return { dx: right + radius, dy: 0 };
  if (minimum === top) return { dx: 0, dy: -(top + radius) };
  return { dx: 0, dy: bottom + radius };
}

export function stepParkour(state: RunState, input: Direction): RunResult {
  if (state.status !== 'running' || state.budgetExhausted) return parkourResult(state);
  const tick = state.tick + 1;
  const mechanics = parkourMechanics(state.document);
  const platforms = parkourPlatforms(state.document);
  const world = { width: state.document.project.scene.width, height: state.document.project.scene.height };
  try {
    if (input === null || typeof input !== 'object' || Object.keys(input).length !== 2
      || !Object.hasOwn(input, 'x') || !Object.hasOwn(input, 'y')
      || ![-1, 0, 1].includes(input.x) || ![-1, 0, 1].includes(input.y)) {
      throw new RuntimeFault('E_RUNTIME_INPUT', 'Direction requires x/y in -1,0,1');
    }
    const player = state.document.project.scene.entities.find(entity => entity.kind === 'player');
    if (!player) throw new RuntimeFault('E_RUNTIME_STATE', 'Missing player');
    const start = state.positions.get(player.id);
    if (!start) throw new RuntimeFault('E_RUNTIME_STATE', 'Missing player position');
    const radius = ENTITY_RADII.player;
    const events: GameplayEvent[] = [];
    const emit = (kind: string, values: Record<string, unknown>, ids: readonly string[], phase: 'before_move' | 'after_move'): void => {
      events.push(parkourEvent(state, state.lastEventSequence + events.length + 1, tick, kind, values, ids, phase));
      if (events.length > state.options.eventBudget) throw new RuntimeFault('E_TICK_EVENT_BUDGET', 'Per-tick event budget exceeded');
    };

    // 1) 起跳（y=-1 表示请求，只有着地时才生效）
    let velocityY = state.velocityY;
    let jumped = false;
    if (input.y === -1 && state.onGround) { velocityY = -mechanics.jumpVelocity; jumped = true; }

    // 2) 水平移动 + 水平方向推出
    let x = start.x + input.x * mechanics.moveSpeed / 60;
    x = Math.min(world.width - radius, Math.max(radius, x));
    for (const platform of platforms) {
      const overlap = resolveCircleRect({ x, y: start.y }, radius, platform);
      if (overlap !== null && Math.abs(overlap.dx) > Math.abs(overlap.dy)) x += overlap.dx;
    }

    // 3) 竖直移动（重力）+ 竖直方向推出
    velocityY += mechanics.gravity / 60;
    let y = start.y + velocityY / 60;
    let onGround = false;
    for (const platform of platforms) {
      const overlap = resolveCircleRect({ x, y }, radius, platform);
      if (overlap === null) continue;
      if (Math.abs(overlap.dy) >= Math.abs(overlap.dx)) {
        y += overlap.dy;
        if (overlap.dy < 0 && velocityY > 0) { velocityY = 0; onGround = true; }
        if (overlap.dy > 0 && velocityY < 0) velocityY = 0; // 撞到平台下沿
      } else {
        x += overlap.dx;
      }
    }
    finite(x, y, velocityY);
    if (jumped) emit('player_jumped', { velocityY, x, y }, [player.id], 'after_move');

    const positions = new Map(state.positions);
    positions.set(player.id, { x, y });

    // 4) 终局：掉出世界 / 到达终点 / 超时
    let terminal: RunState['terminal'] = null;
    if (y - radius > world.height + 60) {
      terminal = { reason: 'fell', caught: false, timeout: false, goalReached: false, caughtByEntityIds: [], primaryGuardId: null };
    } else if (x >= mechanics.goalX) {
      terminal = { reason: 'goal', caught: false, timeout: false, goalReached: true, caughtByEntityIds: [], primaryGuardId: null };
    } else if (mechanics.timeLimitTicks > 0 && tick >= mechanics.timeLimitTicks) {
      terminal = { reason: 'timeout', caught: false, timeout: true, goalReached: false, caughtByEntityIds: [], primaryGuardId: null };
    }
    if (terminal !== null) {
      emit('round_ended', { ...terminal, elapsedTicks: tick, goalX: mechanics.goalX, x, y }, [player.id], 'after_move');
    }

    const budgetExhausted = terminal === null && tick === state.options.maxTicks;
    const next = parkourFreezeState({
      ...state, tick, status: terminal === null ? 'running' : 'ended', positions,
      velocityY, onGround, hp: state.hp, wave: state.wave, enemies: state.enemies, towerCooldowns: state.towerCooldowns, killedEnemies: state.killedEnemies, spawnedEnemies: 0, shotsFired: state.shotsFired, terminal,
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
      return parkourResult(next, events, [diagnostic]);
    }
    return parkourResult(next, events);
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
    return parkourResult(parkourFreezeState({ ...state, status: 'fault', lastDiagnosticSequence: state.lastDiagnosticSequence + 1 }), [], [diagnostic]);
  }
}
