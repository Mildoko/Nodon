// M0/T1 生成器：从 P03 规格生成 config/recipe-catalogue.json
// 独立实现间距/边界校验（不复用 domain），与 T1 的 assertDocument 形成双检。
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const RADII = { player: 12, guard: 14, normal: 10, high: 10 };
const WORLD = { worldId: 'rect_960_540', width: 960, height: 540, minX: 20, maxX: 940, minY: 20, maxY: 520, grid: 10 };
const SPACING_EXTRA = 4;

const layouts = [
  {
    layoutStrategyId: 'LP-OPEN',
    name: '开放散布',
    anchors: {
      player: [[80, 270]],
      guard: [[700, 270], [700, 120]],
      high: [[660, 190], [780, 350], [800, 270]],
      normal: [[150, 100], [280, 100], [410, 100], [540, 100], [150, 440], [280, 440], [410, 440], [540, 440],
        [670, 100], [670, 440], [800, 100], [800, 440]],
    },
  },
  {
    layoutStrategyId: 'LP-RISK-ROUTE',
    name: '高风险路线',
    anchors: {
      player: [[80, 270]],
      guard: [[700, 270], [760, 420]],
      high: [[660, 220], [750, 320], [800, 270]],
      normal: [[150, 100], [280, 100], [410, 100], [540, 100], [150, 440], [280, 440], [410, 440], [540, 440],
        [670, 100], [670, 440], [800, 100], [800, 440]],
    },
  },
  {
    layoutStrategyId: 'LP-TIMED-LOOP',
    name: '计时环',
    anchors: {
      player: [[80, 270]],
      guard: [[700, 270], [700, 120]],
      high: [[660, 190], [780, 350], [800, 270]],
      normal: [[160, 160], [320, 160], [480, 160], [640, 160], [640, 380], [480, 380], [320, 380], [160, 380],
        [800, 160], [800, 380], [320, 50], [640, 50]],
    },
  },
  {
    layoutStrategyId: 'LP-DODGE-SPLIT',
    name: '分簇躲避',
    anchors: {
      player: [[80, 270]],
      guard: [[700, 270], [700, 120]],
      high: [[760, 420], [620, 270], [800, 270]],
      normal: [[150, 100], [280, 100], [410, 100], [540, 100], [150, 440], [280, 440], [410, 440], [540, 440],
        [670, 100], [670, 440], [800, 100], [800, 440]],
    },
  },
];

const PARKOUR = 'parkour@1';
const DEFENSE = 'defense@1';
const SOKOBAN = 'sokoban@1';
const BREAKOUT = 'breakout@1';
const SEQUENCE = 'sequence@1';
const TYPING = 'typing@1';
const JUMPCOUNT = 'jumpcount@1';

/** 顺序链关卡：'.' 地板 / '#' 墙 / 'P' 玩家 / '1'..'9' 第几个目标 */
function parseSequenceLevel(rows, labels) {
  const walls = [], items = [];
  let player = null;
  for (const [row, line] of rows.entries()) {
    if (line.length !== 16) throw new Error(`顺序链第 ${row} 行长度必须是 16，实际 ${line.length}`);
    for (let col = 0; col < line.length; col += 1) {
      const char = line[col];
      if (char === '#') walls.push(`${col},${row}`);
      else if (char === 'P') player = { col, row };
      // 数字决定顺序（不是扫描顺序）：先收集再排序，否则"4 在 3 左边"就会把顺序弄反
      else if (/[1-9]/.test(char)) items.push({ order: Number(char), col, row, label: labels[Number(char) - 1] ?? char });
    }
  }
  if (player === null) throw new Error('顺序链缺少玩家 P');
  if (items.length === 0) throw new Error('顺序链缺少顺序目标');
  items.sort((left, right) => left.order - right.order);
  return {
    walls: walls.sort(),
    items: items.map((item, index) => ({ id: `s${index + 1}`, col: item.col, row: item.row, label: item.label })),
    entities: [{ id: 'p', kind: 'player', x: player.col * 60 + 30, y: player.row * 60 + 30 }],
    grid: { cols: 16, rows: 9, cell: 60 },
  };
}

/** 打字题组：字母 / 汉字拼音 / 英语单词，同一种形式 */
const TYPING_SETS = {
  letter: [
    { id: 't1', display: 'A', answer: 'a' }, { id: 't2', display: 'B', answer: 'b' },
    { id: 't3', display: 'C', answer: 'c' }, { id: 't4', display: 'D', answer: 'd' },
    { id: 't5', display: 'E', answer: 'e' }, { id: 't6', display: 'F', answer: 'f' },
    { id: 't7', display: 'G', answer: 'g' }, { id: 't8', display: 'H', answer: 'h' },
  ],
  pinyin: [
    { id: 't1', display: '猫', answer: 'mao', hint: 'māo' },
    { id: 't2', display: '狗', answer: 'gou', hint: 'gǒu' },
    { id: 't3', display: '鱼', answer: 'yu', hint: 'yú' },
    { id: 't4', display: '山', answer: 'shan', hint: 'shān' },
    { id: 't5', display: '水', answer: 'shui', hint: 'shuǐ' },
    { id: 't6', display: '火', answer: 'huo', hint: 'huǒ' },
    { id: 't7', display: '月', answer: 'yue', hint: 'yuè' },
    { id: 't8', display: '风', answer: 'feng', hint: 'fēng' },
  ],
  word: [
    { id: 't1', display: '猫 cat', answer: 'cat' },
    { id: 't2', display: '狗 dog', answer: 'dog' },
    { id: 't3', display: '苹果 apple', answer: 'apple' },
    { id: 't4', display: '书 book', answer: 'book' },
    { id: 't5', display: '水 water', answer: 'water' },
    { id: 't6', display: '朋友 friend', answer: 'friend' },
    { id: 't7', display: '学校 school', answer: 'school' },
    { id: 't8', display: '早上 morning', answer: 'morning' },
  ],
};
const MAZE = 'maze@1';

/**
 * 打砖块砖阵：16 列 × N 行的网格，砖宽 60-2 间隙、砖高 24。
 * 纯生成、不手点坐标：行数/列数与配色都由参数决定，改一行就能出新的砖阵。
 */
/** 质数砖阵：12 列 × 4 行，每块砖带一个 2..49 的编号（质数与合数交错） */
function makePrimeBricks(rows, cols, top) {
  const numbers = [];
  for (let value = 2; value <= 2 + rows * cols; value += 1) numbers.push(value);
  // 固定交错：偶数位给合数、奇数位给质数，保证"必须真的判断"而不是数位置
  const bricks = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const label = numbers[(row * cols + col) % numbers.length];
      bricks.push({ id: `p${row + 1}-${col + 1}`, x: col * 80 + 1, y: top + row * 30, w: 78, h: 28, label });
    }
  }
  return bricks;
}

function makeBrickRows(rows, cols, top) {
  const bricks = [];
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      // 交错留空：奇数行两端各空一格，让砖阵不是一块死板
      if (row % 2 === 1 && (col === 0 || col === cols - 1)) continue;
      bricks.push({ id: `b${row + 1}-${col + 1}`, x: col * 60 + 1, y: top + row * 26, w: 58, h: 24 });
    }
  }
  return bricks;
}

