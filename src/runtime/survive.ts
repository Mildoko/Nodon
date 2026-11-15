/**
 * 生存族（survive@1 / survive-shooter@1）。
 *
 * 共用状态机：玩家移动 → 守卫按触发圈追逐 → 子弹（可选）→ 接触判定 → 终局。
 * 两个版本的唯一差别是 `mechanics.bullets` 是否存在：
 *   - survive@1          ：只有追逐，接触即被抓
 *   - survive-shooter@1  ：守卫会朝玩家开枪；中弹即输（reason='hit'）
 *
 * 子弹是**确定性**的：发射时刻由 tick 与守卫顺序决定，瞄准点由位置（+可选提前量）算出，
 * 没有随机数与墙钟。子弹用线段-圆接触判定，避免高速穿透。
 */
import { assertDocument, DomainError, ENTITY_RADII, type BulletRules, type Document } from '../domain/index.js';
import { asciiCompare, deepFreeze, FrozenMap, FrozenSet } from './immutable.js';
import { finite, relativeSegmentContact, RuntimeFault } from './geometry.js';
import type {
  ContactWitness, Direction, Point, Projectile, RunContext, RunOptions, RunResult, RunState, RuntimeDiagnostic,
} from './types.js';

export const SURVIVE_MAX_TICKS = 7200;
const SURVIVE_PLAYER_SPEED = 160;
const WORLD = { minX: 0, maxX: 960, minY: 0, maxY: 540 };

interface Mechanics {
  readonly seconds: number;
  readonly speed: number;
  readonly detectRadius: number;
  readonly bullets: BulletRules | null;
}

function surviveReject(code: string, message: string): never {
  throw new DomainError(code, [{ code, path: '', message }]);
}
export function isSurviveRuntime(document: Document): boolean {
  return document.runtimeVersion === 'survive@1' || document.runtimeVersion === 'survive-shooter@1';
}
export function mechanicsOf(document: Document): Mechanics {
  if (!isSurviveRuntime(document)) surviveReject('E_RUNTIME_UNSUPPORTED', 'not a survive runtime');
  const rules = document.project.rules as {
    survive: { seconds: number };
    guards: { speed: number; detectRadius: number };
    bullets?: BulletRules;
  };
  return {
    seconds: rules.survive.seconds,
    speed: rules.guards.speed,
    detectRadius: rules.guards.detectRadius,
    bullets: document.runtimeVersion === 'survive-shooter@1' ? (rules.bullets ?? null) : null,
  };
}

function contextOf(input: RunContext): RunContext {
  const fields = ['runId', 'generation', 'buildHash', 'runtimeArtifactHash', 'environmentId', 'evidenceSource', 'inputSource', 'executionClass'];
  if (input === null || typeof input !== 'object' || Object.keys(input).length !== fields.length || fields.some(key => !Object.hasOwn(input, key))) {
    surviveReject('E_RUN_CONTEXT', 'Exact runtime context required');
  }
  return deepFreeze({ ...input });
}
function optionsOf(input: RunOptions = {}): { eventBudget: number; maxTicks: number; faultInjection: boolean; failAfterEvents: number | null } {
  const maxTicks = input.maxTicks ?? SURVIVE_MAX_TICKS;
  if (!Number.isSafeInteger(maxTicks) || maxTicks < 1 || maxTicks > SURVIVE_MAX_TICKS) surviveReject('E_RUN_OPTIONS', 'maxTicks out of range');
  return deepFreeze({ eventBudget: input.eventBudget ?? 256, maxTicks, faultInjection: input.faultInjection ?? false, failAfterEvents: input.failAfterEvents ?? null });
}
function surviveFreezeState(state: RunState): RunState {
  return Object.freeze({
    ...state,
    positions: new FrozenMap([...state.positions].map(([id, point]) => [id, deepFreeze({ x: point.x, y: point.y })] as const)),
    collectedIds: new FrozenSet([...state.collectedIds].sort(asciiCompare)),
    chasingGuardIds: new FrozenSet([...state.chasingGuardIds].sort(asciiCompare)),
    terminal: state.terminal === null ? null : deepFreeze({ ...state.terminal, caughtByEntityIds: [...state.terminal.caughtByEntityIds] }),
    projectiles: deepFreeze([...state.projectiles].map(projectile => ({ ...projectile }))),
  });
}
function surviveResult(state: RunState, events: GameplayEvent[] = [], diagnostics: RuntimeDiagnostic[] = []): RunResult {
  return Object.freeze({ state, events: Object.freeze(events), diagnostics: Object.freeze(diagnostics), blocked: state.budgetExhausted });
}
type GameplayEvent = RunResult['events'][number];

