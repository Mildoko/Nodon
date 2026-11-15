/**
 * 第六个玩法族：推箱子（sokoban@1）。
 *
 * 与前五个根本不同：**离散网格 + 不可逆操作**。之前所有玩法都是连续位置，走错了还能走回来；
 * 推箱子一旦把箱子推进墙角就永远救不回来——这是它唯一值得教的东西：先想，再动。
 *
 * 确定性：网格移动只在 `(tick - 1) % moveTicks === 0` 的 tick 生效，其余 tick 原样返回状态。
 * 没有随机、没有墙钟、没有浮点（全部整数 col/row）。
 */
import { assertDocument, ENTITY_RADII, type Document, type SokobanRules } from '../domain/index.js';
import { asciiCompare, deepFreeze, FrozenMap, FrozenSet } from './immutable.js';
import { RuntimeFault } from './geometry.js';
import type { Direction, Point, RunContext, RunOptions, RunResult, RunState, RuntimeDiagnostic, SokobanBoxState } from './types.js';

export const SOKOBAN_MAX_TICKS = 7200;
const COLS = 16;
const ROWS = 9;
const CELL = 60;

interface Mechanics { readonly moveTicks: number; readonly moveLimit: number }
interface Level {
  readonly walls: ReadonlySet<string>;
  readonly boxes: readonly SokobanBoxState[];
  readonly goals: readonly { readonly id: string; readonly col: number; readonly row: number }[];
}

export function isSokobanRuntime(document: Document): boolean { return document.runtimeVersion === 'sokoban@1'; }

export function sokobanMechanics(document: Document): Mechanics {
  if (!isSokobanRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'not sokoban');
  return { ...(document.project.rules as SokobanRules).sokoban };
}
export function sokobanLevel(document: Document): Level {
  if (!isSokobanRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'not sokoban');
  const scene = document.project.scene as {
    walls: string[]; boxes: { id: string; col: number; row: number }[]; goals: { id: string; col: number; row: number }[];
  };
  return {
    walls: new Set(scene.walls),
    boxes: scene.boxes.map((box: { id: string; col: number; row: number }) => ({ id: box.id, col: box.col, row: box.row })),
    goals: scene.goals.map((goal: { id: string; col: number; row: number }) => ({ id: goal.id, col: goal.col, row: goal.row })),
  };
}
/** 格子中心 → 世界像素（渲染与事件共用同一换算，避免两处各写一遍） */
export function cellCenter(col: number, row: number): Point {
  return { x: col * CELL + CELL / 2, y: row * CELL + CELL / 2 };
}
export function cellOf(point: Point): { col: number; row: number } {
  return { col: Math.floor(point.x / CELL), row: Math.floor(point.y / CELL) };
}

function sokobanFreezeState(state: RunState): RunState {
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
function sokobanResult(state: RunState, events: GameplayEvent[] = [], diagnostics: RuntimeDiagnostic[] = []): RunResult {
  return Object.freeze({ state, events: Object.freeze(events), diagnostics: Object.freeze(diagnostics), blocked: state.budgetExhausted });
}
type GameplayEvent = RunResult['events'][number];

function sokobanEvent(state: RunState, sequence: number, tick: number, kind: string, values: Record<string, unknown>,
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
    ruleId: kind === 'round_ended' ? 'rule.sokoban.cleared@1' : kind === 'box_pushed' ? 'rule.sokoban.push@1' : null,
    positions, observationPhase: phase,
  }) as unknown as GameplayEvent;
}

