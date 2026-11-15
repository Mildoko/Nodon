/**
 * 第五个玩法族：守卫战（defense@1）。
 *
 * 第一次出现「作者布置的东西替你打架」：
 *   - 炮塔（towers）是**作品内容**，由作者放在文档里，运行时自动索敌开火
 *   - 敌人按波次从世界边缘的固定刷新点出现，追着英雄跑
 *   - 英雄操控不变（方向键移动），挨一下掉 1 点血
 *   - 活过所有波次 = cleared；血掉光 = defeated
 *
 * 确定性：刷新点来自固定表（按序号取），索敌按「距离 → id」排序，
 * 冷却按 tick 计数，全程无随机、无墙钟。
 */
import {
  assertDocument, ENTITY_RADII, type DefenseRules, type Document, type Tower,
} from '../domain/index.js';
import { asciiCompare, deepFreeze, FrozenMap, FrozenSet } from './immutable.js';
import { finite, RuntimeFault } from './geometry.js';
import type { Direction, Enemy, Point, Projectile, RunContext, RunOptions, RunResult, RunState, RuntimeDiagnostic } from './types.js';

export const DEFENSE_MAX_TICKS = 7200;
const HERO_SPEED = 160;
const DEFENSE_WORLD = { minX: 20, maxX: 940, minY: 20, maxY: 520 };

/** 固定的 12 个刷新点（世界边缘偏内），按序号取，保证可复现。 */
const SPAWNS: readonly Point[] = [
  { x: 40, y: 40 }, { x: 480, y: 40 }, { x: 920, y: 40 },
  { x: 920, y: 270 }, { x: 920, y: 500 }, { x: 480, y: 500 },
  { x: 40, y: 500 }, { x: 40, y: 270 }, { x: 260, y: 40 },
  { x: 700, y: 40 }, { x: 260, y: 500 }, { x: 700, y: 500 },
];

export function isDefenseRuntime(document: Document): boolean { return document.runtimeVersion === 'defense@1'; }
export function defenseRules(document: Document): DefenseRules['defend'] {
  if (!isDefenseRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'not defense');
  return (document.project.rules as DefenseRules).defend;
}
export function defenseTowers(document: Document): readonly Tower[] {
  const scene = document.project.scene as { towers?: readonly Tower[] };
  return scene.towers ?? [];
}

function defenseFreezeState(state: RunState): RunState {
  return Object.freeze({
    ...state,
    positions: new FrozenMap([...state.positions].map(([id, point]) => [id, deepFreeze({ x: point.x, y: point.y })] as const)),
    collectedIds: new FrozenSet([...state.collectedIds].sort(asciiCompare)),
    chasingGuardIds: new FrozenSet([...state.chasingGuardIds].sort(asciiCompare)),
    terminal: state.terminal === null ? null : deepFreeze({ ...state.terminal, caughtByEntityIds: [...state.terminal.caughtByEntityIds] }),
    projectiles: deepFreeze([...state.projectiles].map(projectile => ({ ...projectile }))),
    enemies: deepFreeze([...state.enemies].map(enemy => ({ ...enemy }))),
  });
}
function defenseResult(state: RunState, events: GameplayEvent[] = [], diagnostics: RuntimeDiagnostic[] = []): RunResult {
  return Object.freeze({ state, events: Object.freeze(events), diagnostics: Object.freeze(diagnostics), blocked: state.budgetExhausted });
}
type GameplayEvent = RunResult['events'][number];

function defenseEvent(state: RunState, sequence: number, tick: number, kind: string, values: Record<string, unknown>,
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
    ruleId: kind === 'round_ended' ? 'rule.defense.wave@1' : null,
    positions, observationPhase: phase,
  }) as unknown as GameplayEvent;
}

