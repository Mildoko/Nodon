/**
 * 第八个玩法族：迷宫（maze@1）。
 *
 * 与推箱子同属"离散网格"，但少了不可逆操作——走错了退回来就行。
 * 所以它的价值不在难度，而在**结构**：路网、死路、钥匙的先后顺序。
 *
 * 复用推箱子已经验证过的三件事：格子中心换算（cellCenter/cellOf）、
 * 网格节流（moveTicks，锚在上次移动）、墙体集合表示。
 *
 * 终局：走到出口 ⇒ 'goal'（有钥匙时必须先拿齐）；步数用完 ⇒ 'defeated'。
 */
import { assertDocument, type Document, type MazeRules } from '../domain/index.js';
import { asciiCompare, deepFreeze, FrozenMap, FrozenSet } from './immutable.js';
import { RuntimeFault } from './geometry.js';
import { cellCenter, cellOf } from './sokoban.js';
import type { Direction, Point, RunContext, RunOptions, RunResult, RunState, RuntimeDiagnostic } from './types.js';

export const MAZE_MAX_TICKS = 7200;
// 名字必须带前缀：打包后所有运行时共用一个作用域（T4-11 会扫重名）
const MAZE_COLS = 16;
const MAZE_ROWS = 9;
const MAZE_CELL = 60;

interface Mechanics { readonly moveTicks: number; readonly moveLimit: number; readonly requireKeys: boolean }
interface MazeLevel {
  readonly walls: ReadonlySet<string>;
  readonly exitCell: { readonly col: number; readonly row: number };
  readonly keys: readonly { readonly id: string; readonly col: number; readonly row: number }[];
}

export function isMazeRuntime(document: Document): boolean { return document.runtimeVersion === 'maze@1'; }
export function mazeMechanics(document: Document): Mechanics {
  if (!isMazeRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'not maze');
  return { ...(document.project.rules as MazeRules).maze };
}
export function mazeLevel(document: Document): MazeLevel {
  if (!isMazeRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'not maze');
  const scene = document.project.scene as unknown as {
    walls: string[]; exitCell: { col: number; row: number }; keys: { id: string; col: number; row: number }[];
  };
  return {
    walls: new Set(scene.walls),
    exitCell: { ...scene.exitCell },
    keys: (scene.keys ?? []).map((key: { id: string; col: number; row: number }) => ({ id: key.id, col: key.col, row: key.row })),
  };
}

function mazeFreezeState(state: RunState): RunState {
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
function mazeResult(state: RunState, events: GameplayEvent[] = [], diagnostics: RuntimeDiagnostic[] = []): RunResult {
  return Object.freeze({ state, events: Object.freeze(events), diagnostics: Object.freeze(diagnostics), blocked: state.budgetExhausted });
}
type GameplayEvent = RunResult['events'][number];

function mazeEvent(state: RunState, sequence: number, tick: number, kind: string, values: Record<string, unknown>,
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
    ruleId: kind === 'round_ended' ? 'rule.maze.exit@1' : null,
    positions, observationPhase: phase,
  }) as unknown as GameplayEvent;
}

export function createMazeRun(input: unknown, inputContext: RunContext, inputOptions?: RunOptions): RunResult {
  const document = deepFreeze(assertDocument(input));
  if (!isMazeRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'createMazeRun 只处理 maze');
  const players = document.project.scene.entities.filter(entity => entity.kind === 'player');
  if (players.length !== 1) throw new RuntimeFault('E_RUNTIME_STATE', 'maze 需要恰好一个玩家');
  const level = mazeLevel(document);
  const mechanics = mazeMechanics(document);
  if (mechanics.requireKeys && level.keys.length === 0) throw new RuntimeFault('E_NO_KEY', 'requireKeys 但没有钥匙');
  const context = deepFreeze({ ...inputContext });
  const options = deepFreeze({
    eventBudget: inputOptions?.eventBudget ?? 256,
    maxTicks: inputOptions?.maxTicks ?? MAZE_MAX_TICKS,
    faultInjection: inputOptions?.faultInjection ?? false,
    failAfterEvents: inputOptions?.failAfterEvents ?? null,
  });
  const entities = document.project.scene.entities;
  const state = mazeFreezeState({
    document, context, options, tick: 0, status: 'running',
    positions: new Map(entities.map(entity => [entity.id, { x: entity.x, y: entity.y }])),
    collectedIds: new Set(), chasingGuardIds: new Set(), projectiles: [],
    velocityY: 0, onGround: true, hp: 0, wave: 0, enemies: [], towerCooldowns: {}, killedEnemies: 0, spawnedEnemies: 0, shotsFired: 0,
    boxes: [], moves: 0, pushes: 0, lastStepTick: -mechanics.moveTicks, typed: '',
    score: 0, terminal: null,
    lastEventSequence: 1, lastDiagnosticSequence: 0, budgetExhausted: false,
  });
  const started = mazeEvent(state, 1, 0, 'run_started', {
    wallCount: level.walls.size, keyCount: level.keys.length, requireKeys: mechanics.requireKeys,
    exitCol: level.exitCell.col, exitRow: level.exitCell.row, moveTicks: mechanics.moveTicks, moveLimit: mechanics.moveLimit,
  }, entities.map(entity => entity.id), 'before_move');
  return mazeResult(state, [started]);
}

