/**
 * 第九个玩法族：顺序链（sequence@1）。
 *
 * 一个引擎服务三种学科：编程思维（先做什么、后做什么）、科学流程（生产者→消费者）、
 * 时间线（历史事件排序）。共同结构是"**必须按给定顺序完成**"。
 *
 * 与迷宫/推箱子相同的部分直接复用：格子中心换算、网格节流、墙体集合。
 * 不同的是失败方式——踩错目标不是"没反应"，而是按 `strictness` 处理：
 *   reset：清空已完成的顺序，从头再来（对 K12 更友好，惩罚不至于劝退）
 *   fail ：直接失败（高年级/挑战模式）
 */
import { assertDocument, type Document, type SequenceRules } from '../domain/index.js';
import { asciiCompare, deepFreeze, FrozenMap, FrozenSet } from './immutable.js';
import { RuntimeFault } from './geometry.js';
import { cellCenter, cellOf } from './sokoban.js';
import type { Direction, Point, RunContext, RunOptions, RunResult, RunState, RuntimeDiagnostic } from './types.js';

export const SEQUENCE_MAX_TICKS = 7200;
const SEQ_COLS = 16;
const SEQ_ROWS = 9;

interface Mechanics { readonly moveTicks: number; readonly moveLimit: number; readonly strictness: 'reset' | 'fail' }
interface SequenceItem { readonly id: string; readonly col: number; readonly row: number; readonly label: string }
interface SequenceLevel { readonly walls: ReadonlySet<string>; readonly items: readonly SequenceItem[] }

export function isSequenceRuntime(document: Document): boolean { return document.runtimeVersion === 'sequence@1'; }
export function sequenceMechanics(document: Document): Mechanics {
  if (!isSequenceRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'not sequence');
  return { ...(document.project.rules as SequenceRules).sequence };
}
export function sequenceLevel(document: Document): SequenceLevel {
  if (!isSequenceRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'not sequence');
  const scene = document.project.scene as unknown as { walls: string[]; items: { id: string; col: number; row: number; label: string }[] };
  return {
    walls: new Set(scene.walls),
    items: scene.items.map((item: { id: string; col: number; row: number; label: string }) =>
      ({ id: item.id, col: item.col, row: item.row, label: item.label })),
  };
}

function seqFreezeState(state: RunState): RunState {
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
function seqResult(state: RunState, events: GameplayEvent[] = [], diagnostics: RuntimeDiagnostic[] = []): RunResult {
  return Object.freeze({ state, events: Object.freeze(events), diagnostics: Object.freeze(diagnostics), blocked: state.budgetExhausted });
}
type GameplayEvent = RunResult['events'][number];

function seqEvent(state: RunState, sequence: number, tick: number, kind: string, values: Record<string, unknown>,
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
    ruleId: kind === 'round_ended' ? 'rule.sequence.order@1' : null,
    positions, observationPhase: phase,
  }) as unknown as GameplayEvent;
}

export function createSequenceRun(input: unknown, inputContext: RunContext, inputOptions?: RunOptions): RunResult {
  const document = deepFreeze(assertDocument(input));
  if (!isSequenceRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'createSequenceRun 只处理 sequence');
  const players = document.project.scene.entities.filter(entity => entity.kind === 'player');
  if (players.length !== 1) throw new RuntimeFault('E_RUNTIME_STATE', 'sequence 需要恰好一个玩家');
  const level = sequenceLevel(document);
  if (level.items.length === 0) throw new RuntimeFault('E_NO_ITEM', 'sequence 至少需要一个目标');
  const mechanics = sequenceMechanics(document);
  const context = deepFreeze({ ...inputContext });
  const options = deepFreeze({
    eventBudget: inputOptions?.eventBudget ?? 256,
    maxTicks: inputOptions?.maxTicks ?? SEQUENCE_MAX_TICKS,
    faultInjection: inputOptions?.faultInjection ?? false,
    failAfterEvents: inputOptions?.failAfterEvents ?? null,
  });
  const entities = document.project.scene.entities;
  const state = seqFreezeState({
    document, context, options, tick: 0, status: 'running',
    positions: new Map(entities.map(entity => [entity.id, { x: entity.x, y: entity.y }])),
    collectedIds: new Set(), chasingGuardIds: new Set(), projectiles: [],
    velocityY: 0, onGround: true, hp: 0, wave: 0, enemies: [], towerCooldowns: {}, killedEnemies: 0, spawnedEnemies: 0, shotsFired: 0,
    boxes: [], moves: 0, pushes: 0, lastStepTick: -mechanics.moveTicks, typed: '',
    score: 0, terminal: null,
    lastEventSequence: 1, lastDiagnosticSequence: 0, budgetExhausted: false,
  });
  const started = seqEvent(state, 1, 0, 'run_started', {
    itemCount: level.items.length, wallCount: level.walls.size,
    moveTicks: mechanics.moveTicks, moveLimit: mechanics.moveLimit, strictness: mechanics.strictness,
  }, entities.map(entity => entity.id), 'before_move');
  return seqResult(state, [started]);
}