function event(state: RunState, sequence: number, tick: number, kind: string, values: Record<string, unknown>,
  ids: readonly string[], phase: 'before_move' | 'after_move', causeId: string | null = null): GameplayEvent {
  const project = state.document.project;
  const entityIds = [...new Set(ids)].sort(asciiCompare);
  const positions: Record<string, Point> = {};
  for (const id of entityIds) {
    const point = state.positions.get(id);
    if (!point) continue;
    positions[id] = { x: point.x, y: point.y };
  }
  return deepFreeze({
    eventId: `${state.context.runId}:e${sequence}`, runId: state.context.runId,
    projectId: project.projectId, revision: project.revision, semanticHash: project.semanticHash,
    tick, kind, entityIds, causeId, actualValues: values,
    ruleId: kind === 'round_ended' ? 'rule.survive.timer@1' : kind === 'projectile_fired' ? 'rule.bullet.fire@1' : null,
    positions, observationPhase: phase,
  }) as unknown as GameplayEvent;
}

export function createSurviveRun(input: unknown, inputContext: RunContext, inputOptions?: RunOptions): RunResult {
  const document = deepFreeze(assertDocument(input));
  if (!isSurviveRuntime(document)) {
    throw new DomainError('E_RUNTIME_UNSUPPORTED', [{ code: 'E_RUNTIME_UNSUPPORTED', path: '/runtimeVersion', message: 'createSurviveRun 只处理 survive 族' }]);
  }
  const context = contextOf(inputContext), options = optionsOf(inputOptions);
  const mechanics = mechanicsOf(document);
  const entities = document.project.scene.entities;
  const guards = entities.filter(entity => entity.kind === 'guard');
  if (guards.length === 0) throw new DomainError('E_NO_THREAT', [{ code: 'E_NO_THREAT', path: '/project/scene/entities', message: 'survive 需要至少一个守卫' }]);
  const state = surviveFreezeState({
    document, context, options, tick: 0, status: 'running',
    positions: new Map(entities.map(entity => [entity.id, { x: entity.x, y: entity.y }])),
    collectedIds: new Set(), chasingGuardIds: new Set(), projectiles: [], velocityY: 0, onGround: true, hp: 0, wave: 0, enemies: [], towerCooldowns: {}, killedEnemies: 0, spawnedEnemies: 0, shotsFired: 0,
    boxes: [], moves: 0, pushes: 0, lastStepTick: 0, typed: '',
    score: 0, terminal: null,
    lastEventSequence: 1, lastDiagnosticSequence: 0, budgetExhausted: false,
  });
  const started = event(state, 1, 0, 'run_started', {
    seconds: mechanics.seconds, guardCount: guards.length, speed: mechanics.speed,
    detectRadius: mechanics.detectRadius, bullets: mechanics.bullets,
  }, entities.map(entity => entity.id), 'before_move');
  return surviveResult(state, [started]);
}

function surviveMoved(start: Point, dx: number, dy: number): Point {
  const x = start.x + dx, y = start.y + dy;
  finite(dx, dy, x, y);
  return { x: Math.min(940, Math.max(20, x)), y: Math.min(520, Math.max(20, y)) };
}
function surviveAt(positions: ReadonlyMap<string, Point>, id: string): Point {
  const point = positions.get(id);
  if (!point) throw new RuntimeFault('E_RUNTIME_STATE', 'Missing entity position');
  finite(point.x, point.y);
  return point;
}
function outside(point: Point, margin: number): boolean {
  return point.x < WORLD.minX - margin || point.x > WORLD.maxX + margin
    || point.y < WORLD.minY - margin || point.y > WORLD.maxY + margin;
}