const mazeInGrid = (col: number, row: number): boolean => col >= 0 && col < MAZE_COLS && row >= 0 && row < MAZE_ROWS;
const mazeKey = (col: number, row: number): string => `${col},${row}`;

export function stepMaze(state: RunState, input: Direction): RunResult {
  if (state.status !== 'running' || state.budgetExhausted) return mazeResult(state);
  const tick = state.tick + 1;
  const mechanics = mazeMechanics(state.document);
  const level = mazeLevel(state.document);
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
      events.push(mazeEvent(state, state.lastEventSequence + events.length + 1, tick, kind, values, ids, phase));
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
      if (terminal !== null) emit('round_ended', { ...terminal, moves: state.moves, keys: state.collectedIds.size }, [player.id], 'after_move');
      return mazeResult(mazeFreezeState({
        ...state, tick, status: terminal === null ? 'running' : 'ended', terminal,
        lastEventSequence: state.lastEventSequence + events.length,
      }), events);
    }

    const lastStepTick = tick;
    const targetCol = from.col + input.x;
    const targetRow = from.row + input.y;
    const positions = new Map(state.positions);
    const collected = new Set(state.collectedIds);
    let moves = state.moves;
    let terminal: RunState['terminal'] = null;

    if (!mazeInGrid(targetCol, targetRow) || level.walls.has(mazeKey(targetCol, targetRow))) {
      emit('move_blocked', { dirX: input.x, dirY: input.y, targetCol, targetRow, blockedBy: 'wall', moves: state.moves }, [player.id], 'before_move');
    } else {
      positions.set(player.id, cellCenter(targetCol, targetRow));
      moves += 1;
      emit('grid_step', { fromCol: from.col, fromRow: from.row, toCol: targetCol, toRow: targetRow, moves }, [player.id], 'after_move');
      // 踩到钥匙就收下
      for (const item of level.keys) {
        if (item.col === targetCol && item.row === targetRow && !collected.has(item.id)) {
          collected.add(item.id);
          emit('key_collected', { keyId: item.id, col: item.col, row: item.row, keysLeft: level.keys.length - collected.size }, [player.id], 'after_move');
        }
      }
      const atExit = targetCol === level.exitCell.col && targetRow === level.exitCell.row;
      const hasAllKeys = !mechanics.requireKeys || collected.size >= level.keys.length;
      if (atExit && hasAllKeys) {
        terminal = { reason: 'goal', caught: false, timeout: false, goalReached: true, caughtByEntityIds: [], primaryGuardId: null };
        emit('round_ended', { ...terminal, moves, keys: collected.size }, [player.id], 'after_move');
      } else if (mechanics.moveLimit > 0 && moves >= mechanics.moveLimit) {
        terminal = { reason: 'defeated', caught: false, timeout: false, goalReached: false, caughtByEntityIds: [], primaryGuardId: null };
        emit('round_ended', { ...terminal, moves, keys: collected.size }, [player.id], 'after_move');
      }
    }

    const budgetExhausted = terminal === null && tick === state.options.maxTicks;
    const next = mazeFreezeState({
      ...state, tick, status: terminal === null ? 'running' : 'ended', positions, moves, collectedIds: collected,
      score: collected.size, terminal, lastStepTick,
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
      return mazeResult(next, events, [diagnostic]);
    }
    return mazeResult(next, events);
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
    return mazeResult(mazeFreezeState({ ...state, status: 'fault', lastDiagnosticSequence: state.lastDiagnosticSequence + 1 }), [], [diagnostic]);
  }
}