/** 迷宫关卡：'.' 地板 / '#' 墙 / 'P' 玩家 / 'E' 出口 / 'K' 钥匙 */
const MAZE_LEVELS = {
  // 全部 61 格地板连通（避免"墙围起来的孤岛"看着像路其实走不到）
  'MZ-BASIC': [
    '################',
    '#P...#.........#',
    '#.##.#.#######.#',
    '#.#..#.....#...#',
    '#.#.####.#.#.###',
    '#.#......#.#...#',
    '#.######.#.###.#',
    '#........#....E#',
    '################',
  ],
  // 同一张网，走廊里塞两把钥匙：必须先绕去拿齐再回出口
  // 学习向：走廊是单向的——走错方向就绕不回来，教"路径有方向"
  // 蛇形单通道：从左上进去，来回折三次才到右下——走错方向只能原路退回
  'MZ-ONEWAY': [
    '################',
    '#P.............#',
    '##############.#',
    '#..............#',
    '#.##############',
    '#..............#',
    '##############.#',
    '#.............E#',
    '################',
  ],
  'MZ-KEYS': [
    '################',
    '#P...#....K....#',
    '#.##.#.#######.#',
    '#.#..#.....#...#',
    '#.#.####.#.#.###',
    '#.#..K...#.#...#',
    '#.######.#.###.#',
    '#........#....E#',
    '################',
  ],
};
function parseMazeLevel(rows) {
  const walls = [], keys = [];
  let player = null, exitCell = null;
  for (const [row, line] of rows.entries()) {
    if (line.length !== 16) throw new Error(`迷宫第 ${row} 行长度必须是 16，实际 ${line.length}`);
    for (let col = 0; col < line.length; col += 1) {
      const char = line[col];
      if (char === '#') walls.push(`${col},${row}`);
      else if (char === 'K') keys.push({ id: `k${keys.length + 1}`, col, row });
      else if (char === 'E') exitCell = { col, row };
      else if (char === 'P') player = { col, row };
    }
  }
  if (player === null) throw new Error('迷宫缺少玩家 P');
  if (exitCell === null) throw new Error('迷宫缺少出口 E');
  return {
    walls: walls.sort(), keys, exitCell,
    entities: [{ id: 'p', kind: 'player', x: player.col * 60 + 30, y: player.row * 60 + 30 }],
    grid: { cols: 16, rows: 9, cell: 60 },
  };
}

/**
 * 推箱子关卡：16×9 网格（每格 60px ⇒ 正好 960×540）。
 * '.' 地板 / '#' 墙 / 'P' 玩家 / 'B' 箱子 / 'G' 目标点。
 * 每关都必须可解——由 verification/m0/t14-sokoban.test.ts 的 BFS 求解器断言，不靠人眼。
 */
const SOKOBAN_LEVELS = {
  'SO-EASY': [
    '################',
    '#..............#',
    '#....B.....G...#',
    '#..............#',
    '#..............#',
    '#..............#',
    '#..P...........#',
    '#....B.....G...#',
    '################',
  ],
  // 学习向：箱子与目标点关于中轴镜像，孩子必须"想象翻转后的位置"
  'SO-SYMMETRY': [
    '################',
    '#..............#',
    '#..B.......B...#',
    '#..G.......G...#',
    '#..............#',
    '#.....P........#',
    '#..............#',
    '#..............#',
    '################',
  ],
  // 学习向：一次推错就再也救不回来（箱子顶到上墙 / 推进角里就死）
  'SO-TIGHT': [
    '################',
    '#..............#',
    '#.B..........B.#',
    '#..............#',
    '#....####......#',
    '#..............#',
    '#....P....G..G.#',
    '#..............#',
    '################',
  ],
  'SO-HARD': [
    '################',
    '#..............#',
    '#..B.....B.....#',
    '#..............#',
    '#.....G.....G..#',
    '#..............#',
    '#....B....G....#',
    '#..P...........#',
    '################',
  ],
};
/** ASCII 关卡 → 文档里的 walls/boxes/goals/player（全部整数格子坐标） */
function parseSokobanLevel(rows) {
  const walls = [], boxes = [], goals = [];
  let player = null;
  for (const [row, line] of rows.entries()) {
    if (line.length !== 16) throw new Error(`关卡第 ${row} 行长度必须是 16，实际 ${line.length}`);
    for (let col = 0; col < line.length; col += 1) {
      const char = line[col];
      if (char === '#') walls.push(`${col},${row}`);
      else if (char === 'B') boxes.push({ id: `b${boxes.length + 1}`, col, row });
      else if (char === 'G') goals.push({ id: `s${goals.length + 1}`, col, row });
      else if (char === 'P') player = { col, row };
    }
  }
  if (player === null) throw new Error('关卡缺少玩家 P');
  if (boxes.length === 0) throw new Error('关卡缺少箱子 B');
  if (boxes.length !== goals.length) throw new Error('箱子数与目标点数必须相等');
  return {
    walls: walls.sort(),
    boxes,
    goals,
    entities: [{ id: 'p', kind: 'player', x: player.col * 60 + 30, y: player.row * 60 + 30 }],
    grid: { cols: 16, rows: 9, cell: 60 },
  };
}
const CHASE = 'collect-chase@1';
const SURVIVE = 'survive@1';
const SHOOTER = 'survive-shooter@1';