const seqInGrid = (col: number, row: number): boolean => col >= 0 && col < SEQ_COLS && row >= 0 && row < SEQ_ROWS;

export function stepSequence(state: RunState, input: Direction): RunResult {
  if (state.status !== 'running' || state.budgetExhausted) return seqResult(state);
  const tick = state.tick + 1;
  const mechanics = sequenceMechanics(state.document);
  const level = sequenceLevel(state.document);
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
    const from = cellOf(start);
    const events: GameplayEvent[] = [];
    const emit = (kind: string, values: Record<string, unknown>, ids: readonly string[], phase: 'before_move' | 'after_move'): void => {
      events.push(seqEvent(state, state.lastEventSequence + events.length + 1, tick, kind, values, ids, phase));
      if (events.length > state.options.eventBudget) throw new RuntimeFault('E_TICK_EVENT_BUDGET', 'Per-tick event budget exceeded');
    };
    const diagonal = input.x !== 0 && input.y !== 0;
    const wantsMove = !diagonal && (input.x !== 0 || input.y !== 0);
    const ready = wantsMove && tick - state.lastStepTick >= mechanics.moveTicks;
    if (!ready) {
      const expired = mechanics.moveLimit > 0 && state.moves >= mechanics.moveLimit;
      const terminal = expired
        ? { reason: 'defeated' as const, caught: false, timeout: false, goalReached: false, caughtByEntityIds: [], primaryGuardId: null }
        : null;
      if (terminal !== null) emit('round_ended', { ...terminal, moves: state.moves, progress: state.collectedIds.size }, [player.id], 'after_move');
      return seqResult(seqFreezeState({
        ...state, tick, status: terminal === null ? 'running' : 'ended', terminal,
        lastEventSequence: state.lastEventSequence + events.length,
      }), events);
    }

    const lastStepTick = tick;
    const targetCol = from.col + input.x;
    const targetRow = from.row + input.y;
    const positions = new Map(state.positions);
    const collected = new Set(state.collectedIds);
    const items = level.items;
    let moves = state.moves;
    let score = state.score;
    let terminal: RunState['terminal'] = null;

    if (!seqInGrid(targetCol, targetRow) || level.walls.has(`${targetCol},${targetRow}`)) {
      emit('move_blocked', { dirX: input.x, dirY: input.y, targetCol, targetRow, blockedBy: 'wall', moves: state.moves }, [player.id], 'before_move');
    } else {
      positions.set(player.id, cellCenter(targetCol, targetRow));
      moves += 1;
      emit('grid_step', { fromCol: from.col, fromRow: from.row, toCol: targetCol, toRow: targetRow, moves }, [player.id], 'after_move');
      // 站在某个序号目标上：对就推进，错就按 strictness 处理
      const index = items.findIndex(item => item.col === targetCol && item.row === targetRow);
      if (index >= 0) {
        const expected = collected.size; // 下一个该踩的是第 expected 个（0 基）
        const item = items[index]!;
        if (index === expected) {
          collected.add(item.id);
          score = collected.size;
          emit('order_step', { itemId: item.id, label: item.label, index: index + 1, total: items.length, progress: collected.size }, [player.id], 'after_move');
        } else if (!collected.has(item.id)) {
          // 踩错：先说清"该踩第几个"，再决定是清空还是直接失败
          emit('order_wrong', {
            itemId: item.id, label: item.label, expectedIndex: expected + 1, actualIndex: index + 1,
            strictness: mechanics.strictness, progressBefore: collected.size,
          }, [player.id], 'after_move');
          if (mechanics.strictness === 'fail') {
            terminal = { reason: 'defeated', caught: false, timeout: false, goalReached: false, caughtByEntityIds: [], primaryGuardId: null };
          } else {
            collected.clear();
            score = 0;
          }
        }
      }
      if (terminal === null && collected.size === items.length) {
        terminal = { reason: 'cleared', caught: false, timeout: false, goalReached: true, caughtByEntityIds: [], primaryGuardId: null };
      }
      if (terminal !== null) emit('round_ended', { ...terminal, moves, progress: collected.size, score }, [player.id], 'after_move');
    }

    const budgetExhausted = terminal === null && tick === state.options.maxTicks;
    const next = seqFreezeState({
      ...state, tick, status: terminal === null ? 'running' : 'ended', positions, moves, score,
      collectedIds: collected, terminal, lastStepTick,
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
      return seqResult(next, events, [diagnostic]);
    }
    return seqResult(next, events);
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
    return seqResult(seqFreezeState({ ...state, status: 'fault', lastDiagnosticSequence: state.lastDiagnosticSequence + 1 }), [], [diagnostic]);
  }
}