export function createSokobanRun(input: unknown, inputContext: RunContext, inputOptions?: RunOptions): RunResult {
  const document = deepFreeze(assertDocument(input));
  if (!isSokobanRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'createSokobanRun 只处理 sokoban');
  const players = document.project.scene.entities.filter(entity => entity.kind === 'player');
  if (players.length !== 1) throw new RuntimeFault('E_RUNTIME_STATE', 'sokoban 需要恰好一个玩家');
  const level = sokobanLevel(document);
  if (level.boxes.length === 0) throw new RuntimeFault('E_NO_BOX', 'sokoban 至少需要一个箱子');
  const mechanics = sokobanMechanics(document);
  const context = deepFreeze({ ...inputContext });
  const options = deepFreeze({
    eventBudget: inputOptions?.eventBudget ?? 256,
    maxTicks: inputOptions?.maxTicks ?? SOKOBAN_MAX_TICKS,
    faultInjection: inputOptions?.faultInjection ?? false,
    failAfterEvents: inputOptions?.failAfterEvents ?? null,
  });
  const entities = document.project.scene.entities;
  const state = sokobanFreezeState({
    document, context, options, tick: 0, status: 'running',
    positions: new Map(entities.map(entity => [entity.id, { x: entity.x, y: entity.y }])),
    collectedIds: new Set(), chasingGuardIds: new Set(), projectiles: [],
    velocityY: 0, onGround: true, hp: 0, wave: 0, enemies: [], towerCooldowns: {}, killedEnemies: 0, spawnedEnemies: 0, shotsFired: 0,
    boxes: level.boxes, moves: 0, pushes: 0,
    // 负数 = 已经"冷却完毕"：按下第一下必须立刻走一格，而不是等下一个节拍
    lastStepTick: -mechanics.moveTicks, typed: '',
    score: 0, terminal: null,
    lastEventSequence: 1, lastDiagnosticSequence: 0, budgetExhausted: false,
  });
  const started = sokobanEvent(state, 1, 0, 'run_started', {
    boxCount: level.boxes.length, goalCount: level.goals.length, wallCount: level.walls.size,
    moveTicks: mechanics.moveTicks, moveLimit: mechanics.moveLimit,
  }, entities.map(entity => entity.id), 'before_move');
  return sokobanResult(state, [started]);
}

const inGrid = (col: number, row: number): boolean => col >= 0 && col < COLS && row >= 0 && row < ROWS;
const key = (col: number, row: number): string => `${col},${row}`;
const boxAt = (boxes: readonly SokobanBoxState[], col: number, row: number): SokobanBoxState | undefined =>
  boxes.find(box => box.col === col && box.row === row);
const goalAt = (level: Level, col: number, row: number): boolean =>
  level.goals.some(goal => goal.col === col && goal.row === row);