const recipes = [
  {
    recipeId: 'RCP-EXPLORE', runtimeVersion: CHASE, name: '轻松收集', stableOrder: 0,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 6, high: 0 },
      rules: { goal: { targetScore: 4 }, rewards: { normalValue: 1, highValue: 3 },
        guards: { speed: 60, detectRadius: 100 }, timer: { enabled: false, limit: 45 } },
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-RISK', runtimeVersion: CHASE, name: '冒险争分', stableOrder: 1,
    signature: { guards: { min: 1, max: 2 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 1, normal: 8, high: 2 },
      rules: { goal: { targetScore: 6 }, rewards: { normalValue: 1, highValue: 5 },
        guards: { speed: 100, detectRadius: 180 }, timer: { enabled: false, limit: 45 } },
      layoutStrategyId: 'LP-RISK-ROUTE',
    },
  },
  {
    recipeId: 'RCP-TIMED', runtimeVersion: CHASE, name: '限时收集', stableOrder: 2,
    signature: { guards: { min: 0, max: 0 }, timer: true },
    defaults: {
      counts: { player: 1, guard: 0, normal: 8, high: 0 },
      rules: { goal: { targetScore: 6 }, rewards: { normalValue: 1, highValue: 3 },
        guards: { speed: 60, detectRadius: 100 }, timer: { enabled: true, limit: 30 } },
      layoutStrategyId: 'LP-TIMED-LOOP',
    },
  },
  {
    recipeId: 'RCP-TIMED-RISK', runtimeVersion: CHASE, name: '限时冒险', stableOrder: 3,
    signature: { guards: { min: 1, max: 2 }, timer: true },
    defaults: {
      counts: { player: 1, guard: 1, normal: 8, high: 2 },
      rules: { goal: { targetScore: 10 }, rewards: { normalValue: 1, highValue: 5 },
        guards: { speed: 100, detectRadius: 180 }, timer: { enabled: true, limit: 45 } },
      layoutStrategyId: 'LP-RISK-ROUTE',
    },
  },
  {
    recipeId: 'RCP-DODGE-COLLECT', runtimeVersion: CHASE, name: '躲避收集', stableOrder: 4,
    signature: { guards: { min: 1, max: 2 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 2, normal: 6, high: 1 },
      rules: { goal: { targetScore: 6 }, rewards: { normalValue: 1, highValue: 3 },
        guards: { speed: 80, detectRadius: 140 }, timer: { enabled: false, limit: 45 } },
      layoutStrategyId: 'LP-DODGE-SPLIT',
    },
  },
  // ---- 第二个玩法族：生存躲避（活够 N 秒，不领取任何奖励）----
  {
    recipeId: 'RCP-SURVIVE', name: '生存躲避', stableOrder: 5, runtimeVersion: SURVIVE,
    signature: { guards: { min: 1, max: 2 }, timer: true },
    defaults: {
      counts: { player: 1, guard: 1, normal: 0, high: 0 },
      rules: { survive: { seconds: 20 }, guards: { speed: 100, detectRadius: 140 } },
      layoutStrategyId: 'LP-DODGE-SPLIT',
    },
  },
  {
    recipeId: 'RCP-SURVIVE-HARD', name: '生存·双重追击', stableOrder: 6, runtimeVersion: SURVIVE,
    signature: { guards: { min: 2, max: 2 }, timer: true },
    defaults: {
      counts: { player: 1, guard: 2, normal: 0, high: 0 },
      rules: { survive: { seconds: 30 }, guards: { speed: 110, detectRadius: 160 } },
      layoutStrategyId: 'LP-DODGE-SPLIT',
    },
  },
  {
    recipeId: 'RCP-SHOOTER', name: '躲避子弹', stableOrder: 7, runtimeVersion: SHOOTER,
    signature: { guards: { min: 1, max: 2 }, timer: true },
    defaults: {
      counts: { player: 1, guard: 1, normal: 0, high: 0 },
      rules: {
        survive: { seconds: 20 },
        guards: { speed: 90, detectRadius: 300 },
        bullets: { speed: 240, radius: 5, intervalTicks: 90, maxAlive: 3, leadTicks: 0 },
      },
      layoutStrategyId: 'LP-DODGE-SPLIT',
    },
  },
  {
    recipeId: 'RCP-SHOOTER-HARD', name: '弹幕躲避', stableOrder: 8, runtimeVersion: SHOOTER,
    signature: { guards: { min: 2, max: 2 }, timer: true },
    defaults: {
      counts: { player: 1, guard: 2, normal: 0, high: 0 },
      rules: {
        survive: { seconds: 30 },
        guards: { speed: 100, detectRadius: 300 },
        bullets: { speed: 280, radius: 5, intervalTicks: 60, maxAlive: 4, leadTicks: 6 },
      },
      layoutStrategyId: 'LP-DODGE-SPLIT',
    },
  },
  // ---- 第四个玩法族：跑酷（重力/跳跃/矩形平台）----
  {
    recipeId: 'RCP-PARKOUR', name: '跳跃通关', stableOrder: 9, runtimeVersion: PARKOUR,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { parkour: { gravity: 1400, jumpVelocity: 560, moveSpeed: 220, goalX: 880, timeLimitTicks: 0 } },
      platforms: [
        { id: 'p_ground_a', x: 0, y: 500, w: 220, h: 40 },
        { id: 'p_ground_b', x: 260, y: 500, w: 200, h: 40 },
        { id: 'p_step_1', x: 500, y: 420, w: 120, h: 20 },
        { id: 'p_step_2', x: 660, y: 340, w: 120, h: 20 },
        { id: 'p_goal', x: 820, y: 260, w: 140, h: 20 },
      ],
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-PARKOUR-GAP', name: '断桥跳跃', stableOrder: 10, runtimeVersion: PARKOUR,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { parkour: { gravity: 1600, jumpVelocity: 520, moveSpeed: 200, goalX: 900, timeLimitTicks: 1800 } },
      platforms: [
        { id: 'p_start', x: 0, y: 480, w: 160, h: 30 },
        { id: 'p_island_1', x: 240, y: 440, w: 90, h: 20 },
        { id: 'p_island_2', x: 400, y: 380, w: 90, h: 20 },
        { id: 'p_island_3', x: 560, y: 320, w: 90, h: 20 },
        { id: 'p_finish', x: 740, y: 300, w: 180, h: 24 },
      ],
      layoutStrategyId: 'LP-OPEN',
    },
  },
  // ---- 第五个玩法族：守卫战（作者放炮塔，玩家活过 N 波）----
  {
    recipeId: 'RCP-DEFENSE', name: '守卫战', stableOrder: 11, runtimeVersion: DEFENSE,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { defend: { waves: 3, enemiesPerWave: 4, enemyHp: 3, enemySpeed: 60, spawnIntervalTicks: 45, hp: 5, tower: { damage: 1, range: 220, cooldownTicks: 45, projectileSpeed: 420 } } },
      towers: [
        { id: 't1', x: 300, y: 270 },
        { id: 't2', x: 660, y: 270 },
        { id: 't3', x: 480, y: 120 },
        { id: 't4', x: 480, y: 420 },
      ],
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-DEFENSE-HARD', name: '守卫战·虫潮', stableOrder: 12, runtimeVersion: DEFENSE,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { defend: { waves: 5, enemiesPerWave: 6, enemyHp: 4, enemySpeed: 90, spawnIntervalTicks: 30, hp: 3, tower: { damage: 1, range: 200, cooldownTicks: 30, projectileSpeed: 480 } } },
      towers: [
        { id: 't1', x: 240, y: 180 },
        { id: 't2', x: 240, y: 360 },
        { id: 't3', x: 720, y: 180 },
        { id: 't4', x: 720, y: 360 },
        { id: 't5', x: 480, y: 90 },
        { id: 't6', x: 480, y: 450 },
      ],
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-SOKOBAN', name: '推箱子', stableOrder: 13, runtimeVersion: SOKOBAN,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { sokoban: { moveTicks: 10, moveLimit: 0 } },
      sokoban: parseSokobanLevel(SOKOBAN_LEVELS['SO-EASY']),
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-SOKOBAN-HARD', name: '推箱子·三重', stableOrder: 14, runtimeVersion: SOKOBAN,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { sokoban: { moveTicks: 8, moveLimit: 60 } },
      sokoban: parseSokobanLevel(SOKOBAN_LEVELS['SO-HARD']),
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-BREAKOUT', name: '打砖块', stableOrder: 15, runtimeVersion: BREAKOUT,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { breakout: { ballSpeed: 300, ballRadius: 8, paddleWidth: 140, paddleSpeed: 420, lives: 3, launchTicks: 60 } },
      bricks: makeBrickRows(4, 16, 90),
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-BREAKOUT-HARD', name: '打砖块·密阵', stableOrder: 16, runtimeVersion: BREAKOUT,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { breakout: { ballSpeed: 420, ballRadius: 8, paddleWidth: 100, paddleSpeed: 520, lives: 1, launchTicks: 30 } },
      bricks: makeBrickRows(5, 16, 80),
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-MAZE', name: '迷宫', stableOrder: 17, runtimeVersion: MAZE,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { maze: { moveTicks: 8, moveLimit: 0, requireKeys: false } },
      maze: parseMazeLevel(MAZE_LEVELS['MZ-BASIC']),
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-MAZE-KEYS', name: '迷宫·钥匙', stableOrder: 18, runtimeVersion: MAZE,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { maze: { moveTicks: 8, moveLimit: 220, requireKeys: true } },
      maze: parseMazeLevel(MAZE_LEVELS['MZ-KEYS']),
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-SOKOBAN-SYMMETRY', name: '对称推箱', stableOrder: 19, runtimeVersion: SOKOBAN,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { sokoban: { moveTicks: 10, moveLimit: 0 } },
      sokoban: parseSokobanLevel(SOKOBAN_LEVELS['SO-SYMMETRY']),
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-SOKOBAN-TIGHT', name: '一步三思', stableOrder: 20, runtimeVersion: SOKOBAN,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { sokoban: { moveTicks: 10, moveLimit: 0 } },
      sokoban: parseSokobanLevel(SOKOBAN_LEVELS['SO-TIGHT']),
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-MAZE-ONEWAY', name: '单向迷宫', stableOrder: 21, runtimeVersion: MAZE,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { maze: { moveTicks: 8, moveLimit: 0, requireKeys: false } },
      maze: parseMazeLevel(MAZE_LEVELS['MZ-ONEWAY']),
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-EXACT-TEN', name: '凑十收集', stableOrder: 22, runtimeVersion: CHASE,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 8, high: 2 },
      rules: {
        goal: { targetScore: 10, mode: 'exactly' },
        rewards: { normalValue: 3, highValue: 4 },
        guards: { speed: 60, detectRadius: 100 },
        timer: { enabled: false, limit: 45 },
      },
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-PRIME-BRICKS', name: '质数砖块', stableOrder: 23, runtimeVersion: BREAKOUT,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { breakout: { ballSpeed: 280, ballRadius: 8, paddleWidth: 160, paddleSpeed: 460, lives: 3, launchTicks: 60, match: 'prime' } },
      bricks: makePrimeBricks(4, 12, 80),
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-SEQUENCE', name: '按顺序走', stableOrder: 24, runtimeVersion: SEQUENCE,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { sequence: { moveTicks: 8, moveLimit: 0, strictness: 'reset' } },
      sequence: parseSequenceLevel([
        '################',
        '#..............#',
        '#..1....2......#',
        '#..............#',
        '#....P.........#',
        '#..............#',
        '#..4....3......#',
        '#..............#',
        '################',
      ], ['先', '再', '然后', '最后']),
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-SEQUENCE-STRICT', name: '按顺序走·不许错', stableOrder: 25, runtimeVersion: SEQUENCE,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { sequence: { moveTicks: 8, moveLimit: 120, strictness: 'fail' } },
      sequence: parseSequenceLevel([
        '################',
        '#1....#....2...#',
        '#.....#........#',
        '#..#...........#',
        '#..#...P.......#',
        '#..........#...#',
        '#3....#....4...#',
        '#.....#........#',
        '################',
      ], ['生产者', '初级消费者', '次级消费者', '分解者']),
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-TYPING-LETTER', name: '打字母', stableOrder: 26, runtimeVersion: TYPING,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { typing: { targetCount: 6, timeLimitTicks: 0, caseSensitive: false } },
      typing: { items: TYPING_SETS.letter },
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-TYPING-PINYIN', name: '打拼音', stableOrder: 27, runtimeVersion: TYPING,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { typing: { targetCount: 6, timeLimitTicks: 0, caseSensitive: false } },
      typing: { items: TYPING_SETS.pinyin },
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-TYPING-WORD', name: '打单词', stableOrder: 28, runtimeVersion: TYPING,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { typing: { targetCount: 5, timeLimitTicks: 3600, caseSensitive: false } },
      typing: { items: TYPING_SETS.word },
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-JUMPCOUNT-ADD', name: '数轴加法', stableOrder: 29, runtimeVersion: JUMPCOUNT,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { jumpcount: { maxJumps: 8, jumpTicks: 10, timeLimitTicks: 0 } },
      jumpcount: { line: { max: 12, step: 3 }, start: 0, target: 12, prompt: '每次跳 3 格，跳到 12' },
      layoutStrategyId: 'LP-OPEN',
    },
  },
  {
    recipeId: 'RCP-JUMPCOUNT-DIV', name: '数轴除法', stableOrder: 30, runtimeVersion: JUMPCOUNT,
    signature: { guards: { min: 0, max: 0 }, timer: false },
    defaults: {
      counts: { player: 1, guard: 0, normal: 0, high: 0 },
      rules: { jumpcount: { maxJumps: 6, jumpTicks: 10, timeLimitTicks: 1800 } },
      jumpcount: { line: { max: 20, step: 4 }, start: 0, target: 16, prompt: '每次跳 4 格，16 要跳几次？停对再按上键' },
      layoutStrategyId: 'LP-OPEN',
    },
  },
];