export function stepSurvive(state: RunState, input: Direction): RunResult {
  if (state.status !== 'running' || state.budgetExhausted) return surviveResult(state);
  const tick = state.tick + 1;
  const mechanics = mechanicsOf(state.document);
  const limitTicks = mechanics.seconds * 60;
  const bullets = mechanics.bullets;
  try {
    if (input === null || typeof input !== 'object' || Object.keys(input).length !== 2
      || !Object.hasOwn(input, 'x') || !Object.hasOwn(input, 'y')
      || ![-1, 0, 1].includes(input.x) || ![-1, 0, 1].includes(input.y)) {
      throw new RuntimeFault('E_RUNTIME_INPUT', 'Direction requires x/y in -1,0,1');
    }
    const entities = [...state.document.project.scene.entities].sort((a, b) => asciiCompare(a.id, b.id));
    const player = entities.find(entity => entity.kind === 'player');
    if (!player) throw new RuntimeFault('E_RUNTIME_STATE', 'Missing player');
    const guards = entities.filter(entity => entity.kind === 'guard');
    const before = state.positions, positions = new Map(before), chasing = new Set<string>();
    const events: GameplayEvent[] = [];
    const emit = (kind: string, values: Record<string, unknown>, ids: readonly string[], phase: 'before_move' | 'after_move', causeId: string | null = null): string => {
      const created = event(state, state.lastEventSequence + events.length + 1, tick, kind, values, ids, phase, causeId);
      events.push(created);
      if (events.length > state.options.eventBudget) throw new RuntimeFault('E_TICK_EVENT_BUDGET', 'Per-tick event budget exceeded');
      return created.eventId;
    };

    // 1) 玩家移动
    const playerStart = surviveAt(before, player.id), norm = Math.sqrt(input.x * input.x + input.y * input.y);
    const playerStep = { x: norm === 0 ? 0 : input.x / norm * SURVIVE_PLAYER_SPEED / 60, y: norm === 0 ? 0 : input.y / norm * SURVIVE_PLAYER_SPEED / 60 };
    positions.set(player.id, surviveMoved(playerStart, playerStep.x, playerStep.y));
    const playerNow = surviveAt(positions, player.id);

    // 2) 守卫追逐
    for (const guard of guards) {
      const guardStart = surviveAt(before, guard.id), dx = playerStart.x - guardStart.x, dy = playerStart.y - guardStart.y;
      const distanceSquared = dx * dx + dy * dy, detectSquared = mechanics.detectRadius ** 2;
      finite(dx, dy, distanceSquared, detectSquared);
      const isChasing = distanceSquared <= detectSquared, distance = Math.sqrt(distanceSquared);
      if (isChasing) chasing.add(guard.id);
      positions.set(guard.id, isChasing && distance !== 0 ? surviveMoved(guardStart, dx / distance * mechanics.speed / 60, dy / distance * mechanics.speed / 60) : { ...guardStart });
    }

    // 3) 开枪：发射时刻由 tick 与守卫顺序决定（无随机）；瞄准点可带提前量
    let projectiles: Projectile[] = [...state.projectiles];
    if (bullets !== null) {
      const stagger = Math.max(1, Math.floor(bullets.intervalTicks / Math.max(1, guards.length)));
      for (const [guardIndex, guard] of guards.entries()) {
        const shouldFire = (tick - guardIndex * stagger) % bullets.intervalTicks === 0 && tick > 0;
        if (!shouldFire) continue;
        const aliveForGuard = projectiles.filter(projectile => projectile.ownerId === guard.id).length;
        if (aliveForGuard >= bullets.maxAlive) continue;
        const from = surviveAt(positions, guard.id);
        const leadSeconds = bullets.leadTicks / 60;
        const targetX = playerNow.x + playerStep.x * (bullets.leadTicks === 0 ? 0 : leadSeconds * 60);
        const targetY = playerNow.y + playerStep.y * (bullets.leadTicks === 0 ? 0 : leadSeconds * 60);
        const dx = targetX - from.x, dy = targetY - from.y, length = Math.sqrt(dx * dx + dy * dy);
        if (length === 0) continue;
        const shotIndex = Math.floor(tick / bullets.intervalTicks);
        const bulletId = `${guard.id}:b${shotIndex}`;
        projectiles.push({
          id: bulletId, ownerId: guard.id, x: from.x, y: from.y,
          vx: dx / length * bullets.speed, vy: dy / length * bullets.speed,
          ttl: Math.ceil((1200 / bullets.speed) * 60),
        });
        emit('projectile_fired', {
          bulletId, ownerId: guard.id, speed: bullets.speed, radius: bullets.radius,
          intervalTicks: bullets.intervalTicks, leadTicks: bullets.leadTicks, targetX, targetY,
        }, [guard.id, player.id], 'after_move');
      }
    }

    // 4) 子弹推进 + 命中判定（线段-圆，避免高速穿透）
    let hit: { bullet: Projectile; witness: ContactWitness } | null = null;
    const survivors: Projectile[] = [];
    for (const projectile of projectiles) {
      const next = { ...projectile, x: projectile.x + projectile.vx / 60, y: projectile.y + projectile.vy / 60, ttl: projectile.ttl - 1 };
      const threshold = (bullets?.radius ?? 4) + ENTITY_RADII.player;
      const witness = relativeSegmentContact(projectile.id, player.id,
        { x: projectile.x, y: projectile.y }, { x: next.x, y: next.y }, playerStart, playerNow, threshold);
      if (witness.contacted && hit === null) { hit = { bullet: next, witness }; }
      if (!witness.contacted && next.ttl > 0 && !outside(next, 40)) survivors.push(next);
      positions.set(projectile.id, { x: next.x, y: next.y });
    }
    projectiles = survivors;

    // 5) 守卫接触
    const contacts = guards.map(guard => relativeSegmentContact(
      player.id, guard.id, playerStart, playerNow, surviveAt(before, guard.id), surviveAt(positions, guard.id),
      ENTITY_RADII.player + ENTITY_RADII.guard,
    )).filter((contact: ContactWitness) => contact.contacted);
    const caughtByEntityIds = contacts.map((contact: ContactWitness) => contact.entityIds[1]);
    const caught = caughtByEntityIds.length > 0;
    const survived = !caught && hit === null && tick >= limitTicks;

    let terminal: RunState['terminal'] = null;
    if (hit !== null) {
      emit('projectile_hit', {
        bulletId: hit.bullet.id, ownerId: hit.bullet.ownerId, bulletX: hit.bullet.x, bulletY: hit.bullet.y,
      }, [player.id, hit.bullet.ownerId], 'after_move');
      terminal = { reason: 'hit', caught: false, timeout: false, goalReached: false, caughtByEntityIds: [hit.bullet.ownerId], primaryGuardId: hit.bullet.ownerId };
    } else if (caught) {
      terminal = { reason: 'caught', caught: true, timeout: false, goalReached: false, caughtByEntityIds, primaryGuardId: caughtByEntityIds[0] ?? null };
    } else if (survived) {
      terminal = { reason: 'survived', caught: false, timeout: false, goalReached: true, caughtByEntityIds: [], primaryGuardId: null };
    }
    if (terminal !== null) {
      emit('round_ended', {
        ...terminal, seconds: mechanics.seconds, elapsedTicks: tick,
        contactWitnesses: hit !== null ? [hit.witness] : contacts,
        bulletsAlive: projectiles.length,
      }, [player.id, ...terminal.caughtByEntityIds], 'after_move');
    }

    const budgetExhausted = terminal === null && tick === state.options.maxTicks;
    const next = surviveFreezeState({
      ...state, tick, status: terminal === null ? 'running' : 'ended', positions,
      chasingGuardIds: chasing, projectiles, terminal,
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
      return surviveResult(next, events, [diagnostic]);
    }
    return surviveResult(next, events);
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
    return surviveResult(surviveFreezeState({ ...state, status: 'fault', lastDiagnosticSequence: state.lastDiagnosticSequence + 1 }), [], [diagnostic]);
  }
}
