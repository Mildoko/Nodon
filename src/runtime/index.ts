export * from './types.js';
export { createSurviveRun, stepSurvive, SURVIVE_MAX_TICKS, isSurviveRuntime, mechanicsOf } from './survive.js';
export { createParkourRun, stepParkour, PARKOUR_MAX_TICKS, parkourMechanics, parkourPlatforms } from './parkour.js';
export { createDefenseRun, stepDefense, DEFENSE_MAX_TICKS, defenseRules, defenseTowers } from './defense.js';
export { createSokobanRun, stepSokoban, SOKOBAN_MAX_TICKS, sokobanMechanics, sokobanLevel, cellCenter, cellOf } from './sokoban.js';
export { createBreakoutRun, stepBreakout, BREAKOUT_MAX_TICKS, breakoutMechanics, breakoutBricks, paddleRect, ballOf, isPrime } from './breakout.js';
export { createMazeRun, stepMaze, MAZE_MAX_TICKS, mazeMechanics, mazeLevel } from './maze.js';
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
  if (version === 'collect-chase@1') return createRun(input, context, options);
  throw new Error(`E_RUNTIME_UNKNOWN ${String(version)}`);
}
export function stepRunAny(state: RunState, direction: Direction): RunResult {
  const version = state.document.runtimeVersion;
  if (version === 'parkour@1') return stepParkour(state, direction);
  if (version === 'defense@1') return stepDefense(state, direction);
  if (version === 'sokoban@1') return stepSokoban(state, direction);
  if (version === 'breakout@1') return stepBreakout(state, direction);
  if (version === 'maze@1') return stepMaze(state, direction);
  return version === 'survive@1' || version === 'survive-shooter@1' ? stepSurvive(state, direction) : stepRun(state, direction);
}