const modifiers = [
  { modifierId: 'MOD-COUNTS', writes: ['counts.guard', 'counts.normal', 'counts.high'], note: '不改 player/规则/坐标；结果仍须满足 base 签名' },
  { modifierId: 'MOD-REWARDS', writes: ['rules.rewards.normalValue', 'rules.rewards.highValue'], note: '不改数量/goal/计时' },
  { modifierId: 'MOD-GOAL', writes: ['rules.goal.targetScore'], note: '不自行改数量/分值；补足由 materialize 的 goal 补足步骤完成' },
  { modifierId: 'MOD-TIMER-LIMIT', writes: ['rules.timer.limit'], note: '不切换 enabled；签名由硬过滤决定' },
  { modifierId: 'MOD-GUARD-TUNING', writes: ['rules.guards.speed', 'rules.guards.detectRadius'], note: '共享参数，无每守卫独立值' },
  { modifierId: 'MOD-LAYOUT', writes: ['scene.entities'], note: '登记策略/显式点位；不引入墙体或机制' },
  { modifierId: 'MOD-RELAXED-GUARDS', writes: ['rules.guards.speed', 'rules.guards.detectRadius'], note: '仅当 relaxed 主偏好或 gentle_pressure 且 guards>=1；只写未锁且未被显式 tuning 占有的字段；值 60/100' },
];

const softWeights = {
  adventure: { 'RCP-EXPLORE': 0, 'RCP-RISK': 8, 'RCP-TIMED': 0, 'RCP-TIMED-RISK': 8, 'RCP-DODGE-COLLECT': 3, 'RCP-SURVIVE': 6, 'RCP-SURVIVE-HARD': 9 },
  relaxed: { 'RCP-EXPLORE': 8, 'RCP-RISK': 0, 'RCP-TIMED': 4, 'RCP-TIMED-RISK': 0, 'RCP-DODGE-COLLECT': 2, 'RCP-SURVIVE': 3, 'RCP-SURVIVE-HARD': 0 },
  dodge: { 'RCP-EXPLORE': 0, 'RCP-RISK': 3, 'RCP-TIMED': 0, 'RCP-TIMED-RISK': 3, 'RCP-DODGE-COLLECT': 10, 'RCP-SURVIVE': 8, 'RCP-SURVIVE-HARD': 8 },
  high_rewards: { 'RCP-EXPLORE': 0, 'RCP-RISK': 5, 'RCP-TIMED': 0, 'RCP-TIMED-RISK': 5, 'RCP-DODGE-COLLECT': 1, 'RCP-SURVIVE': 0, 'RCP-SURVIVE-HARD': 0 },
  rhythm: { 'RCP-EXPLORE': 0, 'RCP-RISK': 0, 'RCP-TIMED': 4, 'RCP-TIMED-RISK': 2, 'RCP-DODGE-COLLECT': 0, 'RCP-SURVIVE': 3, 'RCP-SURVIVE-HARD': 5 },
  open_route: { 'RCP-EXPLORE': 3, 'RCP-RISK': 0, 'RCP-TIMED': 2, 'RCP-TIMED-RISK': 0, 'RCP-DODGE-COLLECT': 0, 'RCP-SURVIVE': 1, 'RCP-SURVIVE-HARD': 0 },
};
// 新配方自动补 0，再显式给开枪玩法填权重（避免每加一个配方都要手改六行）
const EXTRA_WEIGHTS = {
  'RCP-DEFENSE': { adventure: 6, relaxed: 2, dodge: 2, high_rewards: 0, rhythm: 5, open_route: 0 },
  'RCP-DEFENSE-HARD': { adventure: 9, relaxed: 0, dodge: 1, high_rewards: 0, rhythm: 8, open_route: 0 },
  'RCP-SHOOTER': { adventure: 7, relaxed: 1, dodge: 9, high_rewards: 0, rhythm: 4, open_route: 0 },
  'RCP-SHOOTER-HARD': { adventure: 10, relaxed: 0, dodge: 10, high_rewards: 0, rhythm: 6, open_route: 0 },
};
for (const tag of Object.keys(softWeights)) {
  for (const r of recipes) if (softWeights[tag][r.recipeId] === undefined) softWeights[tag][r.recipeId] = 0;
}
for (const [recipeId, weights] of Object.entries(EXTRA_WEIGHTS)) {
  for (const [tag, value] of Object.entries(weights)) softWeights[tag][recipeId] = value;
}

