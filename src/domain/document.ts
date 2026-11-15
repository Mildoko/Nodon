import { assertJson, cloneJson, parseStrictJson } from './json.js';
import { semanticHash } from './hash.js';
import { checkDocument, schemaErrors } from './schema.js';
import { DomainError, type Document, type EntityKind, type ValidationError } from './types.js';

export type DocumentValidation = { valid: true; document: Document; errors: [] } | { valid: false; errors: ValidationError[] };
export const ENTITY_RADII: Readonly<Record<EntityKind, number>> = Object.freeze({ player: 12, guard: 14, normal: 10, high: 10 });
export function validateDocument(input: unknown): DocumentValidation {
  try { assertJson(input); } catch (error) {
    if (error instanceof DomainError) return { valid: false, errors: error.errors };
    throw error;
  }
  if (!checkDocument(input)) return { valid: false, errors: schemaErrors(checkDocument.errors) };
  const doc = input as Document; const errors: ValidationError[] = [];
  const add = (code: string, path: string, message: string): void => { errors.push({ code, path, message }); };
  for (const [field, maximum] of [['title', 40], ['instructions', 200], ['authorNote', 120], ['designIntent', 120]] as const) {
    const text = doc.project[field];
    if (text !== null && text.length > maximum) add('E_TEXT_LENGTH', `/project/${field}`, `Maximum ${maximum} UTF-16 code units`);
  }
  const counts: Record<EntityKind, number> = { player: 0, guard: 0, normal: 0, high: 0 }; const ids = new Set<string>();
  const entities = doc.project.scene.entities;
  entities.forEach((entity, index) => {
    counts[entity.kind]++;
    if (ids.has(entity.id)) add('E_DUPLICATE_ID', `/project/scene/entities/${index}/id`, 'Entity ID must be unique');
    ids.add(entity.id);
    for (let j = 0; j < index; j++) {
      const other = entities[j]; if (!other) continue;
      const minimum = ENTITY_RADII[entity.kind] + ENTITY_RADII[other.kind] + 4;
      if ((entity.x - other.x) ** 2 + (entity.y - other.y) ** 2 < minimum ** 2) add('E_ENTITY_SPACING', `/project/scene/entities/${index}`, `Too close to ${other.id}`);
    }
  });
  if (counts.player !== 1) add('E_ENTITY_COUNT', '/project/scene/entities', 'Exactly one player required');
  for (const [kind, maximum] of [['guard', 2], ['normal', 12], ['high', 3]] as const) {
    if (counts[kind] > maximum) add('E_ENTITY_COUNT', '/project/scene/entities', `${kind} count exceeds ${maximum}`);
  }
  if (doc.runtimeVersion === 'collect-chase@1') {
    const rules = doc.project.rules;
    if (rules.rewards.highValue <= rules.rewards.normalValue) {
      add('E_REWARD_ORDER', '/project/rules/rewards/highValue', 'highValue must exceed normalValue');
    }
    if (rules.goal.mode === 'exactly') {
      // 正好达成的模式必须真的能"凑"出来：用有界子集和验证一次（不是相信关卡设计者）
      const values: number[] = [];
      for (let index = 0; index < counts.normal; index += 1) values.push(rules.rewards.normalValue);
      for (let index = 0; index < counts.high; index += 1) values.push(rules.rewards.highValue);
      const reachable = new Set<number>([0]);
      for (const value of values) {
        for (const total of [...reachable]) {
          const next = total + value;
          if (next <= rules.goal.targetScore) reachable.add(next);
        }
      }
      if (!reachable.has(rules.goal.targetScore)) {
        add('E_EXACT_UNREACHABLE', '/project/rules/goal/targetScore', `目标分 ${rules.goal.targetScore} 用现有奖励分值凑不出来（must be exactly）`);
      }
    }
    if (rules.goal.targetScore > rules.rewards.highValue * counts.high + rules.rewards.normalValue * counts.normal && counts.normal + counts.high === 0) {
      // 无奖励时目标分必然不可达，交给 playability 报 E_NO_REWARD
    }
  } else if (doc.runtimeVersion === 'defense@1') {
    const scene = doc.project.scene as { towers?: { id: string; x: number; y: number }[] };
    const towers = scene.towers ?? [];
    if (towers.length === 0) add('E_NO_TOWER', '/project/scene/towers', 'defense 至少需要一座炮塔');
    const towerIds = new Set<string>();
    for (const [index, tower] of towers.entries()) {
      if (towerIds.has(tower.id)) add('E_DUPLICATE_ID', `/project/scene/towers/${index}/id`, 'Tower ID must be unique');
      towerIds.add(tower.id);
    }
    if (counts.guard + counts.normal + counts.high > 0) add('E_DEFENSE_ENTITIES', '/project/scene/entities', 'defense 只允许玩家实体');
  } else if (doc.runtimeVersion === 'parkour@1') {
    const scene = doc.project.scene as { platforms?: { id: string; x: number; y: number; w: number; h: number }[] };
    const platforms = scene.platforms ?? [];
    if (platforms.length === 0) add('E_NO_PLATFORM', '/project/scene/platforms', 'parkour 至少需要一个平台');
    const ids = new Set<string>();
    for (const [index, platform] of platforms.entries()) {
      if (ids.has(platform.id)) add('E_DUPLICATE_ID', `/project/scene/platforms/${index}/id`, 'Platform ID must be unique');
      ids.add(platform.id);
      if (![platform.x, platform.y, platform.w, platform.h].every(Number.isSafeInteger)) {
        add('E_PLATFORM_SHAPE', `/project/scene/platforms/${index}`, 'Platform must use safe integers');
      }
      if (platform.w <= 0 || platform.h <= 0) add('E_PLATFORM_SHAPE', `/project/scene/platforms/${index}`, 'Platform size must be positive');
    }
    if (counts.normal + counts.high + counts.guard > 0) add('E_PARKOUR_ENTITIES', '/project/scene/entities', 'parkour 只允许玩家实体');
  } else if (doc.runtimeVersion === 'jumpcount@1') {
    const scene = doc.project.scene as { line: { max: number; step: number }; start: number; target: number };
    const { line, start, target } = scene;
    if (![start, target].every(value => Number.isInteger(value) && value >= 0 && value <= line.max)) {
      add('E_JUMPCOUNT_RANGE', '/project/scene', '起点与目标必须在数字线上（0..max）');
    }
    if (target === start) add('E_JUMPCOUNT_TRIVIAL', '/project/scene/target', '目标与起点相同：一次都不用跳，这关没意义');
    // 目标必须真的能用 step 从 start 走到（否则这关永远停不对）
    const reachable = (target - start) % line.step === 0 && Math.abs(target - start) % line.step === 0;
    if (!reachable) add('E_JUMPCOUNT_UNREACHABLE', '/project/scene/target', `从 ${start} 每次跳 ${line.step} 格走不到 ${target}`);
    if (counts.guard + counts.normal + counts.high > 0) add('E_JUMPCOUNT_ENTITIES', '/project/scene/entities', 'jumpcount 只允许玩家实体');
  } else if (doc.runtimeVersion === 'sequence@1') {
    const scene = doc.project.scene as { grid: { cols: number; rows: number; cell: number }; walls: string[]; items: { id: string; col: number; row: number; label: string }[] };
    const wallSet = new Set(scene.walls);
    const ids = new Set<string>();
    const cells = new Set<string>();
    for (const [index, item] of scene.items.entries()) {
      if (ids.has(item.id)) add('E_DUPLICATE_ID', `/project/scene/items/${index}/id`, 'Item ID must be unique');
      ids.add(item.id);
      const cell = `${item.col},${item.row}`;
      if (cells.has(cell)) add('E_ITEM_SAME_CELL', `/project/scene/items/${index}`, '两个顺序目标不能在同一格');
      cells.add(cell);
      if (wallSet.has(cell)) add('E_ITEM_ON_WALL', `/project/scene/items/${index}`, '顺序目标不能放在墙上');
    }
    if (counts.guard + counts.normal + counts.high > 0) add('E_SEQUENCE_ENTITIES', '/project/scene/entities', 'sequence 只允许玩家实体');
  } else if (doc.runtimeVersion === 'typing@1') {
    const scene = doc.project.scene as { items: { id: string; display: string; answer: string }[] };
    const ids = new Set<string>();
    for (const [index, item] of scene.items.entries()) {
      if (ids.has(item.id)) add('E_DUPLICATE_ID', `/project/scene/items/${index}/id`, 'Item ID must be unique');
      ids.add(item.id);
      if (!/^[A-Za-z0-9 ]+$/.test(item.answer)) add('E_ANSWER_CHARSET', `/project/scene/items/${index}/answer`, '答案只能是字母/数字/空格（汉字请用拼音）');
    }
    const rules = doc.project.rules as { typing: { targetCount: number } };
    if (rules.typing.targetCount > scene.items.length) {
      add('E_NOT_ENOUGH_ITEMS', '/project/rules/typing/targetCount', `要打 ${rules.typing.targetCount} 条，但题目只有 ${scene.items.length} 条`);
    }
  } else if (doc.runtimeVersion === 'breakout@1') {
    const scene = doc.project.scene as { bricks: { id: string; x: number; y: number; w: number; h: number; label?: number }[] };
    const breakoutRules = doc.project.rules as { breakout: { match?: 'any' | 'prime' } };
    if (breakoutRules.breakout.match === 'prime') {
      // 质数模式没有编号就没法判——这是关卡作者的错，不是孩子的错
      const unlabeled = scene.bricks.filter(brick => brick.label === undefined);
      if (unlabeled.length > 0) add('E_NO_LABEL', '/project/scene/bricks', `质数模式要求每块砖都有编号（缺 ${unlabeled.length} 块）`);
      if (!scene.bricks.some(brick => brick.label !== undefined && isPrimeLabel(brick.label))) {
        add('E_NO_PRIME_BRICK', '/project/scene/bricks', '质数模式下至少要有一块质数编号的砖');
      }
    }
    if (scene.bricks.length === 0) add('E_NO_BRICK', '/project/scene/bricks', '打砖块至少需要一块砖');
    const ids = new Set<string>();
    for (const [index, brick] of scene.bricks.entries()) {
      if (ids.has(brick.id)) add('E_DUPLICATE_ID', `/project/scene/bricks/${index}/id`, 'Brick ID must be unique');
      ids.add(brick.id);
      if (brick.x + brick.w > doc.project.scene.width || brick.y + brick.h > doc.project.scene.height) {
        add('E_BRICK_OUT_OF_WORLD', `/project/scene/bricks/${index}`, '砖块必须落在世界内');
      }
      for (const other of scene.bricks.slice(0, index)) {
        if (brick.x < other.x + other.w && other.x < brick.x + brick.w && brick.y < other.y + other.h && other.y < brick.y + brick.h) {
          add('E_BRICK_OVERLAP', `/project/scene/bricks/${index}`, `砖块与 ${other.id} 重叠`);
        }
      }
    }
    if (counts.guard + counts.normal + counts.high > 0) add('E_BREAKOUT_ENTITIES', '/project/scene/entities', 'breakout 只允许玩家实体');
  } else if (doc.runtimeVersion === 'maze@1') {
    const scene = doc.project.scene as {
      grid: { cols: number; rows: number; cell: number }; walls: string[]; exitCell: { col: number; row: number };
      keys: { id: string; col: number; row: number }[];
    };
    const wallSet = new Set(scene.walls);
    for (const [index, wall] of scene.walls.entries()) {
      const [col, row] = wall.split(',').map(Number);
      if (!(col! >= 0 && col! < scene.grid.cols && row! >= 0 && row! < scene.grid.rows)) {
        add('E_WALL_OUT_OF_GRID', `/project/scene/walls/${index}`, `墙体 ${wall} 超出网格`);
      }
    }
    const exitKey = `${scene.exitCell.col},${scene.exitCell.row}`;
    if (wallSet.has(exitKey)) add('E_EXIT_ON_WALL', '/project/scene/exitCell', '出口不能是墙');
    const keyIds = new Set<string>();
    for (const [index, key] of scene.keys.entries()) {
      if (keyIds.has(key.id)) add('E_DUPLICATE_ID', `/project/scene/keys/${index}/id`, 'Key ID must be unique');
      keyIds.add(key.id);
      if (wallSet.has(`${key.col},${key.row}`)) add('E_KEY_ON_WALL', `/project/scene/keys/${index}`, '钥匙不能放在墙上');
    }
    const rules = doc.project.rules as { maze: { requireKeys: boolean } };
    if (rules.maze.requireKeys && scene.keys.length === 0) add('E_NO_KEY', '/project/scene/keys', 'requireKeys 为真时至少要有一把钥匙');
    for (const [index, entity] of entities.entries()) {
      if (entity.kind === 'player') {
        const half = scene.grid.cell / 2;
        const col = (entity.x - half) / scene.grid.cell, row = (entity.y - half) / scene.grid.cell;
        if ((entity.x - half) % scene.grid.cell !== 0 || (entity.y - half) % scene.grid.cell !== 0) {
          add('E_PLAYER_OFF_GRID', `/project/scene/entities/${index}`, '迷宫里玩家必须站在格子中心');
        } else if (wallSet.has(`${col},${row}`)) add('E_PLAYER_ON_WALL', `/project/scene/entities/${index}`, '玩家不能站在墙上');
      }
    }
    if (counts.guard + counts.normal + counts.high > 0) add('E_MAZE_ENTITIES', '/project/scene/entities', 'maze 只允许玩家实体');
  } else if (doc.runtimeVersion === 'sokoban@1') {
    const scene = doc.project.scene as { grid: { cols: number; rows: number; cell: number }; walls: string[]; boxes: { id: string; col: number; row: number }[]; goals: { id: string; col: number; row: number }[] };
    const { grid, walls } = scene;
    const wallSet = new Set(walls);
    for (const [index, wall] of walls.entries()) {
      const [col, row] = wall.split(',').map(Number);
      if (!(col! >= 0 && col! < grid.cols && row! >= 0 && row! < grid.rows)) {
        add('E_WALL_OUT_OF_GRID', `/project/scene/walls/${index}`, `墙体 ${wall} 超出 ${grid.cols}×${grid.rows} 网格`);
      }
    }
    if (scene.boxes.length !== scene.goals.length) {
      add('E_BOX_GOAL_MISMATCH', '/project/scene/boxes', `箱子数 ${scene.boxes.length} 必须等于目标点数 ${scene.goals.length}`);
    }
    const cellKeys = new Set<string>();
    for (const [label, list] of [['boxes', scene.boxes], ['goals', scene.goals]] as const) {
      const seen = new Set<string>();
      for (const [index, item] of list.entries()) {
        if (seen.has(item.id)) add('E_DUPLICATE_ID', `/project/scene/${label}/${index}/id`, `${label} ID must be unique`);
        seen.add(item.id);
        const key = `${item.col},${item.row}`;
        if (wallSet.has(key)) add('E_ITEM_ON_WALL', `/project/scene/${label}/${index}`, `${label} 不能放在墙上 ${key}`);
        if (label === 'boxes') cellKeys.add(key);
        if (label === 'goals' && cellKeys.has(key)) add('E_BOX_GOAL_SAME_CELL', `/project/scene/${label}/${index}`, '目标点与箱子同格');
      }
    }
    if (new Set(scene.goals.map(goal => `${goal.col},${goal.row}`)).size !== scene.goals.length) {
      add('E_GOAL_DUPLICATE', '/project/scene/goals', '目标点不能重复');
    }
    if (new Set(scene.boxes.map(box => `${box.col},${box.row}`)).size !== scene.boxes.length) {
      add('E_BOX_DUPLICATE', '/project/scene/boxes', '箱子不能叠在同一格');
    }
    const player = entities.find(entity => entity.kind === 'player');
    if (player !== undefined) {
      const half = grid.cell / 2;
      if ((player.x - half) % grid.cell !== 0 || (player.y - half) % grid.cell !== 0) {
        add('E_PLAYER_OFF_GRID', '/project/scene/entities/0', '推箱子里玩家必须站在格子中心');
      }
      const col = (player.x - half) / grid.cell, row = (player.y - half) / grid.cell;
      if (!(col >= 0 && col < grid.cols && row >= 0 && row < grid.rows)) add('E_PLAYER_OFF_GRID', '/project/scene/entities/0', '玩家超出网格');
      else if (wallSet.has(`${col},${row}`)) add('E_PLAYER_ON_WALL', '/project/scene/entities/0', '玩家不能站在墙上');
    }
  } else if (doc.runtimeVersion === 'survive@1' || doc.runtimeVersion === 'survive-shooter@1') {
    // 生存模式：必须有威胁，否则"活下来"没有意义
    if (counts.guard < 1) add('E_NO_THREAT', '/project/scene/entities', 'survive 模式至少需要 1 个守卫');
    if (counts.normal + counts.high > 0) add('E_SURVIVE_NO_REWARD', '/project/scene/entities', 'survive 模式不领取奖励');
  }
  if (errors.length) return { valid: false, errors };
  const document = cloneJson(doc); document.project.semanticHash = semanticHash(document);
  return { valid: true, document, errors: [] };
}
export function assertDocument(input: unknown): Document {
  const result = validateDocument(input);
  if (!result.valid) throw new DomainError(result.errors[0]?.code ?? 'E_DOCUMENT', result.errors);
  return result.document;
}
export function parseDocument(text: string): Document { return assertDocument(parseStrictJson(text)); }
function isPrimeLabel(value: number): boolean {
  if (!Number.isInteger(value) || value < 2) return false;
  if (value % 2 === 0) return value === 2;
  for (let divisor = 3; divisor * divisor <= value; divisor += 2) if (value % divisor === 0) return false;
  return true;
}

