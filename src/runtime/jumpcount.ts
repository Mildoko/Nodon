/**
 * 第十一个玩法族：数轴跳跃（jumpcount@1）。
 *
 * K12 数学最基础的表征是**数轴**：加法是往右跳、减法是往左跳、乘法是"跳几次"、
 * 除法是"跳几次能到"。这个族把这些都变成同一个动作：
 *   - 屏幕上一条 0..max 的数字线，每次按键跳固定步长 `step`
 *   - 题目说清要停在哪（`prompt`）
 *   - 站对了按确认（上键）才算过关；站错了确认直接失败——**不能靠乱试**
 *
 * 和别的族的区别：位置不是连续像素而是**离散的格点值**，一次跳跃跨过 step 个格点，
 * 所以"跳过头"和"少跳一次"都是真实的失败，这正是要教的东西。
 */
import { assertDocument, type Document, type JumpcountRules } from '../domain/index.js';
import { asciiCompare, deepFreeze, FrozenMap, FrozenSet } from './immutable.js';
import { RuntimeFault } from './geometry.js';
import type { Direction, Point, RunContext, RunOptions, RunResult, RunState, RuntimeDiagnostic } from './types.js';

export const JUMPCOUNT_MAX_TICKS = 7200;

interface Mechanics { readonly maxJumps: number; readonly jumpTicks: number; readonly timeLimitTicks: number }
interface Line { readonly max: number; readonly step: number; readonly start: number; readonly target: number; readonly prompt: string }

export function isJumpcountRuntime(document: Document): boolean { return document.runtimeVersion === 'jumpcount@1'; }
export function jumpcountMechanics(document: Document): Mechanics {
  if (!isJumpcountRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'not jumpcount');
  return { ...(document.project.rules as JumpcountRules).jumpcount };
}
export function jumpcountLine(document: Document): Line {
  if (!isJumpcountRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'not jumpcount');
  const scene = document.project.scene as unknown as { line: { max: number; step: number }; start: number; target: number; prompt: string };
  return { ...scene.line, start: scene.start, target: scene.target, prompt: scene.prompt };
}
/** 当前值 → 屏幕坐标（数字线居中对齐，一格一个位置） */
export function jumpcountX(value: number, line: Line, worldWidth: number): number {
  const spacing = Math.min(64, (worldWidth - 120) / line.max);
  const totalWidth = spacing * line.max;
  return (worldWidth - totalWidth) / 2 + value * spacing;
}

function jumpFreezeState(state: RunState): RunState {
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
function jumpResult(state: RunState, events: GameplayEvent[] = [], diagnostics: RuntimeDiagnostic[] = []): RunResult {
  return Object.freeze({ state, events: Object.freeze(events), diagnostics: Object.freeze(diagnostics), blocked: state.budgetExhausted });
}
type GameplayEvent = RunResult['events'][number];

function jumpEvent(state: RunState, sequence: number, tick: number, kind: string, values: Record<string, unknown>,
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
    ruleId: kind === 'round_ended' ? 'rule.jumpcount.target@1' : null,
    positions, observationPhase: phase,
  }) as unknown as GameplayEvent;
}

export function createJumpcountRun(input: unknown, inputContext: RunContext, inputOptions?: RunOptions): RunResult {
  const document = deepFreeze(assertDocument(input));
  if (!isJumpcountRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'createJumpcountRun 只处理 jumpcount');
  const players = document.project.scene.entities.filter(entity => entity.kind === 'player');
  if (players.length !== 1) throw new RuntimeFault('E_RUNTIME_STATE', 'jumpcount 需要恰好一个玩家');
  const line = jumpcountLine(document);
  const mechanics = jumpcountMechanics(document);
  const context = deepFreeze({ ...inputContext });
  const options = deepFreeze({
    eventBudget: inputOptions?.eventBudget ?? 256,
    maxTicks: inputOptions?.maxTicks ?? (mechanics.timeLimitTicks > 0 ? mechanics.timeLimitTicks : JUMPCOUNT_MAX_TICKS),
    faultInjection: inputOptions?.faultInjection ?? false,
    failAfterEvents: inputOptions?.failAfterEvents ?? null,
  });
  const entities = document.project.scene.entities;
  const worldWidth = document.project.scene.width;
  const state = jumpFreezeState({
    document, context, options, tick: 0, status: 'running',
    positions: new Map(entities.map(entity => [entity.id, { x: jumpcountX(line.start, line, worldWidth), y: 400 }])),
    collectedIds: new Set(), chasingGuardIds: new Set(), projectiles: [],
    velocityY: 0, onGround: true, hp: 0, wave: 0, enemies: [], towerCooldowns: {}, killedEnemies: 0, spawnedEnemies: 0, shotsFired: 0,
    boxes: [], moves: 0, pushes: 0, lastStepTick: -mechanics.jumpTicks, typed: '',
    score: line.start, terminal: null,
    lastEventSequence: 1, lastDiagnosticSequence: 0, budgetExhausted: false,
  });
  const started = jumpEvent(state, 1, 0, 'run_started', {
    max: line.max, step: line.step, start: line.start, target: line.target, prompt: line.prompt,
    maxJumps: mechanics.maxJumps, jumpTicks: mechanics.jumpTicks, timeLimitTicks: mechanics.timeLimitTicks,
  }, entities.map(entity => entity.id), 'before_move');
  return jumpResult(state, [started]);
}