export function createDefenseRun(input: unknown, inputContext: RunContext, inputOptions?: RunOptions): RunResult {
  const document = deepFreeze(assertDocument(input));
  if (!isDefenseRuntime(document)) throw new RuntimeFault('E_RUNTIME_UNSUPPORTED', 'createDefenseRun 只处理 defense');
  const players = document.project.scene.entities.filter(entity => entity.kind === 'player');
  if (players.length !== 1) throw new RuntimeFault('E_RUNTIME_STATE', 'defense 需要恰好一个玩家');
  if (defenseTowers(document).length === 0) throw new RuntimeFault('E_NO_TOWER', 'defense 至少需要一座炮塔');
  const rules = defenseRules(document);
  const context = deepFreeze({ ...inputContext });
  const options = deepFreeze({
    eventBudget: inputOptions?.eventBudget ?? 256,
    maxTicks: inputOptions?.maxTicks ?? DEFENSE_MAX_TICKS,
    faultInjection: inputOptions?.faultInjection ?? false,
    failAfterEvents: inputOptions?.failAfterEvents ?? null,
  });
  const entities = document.project.scene.entities;
  const state = defenseFreezeState({
    document, context, options, tick: 0, status: 'running',
    positions: new Map(entities.map(entity => [entity.id, { x: entity.x, y: entity.y }])),
    collectedIds: new Set(), chasingGuardIds: new Set(), projectiles: [],
    velocityY: 0, onGround: true, hp: rules.hp, wave: 0, enemies: [], towerCooldowns: {}, killedEnemies: 0, spawnedEnemies: 0, shotsFired: 0,
    boxes: [], moves: 0, pushes: 0, lastStepTick: 0, typed: '',
    score: 0, terminal: null,
    lastEventSequence: 1, lastDiagnosticSequence: 0, budgetExhausted: false,
  });
  const started = defenseEvent(state, 1, 0, 'run_started', {
    waves: rules.waves, enemiesPerWave: rules.enemiesPerWave, hp: rules.hp,
    towerCount: defenseTowers(document).length,
  }, entities.map(entity => entity.id), 'before_move');
  return defenseResult(state, [started]);
}

function clampToWorld(point: Point): Point {
  return {
    x: Math.min(DEFENSE_WORLD.maxX, Math.max(DEFENSE_WORLD.minX, point.x)),
    y: Math.min(DEFENSE_WORLD.maxY, Math.max(DEFENSE_WORLD.minY, point.y)),
  };
}
function distanceSquared(a: Point, b: Point): number { return (a.x - b.x) ** 2 + (a.y - b.y) ** 2; }

