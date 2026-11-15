/**
 * 第十个玩法族：打字（typing@1）。
 *
 * 一个引擎覆盖三种内容：英文字母、汉字拼音、英语单词。统一形式是：
 *   屏幕给一条题目（`display` 是孩子看到的，可能是「猫」或「apple」），
 *   孩子把 `answer`（永远是 ASCII）的字符一个个敲出来。
 *   汉字不要求输入法——**打拼音**正是 K12 识字课要练的东西。
 *
 * 这个族和前面九个有一个根本不同：**输入不是方向，是字符**。
 * 所以状态里只多一个 `typed` 缓冲区，其余全部复用：
 *   collectedIds = 已完成的题目 id
 *   score        = 打对条数
 *   moves        = 打错次数（错一次就重来这一条，不清空整局）
 * 输入通过 `{ key }` 走，`stepRunAny` 会把它转给这里；方向输入视为无效（不计错）。
 */
import { assertDocument, type Document, type TypingRules } from '../domain/index.js';
import { asciiCompare, deepFreeze, FrozenMap, FrozenSet } from './immutable.js';
import { RuntimeFault } from './geometry.js';
import type { Direction, Point, RunContext, RunOptions, RunResult, RunState, RuntimeDiagnostic } from './types.js';

export const TYPING_MAX_TICKS = 7200;

interface Mechanics { readonly targetCount: number; readonly timeLimitTicks: number; readonly caseSensitive: boolean }
interface TypingItem { readonly id: string; readonly display: string; readonly answer: string; readonly hint?: string }

export function isTypingRuntime(document: Document): boolean { return document.runtimeVersion === 'typing@1'; }
export function typingMechanics(document: Document): Mechanics {
  if (!isTypingRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'not typing');
  return { ...(document.project.rules as TypingRules).typing };
}
export function typingItems(document: Document): readonly TypingItem[] {
  if (!isTypingRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'not typing');
  const scene = document.project.scene as unknown as { items: TypingItem[] };
  return scene.items.map(item => ({ ...item }));
}
/** 从输入对象里取出要打的字符：只接受可打印单字符 */
export function typingKeyOf(input: unknown): string | null {
  if (input === null || typeof input !== 'object') return null;
  const key = (input as { key?: unknown }).key;
  if (typeof key !== 'string') return null;
  if (key === 'Backspace') return '\b';
  if (key.length !== 1) return null;
  if (key === ' ') return ' ';
  return /^[A-Za-z0-9]$/.test(key) ? key : null;
}

function typingFreezeState(state: RunState): RunState {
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
function typingResult(state: RunState, events: GameplayEvent[] = [], diagnostics: RuntimeDiagnostic[] = []): RunResult {
  return Object.freeze({ state, events: Object.freeze(events), diagnostics: Object.freeze(diagnostics), blocked: state.budgetExhausted });
}
type GameplayEvent = RunResult['events'][number];

function typingEvent(state: RunState, sequence: number, tick: number, kind: string, values: Record<string, unknown>,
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
    ruleId: kind === 'round_ended' ? 'rule.typing.target@1' : null,
    positions, observationPhase: phase,
  }) as unknown as GameplayEvent;
}

export function createTypingRun(input: unknown, inputContext: RunContext, inputOptions?: RunOptions): RunResult {
  const document = deepFreeze(assertDocument(input));
  if (!isTypingRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'createTypingRun 只处理 typing');
  const items = typingItems(document);
  if (items.length === 0) throw new RuntimeFault('E_NO_ITEM', 'typing 至少需要一条题目');
  const mechanics = typingMechanics(document);
  if (mechanics.targetCount > items.length) throw new RuntimeFault('E_NOT_ENOUGH_ITEMS', 'targetCount 大于题目数');
  const context = deepFreeze({ ...inputContext });
  const options = deepFreeze({
    eventBudget: inputOptions?.eventBudget ?? 256,
    maxTicks: inputOptions?.maxTicks ?? (mechanics.timeLimitTicks > 0 ? mechanics.timeLimitTicks : TYPING_MAX_TICKS),
    faultInjection: inputOptions?.faultInjection ?? false,
    failAfterEvents: inputOptions?.failAfterEvents ?? null,
  });
  const entities = document.project.scene.entities;
  const state = typingFreezeState({
    document, context, options, tick: 0, status: 'running',
    positions: new Map(entities.map(entity => [entity.id, { x: entity.x, y: entity.y }])),
    collectedIds: new Set(), chasingGuardIds: new Set(), projectiles: [],
    velocityY: 0, onGround: true, hp: 0, wave: 0, enemies: [], towerCooldowns: {}, killedEnemies: 0, spawnedEnemies: 0, shotsFired: 0,
    boxes: [], moves: 0, pushes: 0, lastStepTick: 0, typed: '',
    score: 0, terminal: null,
    lastEventSequence: 1, lastDiagnosticSequence: 0, budgetExhausted: false,
  });
  const started = typingEvent(state, 1, 0, 'run_started', {
    itemCount: items.length, targetCount: mechanics.targetCount,
    timeLimitTicks: mechanics.timeLimitTicks, caseSensitive: mechanics.caseSensitive,
  }, entities.map(entity => entity.id), 'before_move');
  return typingResult(state, [started]);
}

