export * from './types.js';
export { createSurviveRun, stepSurvive, SURVIVE_MAX_TICKS, isSurviveRuntime, mechanicsOf } from './survive.js';
export { createParkourRun, stepParkour, PARKOUR_MAX_TICKS, parkourMechanics, parkourPlatforms } from './parkour.js';
export { createDefenseRun, stepDefense, DEFENSE_MAX_TICKS, defenseRules, defenseTowers } from './defense.js';
export { createSokobanRun, stepSokoban, SOKOBAN_MAX_TICKS, sokobanMechanics, sokobanLevel, cellCenter, cellOf } from './sokoban.js';
export { createBreakoutRun, stepBreakout, BREAKOUT_MAX_TICKS, breakoutMechanics, breakoutBricks, paddleRect, ballOf, isPrime } from './breakout.js';
export { createMazeRun, stepMaze, MAZE_MAX_TICKS, mazeMechanics, mazeLevel } from './maze.js';
export { createSequenceRun, stepSequence, SEQUENCE_MAX_TICKS, sequenceMechanics, sequenceLevel } from './sequence.js';
export { createTypingRun, stepTyping, TYPING_MAX_TICKS, typingMechanics, typingItems, typingKeyOf } from './typing.js';
export { createJumpcountRun, stepJumpcount, JUMPCOUNT_MAX_TICKS, jumpcountMechanics, jumpcountLine, jumpcountX } from './jumpcount.js';
export { relativeSegmentContact, RuntimeFault } from './geometry.js';
export { snapshotRun, positionsRecord } from './snapshot.js';
export { CODE_PREFIX, CodeError, encodeSaveCode, decodeSaveCode, assertSaveCode, compareScores, describeScore, crc32, gameIdOf } from './save.js';
export type { SaveCode, RunScore, ResumeState, CodeKind } from './save.js';
export { createRun, stepRun, pauseRun, resumeRun, invalidateRun,
  FIXED_DT, PLAYER_SPEED, PRODUCTION_EVENT_BUDGET, PRODUCTION_MAX_TICKS, RUNTIME_VERSIONS } from './runtime.js';

import { createRun, stepRun } from './runtime.js';
import { createSurviveRun, stepSurvive } from './survive.js';
import { createParkourRun, stepParkour } from './parkour.js';
import { createDefenseRun, stepDefense } from './defense.js';
import { createSokobanRun, stepSokoban } from './sokoban.js';
import { createBreakoutRun, stepBreakout } from './breakout.js';
import { createMazeRun, stepMaze } from './maze.js';
import { createSequenceRun, stepSequence } from './sequence.js';
import { createTypingRun, stepTyping } from './typing.js';
import { createJumpcountRun, stepJumpcount } from './jumpcount.js';
import type { Direction, RunContext, RunOptions, RunResult, RunState } from './types.js';

/** 按文档的 runtimeVersion 选实现——新增玩法族时只在这里加一行。 */
export function createRunAny(input: unknown, context: RunContext, options?: RunOptions): RunResult {
  const version = (input as { runtimeVersion?: unknown }).runtimeVersion;
  if (version === 'survive@1' || version === 'survive-shooter@1') return createSurviveRun(input, context, options);
  if (version === 'parkour@1') return createParkourRun(input, context, options);
  if (version === 'defense@1') return createDefenseRun(input, context, options);
  if (version === 'sokoban@1') return createSokobanRun(input, context, options);
  if (version === 'breakout@1') return createBreakoutRun(input, context, options);
  if (version === 'maze@1') return createMazeRun(input, context, options);
  if (version === 'sequence@1') return createSequenceRun(input, context, options);
  if (version === 'typing@1') return createTypingRun(input, context, options);
  if (version === 'jumpcount@1') return createJumpcountRun(input, context, options);
  if (version === 'collect-chase@1') return createRun(input, context, options);
  throw new Error(`E_RUNTIME_UNKNOWN ${String(version)}`);
}
/** 输入有两种：方向（九个玩法族）与按键字符（打字）。打字族只认 `{ key }`。 */
export type RuntimeInput = Direction | { readonly key: string };
export function stepRunAny(state: RunState, input: RuntimeInput): RunResult {
  const version = state.document.runtimeVersion;
  if (version === 'parkour@1') return stepParkour(state, input as Direction);
  if (version === 'defense@1') return stepDefense(state, input as Direction);
  if (version === 'sokoban@1') return stepSokoban(state, input as Direction);
  if (version === 'breakout@1') return stepBreakout(state, input as Direction);
  if (version === 'maze@1') return stepMaze(state, input as Direction);
  if (version === 'sequence@1') return stepSequence(state, input as Direction);
  // typing 要的是字符；传方向进来时按"无效键"处理（不扣分）
  if (version === 'typing@1') return stepTyping(state, input);
  if (version === 'jumpcount@1') return stepJumpcount(state, input as Direction);
  return version === 'survive@1' || version === 'survive-shooter@1'
    ? stepSurvive(state, input as Direction) : stepRun(state, input as Direction);
}