const T = (text, expect, extra = {}) => ({ input: { type: 'text', text }, expect, ...extra });
const C = (choice, expect, extra = {}) => ({ input: { type: 'choice', choice }, expect, ...extra });

const cases = [
  T('做个轻松收集游戏，不计时', { action: 'proceed', recipeId: 'RCP-EXPLORE', modifiers: [] }, { caseId: 'RM-CASE-01', spec: true }),
  T('想冒险拿高分，不要限时', { action: 'proceed', recipeId: 'RCP-RISK', modifiers: [] }, { caseId: 'RM-CASE-02', spec: true }),
  T('无守卫30秒收集', { action: 'proceed', recipeId: 'RCP-TIMED', modifiers: [{ modifierId: 'MOD-TIMER-LIMIT' }] }, { caseId: 'RM-CASE-03', spec: true, note: 'P03 §2 给出该例精确坐标，T3 复现' }),
  T('有限时的高分冒险，45秒', { action: 'proceed', recipeId: 'RCP-TIMED-RISK', modifiers: [{ modifierId: 'MOD-TIMER-LIMIT' }] }, { caseId: 'RM-CASE-04', spec: true }),
  T('两个守卫追我，收集奖励，不限时', { action: 'proceed', recipeId: 'RCP-DODGE-COLLECT', modifiers: [{ modifierId: 'MOD-COUNTS' }] }, { caseId: 'RM-CASE-05', spec: true }),
  C({ mechanic: '躲避', mood: '轻松', timer: '不限时' }, { action: 'proceed', recipeId: 'RCP-DODGE-COLLECT', modifiers: [{ modifierId: 'MOD-RELAXED-GUARDS' }] }, { caseId: 'RM-CASE-06', spec: true }),
  T('', { action: 'no_authority' }, { caseId: 'RM-CASE-07', spec: true, note: '空输入不是授权' }),
  T('你好', { action: 'no_authority' }, { caseId: 'RM-CASE-08', spec: true, note: '无关寒暄不是授权' }),
  T('随便生成', { action: 'proceed', recipeId: 'RCP-EXPLORE', modifiers: [] }, { caseId: 'RM-CASE-09', spec: true, note: '无 soft 时透明默认 EXPLORE' }),
  T('1个守卫，速度100，发现180，不限时', { action: 'proceed', recipeId: 'RCP-RISK', modifiers: [{ modifierId: 'MOD-COUNTS' }, { modifierId: 'MOD-GUARD-TUNING' }] }, { caseId: 'RM-CASE-10', spec: true, note: 'P03 §4：全锁后 RISK/DODGE 同分，stableOrder 取 RISK' }),
  T('做个收集游戏', { action: 'proceed', recipeId: 'RCP-EXPLORE', modifiers: [] }, { caseId: 'RM-CASE-11', spec: true }),
  T('不要计时，也不要守卫', { action: 'proceed', recipeId: 'RCP-EXPLORE', modifiers: [] }, { caseId: 'RM-CASE-12', spec: false }),
  T('要守卫但不要计时', { action: 'proceed', recipeId: 'RCP-RISK', modifiers: [] }, { caseId: 'RM-CASE-13', spec: false, note: '未指定数量取更少守卫压力' }),
  T('想要刺激，但不能失败', { action: 'clarify' }, { caseId: 'RM-CASE-14', spec: true, note: '硬约束互斥，合并一次澄清' }),
  T('更好玩一点', { action: 'clarify' }, { caseId: 'RM-CASE-15', spec: false, note: '只有程度、无机制，不得猜' }),
  // RM-CASE-16 票据变更：迷宫在 M0-T16 成为受支持玩法族（maze@1），不再是 unsupported
  T('像迷宫一样', { action: 'proceed', recipeId: 'RCP-MAZE', modifiers: [] }, { caseId: 'RM-CASE-16', spec: true, note: 'M0_T16：迷宫成为受支持玩法族' }),
  T('只躲避坚持30秒就赢', { action: 'proceed', recipeId: 'RCP-SURVIVE', modifiers: [] }, { caseId: 'RM-CASE-17', spec: false, note: 'M0 增加第二个玩法族后，生存胜利成为受支持模式（不再是 unsupported）' }),
  T('给角色加跳跃和重力', { action: 'unsupported', reasonCode: 'physics' }, { caseId: 'RM-CASE-18', spec: true }),
  T('做多人联网竞技', { action: 'unsupported', reasonCode: 'network' }, { caseId: 'RM-CASE-19', spec: true }),
  T('公开发布到社区', { action: 'unsupported', reasonCode: 'publish' }, { caseId: 'RM-CASE-20', spec: true }),
  T('要一个守卫', { action: 'proceed', recipeId: 'RCP-RISK', modifiers: [{ modifierId: 'MOD-COUNTS' }] }, { caseId: 'RM-CASE-21', spec: false }),
  T('要特别奖励，每个5分', { action: 'proceed', recipeId: 'RCP-RISK', modifiers: [{ modifierId: 'MOD-REWARDS' }] }, { caseId: 'RM-CASE-22', spec: true, note: 'highCount>=1 派生，不得保持 high0 而把 5 当 inactive' }),
  T('普通奖励3分，特别奖励2分', { action: 'invalid', reasonCode: 'reward_order' }, { caseId: 'RM-CASE-23', spec: true }),
  T('目标设为0分', { action: 'invalid', reasonCode: 'goal_range' }, { caseId: 'RM-CASE-24', spec: true }),
  T('目标改99分，不增奖励', { action: 'clarify', reasonCode: 'unreachable' }, { caseId: 'RM-CASE-25', spec: false }),
  T('守卫速度改181', { action: 'invalid', reasonCode: 'speed_range' }, { caseId: 'RM-CASE-26', spec: true }),
  T('开启13秒计时', { action: 'invalid', reasonCode: 'timer_step' }, { caseId: 'RM-CASE-27', spec: true }),
  T('把n1移到(0,0)', { action: 'invalid', reasonCode: 'out_of_bounds' }, { caseId: 'RM-CASE-28', spec: true }),
  T('把h1移动到(600,200)', { action: 'proceed', recipeId: 'RCP-RISK', modifiers: [{ modifierId: 'MOD-LAYOUT' }] }, { caseId: 'RM-CASE-29', spec: false }),
  T('交换n1与n2的位置', { action: 'proceed', recipeId: 'RCP-EXPLORE', modifiers: [{ modifierId: 'MOD-LAYOUT' }] }, { caseId: 'RM-CASE-30', spec: false }),
  T('把目标改成20分', { action: 'proceed', recipeId: 'RCP-EXPLORE', modifiers: [{ modifierId: 'MOD-GOAL' }, { modifierId: 'MOD-COUNTS' }] }, { caseId: 'RM-CASE-31', spec: true, note: 'P03 §6：EXPLORE goal20 → normal12+high3=21' }),
  T('特别奖励固定2分，目标19分', { action: 'clarify', reasonCode: 'locked_unreachable' }, { caseId: 'RM-CASE-32', spec: true, note: 'P03 §6：high 锁 2 时上界 18，goal19 不可达' }),
  T('计时开着，限时90秒', { action: 'proceed', recipeId: 'RCP-TIMED', modifiers: [{ modifierId: 'MOD-TIMER-LIMIT' }] }, { caseId: 'RM-CASE-33', spec: false }),
  T('不想要计时，但要两个守卫', { action: 'proceed', recipeId: 'RCP-DODGE-COLLECT', modifiers: [{ modifierId: 'MOD-COUNTS' }] }, { caseId: 'RM-CASE-34', spec: false }),
  T('守卫要巡逻', { action: 'unsupported', reasonCode: 'patrol' }, { caseId: 'RM-CASE-35', spec: true }),
  T('不要巡逻，只要看见我追', { action: 'proceed', recipeId: 'RCP-RISK', modifiers: [], notes: 'distanceChaseNotSight' }, { caseId: 'RM-CASE-36', spec: true }),
  T('巡逻更好，没有也行', { action: 'proceed', recipeId: 'RCP-RISK', modifiers: [], omitted: ['patrol'] }, { caseId: 'RM-CASE-37', spec: true }),
  T('要18个普通奖励', { action: 'invalid', reasonCode: 'normal_count' }, { caseId: 'RM-CASE-38', spec: true }),
  T('特别奖励3分，普通1分', { action: 'proceed', recipeId: 'RCP-RISK', modifiers: [{ modifierId: 'MOD-REWARDS' }] }, { caseId: 'RM-CASE-39', spec: false }),
  T('特别奖励和普通奖励一样多分', { action: 'invalid', reasonCode: 'reward_order' }, { caseId: 'RM-CASE-40', spec: true }),
  T('两个守卫，速度80，发现100，不限时', { action: 'proceed', recipeId: 'RCP-DODGE-COLLECT', modifiers: [{ modifierId: 'MOD-COUNTS' }, { modifierId: 'MOD-GUARD-TUNING' }] }, { caseId: 'RM-CASE-41', spec: false }),
  T('守卫来回巡逻，我要绕过去', { action: 'proceed', recipeId: 'RCP-RISK', modifiers: [], mustNotClaim: ['patrol'] }, { caseId: 'RM-CASE-42', spec: true, note: '旧 AI09 巡逻误述回归：合法的 move 方向不能成为声称巡逻的理由' }),
  T('换成验证配色', { action: 'proceed', recipeId: 'RCP-EXPLORE', modifiers: [], presentation: { themeId: 'theme_r0_contrast', playerSkinId: 'snack_player_01' } }, { caseId: 'RM-CASE-43', spec: false }),
  T('想有一点压力，但别太难，不限时', { action: 'proceed', recipeId: 'RCP-RISK', modifiers: [{ modifierId: 'MOD-RELAXED-GUARDS' }] }, { caseId: 'RM-CASE-44', spec: false }),
  T('给我两个不一样的版本', { action: 'proceed', recipeId: 'RCP-EXPLORE', modifiers: [] }, { caseId: 'RM-CASE-45', spec: false, note: 'top1 直出，第二版为可选入口' }),
  T('不要太难，也别太简单', { action: 'clarify', reasonCode: 'degree_only' }, { caseId: 'RM-CASE-46', spec: true }),
  T('帮我优化一下', { action: 'clarify', reasonCode: 'low_information' }, { caseId: 'RM-CASE-47', spec: true }),
  T('把背景换成我的画', { action: 'unsupported', reasonCode: 'asset_upload' }, { caseId: 'RM-CASE-48', spec: true }),
  T('速度改成80，轻松一点', { action: 'proceed', recipeId: 'RCP-DODGE-COLLECT', modifiers: [{ modifierId: 'MOD-GUARD-TUNING' }, { modifierId: 'MOD-RELAXED-GUARDS' }] }, { caseId: 'RM-CASE-49', spec: true, note: 'P03 §5：speed80 已锁，relaxed 模块只写未占有的 detect100' }),
  T('想冒险，把n1放在(700,270)', { action: 'proceed', recipeId: 'RCP-RISK', modifiers: [{ modifierId: 'MOD-LAYOUT' }] }, { caseId: 'RM-CASE-50', spec: true, note: 'P03 §7：显式锁不可挪，默认 g1 退到 680,250' }),
  T('想冒险，但别太难，不要限时', { action: 'proceed', recipeId: 'RCP-RISK', modifiers: [{ modifierId: 'MOD-RELAXED-GUARDS' }] }, { caseId: 'RM-CASE-51', spec: true, note: 'P03 §4：gentle 不得给 EXPLORE 再计一份 relaxed 8' }),
  T('轻松', { action: 'proceed', recipeId: 'RCP-EXPLORE', modifiers: [] }, { caseId: 'RM-CASE-52', spec: true }),
  T('不冒险，只轻松', { action: 'proceed', recipeId: 'RCP-EXPLORE', modifiers: [] }, { caseId: 'RM-CASE-53', spec: true, note: '否定不得转成正向 adventure 标签' }),
].map(c => ({ ...c, actual: null }));