export function stepTyping(state: RunState, input: unknown): RunResult {
  if (state.status !== 'running' || state.budgetExhausted) return typingResult(state);
  const tick = state.tick + 1;
  const mechanics = typingMechanics(state.document);
  const items = typingItems(state.document);
  try {
    const player = state.document.project.scene.entities.find(entity => entity.kind === 'player');
    if (!player) throw new RuntimeFault('E_RUNTIME_STATE', 'Missing player');
    const events: GameplayEvent[] = [];
    const emit = (kind: string, values: Record<string, unknown>, ids: readonly string[], phase: 'before_move' | 'after_move'): void => {
      events.push(typingEvent(state, state.lastEventSequence + events.length + 1, tick, kind, values, ids, phase));
      if (events.length > state.options.eventBudget) throw new RuntimeFault('E_TICK_EVENT_BUDGET', 'Per-tick event budget exceeded');
    };
    const key = typingKeyOf(input);
    const index = state.collectedIds.size;
    const current = items[index];
    const collected = new Set(state.collectedIds);
    let typed = state.typed;
    let score = state.score;
    let mistakes = state.moves;
    let terminal: RunState['terminal'] = null;

    if (key === null || current === undefined) {
      // 方向键/功能键不算错：孩子按到别的键不该被惩罚
      emit('key_ignored', { reason: key === null ? 'not_a_char' : 'no_more_items', tick }, [player.id], 'before_move');
    } else if (key === '\b') {
      typed = typed.slice(0, -1);
      emit('key_backspace', { length: typed.length }, [player.id], 'before_move');
    } else {
      const expected = current.answer.charAt(typed.length) ?? '';
      const matches = mechanics.caseSensitive ? key === expected : key.toLowerCase() === expected.toLowerCase();
      if (!matches) {
        mistakes += 1;
        typed = '';
        emit('key_wrong', { expected, typed: key, answer: current.answer, mistakes }, [player.id], 'before_move');
      } else {
        typed += key;
        emit('key_typed', { key, typed, answer: current.answer, progress: typed.length }, [player.id], 'before_move');
        if (typed.length >= current.answer.length) {
          collected.add(current.id);
          score = collected.size;
          typed = '';
          emit('item_done', { itemId: current.id, display: current.display, answer: current.answer, done: collected.size, total: items.length }, [player.id], 'after_move');
        }
      }
    }

    if (terminal === null && collected.size >= mechanics.targetCount) {
      terminal = { reason: 'cleared', caught: false, timeout: false, goalReached: true, caughtByEntityIds: [], primaryGuardId: null };
      emit('round_ended', { ...terminal, done: collected.size, targetCount: mechanics.targetCount, mistakes }, [player.id], 'after_move');
    }
    const timeUp = mechanics.timeLimitTicks > 0 && tick >= mechanics.timeLimitTicks;
    if (terminal === null && timeUp) {
      terminal = { reason: 'timeout', caught: false, timeout: true, goalReached: false, caughtByEntityIds: [], primaryGuardId: null };
      emit('round_ended', { ...terminal, done: collected.size, targetCount: mechanics.targetCount, mistakes }, [player.id], 'after_move');
    }

    const budgetExhausted = terminal === null && tick === state.options.maxTicks;
    const next = typingFreezeState({
      ...state, tick, status: terminal === null ? 'running' : 'ended',
      collectedIds: collected, typed, score, moves: mistakes, terminal,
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
      return typingResult(next, events, [diagnostic]);
    }
    return typingResult(next, events);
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
    return typingResult(typingFreezeState({ ...state, status: 'fault', lastDiagnosticSequence: state.lastDiagnosticSequence + 1 }), [], [diagnostic]);
  }
}
export type { Direction };