export function validatePlayability(doc: Document): { playable: boolean; totalScore: number; rewardCount: number; errors: ValidationError[] } {
  const valid = validateDocument(doc);
  if (!valid.valid) return { playable: false, totalScore: 0, rewardCount: 0, errors: valid.errors };
  const { entities } = valid.document.project.scene;
  const errors: ValidationError[] = [];
  let totalScore = 0, rewardCount = 0;
  if (valid.document.runtimeVersion === 'defense@1') {
    const towers = (valid.document.project.scene as { towers?: unknown[] }).towers ?? [];
    if (towers.length === 0) errors.push({ code: 'E_NO_TOWER', path: '/project/scene/towers', message: '守卫战至少需要一座炮塔' });
    return { playable: errors.length === 0, totalScore: 0, rewardCount: 0, errors };
  }
  if (valid.document.runtimeVersion === 'parkour@1') {
    const platforms = (valid.document.project.scene as { platforms?: unknown[] }).platforms ?? [];
    if (platforms.length === 0) errors.push({ code: 'E_NO_PLATFORM', path: '/project/scene/platforms', message: '跑酷至少需要一个平台' });
    return { playable: errors.length === 0, totalScore: 0, rewardCount: 0, errors };
  }
  if (valid.document.runtimeVersion === 'sequence@1') {
    const scene = valid.document.project.scene as { grid: { cols: number; rows: number; cell: number }; walls: string[]; items: { col: number; row: number }[] };
    const player = entities.find(entity => entity.kind === 'player');
    if (player === undefined) {
      errors.push({ code: 'E_NO_PLAYER', path: '/project/scene/entities', message: '顺序链需要玩家' });
      return { playable: false, totalScore: 0, rewardCount: 0, errors };
    }
    // 每个目标格都必须真的走得到（踩不到 = 这一关永远通不了）
    const blocked = new Set(scene.walls);
    const reachable = new Set<string>();
    const half = scene.grid.cell / 2;
    const start = `${(player.x - half) / scene.grid.cell},${(player.y - half) / scene.grid.cell}`;
    const queue: string[] = [start];
    reachable.add(start);
    for (let head = 0; head < queue.length; head += 1) {
      const cell = queue[head]!;
      const [col, row] = cell.split(',').map(Number) as [number, number];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nc = col + dx, nr = row + dy, next = `${nc},${nr}`;
        if (nc < 0 || nc >= scene.grid.cols || nr < 0 || nr >= scene.grid.rows) continue;
        if (blocked.has(next) || reachable.has(next)) continue;
        reachable.add(next); queue.push(next);
      }
    }
    for (const [index, item] of scene.items.entries()) {
      if (!reachable.has(`${item.col},${item.row}`)) {
        errors.push({ code: 'E_SEQUENCE_UNREACHABLE', path: `/project/scene/items/${index}`, message: `顺序目标 ${index + 1} 走不到` });
      }
    }
    return { playable: errors.length === 0, totalScore: scene.items.length, rewardCount: scene.items.length, errors };
  }
  if (valid.document.runtimeVersion === 'typing@1') {
    const scene = valid.document.project.scene as { items: unknown[] };
    if (scene.items.length === 0) errors.push({ code: 'E_NO_ITEM', path: '/project/scene/items', message: '打字关至少要有一条题目' });
    return { playable: errors.length === 0, totalScore: scene.items.length, rewardCount: scene.items.length, errors };
  }
  if (valid.document.runtimeVersion === 'breakout@1') {
    const scene = valid.document.project.scene as { bricks: unknown[] };
    if (scene.bricks.length === 0) errors.push({ code: 'E_NO_BRICK', path: '/project/scene/bricks', message: '打砖块至少需要一块砖' });
    return { playable: errors.length === 0, totalScore: scene.bricks.length, rewardCount: scene.bricks.length, errors };
  }
  if (valid.document.runtimeVersion === 'maze@1') {
    const scene = valid.document.project.scene as {
      grid: { cols: number; rows: number; cell: number }; walls: string[]; exitCell: { col: number; row: number };
    };
    const player = entities.find(entity => entity.kind === 'player');
    if (player === undefined) {
      errors.push({ code: 'E_NO_PLAYER', path: '/project/scene/entities', message: '迷宫需要玩家' });
      return { playable: false, totalScore: 0, rewardCount: 0, errors };
    }
    const half = scene.grid.cell / 2;
    const blocked = new Set(scene.walls);
    const reachable = new Set<string>();
    const start = `${(player.x - half) / scene.grid.cell},${(player.y - half) / scene.grid.cell}`;
    const queue: string[] = [start];
    reachable.add(start);
    for (let head = 0; head < queue.length; head += 1) {
      const cell = queue[head]!;
      const [col, row] = cell.split(',').map(Number) as [number, number];
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nc = col + dx, nr = row + dy, next = `${nc},${nr}`;
        if (nc < 0 || nc >= scene.grid.cols || nr < 0 || nr >= scene.grid.rows) continue;
        if (blocked.has(next) || reachable.has(next)) continue;
        reachable.add(next); queue.push(next);
      }
    }
    // 出口必须走得到（否则这一关永远通不了）
    if (!reachable.has(`${scene.exitCell.col},${scene.exitCell.row}`)) {
      errors.push({ code: 'E_EXIT_UNREACHABLE', path: '/project/scene/exitCell', message: '出口从起点走不到' });
    }
    return { playable: errors.length === 0, totalScore: 0, rewardCount: 0, errors };
  }
  if (valid.document.runtimeVersion === 'sokoban@1') {
    const scene = valid.document.project.scene as { grid: { cols: number; rows: number; cell: number }; walls: string[]; boxes: { col: number; row: number }[]; goals: { col: number; row: number }[] };
    const player = entities.find(entity => entity.kind === 'player');
    const half = scene.grid.cell / 2;
    const start = player === undefined ? null : { col: (player.x - half) / scene.grid.cell, row: (player.y - half) / scene.grid.cell };
    if (start === null) {
      errors.push({ code: 'E_NO_PLAYER', path: '/project/scene/entities', message: '推箱子需要玩家' });
      return { playable: false, totalScore: 0, rewardCount: 0, errors };
    }
    // 玩家能自由走到的格子（墙与箱子都不能穿过）
    const blocked = new Set(scene.walls);
    for (const box of scene.boxes) blocked.add(`${box.col},${box.row}`);
    const reachable = new Set<string>();
    const queue: [number, number][] = [[start.col, start.row]];
    reachable.add(`${start.col},${start.row}`);
    while (queue.length > 0) {
      const [col, row] = queue.shift()!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const next = `${col + dx},${row + dy}`;
        if (blocked.has(next) || reachable.has(next)) continue;
        const nextCol = col + dx, nextRow = row + dy;
        if (nextCol < 0 || nextCol >= scene.grid.cols || nextRow < 0 || nextRow >= scene.grid.rows) continue;
        reachable.add(next); queue.push([nextCol, nextRow]);
      }
    }
    // 每个箱子至少要有一侧站得住（否则永远推不动）
    for (const [index, box] of scene.boxes.entries()) {
      let standable = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        if (reachable.has(`${box.col - dx},${box.row - dy}`) && !blocked.has(`${box.col + dx},${box.row + dy}`)) standable += 1;
      }
      const sides = { length: standable };
      if (sides.length === 0) {
        errors.push({ code: 'E_BOX_UNREACHABLE', path: `/project/scene/boxes/${index}`, message: `箱子 ${box.col},${box.row} 推不动：没有可站立的推动位` });
      }
    }
    for (const [index, goal] of scene.goals.entries()) {
      if (!reachable.has(`${goal.col},${goal.row}`) && !scene.boxes.some(box => box.col === goal.col && box.row === goal.row)) {
        errors.push({ code: 'E_GOAL_UNREACHABLE', path: `/project/scene/goals/${index}`, message: `目标点 ${goal.col},${goal.row} 玩家走不到` });
      }
    }
    return { playable: errors.length === 0, totalScore: scene.boxes.length, rewardCount: scene.boxes.length, errors };
  }
  if (valid.document.runtimeVersion === 'survive@1' || valid.document.runtimeVersion === 'survive-shooter@1') {
    // 生存模式的可玩性 = 有威胁（守卫数量已由结构校验保证）
    return { playable: true, totalScore: 0, rewardCount: 0, errors };
  }
  if (valid.document.runtimeVersion === 'jumpcount@1') {
    // 数轴跳跃的可玩性已由结构校验证明（可达 + 不平凡）；这里只确认起点在线上
    const scene = valid.document.project.scene as { line: { max: number }; start: number; target: number };
    if (scene.target === scene.start) errors.push({ code: 'E_JUMPCOUNT_TRIVIAL', path: '/project/scene/target', message: '目标与起点相同' });
    return { playable: errors.length === 0, totalScore: 0, rewardCount: 0, errors };
  }
  const { rules } = valid.document.project;
  for (const entity of entities) {
    if (entity.kind === 'normal' || entity.kind === 'high') { rewardCount++; totalScore += entity.kind === 'normal' ? rules.rewards.normalValue : rules.rewards.highValue; }
  }
  if (!rewardCount) errors.push({ code: 'E_NO_REWARD', path: '/project/scene/entities', message: 'At least one reward required for play' });
  if (rules.goal.targetScore > totalScore) errors.push({ code: 'E_UNREACHABLE_GOAL', path: '/project/rules/goal/targetScore', message: 'Target exceeds total reward score' });
  return { playable: errors.length === 0, totalScore, rewardCount, errors };
}