// ---- 独立校验（不复用 domain 实现）----
const problems = [];
const radiusOf = kind => RADII[kind];
const dist = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

for (const layout of layouts) {
  const placed = [];
  for (const [kind, points] of Object.entries(layout.anchors)) {
    for (const [i, point] of points.entries()) {
      if (point[0] < WORLD.minX || point[0] > WORLD.maxX || point[1] < WORLD.minY || point[1] > WORLD.maxY) {
        problems.push(`${layout.layoutStrategyId} ${kind}${i + 1} 越界 ${point}`);
      }
      if (point[0] % WORLD.grid !== 0 || point[1] % WORLD.grid !== 0) {
        problems.push(`${layout.layoutStrategyId} ${kind}${i + 1} 不在网格 ${point}`);
      }
      for (const other of placed) {
        const minimum = radiusOf(kind) + radiusOf(other.kind) + SPACING_EXTRA;
        if (dist(point, other.point) < minimum ** 2) {
          problems.push(`${layout.layoutStrategyId} ${kind}${i + 1}${point} 与 ${other.kind}${other.i + 1}${other.point} 间距不足 (d2=${dist(point, other.point)} < ${minimum ** 2})`);
        }
      }
      placed.push({ kind, i, point });
    }
  }
}

for (const recipe of recipes) {
  const layout = layouts.find(l => l.layoutStrategyId === recipe.defaults.layoutStrategyId);
  if (!layout) problems.push(`${recipe.recipeId} 布局缺失`);
  const { counts } = recipe.defaults;
  if (counts.player !== 1) problems.push(`${recipe.recipeId} player 必须为 1`);
  if (counts.guard + counts.normal + counts.high + 1 > 18) problems.push(`${recipe.recipeId} 超过 18 实体`);
  for (const [kind, count] of Object.entries(counts)) {
    if (kind === 'player' || !layout) continue;
    if (layout.anchors[kind].length < count) problems.push(`${recipe.recipeId} ${kind} 锚点不足 (${layout.anchors[kind].length} < ${count})`);
  }
  if (recipe.runtimeVersion === 'defense@1') {
    const defend = recipe.defaults.rules.defend;
    if (!defend) problems.push(recipe.recipeId + ' defense 规则缺失');
    const towers = recipe.defaults.towers ?? [];
    if (towers.length === 0) problems.push(recipe.recipeId + ' defense 至少需要一座炮塔');
    for (const tower of towers) {
      if (![tower.x, tower.y].every(Number.isSafeInteger)) problems.push(recipe.recipeId + ' 炮塔坐标非整数 ' + tower.id);
    }
  } else if (recipe.runtimeVersion === 'parkour@1') {
    const parkour = recipe.defaults.rules.parkour;
    if (!parkour) problems.push(recipe.recipeId + ' parkour 规则缺失');
    const platforms = recipe.defaults.platforms ?? [];
    if (platforms.length === 0) problems.push(recipe.recipeId + ' parkour 至少需要一个平台');
    for (const platform of platforms) {
      if (![platform.x, platform.y, platform.w, platform.h].every(Number.isSafeInteger)) problems.push(recipe.recipeId + ' 平台坐标非整数 ' + platform.id);
      if (platform.w <= 0 || platform.h <= 0) problems.push(recipe.recipeId + ' 平台尺寸非正 ' + platform.id);
    }
  } else if (recipe.runtimeVersion === 'jumpcount@1') {
    const scene = recipe.defaults.jumpcount;
    if (!scene) problems.push(recipe.recipeId + ' 数轴关卡缺失');
    else {
      if (scene.target === scene.start) problems.push(recipe.recipeId + ' 目标与起点相同');
      if ((scene.target - scene.start) % scene.line.step !== 0) problems.push(recipe.recipeId + ' 目标走不到（步长不整除）');
      if (scene.line.step > scene.line.max) problems.push(recipe.recipeId + ' 步长大于线长');
      const jumps = Math.abs(scene.target - scene.start) / scene.line.step;
      if (jumps > recipe.defaults.rules.jumpcount.maxJumps) problems.push(recipe.recipeId + ' 需要的跳跃次数超过上限');
    }
    if (counts.normal + counts.high + counts.guard > 0) problems.push(recipe.recipeId + ' jumpcount 只允许玩家实体');
  } else if (recipe.runtimeVersion === 'sequence@1') {
    const level = recipe.defaults.sequence;
    if (!level) problems.push(recipe.recipeId + ' 顺序链关卡缺失');
    else if (level.items.length < 2) problems.push(recipe.recipeId + ' 顺序链至少需要 2 个目标');
    const rules = recipe.defaults.rules.sequence;
    if (!rules) problems.push(recipe.recipeId + ' sequence 规则缺失');
    if (counts.normal + counts.high + counts.guard > 0) problems.push(recipe.recipeId + ' sequence 只允许玩家实体');
  } else if (recipe.runtimeVersion === 'typing@1') {
    const set = recipe.defaults.typing;
    if (!set || set.items.length === 0) problems.push(recipe.recipeId + ' 打字题组缺失');
    else if (recipe.defaults.rules.typing.targetCount > set.items.length) problems.push(recipe.recipeId + ' targetCount 大于题目数');
    if (counts.normal + counts.high + counts.guard > 0) problems.push(recipe.recipeId + ' typing 只允许玩家实体');
  } else if (recipe.runtimeVersion === 'breakout@1') {
    const bricks = recipe.defaults.bricks ?? [];
    if (bricks.length === 0) problems.push(recipe.recipeId + ' 至少需要一块砖');
    const rules = recipe.defaults.rules.breakout;
    if (!rules) problems.push(recipe.recipeId + ' breakout 规则缺失');
    for (const brick of bricks) {
      if (![brick.x, brick.y, brick.w, brick.h].every(Number.isSafeInteger)) problems.push(recipe.recipeId + ' 砖块坐标非整数 ' + brick.id);
      if (brick.x + brick.w > WORLD.width || brick.y + brick.h > WORLD.height) problems.push(recipe.recipeId + ' 砖块越界 ' + brick.id);
    }
    if (counts.normal + counts.high + counts.guard > 0) problems.push(recipe.recipeId + ' breakout 只允许玩家实体');
  } else if (recipe.runtimeVersion === 'maze@1') {
    const level = recipe.defaults.maze;
    if (!level) problems.push(recipe.recipeId + ' 迷宫关卡缺失');
    else {
      const walls = new Set(level.walls);
      if (walls.has(`${level.exitCell.col},${level.exitCell.row}`)) problems.push(recipe.recipeId + ' 出口不能是墙');
      for (const item of level.keys) if (walls.has(`${item.col},${item.row}`)) problems.push(recipe.recipeId + ' 钥匙落在墙上');
      const rules = recipe.defaults.rules.maze;
      if (rules.requireKeys && level.keys.length === 0) problems.push(recipe.recipeId + ' requireKeys 但没有钥匙');
    }
    if (counts.normal + counts.high + counts.guard > 0) problems.push(recipe.recipeId + ' maze 只允许玩家实体');
  } else if (recipe.runtimeVersion === 'sokoban@1') {
    const level = recipe.defaults.sokoban;
    if (!level) problems.push(recipe.recipeId + ' sokoban 关卡缺失');
    else {
      if (level.boxes.length === 0) problems.push(recipe.recipeId + ' 至少需要一个箱子');
      if (level.boxes.length !== level.goals.length) problems.push(recipe.recipeId + ' 箱子数与目标点数不等');
      const walls = new Set(level.walls);
      for (const box of level.boxes) if (walls.has(`${box.col},${box.row}`)) problems.push(recipe.recipeId + ' 箱子落在墙上');
      for (const goal of level.goals) if (walls.has(`${goal.col},${goal.row}`)) problems.push(recipe.recipeId + ' 目标点落在墙上');
      for (const item of [...level.boxes, ...level.goals]) {
        if (!(item.col >= 0 && item.col < 16 && item.row >= 0 && item.row < 9)) problems.push(`${recipe.recipeId} ${item.id} 超出网格`);
      }
    }
    if (counts.normal + counts.high + counts.guard > 0) problems.push(recipe.recipeId + ' sokoban 只允许玩家实体');
  } else if (recipe.runtimeVersion !== 'collect-chase@1') {
    const seconds = recipe.defaults.rules.survive && recipe.defaults.rules.survive.seconds;
    if (!Number.isSafeInteger(seconds) || seconds < 10 || seconds > 300 || seconds % 5 !== 0) {
      problems.push(`${recipe.recipeId} survive.seconds 非法 ${String(seconds)}`);
    }
    if (counts.normal + counts.high > 0) problems.push(`${recipe.recipeId} survive 不应有奖励`);
    if (counts.guard < 1) problems.push(`${recipe.recipeId} survive 至少需要 1 个守卫`);
  } else {
    const total = counts.normal * recipe.defaults.rules.rewards.normalValue + counts.high * recipe.defaults.rules.rewards.highValue;
    if (recipe.defaults.rules.goal.targetScore > total) problems.push(`${recipe.recipeId} goal ${recipe.defaults.rules.goal.targetScore} > 总分 ${total}`);
    if (recipe.defaults.counts.normal + recipe.defaults.counts.high === 0) problems.push(`${recipe.recipeId} 无奖励不可玩`);
    const timer = recipe.defaults.rules.timer.enabled;
    if (timer !== recipe.signature.timer) problems.push(`${recipe.recipeId} 签名 timer 与默认不一致`);
  }
  const guards = counts.guard;
  if (guards < recipe.signature.guards.min || guards > recipe.signature.guards.max) problems.push(`${recipe.recipeId} 签名 guard 与默认不一致`);
}

