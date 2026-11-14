/**
 * 第二个玩法族：生存躲避（survive@1）。
 *
 * 与 collect-chase 共用：实体/半径/间距、1/60 固定步长、守卫的"距离触发追逐"、
 * 相对线段接触判定、RunState 形状（positions/collectedIds/chasingGuardIds/terminal）。
 * 不同之处只有规则与终局：
 *   - 没有奖励、没有目标分；胜利 = 活够 survive.seconds 秒
 *   - 失败 = 被守卫接触（caught）
 *
 * 事件只发 run_started / round_ended（生存模式没有领取与得分事件）。
 */
import { assertDocument, DomainError, ENTITY_RADII, type SurviveDocument } from '../domain/index.js';
import { asciiCompare, deepFreeze, FrozenMap, FrozenSet } from './immutable.js';
import { finite, relativeSegmentContact, RuntimeFault } from './geometry.js';
import type { ContactWitness, Direction, Point, RunContext, RunOptions, RunResult, RunState, RuntimeDiagnostic } from './types.js';

export const SURVIVE_MAX_TICKS = 7200;

function reject(code: string, message: string): never {
  throw new DomainError(code, [{ code, path: '', message }]);
}
function contextOf(input: RunContext): RunContext {
  const fields = ['runId', 'generation', 'buildHash', 'runtimeArtifactHash', 'environmentId', 'evidenceSource', 'inputSource', 'executionClass'];
  if (input === null || typeof input !== 'object' || Object.keys(input).length !== fields.length || fields.some(key => !Object.hasOwn(input, key))) {
    reject('E_RUN_CONTEXT', 'Exact runtime context required');
  }
  return deepFreeze({ ...input });
}
function optionsOf(input: RunOptions = {}): { eventBudget: number; maxTicks: number; faultInjection: boolean; failAfterEvents: number | null } {
  const maxTicks = input.maxTicks ?? SURVIVE_MAX_TICKS;
  if (!Number.isSafeInteger(maxTicks) || maxTicks < 1 || maxTicks > SURVIVE_MAX_TICKS) reject('E_RUN_OPTIONS', 'maxTicks out of range');
  return deepFreeze({ eventBudget: input.eventBudget ?? 256, maxTicks, faultInjection: input.faultInjection ?? false, failAfterEvents: input.failAfterEvents ?? null });
}
function freezeState(state: RunState): RunState {
  return Object.freeze({
    ...state,
    positions: new FrozenMap([...state.positions].map(([id, point]) => [id, deepFreeze({ x: point.x, y: point.y })] as const)),
    collectedIds: new FrozenSet([...state.collectedIds].sort(asciiCompare)),
    chasingGuardIds: new FrozenSet([...state.chasingGuardIds].sort(asciiCompare)),
    terminal: state.terminal === null ? null : deepFreeze({ ...state.terminal, caughtByEntityIds: [...state.terminal.caughtByEntityIds] }),
  });
}
function result(state: RunState, events: GameplayEvent[] = [], diagnostics: RuntimeDiagnostic[] = []): RunResult {
  return Object.freeze({ state, events: Object.freeze(events), diagnostics: Object.freeze(diagnostics), blocked: state.budgetExhausted });
}
type GameplayEvent = RunResult['events'][number];

function event(state: RunState, sequence: number, tick: number, kind: 'run_started' | 'round_ended',
  values: Record<string, unknown>, ids: readonly string[], phase: 'before_move' | 'after_move'): GameplayEvent {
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
    tick, kind, entityIds, causeId: null, actualValues: values, ruleId: kind === 'round_ended' ? 'rule.survive.timer@1' : null,
    positions, observationPhase: phase,
  }) as unknown as GameplayEvent;
}

const SURVIVE_RULES = (document: RunState['document']): { seconds: number; speed: number; detectRadius: number } => {
  const rules = (document.project.rules as { survive: { seconds: number }; guards: { speed: number; detectRadius: number } });
  return { seconds: rules.survive.seconds, speed: rules.guards.speed, detectRadius: rules.guards.detectRadius };
};