export function stepSokoban(state: RunState, input: Direction): RunResult {
  if (state.status !== 'running' || state.budgetExhausted) return sokobanResult(state);
  const tick = state.tick + 1;
  const mechanics = sokobanMechanics(state.document);
  const level = sokobanLevel(state.document);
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
      events.push(sokobanEvent(state, state.lastEventSequence + events.length + 1, tick, kind, values, ids, phase));
      if (events.length > state.options.eventBudget) throw new RuntimeFault('E_TICK_EVENT_BUDGET', 'Per-tick event budget exceeded');
    };
    const diagonal = input.x !== 0 && input.y !== 0;
    const wantsMove = !diagonal && (input.x !== 0 || input.y !== 0);
    // 网格移动节奏：距上次移动满 moveTicks 才走一格。
    // 关键在于锚点是"上次移动"而不是全局 tick 网格——原来用 (tick-1) % moveTicks，
    // 玩家按下方向和节拍对不齐时最多白等一整个周期（166ms），手感就是"卡"。
    const ready = wantsMove && tick - state.lastStepTick >= mechanics.moveTicks;
    if (!ready) {
      // 步数上限：到点但还没走完全部箱子，也要能在"步数用完"时结束
      const expired = mechanics.moveLimit > 0 && state.moves >= mechanics.moveLimit;
      const terminal = expired
        ? { reason: 'defeated' as const, caught: false, timeout: false, goalReached: false, caughtByEntityIds: [], primaryGuardId: null }
        : null;
      if (terminal !== null) emit('round_ended', { ...terminal, moves: state.moves, pushes: state.pushes, boxesOnGoal: countOnGoal(state.boxes, level) }, [player.id], 'after_move');
      return sokobanResult(sokobanFreezeState({
        ...state, tick, status: terminal === null ? 'running' : 'ended', terminal,
        lastEventSequence: state.lastEventSequence + events.length,
      }), events);
    }

    const lastStepTick = tick;
    const targetCol = from.col + input.x;
    const targetRow = from.row + input.y;
    const positions = new Map(state.positions);
    let boxes = state.boxes;
    let moves = state.moves;
    let pushes = state.pushes;
    let terminal: RunState['terminal'] = null;

    if (!inGrid(targetCol, targetRow) || level.walls.has(key(targetCol, targetRow))) {
      emit('move_blocked', { dirX: input.x, dirY: input.y, targetCol, targetRow, blockedBy: 'wall', moves: state.moves }, [player.id], 'before_move');
    } else {
      const box = boxAt(boxes, targetCol, targetRow);
      if (box === undefined) {
        positions.set(player.id, cellCenter(targetCol, targetRow));
        moves += 1;
        emit('grid_step', { fromCol: from.col, fromRow: from.row, toCol: targetCol, toRow: targetRow, moves }, [player.id], 'after_move');
      } else {
        const beyondCol = targetCol + input.x;
        const beyondRow = targetRow + input.y;
        const blocked = !inGrid(beyondCol, beyondRow) || level.walls.has(key(beyondCol, beyondRow))
          || boxAt(boxes, beyondCol, beyondRow) !== undefined;
        if (blocked) {
          emit('move_blocked', { dirX: input.x, dirY: input.y, targetCol, targetRow, blockedBy: 'box', boxId: box.id, moves: state.moves }, [player.id, box.id], 'before_move');
        } else {
          boxes = boxes.map(item => (item.id === box.id ? { id: item.id, col: beyondCol, row: beyondRow } : item));
          positions.set(player.id, cellCenter(targetCol, targetRow));
          moves += 1;
          pushes += 1;
          const onGoal = goalAt(level, beyondCol, beyondRow);
          emit('box_pushed', {
            boxId: box.id, fromCol: box.col, fromRow: box.row, toCol: beyondCol, toRow: beyondRow,
            onGoal, moves, pushes, boxesOnGoal: countOnGoal(boxes, level),
          }, [player.id, box.id], 'after_move');
        }
      }
    }

    // 终局判定：所有箱子都到位 ⇒ 通关；步数用完还有箱子没到位 ⇒ 失败
    const onGoal = countOnGoal(boxes, level);
    if (pushes > 0 || moves !== state.moves) {
      if (onGoal === level.boxes.length) {
        terminal = { reason: 'cleared', caught: false, timeout: false, goalReached: true, caughtByEntityIds: [], primaryGuardId: null };
      } else if (mechanics.moveLimit > 0 && moves >= mechanics.moveLimit) {
        terminal = { reason: 'defeated', caught: false, timeout: false, goalReached: false, caughtByEntityIds: [], primaryGuardId: null };
      }
      if (terminal !== null) emit('round_ended', { ...terminal, moves, pushes, boxesOnGoal: onGoal }, [player.id], 'after_move');
    }

    const budgetExhausted = terminal === null && tick === state.options.maxTicks;
    const next = sokobanFreezeState({
      ...state, tick, status: terminal === null ? 'running' : 'ended', positions, boxes, moves, pushes, terminal, lastStepTick,
      score: onGoal,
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
      return sokobanResult(next, events, [diagnostic]);
    }
    return sokobanResult(next, events);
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
    return sokobanResult(sokobanFreezeState({ ...state, status: 'fault', lastDiagnosticSequence: state.lastDiagnosticSequence + 1 }), [], [diagnostic]);
  }
}

function countOnGoal(boxes: readonly SokobanBoxState[], level: Level): number {
  return boxes.filter(box => goalAt(level, box.col, box.row)).length;
}
export { ENTITY_RADII as SOKOBAN_ENTITY_RADII };