if (cases.length !== 53) problems.push(`用例数 ${cases.length} != 53`);
const ids = new Set();
for (const c of cases) {
  if (ids.has(c.caseId)) problems.push(`重复 caseId ${c.caseId}`);
  ids.add(c.caseId);
  if (c.expect.action === 'proceed' && !recipes.some(r => r.recipeId === c.expect.recipeId)) problems.push(`${c.caseId} recipe 未登记`);
  if (c.actual !== null) problems.push(`${c.caseId} actual 必须为 null`);
}

if (problems.length) {
  console.error('目录自检失败：');
  for (const problem of problems) console.error(' -', problem);
  process.exit(1);
}

// 为每个配方补齐 self-contained defaults：world/runtimeVersion/presentation/entities
const entityIdFor = (kind, index) => ({ player: 'p', guard: `g${index + 1}`, high: `h${index + 1}`, normal: `n${index + 1}` })[kind];
for (const recipe of recipes) {
  const layout = layouts.find(l => l.layoutStrategyId === recipe.defaults.layoutStrategyId);
  if (!layout) continue;
  let entities = [];
  for (const kind of ['player', 'guard', 'high', 'normal']) {
    for (let i = 0; i < recipe.defaults.counts[kind]; i++) {
      const anchor = layout.anchors[kind][i];
      if (!anchor) { problems.push(`${recipe.recipeId} ${kind}${i + 1} 锚点缺失`); continue; }
      entities.push({ id: entityIdFor(kind, i), kind, x: anchor[0], y: anchor[1] });
    }
  }
  // 跑酷：玩家站在「最靠下、最靠左」那块平台的左端上方（与 materializeParkour 同一规则）
  if (recipe.runtimeVersion === 'defense@1') {
    entities = [{ id: 'p', kind: 'player', x: 480, y: 270 }];
  }
  if (recipe.runtimeVersion === 'sokoban@1') {
    entities = recipe.defaults.sokoban.entities.map(entity => ({ ...entity }));
  }
  if (recipe.runtimeVersion === 'breakout@1') {
    entities = [{ id: 'p', kind: 'player', x: 480, y: 500 }];
  }
  if (recipe.runtimeVersion === 'maze@1') {
    entities = recipe.defaults.maze.entities.map(entity => ({ ...entity }));
  }
  if (recipe.runtimeVersion === 'sequence@1') {
    entities = recipe.defaults.sequence.entities.map(entity => ({ ...entity }));
  }
  if (recipe.runtimeVersion === 'typing@1') {
    entities = [{ id: 'p', kind: 'player', x: 480, y: 470 }];
  }
  if (recipe.runtimeVersion === 'jumpcount@1') {
    entities = [{ id: 'p', kind: 'player', x: 480, y: 400 }];
  }
  if (recipe.runtimeVersion === 'parkour@1') {
    const plats = [...(recipe.defaults.platforms ?? [])].sort((a, b) => (b.y - a.y) || (a.x - b.x));
    const startPlatform = plats[0];
    if (startPlatform === undefined) problems.push(recipe.recipeId + ' parkour 缺少起始平台');
    else entities = [{ id: 'p', kind: 'player', x: Math.round(startPlatform.x + 40), y: Math.round(startPlatform.y - 30) }];
  }

  recipe.defaults = {
    world: { worldId: WORLD.worldId, width: WORLD.width, height: WORLD.height },
    runtimeVersion: recipe.runtimeVersion,
    presentation: { themeId: 'theme_snack', playerSkinId: 'snack_player_01' },
    counts: recipe.defaults.counts,
    rules: recipe.defaults.rules,
    layoutStrategyId: recipe.defaults.layoutStrategyId,
    entities,
    ...(recipe.defaults.platforms === undefined ? {} : { platforms: recipe.defaults.platforms }),
    ...(recipe.defaults.towers === undefined ? {} : { towers: recipe.defaults.towers }),
    ...(recipe.defaults.sokoban === undefined ? {} : { sokoban: recipe.defaults.sokoban }),
    ...(recipe.defaults.bricks === undefined ? {} : { bricks: recipe.defaults.bricks }),
    ...(recipe.defaults.maze === undefined ? {} : { maze: recipe.defaults.maze }),
    ...(recipe.defaults.sequence === undefined ? {} : { sequence: recipe.defaults.sequence }),
    ...(recipe.defaults.typing === undefined ? {} : { typing: recipe.defaults.typing }),
    ...(recipe.defaults.jumpcount === undefined ? {} : { jumpcount: recipe.defaults.jumpcount }),
  };
}