export function createSurviveRun(input: unknown, inputContext: RunContext, inputOptions?: RunOptions): RunResult {
  const document = deepFreeze(assertDocument(input));
  if (document.runtimeVersion !== 'survive@1') {
    throw new DomainError('E_RUNTIME_UNSUPPORTED', [{ code: 'E_RUNTIME_UNSUPPORTED', path: '/runtimeVersion', message: 'createSurviveRun 只处理 survive' }]);
  }
  const context = contextOf(inputContext), options = optionsOf(inputOptions);
  const entities = document.project.scene.entities;
  const guards = entities.filter(entity => entity.kind === 'guard');
  if (guards.length === 0) throw new DomainError('E_NO_THREAT', [{ code: 'E_NO_THREAT', path: '/project/scene/entities', message: 'survive 需要至少一个守卫' }]);
  const state = freezeState({
    document, context, options, tick: 0, status: 'running',
    positions: new Map(entities.map(entity => [entity.id, { x: entity.x, y: entity.y }])),
    collectedIds: new Set(), chasingGuardIds: new Set(), score: 0, terminal: null,
    lastEventSequence: 1, lastDiagnosticSequence: 0, budgetExhausted: false,
  });
  const rules = SURVIVE_RULES(document);
  const started = event(state, 1, 0, 'run_started',
    { seconds: rules.seconds, guardCount: guards.length, speed: rules.speed, detectRadius: rules.detectRadius },
    entities.map(entity => entity.id), 'before_move');
  return result(state, [started]);
}

function moved(start: Point, dx: number, dy: number): Point {
  const x = start.x + dx, y = start.y + dy;
  finite(dx, dy, x, y);
  return { x: Math.min(940, Math.max(20, x)), y: Math.min(520, Math.max(20, y)) };
}
function at(positions: ReadonlyMap<string, Point>, id: string): Point {
  const point = positions.get(id);
  if (!point) throw new RuntimeFault('E_RUNTIME_STATE', 'Missing entity position');
  finite(point.x, point.y);
  return point;
}

/** 单 tick：玩家动 → 守卫按触发圈追逐 → 接触判定 → 终局（caught / survived）。 */
export function stepSurvive(state: RunState, input: Direction): RunResult {
  if (state.status !== 'running' || state.budgetExhausted) return result(state);
  const tick = state.tick + 1;
  const rules = SURVIVE_RULES(state.document);
  const limitTicks = rules.seconds * 60;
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
    const playerStart = at(before, player.id), norm = Math.sqrt(input.x * input.x + input.y * input.y);
    positions.set(player.id, moved(playerStart, norm === 0 ? 0 : input.x / norm * 160 / 60, norm === 0 ? 0 : input.y / norm * 160 / 60));
    for (const guard of guards) {
      const guardStart = at(before, guard.id), dx = playerStart.x - guardStart.x, dy = playerStart.y - guardStart.y;
      const distanceSquared = dx * dx + dy * dy, detectSquared = rules.detectRadius ** 2;
      finite(dx, dy, distanceSquared, detectSquared);
      const isChasing = distanceSquared <= detectSquared, distance = Math.sqrt(distanceSquared);
      if (isChasing) chasing.add(guard.id);
      positions.set(guard.id, isChasing && distance !== 0 ? moved(guardStart, dx / distance * rules.speed / 60, dy / distance * rules.speed / 60) : { ...guardStart });
    }
    const contacts = guards.map(guard => relativeSegmentContact(
      player.id, guard.id, playerStart, at(positions, player.id),
      at(before, guard.id), at(positions, guard.id),
      ENTITY_RADII.player + ENTITY_RADII.guard,
    )).filter((contact: ContactWitness) => contact.contacted);
    const caughtByEntityIds = contacts.map((contact: ContactWitness) => contact.entityIds[1]);
    const caught = caughtByEntityIds.length > 0;
    const survived = !caught && tick >= limitTicks;
    let terminal: RunState['terminal'] = null;
    if (caught || survived) {
      const reason = caught ? 'caught' : 'survived';
      terminal = { reason, caught, timeout: false, goalReached: survived, caughtByEntityIds, primaryGuardId: caughtByEntityIds[0] ?? null };
      events.push(event(state, state.lastEventSequence + events.length + 1, tick, 'round_ended',
        { ...terminal, seconds: rules.seconds, elapsedTicks: tick, contactWitnesses: contacts }, [player.id, ...caughtByEntityIds], 'after_move'));
    }
    const budgetExhausted = terminal === null && tick === state.options.maxTicks;
    const next = freezeState({
      ...state, tick, status: terminal === null ? 'running' : 'ended', positions,
      chasingGuardIds: chasing, terminal, lastEventSequence: state.lastEventSequence + events.length,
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
      return result(next, events, [diagnostic]);
    }
    return result(next, events);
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
    return result(freezeState({ ...state, status: 'fault', lastDiagnosticSequence: state.lastDiagnosticSequence + 1 }), [], [diagnostic]);
  }
}
