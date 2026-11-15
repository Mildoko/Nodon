/**
 * 快照投影：把 RunState 变成纯 JSON（Map/Set 不丢）。
 *
 * 为什么单独成一个文件：浏览器播放器每次都要 `snapshotRun`（存档/对账/重置都走它），
 * 而它原来住在 runtime.ts 里——那是 collect-chase 的引擎。
 * 按文档裁剪引擎后，跑酷/推箱子/打砖块那些包不再内联 runtime.js，
 * `snapshotRun` 就跟着消失了，播放器一调用就是 ReferenceError（T17-06 抓到的）。
 * 所以把它挪进"所有玩法族都要"的公共模块。
 */
import { asciiCompare, deepFreeze } from './immutable.js';
import { RuntimeFault } from './geometry.js';
import type { Point, RunState } from './types.js';

export function positionsRecord(positions: ReadonlyMap<string, Point>, ids: readonly string[] = [...positions.keys()].sort(asciiCompare)): Readonly<Record<string, Point>> {
  const output: Record<string, Point> = {};
  for (const id of ids) {
    const point = positions.get(id);
    if (!point) throw new RuntimeFault('E_RUNTIME_STATE', 'Missing entity position');
    Object.defineProperty(output, id, { value: { x: point.x, y: point.y }, enumerable: true, writable: true, configurable: true });
  }
  return deepFreeze(output);
}
/** Explicit JSON projection for host snapshots and T03 export. No dynamic Map/Set is lost. */
export function snapshotRun(state: RunState) {
  return deepFreeze({ document: state.document, context: state.context, options: state.options,
    tick: state.tick, status: state.status, positions: positionsRecord(state.positions),
    collectedIds: [...state.collectedIds].sort(asciiCompare), chasingGuardIds: [...state.chasingGuardIds].sort(asciiCompare),
    score: state.score, terminal: state.terminal, projectiles: state.projectiles,
    velocityY: state.velocityY, onGround: state.onGround,
    hp: state.hp, wave: state.wave, enemies: state.enemies, towerCooldowns: state.towerCooldowns,
    killedEnemies: state.killedEnemies, spawnedEnemies: 0, shotsFired: state.shotsFired,
    boxes: state.boxes, moves: state.moves, pushes: state.pushes, lastStepTick: state.lastStepTick, typed: state.typed,
    lastEventSequence: state.lastEventSequence,
    lastDiagnosticSequence: state.lastDiagnosticSequence, budgetExhausted: state.budgetExhausted,
  });
}