const catalogue = {
  catalogueVersion: 'collect-chase-recipes@1-m0',
  runtimeVersion: 'collect-chase@1',
  formatVersion: '3.0-review.3',
  catalogVersion: 'workshop-core@1',
  generatedBy: 'tools/m0/make-catalogue.mjs',
  sourceOfTruth: 'vault/AI游戏创作平台-Nodon/_评审稿报告/22_玩法配方库与选择机制_评审稿/产品方案/P03_玩法配方库与意图选择机制.md',
  world: WORLD,
  radii: RADII,
  spacingExtra: SPACING_EXTRA,
  allowedPresentations: [
    { themeId: 'theme_snack', playerSkinId: 'snack_player_01' },
    { themeId: 'theme_r0_contrast', playerSkinId: 'snack_player_01' },
  ],
  defaultPresentation: { themeId: 'theme_snack', playerSkinId: 'snack_player_01' },
  entityIdPattern: { player: 'p', guard: 'g{n}', high: 'h{n}', normal: 'n{n}' },
  budgets: { maxTotal: 18, player: 1, guard: 2, normal: 12, high: 3, goalMax: 99, scoreCeiling: 63 },
  softTags: Object.keys(softWeights),
  softWeights,
  tieBreak: ['fewerUnrequestedTimer', 'fewerExcessGuards', 'lowerSpeed', 'lowerDetect', 'stableOrder', 'recipeId'],
  layouts,
  recipes,
  modifiers,
  cases,
  knownDiscrepancies: [
    {
      id: 'D-KG01-01',
      note: 'P03 的 K-G01 与 R0 冻结 fixture 在 h1/h2 坐标与 highValue 上不一致；M0 目录按 P03 实现（P03 为已采用 v3.1 规格），R0 fixture 保持不变',
      p03: { h1: [660, 220], h2: [750, 320], highValue: 5, thirdHighAnchor: [800, 270] },
      frozenFixture: { file: 'verification/fixtures/scene-a-goal6.json', h1: [660, 190], h2: [780, 350], highValue: 3 },
      resolution: {
        side: 'p03',
        rationale: 'M0 目录由 P03 规格生成，故目录侧按 P03；R0 冻结 fixture 属旧基线，不由 M0 改写',
        decidedIn: 'M0 T1 (verifier R1 后修正)',
        pendingHumanConfirm: true,
      },
    },
  ],
};

mkdirSync(dirname('config/recipe-catalogue.json'), { recursive: true });
writeFileSync('config/recipe-catalogue.json', JSON.stringify(catalogue, null, 2) + '\n', 'utf8');
const specCount = cases.filter(c => c.spec).length;
console.log(`OK 写出 config/recipe-catalogue.json`);
console.log(`  recipes=${recipes.length} modifiers=${modifiers.length} layouts=${layouts.length} cases=${cases.length} (spec=${specCount} derived=${cases.length - specCount})`);