export function stepDefense(state: RunState, input: Direction): RunResult {
  if (state.status !== 'running' || state.budgetExhausted) return defenseResult(state);
  const tick = state.tick + 1;
  const rules = defenseRules(state.document);
  const towers = defenseTowers(state.document);
  try {
    if (input === null || typeof input !== 'object' || Object.keys(input).length !== 2
      || !Object.hasOwn(input, 'x') || !Object.hasOwn(input, 'y')
      || ![-1, 0, 1].includes(input.x) || ![-1, 0, 1].includes(input.y)) {
      throw new RuntimeFault('E_RUNTIME_INPUT', 'Direction requires x/y in -1,0,1');
    }
    const player = state.document.project.scene.entities.find(entity => entity.kind === 'player');
    if (!player) throw new RuntimeFault('E_RUNTIME_STATE', 'Missing player');
    const heroStart = state.positions.get(player.id);
    if (!heroStart) throw new RuntimeFault('E_RUNTIME_STATE', 'Missing hero position');
    const events: GameplayEvent[] = [];
    const emit = (kind: string, values: Record<string, unknown>, ids: readonly string[], phase: 'before_move' | 'after_move'): void => {
      events.push(defenseEvent(state, state.lastEventSequence + events.length + 1, tick, kind, values, ids, phase));
      if (events.length > state.options.eventBudget) throw new RuntimeFault('E_TICK_EVENT_BUDGET', 'Per-tick event budget exceeded');
    };

    // 1) 英雄移动
    const norm = Math.sqrt(input.x * input.x + input.y * input.y);
    const heroNow = clampToWorld({
      x: heroStart.x + (norm === 0 ? 0 : input.x / norm * HERO_SPEED / 60),
      y: heroStart.y + (norm === 0 ? 0 : input.y / norm * HERO_SPEED / 60),
    });
    finite(heroNow.x, heroNow.y);
    const positions = new Map(state.positions);
    positions.set(player.id, heroNow);

    // 2) 波次/刷怪：每 spawnIntervalTicks 出一个；每波第一个必定在本 tick 出
    let wave = state.wave;
    let spawnedEnemies = state.spawnedEnemies;
    const totalEnemies = rules.waves * rules.enemiesPerWave;
    let enemies = state.enemies.map(enemy => ({ ...enemy }));
    if (spawnedEnemies < totalEnemies) {
      const index = spawnedEnemies;
      const waveIndex = Math.floor(index / rules.enemiesPerWave);
      const firstOfWave = index % rules.enemiesPerWave === 0;
      const due = firstOfWave || tick % rules.spawnIntervalTicks === 0;
      if (due) {
        if (firstOfWave) {
          wave = waveIndex + 1;
          emit('wave_started', { wave, waves: rules.waves, enemies: rules.enemiesPerWave }, [player.id], 'before_move');
        }
        const spawn = SPAWNS[index % SPAWNS.length]!;
        const enemyId = `e${index + 1}`;
        enemies.push({ id: enemyId, x: spawn.x, y: spawn.y, hp: rules.enemyHp });
        positions.set(enemyId, { x: spawn.x, y: spawn.y });
        spawnedEnemies = index + 1;
        wave = waveIndex + 1;
        emit('enemy_spawned', { enemyId, wave: waveIndex + 1, hp: rules.enemyHp, speed: rules.enemySpeed }, [enemyId, player.id], 'before_move');
      }
    }

    // 3) 敌人追英雄
    for (const enemy of enemies) {
      const dx = heroNow.x - enemy.x, dy = heroNow.y - enemy.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance > 1e-9) {
        enemy.x += dx / distance * rules.enemySpeed / 60;
        enemy.y += dy / distance * rules.enemySpeed / 60;
        finite(enemy.x, enemy.y);
      }
      positions.set(enemy.id, { x: enemy.x, y: enemy.y });
    }

    // 4) 炮塔索敌开火（冷却按 tick 计；目标按 距离 → id 取最近）
    const cooldowns: Record<string, number> = { ...state.towerCooldowns };
    let projectiles: Projectile[] = state.projectiles.map(projectile => ({ ...projectile }));
    const nextBulletIndex = projectiles.length + state.shotsFired;
    for (const tower of towers) {
      const ready = (cooldowns[tower.id] ?? 0) <= 0;
      if (!ready) { cooldowns[tower.id] = (cooldowns[tower.id] ?? 0) - 1; continue; }
      const target = [...enemies]
        .map(enemy => ({ enemy, distance: distanceSquared(tower, enemy) }))
        .filter(candidate => candidate.distance <= rules.tower.range ** 2)
        .sort((left, right) => (left.distance - right.distance) || (left.enemy.id < right.enemy.id ? -1 : 1))[0];
      if (target === undefined) continue;
      const dx = target.enemy.x - tower.x, dy = target.enemy.y - tower.y;
      const length = Math.sqrt(dx * dx + dy * dy);
      if (length < 1e-9) continue;
      const bulletId = `${tower.id}:b${nextBulletIndex + projectiles.length + 1}`;
      projectiles.push({
        id: bulletId, ownerId: tower.id, x: tower.x, y: tower.y,
        vx: dx / length * rules.tower.projectileSpeed, vy: dy / length * rules.tower.projectileSpeed,
        ttl: Math.ceil((1200 / rules.tower.projectileSpeed) * 60),
      });
      cooldowns[tower.id] = rules.tower.cooldownTicks;
      emit('tower_fired', { bulletId, towerId: tower.id, targetId: target.enemy.id, damage: rules.tower.damage, range: rules.tower.range }, [tower.id, target.enemy.id], 'after_move');
    }

    // 5) 子弹前进 + 命中敌人
    const survivors: Projectile[] = [];
    let killed = state.killedEnemies;
    for (const projectile of projectiles) {
      const next = { ...projectile, x: projectile.x + projectile.vx / 60, y: projectile.y + projectile.vy / 60, ttl: projectile.ttl - 1 };
      const hit = [...enemies]
        .map(enemy => ({ enemy, distance: distanceSquared(next, enemy) }))
        .filter(candidate => candidate.distance <= (ENTITY_RADII.guard + 4) ** 2)
        .sort((left, right) => (left.distance - right.distance) || (left.enemy.id < right.enemy.id ? -1 : 1))[0];
      if (hit !== undefined) {
        hit.enemy.hp -= rules.tower.damage;
        emit('tower_hit', { bulletId: projectile.id, enemyId: hit.enemy.id, damage: rules.tower.damage, enemyHp: hit.enemy.hp }, [projectile.ownerId, hit.enemy.id], 'after_move');
        if (hit.enemy.hp <= 0) {
          killed += 1;
          emit('enemy_killed', { enemyId: hit.enemy.id, byTowerId: projectile.ownerId, tick }, [projectile.ownerId, hit.enemy.id], 'after_move');
          enemies = enemies.filter(enemy => enemy.id !== hit.enemy.id);
          positions.delete(hit.enemy.id);
        }
        continue;
      }
      if (next.ttl > 0 && next.x > -40 && next.x < 1000 && next.y > -40 && next.y < 580) survivors.push(next);
    }
    projectiles = survivors;

    // 6) 敌人碰到英雄：掉 1 血，敌人消失
    let hp = state.hp;
    for (const enemy of [...enemies]) {
      if (distanceSquared(enemy, heroNow) > (ENTITY_RADII.player + ENTITY_RADII.guard) ** 2) continue;
      hp -= 1;
      emit('hero_damaged', { enemyId: enemy.id, hp, remaining: hp }, [player.id, enemy.id], 'after_move');
      enemies = enemies.filter(candidate => candidate.id !== enemy.id);
      positions.delete(enemy.id);
      if (hp <= 0) break;
    }

    // 7) 终局
    const spawnedNow = spawnedEnemies >= totalEnemies;
    let terminal: RunState['terminal'] = null;
    if (hp <= 0) {
      terminal = { reason: 'defeated', caught: false, timeout: false, goalReached: false, caughtByEntityIds: [], primaryGuardId: null };
    } else if (spawnedNow && enemies.length === 0) {
      terminal = { reason: 'cleared', caught: false, timeout: false, goalReached: true, caughtByEntityIds: [], primaryGuardId: null };
    }
    if (terminal !== null) {
      emit('round_ended', { ...terminal, wave, waves: rules.waves, hp, killed, elapsedTicks: tick }, [player.id], 'after_move');
    }

    const budgetExhausted = terminal === null && tick === state.options.maxTicks;
    const next = defenseFreezeState({
      ...state, tick, status: terminal === null ? 'running' : 'ended',
      positions, projectiles, enemies, hp, wave, killedEnemies: killed, spawnedEnemies, towerCooldowns: cooldowns,
      shotsFired: state.shotsFired + events.filter(item => (item as { kind: string }).kind === 'tower_fired').length,
      terminal,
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
      return defenseResult(next, events, [diagnostic]);
    }
    return defenseResult(next, events);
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
    return defenseResult(defenseFreezeState({ ...state, status: 'fault', lastDiagnosticSequence: state.lastDiagnosticSequence + 1 }), [], [diagnostic]);
  }
}