export function stepJumpcount(state: RunState, input: Direction): RunResult {
  if (state.status !== 'running' || state.budgetExhausted) return jumpResult(state);
  const tick = state.tick + 1;
  const mechanics = jumpcountMechanics(state.document);
  const line = jumpcountLine(state.document);
  const worldWidth = state.document.project.scene.width;
  try {
    if (input === null || typeof input !== 'object' || Object.keys(input).length !== 2
      || !Object.hasOwn(input, 'x') || !Object.hasOwn(input, 'y')
      || ![-1, 0, 1].includes(input.x) || ![-1, 0, 1].includes(input.y)) {
      throw new RuntimeFault('E_RUNTIME_INPUT', 'Direction requires x/y in -1,0,1');
    }
    const player = state.document.project.scene.entities.find(entity => entity.kind === 'player');
    if (!player) throw new RuntimeFault('E_RUNTIME_STATE', 'Missing player');
    const events: GameplayEvent[] = [];
    const emit = (kind: string, values: Record<string, unknown>, ids: readonly string[], phase: 'before_move' | 'after_move'): void => {
      events.push(jumpEvent(state, state.lastEventSequence + events.length + 1, tick, kind, values, ids, phase));
      if (events.length > state.options.eventBudget) throw new RuntimeFault('E_TICK_EVENT_BUDGET', 'Per-tick event budget exceeded');
    };
    const confirm = input.y === -1;
    const wantsJump = !confirm && input.x !== 0;
    const ready = wantsJump && tick - state.lastStepTick >= mechanics.jumpTicks;
    const position = state.score;
    const positions = new Map(state.positions);
    let jumps = state.moves;
    let next = position;
    let terminal: RunState['terminal'] = null;

    if (confirm) {
      // 确认：站对了通关，站错了直接失败（不能靠乱按试出来）
      emit('jump_confirmed', { value: position, target: line.target, correct: position === line.target, jumps }, [player.id], 'after_move');
      if (position === line.target) {
        terminal = { reason: 'cleared', caught: false, timeout: false, goalReached: true, caughtByEntityIds: [], primaryGuardId: null };
      } else {
        terminal = { reason: 'defeated', caught: false, timeout: false, goalReached: false, caughtByEntityIds: [], primaryGuardId: null };
      }
      emit('round_ended', { ...terminal, value: position, target: line.target, jumps }, [player.id], 'after_move');
    } else if (ready) {
      const desired = position + input.x * line.step;
      if (desired < 0 || desired > line.max) {
        // 跳出线外不算数：不消耗跳跃次数，但要告诉孩子"到边了"
        emit('jump_blocked', { value: position, desired, reason: 'off_line', max: line.max }, [player.id], 'before_move');
      } else {
        next = desired;
        jumps += 1;
        positions.set(player.id, { x: jumpcountX(next, line, worldWidth), y: 400 });
        emit('jump_made', { from: position, to: next, step: line.step, jumps, maxJumps: mechanics.maxJumps }, [player.id], 'after_move');
        if (jumps >= mechanics.maxJumps && next !== line.target) {
          // 跳满了还没站在答案上：失败（教"次数用完了"）
          terminal = { reason: 'defeated', caught: false, timeout: false, goalReached: false, caughtByEntityIds: [], primaryGuardId: null };
          emit('round_ended', { ...terminal, value: next, target: line.target, jumps }, [player.id], 'after_move');
        }
      }
    }

    const timeUp = mechanics.timeLimitTicks > 0 && tick >= mechanics.timeLimitTicks;
    if (terminal === null && timeUp) {
      terminal = { reason: 'timeout', caught: false, timeout: true, goalReached: false, caughtByEntityIds: [], primaryGuardId: null };
      emit('round_ended', { ...terminal, value: next, target: line.target, jumps }, [player.id], 'after_move');
    }

    const budgetExhausted = terminal === null && tick === state.options.maxTicks;
    const result = jumpFreezeState({
      ...state, tick, status: terminal === null ? 'running' : 'ended',
      positions, moves: jumps, score: next, terminal,
      lastStepTick: ready ? tick : state.lastStepTick,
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
        positions: Object.fromEntries([...result.positions].map(([id, point]) => [id, { x: point.x, y: point.y }])),
        kind: 'runner_budget', actualValues: { code: 'E_RUNNER_BUDGET', maxTicks: state.options.maxTicks, faultInjection: state.options.faultInjection },
      }) as RuntimeDiagnostic;
      return jumpResult(result, events, [diagnostic]);
    }
    return jumpResult(result, events);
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
    return jumpResult(jumpFreezeState({ ...state, status: 'fault', lastDiagnosticSequence: state.lastDiagnosticSequence + 1 }), [], [diagnostic]);
  }
}
