/**
 * M0 单文件播放器 HTML：Document + runtime 编译产物 → 一个自包含、可双击打开的文件。
 *
 * 硬约束（T4 验收）：
 * - 零外链：不出现 http(s)://、无 <script src>、无 fetch/XHR、无 CDN 字体。
 * - 字节级可复现：不写时间戳、不随机；同一输入两次生成必须完全相同。
 * - 语义一致：浏览器里跑的是同一份 runtime，事件序列与 Node 侧一致（由 parity 测试证明）。
 */
import { canonicalJson, type Document } from '../domain/index.js';
import { loadThemePalettes, type ThemePalette } from './catalogue.js';
import { loadAssetRegistry, paletteFor, packById, type ArtPack } from './asset.js';
import { buildBrowserBundle } from './bundle.js';
import { buildDecal, type Decal } from './decal.js';
import { buildPenStrokes, penStrokeCount, type PenStyle, type PenStroke } from './strokestyle.js';

/** 内联进 HTML 的素材视图：只带默认包，减少体积。 */
export interface EmbeddedArt {
  readonly packId: string;
  readonly licence: string;
  readonly palette: Readonly<Record<string, string>>;
  readonly themeOverrides: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly entities: ArtPack['entities'];
  readonly entityScale: Readonly<Record<string, number>>;
  readonly accessories: ArtPack['accessories'];
  readonly variants: ArtPack['variants'];
  readonly partsHash: string;
  readonly defaultVariantId: string;
}
export function loadEmbeddedArt(packId?: string, registryPath?: string): EmbeddedArt {
  const registry = loadAssetRegistry(registryPath);
  const pack = packById(registry, packId ?? registry.defaultPackId);
  return {
    packId: pack.packId, licence: pack.licence, palette: pack.palette, partsHash: pack.partsHash,
    themeOverrides: pack.themeOverrides, entities: pack.entities, entityScale: pack.entityScale,
    accessories: pack.accessories, variants: pack.variants, defaultVariantId: pack.defaultVariantId,
  };
}
import { createRunAny, snapshotRun, type RunContext } from '../runtime/index.js';
import type { BrowserBundle } from './bundle.js';
import { bundleHash } from './bundle.js';

export interface PlayableRun {
  readonly context: RunContext;
  readonly initial: ReturnType<typeof snapshotRun>;
}
/** 用确定性身份构造 run（无时间戳、无随机），供 HTML 内联。 */
export function preparePlayableRun(document: Document, bundle: BrowserBundle, runId = 'm0-static'): PlayableRun {
  const hash = bundleHash(bundle);
  const context: RunContext = {
    runId,
    generation: 1,
    buildHash: hash,
    runtimeArtifactHash: hash,
    environmentId: 'm0-static',
    evidenceSource: 'machine_test',
    inputSource: 'catalog_machine',
    executionClass: 'automation_test',
  };
  return { context, initial: snapshotRun(createRunAny(document, context).state) };
}

const PLAYER_SCRIPT = (
  document: Document, initial: unknown, canonical: { doc: string; initial: string },
  palettes: readonly ThemePalette[],
  art: EmbeddedArt,
  decal: Decal | null,
  penStrokes: readonly PenStroke[] | null,
): string => `
const canvasElement = document.getElementById('play-canvas');
const hud = document.getElementById('hud');
const status = document.getElementById('status');
const startButton = document.getElementById('start');
const resetButton = document.getElementById('reset');
const soundButton = document.getElementById('sound');
const resultPanel = document.getElementById('result');
const resultBadge = document.getElementById('result-badge');
const resultTitle = document.getElementById('result-title');
const resultLine = document.getElementById('result-line');
const againButton = document.getElementById('again');
const dismissButton = document.getElementById('dismiss');
const shareButton = document.getElementById('share-code');
const codeBox = document.getElementById('code-box');
const peerInput = document.getElementById('peer-code');
const peerButton = document.getElementById('peer-go');
const peerResult = document.getElementById('peer-result');
const bestLine = document.getElementById('best-line');
const resumeButton = document.getElementById('resume');
const DOC = ${JSON.stringify(document)};
const DOC_CANONICAL = ${JSON.stringify(canonical.doc)};
const INITIAL = ${JSON.stringify(initial)};
const INITIAL_CANONICAL = ${JSON.stringify(canonical.initial)};
// 内嵌文档与初始快照必须与平台构建时一致；这不是防篡改签名，只防误改/随手改
const DOC_INTACT = canonicalJson(DOC) === DOC_CANONICAL && canonicalJson(INITIAL) === INITIAL_CANONICAL;
// ---- 存档（localStorage，离线可用）----
// 隐私模式 / 文件协议 / 存储配额都可能让 localStorage 直接抛错，所以一律 try 包住：
// 存档失败绝不能影响能不能玩。
const GAME_ID = (function () {
  try { return gameIdOf(DOC.project.semanticHash); } catch (error) { return null; }
})();
const SAVE_KEY = GAME_ID === null ? null : 'nodon.record.v1:' + GAME_ID;
const RESUME_KEY = GAME_ID === null ? null : 'nodon.resume.v1:' + GAME_ID;
function readStore(key) {
  if (key === null) return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null || raw === undefined) return null;
    return JSON.parse(raw);
  } catch (error) { return null; }
}
function writeStore(key, value) {
  if (key === null) return false;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) { return false; }
}
function clearStore(key) {
  if (key === null) return;
  try { window.localStorage.removeItem(key); } catch (error) { /* 忽略 */ }
}
// 最好成绩：通关优先、步数少优先、用时短优先——和挑战码里的比较规则是同一份实现
function loadRecord() {
  const raw = readStore(SAVE_KEY);
  if (raw === null || typeof raw !== 'object') return { best: null, plays: 0 };
  const best = raw.best;
  const valid = best !== null && typeof best === 'object'
    && typeof best.moves === 'number' && typeof best.ticks === 'number' && typeof best.cleared === 'boolean';
  return { best: valid ? { moves: best.moves, ticks: best.ticks, cleared: best.cleared } : null, plays: typeof raw.plays === 'number' ? raw.plays : 0 };
}
let record = loadRecord();
function currentScore() {
  const terminal = state.terminal;
  return { moves: state.moves, ticks: state.tick, cleared: terminal !== null && (terminal.goalReached || terminal.reason === 'cleared' || terminal.reason === 'win' || terminal.reason === 'survived') };
}
function saveRun(score) {
  const previous = loadRecord();
  const better = previous.best === null || compareScores(score, previous.best) === 'a';
  record = { best: better ? score : previous.best, plays: previous.plays + 1 };
  writeStore(SAVE_KEY, { v: 1, best: record.best, plays: record.plays });
}
/** 网格玩法（推箱子/迷宫）可以从中途继续；连续玩法不存中间状态（存了也没意义） */
function saveResume() {
  if (!SOKOBAN && !MAZE) return;
  if (state.terminal !== null) { clearStore(RESUME_KEY); return; }
  const player = DOC.project.scene.entities.find(function (entity) { return entity.kind === 'player'; });
  const point = player ? state.positions.get(player.id) : null;
  if (!point) return;
  const cell = { col: Math.floor(point.x / 60), row: Math.floor(point.y / 60) };
  writeStore(RESUME_KEY, {
    v: 1,
    cell: cell,
    boxes: state.boxes.map(function (box) { return { id: box.id, col: box.col, row: box.row }; }),
    moves: state.moves,
    pushed: state.pushes,
    collected: Array.from(state.collectedIds),
  });
}
function loadResume() {
  const raw = readStore(RESUME_KEY);
  if (raw === null || typeof raw !== 'object' || raw.cell === null || typeof raw.cell !== 'object') return null;
  if (typeof raw.cell.col !== 'number' || typeof raw.cell.row !== 'number') return null;
  return raw;
}
function applyResume(raw) {
  if (raw === null) return false;
  const player = DOC.project.scene.entities.find(function (entity) { return entity.kind === 'player'; });
  if (!player) return false;
  const positions = new Map(state.positions);
  positions.set(player.id, { x: raw.cell.col * 60 + 30, y: raw.cell.row * 60 + 30 });
  const boxes = Array.isArray(raw.boxes) && raw.boxes.length > 0
    ? raw.boxes.map(function (box) { return { id: box.id, col: box.col, row: box.row }; })
    : state.boxes;
  const collected = new Set(Array.isArray(raw.collected) ? raw.collected : []);
  state = Object.assign({}, state, {
    positions: positions, boxes: boxes,
    moves: typeof raw.moves === 'number' ? raw.moves : 0,
    pushes: typeof raw.pushed === 'number' ? raw.pushed : 0,
    collectedIds: collected, score: collected.size,
    lastStepTick: state.tick === 0 ? -(DOC.project.rules[MAZE ? 'maze' : 'sokoban'].moveTicks) : state.lastStepTick,
  });
  return true;
}
function challengeCode() {
  if (GAME_ID === null) return null;
  return encodeSaveCode({ v: 1, kind: 'challenge', game: GAME_ID, score: currentScore() });
}
function refreshBestLine() {
  if (bestLine === null) return;
  bestLine.textContent = record.best === null
    ? '还没有成绩，玩一局试试'
    : '最好成绩：' + describeScore(record.best) + ' · 已玩 ' + record.plays + ' 次';
}
const PALETTES = ${JSON.stringify(palettes)};
const ACTIVE = PALETTES.find(item => item.themeId === DOC.project.presentation.themeId) || PALETTES[0];
const COLORS = ACTIVE.colors;
// 美术风格：默认方块像素；其余四种都是"用笔画出来"的风格，全部程序生成、无位图
const ART_STYLE = (DOC.project.presentation && DOC.project.presentation.artStyle) || 'blocky-pixel';
const PEN = {
  ink: '#1F2937',      // 钢笔
  pencil: '#4B5563',   // 速写
  marker: '#111827',   // 涂鸦
  line: '#111827',     // 简笔
  paper: '#FDFDF8',
};
const KIND_DRAW_ORDER = ['normal', 'high', 'guard', 'player'];
const STEP = 1 / 60;
const TAU = Math.PI * 2;
// 玩法族：按文档选择 tick 实现（新增玩法只在这里加分支）
const SURVIVE = DOC.runtimeVersion === 'survive@1' || DOC.runtimeVersion === 'survive-shooter@1';
const SURVIVE_SECONDS = SURVIVE ? DOC.project.rules.survive.seconds : 0;
const SHOOTER = DOC.runtimeVersion === 'survive-shooter@1';
const PARKOUR = DOC.runtimeVersion === 'parkour@1';
const DEFENSE = DOC.runtimeVersion === 'defense@1';
const SOKOBAN = DOC.runtimeVersion === 'sokoban@1';
const BREAKOUT = DOC.runtimeVersion === 'breakout@1';
const SEQUENCE = DOC.runtimeVersion === 'sequence@1';
const JUMPCOUNT = DOC.runtimeVersion === 'jumpcount@1';
const JUMP_LINE = JUMPCOUNT ? DOC.project.scene : null;
const TYPING = DOC.runtimeVersion === 'typing@1';
const SEQ_ITEMS = SEQUENCE ? (DOC.project.scene.items || []) : [];
const TYPED_ITEMS = TYPING ? (DOC.project.scene.items || []) : [];
const MAZE = DOC.runtimeVersion === 'maze@1';
const BRICKS = BREAKOUT ? (DOC.project.scene.bricks || []) : [];
const PADDLE_WIDTH = BREAKOUT ? DOC.project.rules.breakout.paddleWidth : 0;
const BALL_RADIUS = BREAKOUT ? DOC.project.rules.breakout.ballRadius : 0;
const TOWERS = DEFENSE ? (DOC.project.scene.towers || []) : [];
const PLATFORMS = PARKOUR ? (DOC.project.scene.platforms || []) : [];
// 推箱子：网格关卡（墙/箱子/目标点）全部来自作品文档，运行时只改箱子与玩家位置
const LEVEL = (SOKOBAN || MAZE || SEQUENCE) ? DOC.project.scene : null;
const GRID = LEVEL ? LEVEL.grid : null;
const WALLS = LEVEL ? LEVEL.walls : [];
const GOALS = LEVEL && LEVEL.goals ? LEVEL.goals : [];
const EXIT_CELL = MAZE ? DOC.project.scene.exitCell : null;
const MAZE_KEYS = MAZE ? (DOC.project.scene.keys || []) : [];
const stepTick = ${STEP_FUNCTION[document.runtimeVersion]};
// 打字族的输入是字符不是方向：键盘事件直接送给 runtime
const TYPING_INPUT = ${document.runtimeVersion === 'typing@1' ? 'true' : 'false'};
// 缩放按玩法定：跑酷看远处（2×）；守卫战看整个战场（1×），否则相机跟随会让英雄
// 永远停在屏幕中央，玩家会以为「按了没反应」。其它玩法折中。
const ZOOM = (SOKOBAN || MAZE || BREAKOUT || SEQUENCE || TYPING || JUMPCOUNT) ? 1 : PARKOUR ? 2 : DEFENSE ? 1 : 1.5;
// 相机死区：角色在死区内时相机不动，这样小幅移动也能被看见
const CAMERA_DEADZONE = PARKOUR || SOKOBAN || MAZE || BREAKOUT || SEQUENCE || TYPING || JUMPCOUNT ? 0 : 90;
const WORLD_W = DOC.project.scene.width;
const WORLD_H = DOC.project.scene.height;

function rehydrate(snapshot) {
  const positions = new Map();
  for (const key of Object.keys(snapshot.positions)) positions.set(key, { x: snapshot.positions[key].x, y: snapshot.positions[key].y });
  return {
    document: DOC, context: snapshot.context, options: snapshot.options, tick: snapshot.tick, status: snapshot.status,
    positions, collectedIds: new Set(snapshot.collectedIds), chasingGuardIds: new Set(snapshot.chasingGuardIds),
    score: snapshot.score, terminal: snapshot.terminal, projectiles: snapshot.projectiles || [],
    velocityY: snapshot.velocityY || 0, onGround: snapshot.onGround === true,
    hp: typeof snapshot.hp === 'number' ? snapshot.hp : 0,
    wave: typeof snapshot.wave === 'number' ? snapshot.wave : 0,
    enemies: Array.isArray(snapshot.enemies) ? snapshot.enemies.map(function (enemy) { return { id: enemy.id, x: enemy.x, y: enemy.y, hp: enemy.hp }; }) : [],
    towerCooldowns: snapshot.towerCooldowns || {},
    killedEnemies: typeof snapshot.killedEnemies === 'number' ? snapshot.killedEnemies : 0,
    spawnedEnemies: typeof snapshot.spawnedEnemies === 'number' ? snapshot.spawnedEnemies : 0,
    shotsFired: typeof snapshot.shotsFired === 'number' ? snapshot.shotsFired : 0,
    boxes: Array.isArray(snapshot.boxes) ? snapshot.boxes.map(function (box) { return { id: box.id, col: box.col, row: box.row }; }) : [],
    moves: typeof snapshot.moves === 'number' ? snapshot.moves : 0,
    pushes: typeof snapshot.pushes === 'number' ? snapshot.pushes : 0,
    lastStepTick: typeof snapshot.lastStepTick === 'number' ? snapshot.lastStepTick : 0,
    typed: typeof snapshot.typed === 'string' ? snapshot.typed : '',
    lastEventSequence: snapshot.lastEventSequence,
    lastDiagnosticSequence: snapshot.lastDiagnosticSequence, budgetExhausted: snapshot.budgetExhausted,
  };
}

let state = rehydrate(INITIAL);
let events = [];
let held = { x: 0, y: 0 };
// 输入缓冲：推箱子的移动是节流的，如果只在"按键恰好落在节拍上"才走，
// 轻点一下就会被吞掉（感觉像掉帧）。按下的方向在这里存一小会儿，等节拍到了再消费。
let bufferedDirection = null;
let bufferedTicks = 0; // 缓冲区存活 tick 数：太久以前的轻点不该突然生效
let facing = { x: 1, y: 0 };
let paused = true;
const keys = new Set();

function refreshHeld() {
  let x = 0, y = 0;
  if (keys.has('arrowleft') || keys.has('a')) x -= 1;
  if (keys.has('arrowright') || keys.has('d')) x += 1;
  if (keys.has('arrowup') || keys.has('w')) y -= 1;
  if (keys.has('arrowdown') || keys.has('s')) y += 1;
  held = { x: Math.sign(x), y: Math.sign(y) };
  if (held.x !== 0 || held.y !== 0) facing = { x: held.x, y: held.y };
}
// 终局原因 → 中文（hit 曾经 fallthrough 成"超时"，这是本次修的 bug）
function reasonText(reason) {
  if (reason === 'cleared') return BREAKOUT ? '砖全打完了' : TYPING ? '打完了' : SEQUENCE ? '顺序全对' : JUMPCOUNT ? '停在正确的位置' : '箱子全到位';
  if (reason === 'goal' && MAZE) return '走出迷宫';
  if (reason === 'defeated' && BREAKOUT) return '球掉光了';
  if (reason === 'defeated' && SEQUENCE) return '踩错了顺序';
  if (reason === 'defeated' && JUMPCOUNT) return '位置不对';
  if (reason === 'defeated') return '步数用完';
  if (reason === 'survived') return '活下来了';
  if (reason === 'win') return '达成目标';
  if (reason === 'hit') return '被打中';
  if (reason === 'caught') return '被抓住';
  return '超时';
}
let hitFlash = 0;
const trail = []
let shotsFired = 0;
let shotsHit = 0;
let hitPoint = null;
let lastWhisperTick = -100;
function pushTrail() {
  const player = DOC.project.scene.entities.find(function (entity) { return entity.kind === 'player'; });
  if (!player) return;
  const point = state.positions.get(player.id);
  if (!point) return;
  trail.push({ x: point.x, y: point.y });
  if (trail.length > 8) trail.shift();
}
function tickOnce(direction) {
  if (state.status !== 'running') return null;
  // 按住方向键用实时输入；只点了一下就用缓冲区里那一下
  const result = stepTick(state, direction);
  state = result.state;
  if (result.events.length > 0) {
    events = events.concat(result.events);
    for (const event of result.events) {
      playEventSound(event);
      // 中弹：记录命中点并闪一下（纯视觉，不影响模拟）
      if (event.kind === 'projectile_fired') shotsFired += 1;
      if (event.kind === 'projectile_hit') {
        shotsHit += 1;
        hitFlash = 14;
        hitPoint = { x: event.actualValues.bulletX, y: event.actualValues.bulletY };
      }
      if (event.kind === 'round_ended' && event.actualValues.reason === 'caught') {
        const player = DOC.project.scene.entities.find(function (entity) { return entity.kind === 'player'; });
        const point = player ? state.positions.get(player.id) : null;
        if (point) { hitFlash = 14; hitPoint = { x: point.x, y: point.y }; }
      }
    }
  }
  pushTrail();
  syncResult();
  return result;
}
// ---- 音效：全部用振荡器合成，不加载任何音频文件 ----
let audioContext = null;
let soundOn = true;
function ensureAudio() {
  if (audioContext !== null) return audioContext;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  try { audioContext = new Ctor(); } catch (error) { audioContext = null; }
  return audioContext;
}
function blip(fromHz, toHz, seconds, type, volume) {
  if (!soundOn) return;
  const audio = ensureAudio();
  if (!audio) return;
  const now = audio.currentTime;
  const osc = audio.createOscillator();
  const gain = audio.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(fromHz, now);
  osc.frequency.linearRampToValueAtTime(toHz, now + seconds);
  gain.gain.setValueAtTime(volume, now);
  gain.gain.linearRampToValueAtTime(0.0001, now + seconds);
  osc.connect(gain);
  gain.connect(audio.destination);
  osc.start(now);
  osc.stop(now + seconds + 0.02);
}
function playEventSound(event) {
  if (event.kind === 'reward_collected') { blip(660, 990, 0.09, 'sine', 0.16); return; }
  if (event.kind === 'projectile_fired') { blip(880, 620, 0.05, 'square', 0.08); return; }
  if (event.kind === 'projectile_hit') { blip(320, 90, 0.32, 'sawtooth', 0.18); return; }
  if (event.kind !== 'round_ended') return;
  const reason = event.actualValues ? event.actualValues.reason : null;
  if (reason === 'win' || reason === 'survived') { blip(523, 784, 0.18, 'triangle', 0.18); }
  else if (reason === 'caught') { blip(300, 110, 0.3, 'sawtooth', 0.16); }
  else { blip(240, 200, 0.2, 'square', 0.12); }
}

const ART = ${JSON.stringify(art)};
// 方块贴花：孩子笔画的 12×12 整数网格（没有孩子画过时为 null）
const DECAL = ${JSON.stringify(decal)};
// 孩子的笔迹：按当前画风烘好的笔触段（没有孩子画过 / 方块像素风格时为 null）
const PEN_STROKES = ${JSON.stringify(penStrokes)};
const ART_COLORS = ${'{'}...(ART.palette || ${'{}'})${'}'};
const ART_SCALE = ART.entityScale || {};

function artColors(themeId, variant) {
  const themeOverride = (ART.themeOverrides || {})[themeId] || {};
  const variantOverride = variant ? (variant.paletteOverrides || {}) : {};
  return Object.assign({}, ART_COLORS, themeOverride, variantOverride);
}
function variantById(variantId) {
  const list = ART.variants || [];
  for (const variant of list) if (variant.variantId === variantId) return variant;
  return null;
}
const DEFAULT_VARIANT = variantById(ART.defaultVariantId);
let COLORS_ART = artColors(DOC.project.presentation.themeId);

// ---- 方块像素渲染（与产品外壳同一套语言）----
// 规则：每个实体是一个"方块"，只用 fillRect 画；表面噪点由 (x,y,salt) 整数哈希决定，
// 不用任何伪随机发生器，所以同一份存档在任何机器上画出来像素级一致。
function pixelHash(x, y, salt) {
  let h = (x | 0) * 374761393 + (y | 0) * 668265263 + (salt | 0) * 2147483647;
  h = (h ^ (h >>> 13)) * 1274126177;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}
function pixelShade(hex, factor) {
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * factor)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * factor)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) * factor)));
  return 'rgb(' + r + ',' + g + ',' + b + ')';
}
const BLOCKY_PALETTE = {
  player: () => (DEFAULT_VARIANT && DEFAULT_VARIANT.paletteOverrides && DEFAULT_VARIANT.paletteOverrides.body) || COLORS_ART.body || '#C08A5A',
  guard: () => COLORS_ART.guard || '#D94848',
  normal: () => COLORS_ART.fruit || '#ECA424',
  high: () => COLORS_ART.high || '#8B5CF6',
  tower: () => COLORS_ART.straw || '#E8B44A',
  enemy: () => COLORS_ART.enemy || '#F87171',
};
/** 一个方块精灵：底色 + 2px 像素噪点 + 顶部高光带 + 投影。 */
function drawBlockyBody(ctx, x, y, size, color, salt) {
  const half = size / 2;
  const left = Math.round(x - half);
  const top = Math.round(y - half);
  const cell = Math.max(2, Math.round(size / 6));
  ctx.fillStyle = color;
  ctx.fillRect(left, top, size, size);
  for (let gy = 0; gy < size; gy += cell) {
    for (let gx = 0; gx < size; gx += cell) {
      const n = pixelHash(left + gx, top + gy, salt);
      if (n < 0.45) continue;
      ctx.fillStyle = pixelShade(color, 0.84 + n * 0.28);
      ctx.fillRect(left + gx, top + gy, cell, cell);
    }
  }
  // 顶部高光（像方块顶面被光照到）
  ctx.fillStyle = pixelShade(color, 1.22);
  ctx.fillRect(left, top, size, Math.max(2, Math.round(size / 6)));
  // 像素描边：不用 stroke，保持硬边
  ctx.fillStyle = 'rgba(20,14,10,0.35)';
  ctx.fillRect(left, top + size - 2, size, 2);
  ctx.fillRect(left + size - 2, top, 2, size);
}
/** 方块实体：身体 + 类型特征（眼睛/炮口/闪光/血条）。 */
function drawBlocky(ctx, kind, x, y, radius, entityId, flipped) {
  const pick = BLOCKY_PALETTE[kind];
  if (!pick) return false;
  const color = pick();
  const size = Math.round(radius * 2.1);
  const salt = (entityId || kind).length * 7 + kind.length * 13;
  // 落地投影
  ctx.globalAlpha = 0.18;
  ctx.fillStyle = '#1B1209';
  ctx.fillRect(Math.round(x - size / 2), Math.round(y + size / 2 - 1), size, Math.max(2, Math.round(size / 5)));
  ctx.globalAlpha = 1;
  drawBlockyBody(ctx, x, y, size, color, salt);
  const px = Math.max(2, Math.round(size / 8));
  const eyeY = Math.round(y - size * 0.12);
  const eyeLeft = Math.round(x - size * 0.22) + (flipped ? px : 0);
  const eyeRight = Math.round(x + size * 0.22) + (flipped ? px : 0);
  if (kind === 'player') {
    ctx.fillStyle = '#20180F';
    ctx.fillRect(eyeLeft, eyeY, px, px * 2);
    ctx.fillRect(eyeRight, eyeY, px, px * 2);
    ctx.fillStyle = pixelShade(color, 0.6);
    ctx.fillRect(Math.round(x - px), Math.round(y + size * 0.16), px * 2, px);
  } else if (kind === 'guard') {
    ctx.fillStyle = '#20180F';
    ctx.fillRect(eyeLeft, eyeY, px, px * 2);
    ctx.fillRect(eyeRight, eyeY, px, px * 2);
    // 生气的眉毛
    ctx.fillStyle = '#20180F';
    ctx.fillRect(eyeLeft - px, eyeY - px * 1.5, px * 2, px);
    ctx.fillRect(eyeRight, eyeY - px * 1.5, px * 2, px);
  } else if (kind === 'tower') {
    // 炮口
    ctx.fillStyle = '#3B2A1A';
    ctx.fillRect(Math.round(x - px * 1.5), Math.round(y - size * 0.62), px * 3, px * 3);
  } else if (kind === 'enemy') {
    ctx.fillStyle = '#20180F';
    ctx.fillRect(eyeLeft, eyeY, px, px * 2);
    ctx.fillRect(eyeRight, eyeY, px, px * 2);
  } else {
    // 奖励：闪光像素
    ctx.fillStyle = '#FFF6D8';
    ctx.fillRect(Math.round(x - px), Math.round(y - px * 2), px * 2, px * 2);
  }
  return true;
}

/**
 * 风格化的落笔方式：只决定"填充用不用、描边多粗、颜色深浅"，几何形状与零件数据完全共用。
 *
 * 这样加风格不需要重画素材——同一份零件在不同风格下就是同一只卡皮巴拉的不同画法。
 */
function stylePaint(part, baseColor) {
  if (ART_STYLE === 'line') {
    // 简笔画：不填色，只描轮廓
    return { fill: 'rgba(0,0,0,0)', stroke: PEN.line, width: Math.max(2, (part.width || 2) * 1.1) };
  }
  if (ART_STYLE === 'ink') {
    // 钢笔画：深色墨水 + 细描边（排线由下面的 hatchPart 负责）
    return { fill: mixInk(baseColor), stroke: PEN.ink, width: 1.2 };
  }
  if (ART_STYLE === 'sketch') {
    // 速写：淡彩打底 + 铅笔描边
    return { fill: withAlpha(baseColor, 0.32), stroke: PEN.pencil, width: 1.4 };
  }
  if (ART_STYLE === 'doodle') {
    // 涂鸦：厚描边 + 满色填充（马克笔感）
    return { fill: baseColor, stroke: PEN.marker, width: Math.max(3, (part.width || 2) * 1.6) };
  }
  return { fill: baseColor, stroke: baseColor, width: part.width || 2 };
}
function withAlpha(hex, alpha) {
  const value = String(hex).replace('#', '');
  if (value.length !== 6) return hex;
  const red = parseInt(value.slice(0, 2), 16), green = parseInt(value.slice(2, 4), 16), blue = parseInt(value.slice(4, 6), 16);
  return 'rgba(' + red + ',' + green + ',' + blue + ',' + alpha + ')';
}
/** 钢笔画：把颜色压成墨水浓度（保留明暗关系，但整体变深） */
function mixInk(hex) {
  const value = String(hex).replace('#', '');
  if (value.length !== 6) return '#374151';
  const red = Math.round(parseInt(value.slice(0, 2), 16) * 0.42);
  const green = Math.round(parseInt(value.slice(2, 4), 16) * 0.42);
  const blue = Math.round(parseInt(value.slice(4, 6), 16) * 0.42);
  return 'rgb(' + red + ',' + green + ',' + blue + ')';
}

/**
 * 表面（墙/箱子/砖/平台）的风格化绘制：四种风格共用同一个矩形，只换"笔触"。
 * 排线与抖动的随机数全部来自 pixelHash，所以任何机器画出来一样。
 */
function drawSurface(ctx, x, y, w, h, baseColor, salt) {
  if (ART_STYLE === 'blocky-pixel' || ART_STYLE === undefined) {
    // 方块像素：沿用像素质感格（调用方通常已经画好，这里只兜底铺底色）
    ctx.fillStyle = baseColor;
    ctx.fillRect(x, y, w, h);
    return;
  }
  if (ART_STYLE === 'line') {
    ctx.fillStyle = PEN.paper;
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = PEN.line;
    ctx.lineWidth = 2;
    ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);
    return;
  }
  if (ART_STYLE === 'ink') {
    ctx.fillStyle = mixInk(baseColor);
    ctx.fillRect(x, y, w, h);
    // 排线：45°、间距 6px，长度按格子切分
    ctx.strokeStyle = 'rgba(17,24,39,0.55)';
    ctx.lineWidth = 1;
    for (let offset = -h; offset < w; offset += 6) {
      ctx.beginPath();
      ctx.moveTo(x + offset, y + h);
      ctx.lineTo(x + offset + h, y);
      ctx.stroke();
    }
    ctx.strokeStyle = PEN.ink;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    return;
  }
  if (ART_STYLE === 'sketch') {
    ctx.fillStyle = withAlpha(baseColor, 0.3);
    ctx.fillRect(x, y, w, h);
    // 速写：同一条边画两遍，第二遍抖一点（手绘感）
    ctx.strokeStyle = PEN.pencil;
    for (const pass of [0, 1]) {
      const jitter = pass === 0 ? 0 : (pixelHash(x, y, salt) - 0.5) * 2.4;
      ctx.lineWidth = pass === 0 ? 1.6 : 1;
      ctx.globalAlpha = pass === 0 ? 0.9 : 0.5;
      ctx.strokeRect(x + 1 + jitter, y + 1 + jitter, w - 2, h - 2);
    }
    ctx.globalAlpha = 1;
    return;
  }
  // 涂鸦：满色 + 粗黑边 + 几笔涂痕
  ctx.fillStyle = baseColor;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = PEN.marker;
  ctx.lineWidth = 4;
  ctx.strokeRect(x + 2, y + 2, w - 4, h - 4);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 3;
  for (let index = 0; index < 3; index += 1) {
    const offset = pixelHash(x + index, y, salt) * (h - 8);
    ctx.beginPath();
    ctx.moveTo(x + 4, y + 4 + offset);
    ctx.lineTo(x + w - 4, y + 4 + offset);
    ctx.stroke();
  }
}

/**
 * 把孩子的笔迹按当前画风画在角色身上。
 *
 * 这是"孩子的涂鸦成为画风"的落点：不是把他们的画压成 12×12 贴花，
 * 而是把**原始的笔画**按风格重新落笔（涂鸦粗、钢笔细、速写描两遍）。
 * 笔触段是构建期算好的定点数，播放器只负责 moveTo/lineTo，所以仍然可复现。
 */
function drawPenOverlay(ctx, x, y, radius, alpha) {
  if (PEN_STROKES === null || PEN_STROKES === undefined || PEN_STROKES.length === 0) return false;
  const scale = ART_SCALE.player || 1.5;
  const size = radius * 2 * scale;
  const unit = size / 100;
  ctx.save();
  ctx.translate(x - size / 2, y - size / 2);
  ctx.scale(unit, unit);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha = alpha;
  for (const stroke of PEN_STROKES) {
    ctx.strokeStyle = ART_COLORS[stroke.fill] || COLORS_ART[stroke.fill] || PEN.ink;
    for (const segment of stroke.segments) {
      ctx.lineWidth = (segment.w1 + segment.w2) / 2;
      ctx.beginPath();
      ctx.moveTo(segment.x1, segment.y1);
      ctx.lineTo(segment.x2, segment.y2);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.restore();
  return true;
}

function drawArt(ctx, kind, x, y, radius, entityId, flipped, variantId, extraParts) {
  const art = ART.entities[kind];
  if (!art) return false;
  const variant = kind === 'player' ? (variantId ? variantById(variantId) : DEFAULT_VARIANT) : null;
  const scale = ART_SCALE[kind] || 1.5;
  const size = radius * 2 * scale;
  const unit = size / (art.box ? art.box[0] : 100);
  const colors = variant ? artColors(DOC.project.presentation.themeId, variant) : COLORS_ART;
  ctx.save();
  ctx.translate(x, y);
  if (flipped) ctx.scale(-1, 1);
  ctx.translate(-size / 2, -size / 2);
  ctx.scale(unit, unit);
  let parts = variant && (ART.accessories || {})
    ? art.parts.concat(variant.accessories.map(id => (ART.accessories[id] || { parts: [] }).parts).flat())
    : art.parts;
  if (Array.isArray(extraParts) && extraParts.length > 0) parts = parts.concat(extraParts);
  for (const part of parts) {
    const baseColor = colors[part.fill] || '#888888';
    // 每种风格只在"怎么落笔"上不同：填/描/排线/二次描，几何形状完全共用
    const paint = stylePaint(part, baseColor);
    const color = paint.fill;
    ctx.fillStyle = color;
    ctx.strokeStyle = paint.stroke;
    ctx.lineWidth = paint.width;
    if (ART_STYLE !== 'blocky-pixel' && ART_STYLE !== 'doodle' && ART_STYLE !== 'ink' && part.op === 'circle') {
      ctx.beginPath(); ctx.arc(part.cx, part.cy, part.r, 0, TAU); ctx.stroke();
      continue;
    }
    if (part.op === 'circle') {
      ctx.beginPath(); ctx.arc(part.cx, part.cy, part.r, 0, TAU); ctx.fill();
    } else if (part.op === 'ellipse') {
      ctx.beginPath(); ctx.ellipse(part.cx, part.cy, part.rx, part.ry, 0, 0, TAU); ctx.fill();
    } else if (part.op === 'rect') {
      ctx.fillRect(part.x, part.y, part.w, part.h);
    } else if (part.op === 'polygon') {
      ctx.beginPath();
      const points = part.points || [];
      for (let index = 0; index < points.length; index += 1) {
        if (index === 0) ctx.moveTo(points[index][0], points[index][1]);
        else ctx.lineTo(points[index][0], points[index][1]);
      }
      ctx.closePath(); ctx.fill();
    } else if (part.op === 'path') {
      const points = part.points || [];
      if (points.length >= 2) {
        ctx.lineWidth = part.width || 2;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(points[0][0], points[0][1]);
        for (let index = 1; index < points.length; index += 1) ctx.lineTo(points[index][0], points[index][1]);
        if (part.closed) { ctx.closePath(); ctx.fill(); }
        else ctx.stroke();
      }
    } else if (part.op === 'line') {
      ctx.lineWidth = part.width || 1;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(part.x1, part.y1); ctx.lineTo(part.x2, part.y2); ctx.stroke();
    }
  }
  ctx.restore();
  return true;
}

/**
 * 方块贴花：把孩子的笔画按 12×12 网格画到一块表面上。
 *
 * 固定 alpha、固定格子尺寸、无随机——所以同一份存档在任何机器上画出来一模一样。
 * 颜色按主题解析：孩子在浅色主题下画的东西，在深色主题里也不会糊成一片。
 */
let decalTile = null;
let decalTileTried = false;
/**
 * 贴花小图：把 12×12 网格先烘到一张离屏画布上，之后每个方块只 blit 一次。
 *
 * 为什么必须这样做：打砖块一屏有 76 块砖，逐格 fillRect 就是 5000+ 次调用/帧，
 * 直接把这个玩法拖回"卡"的状态（推箱子当年就是这么修的）。
 * 烘一次之后每块砖只多 1 次 drawImage。
 */
function decalTileFor() {
  if (decalTileTried) return decalTile;
  decalTileTried = true;
  if (DECAL === null || DECAL === undefined) return null;
  try {
    if (typeof document.createElement !== 'function') return null;
    const size = DECAL.size;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    if (!canvas || typeof canvas.getContext !== 'function') return null;
    const context = canvas.getContext('2d');
    if (context === null || context === undefined) return null;
    for (const cell of DECAL.cells) {
      context.fillStyle = ART_COLORS[cell.fill] || COLORS_ART[cell.fill] || '#3B2A1A';
      context.fillRect(cell.i % size, Math.floor(cell.i / size), 1, 1);
    }
    decalTile = canvas;
    return canvas;
  } catch (error) {
    return null;
  }
}
function drawDecal(ctx, x, y, w, h, alpha) {
  if (DECAL === null || DECAL === undefined) return false;
  const previousAlpha = ctx.globalAlpha;
  ctx.globalAlpha = alpha === undefined ? 0.62 : alpha;
  const tile = decalTileFor();
  if (tile !== null) {
    const smoothing = ctx.imageSmoothingEnabled;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tile, Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    ctx.imageSmoothingEnabled = smoothing;
    ctx.globalAlpha = previousAlpha;
    return true;
  }
  // 没有离屏画布（测试桩 / 极端浏览器）时逐格画：结果一致，只是慢一点
  const size = DECAL.size;
  const cellW = w / size;
  const cellH = h / size;
  for (const cell of DECAL.cells) {
    const col = cell.i % size;
    const row = Math.floor(cell.i / size);
    ctx.fillStyle = ART_COLORS[cell.fill] || COLORS_ART[cell.fill] || '#3B2A1A';
    ctx.fillRect(x + col * cellW, y + row * cellH, Math.ceil(cellW), Math.ceil(cellH));
  }
  ctx.globalAlpha = previousAlpha;
  return true;
}

let cameraX = null;
let cameraY = null;
function camera() {
  const player = DOC.project.scene.entities.find(function (entity) { return entity.kind === 'player'; });
  const point = player ? state.positions.get(player.id) : null;
  const targetX = point ? point.x : WORLD_W / 2;
  const targetY = point ? point.y : WORLD_H / 2;
  if (cameraX === null || cameraY === null) { cameraX = targetX; cameraY = targetY; }
  // 死区：只有超出死区才推相机，避免角色永远钉在正中
  if (Math.abs(targetX - cameraX) > CAMERA_DEADZONE) cameraX += (targetX - cameraX) - Math.sign(targetX - cameraX) * CAMERA_DEADZONE;
  if (Math.abs(targetY - cameraY) > CAMERA_DEADZONE) cameraY += (targetY - cameraY) - Math.sign(targetY - cameraY) * CAMERA_DEADZONE;
  const focusX = cameraX;
  const focusY = cameraY;
  const viewW = WORLD_W / ZOOM;
  const viewH = WORLD_H / ZOOM;
  const left = Math.min(Math.max(focusX - viewW / 2, 0), WORLD_W - viewW);
  const top = Math.min(Math.max(focusY - viewH / 2, 0), WORLD_H - viewH);
  return { left: left, top: top, viewW: viewW, viewH: viewH };
}
function heldHint() {
  if (keys.size === 0) return '';
  const list = [];
  for (const key of keys) list.push(key === 'arrowleft' ? '←' : key === 'arrowright' ? '→' : key === 'arrowup' ? '↑' : key === 'arrowdown' ? '↓' : key.toUpperCase());
  return ' · 按住 ' + list.join('+');
}
function setHud(text) { hud.textContent = text + heldHint(); }
/** 迷宫静态层：地板 + 墙 + 出口门 + 钥匙（钥匙收走后由动态层遮住）。 */
function drawMazeStatic(ctx) {
  const cell = GRID.cell;
  const floorA = COLORS_ART.floor || '#EFE3C8';
  const floorB = COLORS_ART.floorAlt || '#E3D5B4';
  const wallTop = COLORS_ART.bodyDark || '#8A5A36';
  const wallFace = COLORS_ART.edge || '#5B3A20';
  for (let row = 0; row < GRID.rows; row += 1) {
    for (let col = 0; col < GRID.cols; col += 1) {
      ctx.fillStyle = (col + row) % 2 === 0 ? floorA : floorB;
      ctx.fillRect(col * cell, row * cell, cell, cell);
    }
  }
  // 出口：门框 + 绿色地面 + 箭头
  const ex = EXIT_CELL.col * cell, ey = EXIT_CELL.row * cell;
  ctx.fillStyle = '#22C55E';
  ctx.fillRect(ex + 6, ey + 6, cell - 12, cell - 12);
  ctx.fillStyle = '#14532D';
  ctx.fillRect(ex + 10, ey + 10, cell - 20, 6);
  ctx.fillRect(ex + 10, ey + cell - 16, cell - 20, 6);
  ctx.fillRect(ex + 10, ey + 10, 6, cell - 20);
  ctx.fillRect(ex + cell - 16, ey + 10, 6, cell - 20);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(ex + cell / 2 - 3, ey + cell / 2 - 14, 6, 12);
  ctx.fillRect(ex + cell / 2 - 9, ey + cell / 2 - 2, 18, 6);
  ctx.fillRect(ex + cell / 2 - 3, ey + cell / 2 + 4, 6, 10);
  // 墙
  for (const wall of WALLS) {
    const parts = wall.split(',');
    const x = Number(parts[0]) * cell, y = Number(parts[1]) * cell;
    ctx.fillStyle = wallFace;
    ctx.fillRect(x, y, cell, cell);
    ctx.fillStyle = wallTop;
    ctx.fillRect(x, y, cell, cell - 12);
    for (let gx = 0; gx < cell; gx += 6) {
      for (let gy = 0; gy < cell - 12; gy += 6) {
        const n = pixelHash(x + gx, y + gy, 23);
        if (n < 0.55) continue;
        ctx.fillStyle = pixelShade(wallTop, 0.86 + n * 0.3);
        ctx.fillRect(x + gx, y + gy, 6, 6);
      }
    }
    ctx.fillStyle = 'rgba(20,14,10,0.35)';
    ctx.fillRect(x, y + cell - 12, cell, 12);
    // 墙上也贴上孩子画的图案（静态层里画，只烘一次）
    drawDecal(ctx, x, y, cell, cell - 12, 0.3);
  }
  // 钥匙：金块 + 缺口（太小的细节在方块语言里就用像素表示）
  for (const key of MAZE_KEYS) {
    const x = key.col * cell, y = key.row * cell;
    ctx.fillStyle = '#FBBF24';
    ctx.fillRect(x + cell / 2 - 10, y + cell / 2 - 8, 20, 16);
    ctx.fillStyle = '#B45309';
    ctx.fillRect(x + cell / 2 - 6, y + cell / 2 - 4, 6, 8);
    ctx.fillStyle = '#FEF3C7';
    ctx.fillRect(x + cell / 2 + 4, y + cell / 2 - 4, 6, 4);
  }
}
let mazeStaticLayer = null;
function mazeStatic() {
  if (mazeStaticLayer !== null) return mazeStaticLayer;
  try {
    if (typeof document.createElement !== 'function') return null;
    const layer = document.createElement('canvas');
    layer.width = WORLD_W;
    layer.height = WORLD_H;
    if (!layer || typeof layer.getContext !== 'function') return null;
    const context = layer.getContext('2d');
    if (context === null || context === undefined) return null;
    context.setTransform(1, 0, 0, 1, 0, 0);
    drawMazeStatic(context);
    mazeStaticLayer = layer;
    return layer;
  } catch (error) {
    return null;
  }
}
function drawMazeScene(ctx) {
  const layer = mazeStatic();
  if (layer !== null) ctx.drawImage(layer, 0, 0);
  else drawMazeStatic(ctx);
  // 收走的钥匙用一块地板盖掉（静态层已烘，动态层负责"拿走"这件事看得见）
  const floorA = COLORS_ART.floor || '#EFE3C8';
  const floorB = COLORS_ART.floorAlt || '#E3D5B4';
  for (const key of MAZE_KEYS) {
    if (!state.collectedIds.has(key.id)) continue;
    ctx.fillStyle = (key.col + key.row) % 2 === 0 ? floorA : floorB;
    ctx.fillRect(key.col * GRID.cell, key.row * GRID.cell, GRID.cell, GRID.cell);
  }
  const player = DOC.project.scene.entities.find(function (entity) { return entity.kind === 'player'; });
  const point = player ? state.positions.get(player.id) : null;
  if (!point) return;
  if (Math.abs(point.x - lastPlayerX) > 0.5 || Math.abs(point.y - lastPlayerY) > 0.5) {
    if (point.x < lastPlayerX - 0.5) facing = { x: -1, y: 0 };
    if (point.x > lastPlayerX + 0.5) facing = { x: 1, y: 0 };
    pushTrail();
  }
  lastPlayerX = point.x; lastPlayerY = point.y;
  ctx.globalAlpha = 0.2;
  ctx.fillStyle = '#1B1209';
  ctx.fillRect(point.x - 20, point.y + 18, 40, 6);
  ctx.globalAlpha = 1;
  drawArt(ctx, 'player', point.x, point.y - 4, 13, player.id, facing.x < 0);
}

/** 打砖块：砖是方块砖（按行配色），挡板是一块木板 + 站在上面的卡皮巴拉，球是小方块。 */
function drawBreakoutScene(ctx) {
  const colors = ['#EF4444', '#F59E0B', '#22C55E', '#3B82F6', '#8B5CF6', '#EC4899'];
  for (const brick of BRICKS) {
    if (state.collectedIds.has(brick.id)) continue;
    const rowIndex = Math.max(0, Math.round((brick.y - 60) / 26));
    const base = colors[rowIndex % colors.length];
    if (ART_STYLE !== 'blocky-pixel') {
      drawSurface(ctx, brick.x, brick.y, brick.w, brick.h, base, 71);
      if (brick.label !== undefined) {
        ctx.fillStyle = PEN.ink;
        ctx.font = 'bold ' + Math.min(brick.h - 8, 20) + 'px ui-monospace, monospace';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(brick.label), brick.x + brick.w / 2, brick.y + brick.h / 2 + 1);
        ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
      }
      continue;
    }
    ctx.fillStyle = base;
    ctx.fillRect(brick.x, brick.y, brick.w, brick.h);
    for (let gx = 0; gx < brick.w; gx += 6) {
      const n = pixelHash(brick.x + gx, brick.y, 71);
      ctx.fillStyle = pixelShade(base, 0.86 + n * 0.28);
      ctx.fillRect(brick.x + gx, brick.y, 6, Math.min(6, brick.h));
    }
    ctx.fillStyle = pixelShade(base, 1.25);
    ctx.fillRect(brick.x, brick.y, brick.w, 3);
    ctx.fillStyle = 'rgba(20,14,10,0.35)';
    ctx.fillRect(brick.x, brick.y + brick.h - 3, brick.w, 3);
    drawDecal(ctx, brick.x, brick.y, brick.w, brick.h, 0.45);
    if (brick.label !== undefined) {
      // 编号必须看得见：质数砖块那关的全部难度都在"读数字判断"
      ctx.fillStyle = 'rgba(17,24,39,0.82)';
      const size = Math.min(brick.h - 8, 20);
      ctx.font = 'bold ' + size + 'px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(brick.label), brick.x + brick.w / 2, brick.y + brick.h / 2 + 1);
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    }
  }
  const player = DOC.project.scene.entities.find(function (entity) { return entity.kind === 'player'; });
  const point = player ? state.positions.get(player.id) : null;
  const paddleX = point ? point.x : WORLD_W / 2;
  const paddleY = WORLD_H - 42;
  // 挡板：木板 + 顶面高光
  ctx.fillStyle = COLORS_ART.bodyDark || '#8A5A36';
  ctx.fillRect(paddleX - PADDLE_WIDTH / 2, paddleY, PADDLE_WIDTH, 14);
  ctx.fillStyle = COLORS_ART.straw || '#E8B44A';
  ctx.fillRect(paddleX - PADDLE_WIDTH / 2, paddleY, PADDLE_WIDTH, 4);
  // 站在挡板上的卡皮巴拉（全身零件画）
  if (point) {
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = '#1B1209';
    ctx.fillRect(paddleX - 22, paddleY - 2, 44, 5);
    ctx.globalAlpha = 1;
    drawArt(ctx, 'player', paddleX, paddleY - 26, 11, player.id, false);
  }
  // 球：小方块（方块语言里球也是方块，但用亮色圆角感的双色块区分）
  const ball = state.projectiles.find(function (item) { return item.id === 'ball'; });
  if (ball) {
    const size = Math.max(8, BALL_RADIUS * 2);
    ctx.fillStyle = '#F8FAFC';
    ctx.fillRect(ball.x - size / 2, ball.y - size / 2, size, size);
    ctx.fillStyle = '#0EA5E9';
    ctx.fillRect(ball.x - size / 2, ball.y - size / 2, size / 2, size / 2);
    ctx.fillStyle = 'rgba(14,165,233,0.35)';
    ctx.fillRect(ball.x - size / 2 - 3, ball.y - size / 2 - 3, size + 6, size + 6);
  }
  // 生命：右下角一排小方块
  const lives = Math.max(0, state.hp);
  for (let index = 0; index < lives; index += 1) {
    ctx.fillStyle = '#EF4444';
    ctx.fillRect(WORLD_W - 26 - index * 20, WORLD_H - 26, 14, 14);
  }
}

/**
 * 数轴跳跃：一条 0..max 的数字线，一格一个数；每次跳 step 个格点。
 * 目标格画成旗子，当前位置是玩家块。全部 fillRect/fillText，无位图。
 */
function jumpSpacing() {
  return Math.min(64, (WORLD_W - 120) / JUMP_LINE.line.max);
}
function jumpXOf(value) {
  const spacing = jumpSpacing();
  return (WORLD_W - spacing * JUMP_LINE.line.max) / 2 + value * spacing;
}
function drawJumpcountScene(ctx) {
  const spacing = jumpSpacing();
  ctx.fillStyle = '#EFF6FF';
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  // 题面
  ctx.fillStyle = '#1F2937';
  ctx.font = 'bold 30px system-ui, "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(JUMP_LINE.prompt), WORLD_W / 2, 100);
  ctx.font = '18px system-ui, sans-serif';
  ctx.fillStyle = '#4B5563';
  ctx.fillText('每次跳 ' + JUMP_LINE.line.step + ' 格 · 左右键跳，站对后按上键确认', WORLD_W / 2, 140);
  // 线
  const lineY = 400;
  ctx.fillStyle = '#94A3B8';
  ctx.fillRect(jumpXOf(0) - 10, lineY, jumpXOf(JUMP_LINE.line.max) - jumpXOf(0) + 20, 4);
  for (let value = 0; value <= JUMP_LINE.line.max; value += 1) {
    const x = jumpXOf(value);
    const isTarget = value === JUMP_LINE.target;
    const isStep = value % JUMP_LINE.line.step === 0;
    // 刻度
    ctx.fillStyle = isTarget ? '#16A34A' : isStep ? '#475569' : '#CBD5E1';
    ctx.fillRect(x - 1, lineY - 10, 2, isTarget ? 34 : isStep ? 22 : 14);
    // 数字
    ctx.fillStyle = isTarget ? '#15803D' : '#334155';
    ctx.font = (isStep ? 'bold ' : '') + '16px ui-monospace, monospace';
    ctx.fillText(String(value), x, lineY + 34);
    // 目标旗
    if (isTarget) {
      ctx.fillStyle = '#22C55E';
      ctx.fillRect(x - 8, lineY - 46, 16, 16);
      ctx.fillStyle = '#14532D';
      ctx.fillRect(x - 4, lineY - 42, 8, 8);
    }
  }
  // 当前值
  const value = state.score;
  const x = jumpXOf(value);
  ctx.fillStyle = 'rgba(37,99,235,0.18)';
  ctx.fillRect(x - spacing / 2 + 4, lineY - 70, spacing - 8, 60);
  // 玩家（卡皮巴拉）站在当前数上
  drawArt(ctx, 'player', x, lineY - 48, 14, 'p', false);
  ctx.fillStyle = '#1D4ED8';
  ctx.font = 'bold 22px ui-monospace, monospace';
  ctx.fillText(String(value), x, lineY - 8);
  // 跳跃次数
  ctx.fillStyle = '#334155';
  ctx.font = '16px system-ui, sans-serif';
  ctx.fillText('已跳 ' + state.moves + ' 次 / 最多 ' + DOC.project.rules.jumpcount.maxJumps + ' 次', WORLD_W / 2, 500);
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
}

/** 顺序链静态层：地板 + 墙（目标格由动态层画，因为要随进度变亮/变暗）。 */
function drawSequenceStatic(ctx) {
  const cell = GRID.cell;
  const floorA = COLORS_ART.floor || '#EFE3C8';
  const floorB = COLORS_ART.floorAlt || '#E3D5B4';
  const wallTop = COLORS_ART.bodyDark || '#8A5A36';
  const wallFace = COLORS_ART.edge || '#5B3A20';
  for (let row = 0; row < GRID.rows; row += 1) {
    for (let col = 0; col < GRID.cols; col += 1) {
      ctx.fillStyle = (col + row) % 2 === 0 ? floorA : floorB;
      ctx.fillRect(col * cell, row * cell, cell, cell);
    }
  }
  for (const wall of WALLS) {
    const parts = wall.split(',');
    const x = Number(parts[0]) * cell, y = Number(parts[1]) * cell;
    ctx.fillStyle = wallFace;
    ctx.fillRect(x, y, cell, cell);
    ctx.fillStyle = wallTop;
    ctx.fillRect(x, y, cell, cell - 12);
    ctx.fillStyle = 'rgba(20,14,10,0.35)';
    ctx.fillRect(x, y + cell - 12, cell, 12);
    drawDecal(ctx, x, y, cell, cell - 12, 0.26);
  }
}
let sequenceStaticLayer = null;
function sequenceStatic() {
  if (sequenceStaticLayer !== null) return sequenceStaticLayer;
  try {
    if (typeof document.createElement !== 'function') return null;
    const layer = document.createElement('canvas');
    layer.width = WORLD_W;
    layer.height = WORLD_H;
    if (!layer || typeof layer.getContext !== 'function') return null;
    const context = layer.getContext('2d');
    if (context === null || context === undefined) return null;
    context.setTransform(1, 0, 0, 1, 0, 0);
    drawSequenceStatic(context);
    sequenceStaticLayer = layer;
    return layer;
  } catch (error) { return null; }
}
/** 顺序链：目标格显示编号与名字，已完成的打勾，当前该踩的高亮。 */
function drawSequenceScene(ctx) {
  const cell = GRID.cell;
  const layer = sequenceStatic();
  if (layer !== null) ctx.drawImage(layer, 0, 0);
  else drawSequenceStatic(ctx);
  const progress = state.collectedIds.size;
  SEQ_ITEMS.forEach(function (item, index) {
    const x = item.col * cell, y = item.row * cell;
    const done = index < progress;
    const current = index === progress;
    ctx.fillStyle = done ? 'rgba(34,197,94,0.75)' : current ? 'rgba(250,204,21,0.85)' : 'rgba(148,163,184,0.55)';
    ctx.fillRect(x + 5, y + 5, cell - 10, cell - 10);
    ctx.fillStyle = done ? '#14532D' : '#1F2937';
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(index + 1), x + cell / 2, y + cell / 2 - 6);
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText(String(item.label || ''), x + cell / 2, y + cell / 2 + 12);
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
    if (done) {
      ctx.fillStyle = '#14532D';
      ctx.fillRect(x + 8, y + 8, 6, 6);
      ctx.fillRect(x + 14, y + 14, 6, 6);
      ctx.fillRect(x + 20, y + 8, 12, 6);
    }
  });
  const player = DOC.project.scene.entities.find(function (entity) { return entity.kind === 'player'; });
  const point = player ? state.positions.get(player.id) : null;
  if (point) {
    ctx.globalAlpha = 0.2;
    ctx.fillStyle = '#1B1209';
    ctx.fillRect(point.x - 20, point.y + 18, 40, 6);
    ctx.globalAlpha = 1;
    drawArt(ctx, 'player', point.x, point.y - 4, 13, player.id, facing.x < 0);
  }
}

/** 打字：题目卡片 + 已打对的字符 + 进度点。全部是 fillRect/fillText，没有位图。 */
function drawTypingScene(ctx) {
  const done = state.collectedIds.size;
  const current = TYPED_ITEMS[done];
  ctx.fillStyle = COLORS_ART.floor || '#EFE3C8';
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  if (!current) return;
  // 卡片
  ctx.fillStyle = '#FFFDF6';
  ctx.fillRect(180, 90, WORLD_W - 360, 250);
  ctx.fillStyle = COLORS_ART.bodyDark || '#8A5A36';
  ctx.fillRect(180, 90, WORLD_W - 360, 10);
  ctx.fillRect(180, 330, WORLD_W - 360, 10);
  // 题目本身（汉字/单词都可能是多字，字号按长度缩）
  const text = String(current.display);
  const size = text.length <= 2 ? 96 : text.length <= 5 ? 64 : 44;
  ctx.fillStyle = '#1F2937';
  ctx.font = 'bold ' + size + 'px system-ui, "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, WORLD_W / 2, 200);
  if (current.hint) {
    ctx.fillStyle = '#6B7280';
    ctx.font = '24px system-ui, sans-serif';
    ctx.fillText(String(current.hint), WORLD_W / 2, 268);
  }
  // 已打对的字符 + 待打的占位
  const answer = String(current.answer);
  const typed = state.typed || '';
  ctx.font = 'bold 40px ui-monospace, SFMono-Regular, Menlo, monospace';
  const charWidth = 36;
  const startX = WORLD_W / 2 - (answer.length * charWidth) / 2;
  for (let index = 0; index < answer.length; index += 1) {
    const x = startX + index * charWidth;
    const written = index < typed.length;
    ctx.fillStyle = written ? '#16A34A' : '#D1D5DB';
    ctx.fillText(written ? typed[index] : '_', x + charWidth / 2, 390);
  }
  // 进度点
  const total = Math.min(TYPED_ITEMS.length, DOC.project.rules.typing.targetCount);
  for (let index = 0; index < total; index += 1) {
    ctx.fillStyle = index < done ? '#22C55E' : '#E5E7EB';
    ctx.fillRect(WORLD_W / 2 - total * 14 + index * 28, 450, 18, 18);
  }
  ctx.fillStyle = '#4B5563';
  ctx.font = '16px system-ui, sans-serif';
  ctx.fillText('打错会重来这一条 · 进度 ' + done + ' / ' + total + ' · 打错 ' + state.moves + ' 次', WORLD_W / 2, 500);
  ctx.textAlign = 'start';
  ctx.textBaseline = 'alphabetic';
  // 主角就在卡片下方看着（保持"角色在世界里"的一致性）
  const player = DOC.project.scene.entities.find(function (entity) { return entity.kind === 'player'; });
  const point = player ? state.positions.get(player.id) : null;
  if (point) drawArt(ctx, 'player', point.x, point.y - 30, 12, player.id, false);
}

/**
 * 推箱子场景：静态层（地板 + 墙 + 目标点）与动态层（箱子 + 主角）分开画。
 *
 * 为什么必须拆：静态层一帧要画约 4800 个 fillRect（每块墙 10×8 个像素质感格），
 * 而每格都要现算 pixelShade() 字符串再赋给 fillStyle（触发一次颜色解析）。
 * 实测这一层占了单帧 95% 的绘图调用，手感就是「按住方向键要等半秒才动一下」。
 * 静态层只在开局/重开时变，烘到离屏画布一次，之后每帧只 blit 一张图。
 */
function drawSokobanStatic(ctx) {
  const cell = GRID.cell;
  const cols = GRID.cols, rows = GRID.rows;
  const floorA = COLORS_ART.floor || '#EFE3C8';
  const floorB = COLORS_ART.floorAlt || '#E3D5B4';
  const wallTop = COLORS_ART.bodyDark || '#8A5A36';
  const wallFace = COLORS_ART.edge || '#5B3A20';
  const goalSet = new Set(GOALS.map(function (goal) { return goal.col + ',' + goal.row; }));

  // 1) 地板：双色棋盘（纯程序，无贴图）
  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const even = (col + row) % 2 === 0;
      ctx.fillStyle = even ? floorA : floorB;
      ctx.fillRect(col * cell, row * cell, cell, cell);
      ctx.fillStyle = 'rgba(91,58,32,0.14)';
      ctx.fillRect(col * cell, row * cell, cell, 1);
      ctx.fillRect(col * cell, row * cell, 1, cell);
    }
  }

  // 2) 目标点：虚线方框 + 中心十字（是否被占住由动态层覆盖显示）
  for (const goal of GOALS) {
    const x = goal.col * cell, y = goal.row * cell;
    ctx.fillStyle = 'rgba(34,197,94,0.18)';
    ctx.fillRect(x + 8, y + 8, cell - 16, cell - 16);
    ctx.fillStyle = '#22C55E';
    const dash = 6;
    for (let offset = 8; offset < cell - 8; offset += dash * 2) {
      ctx.fillRect(x + offset, y + 8, dash, 3);
      ctx.fillRect(x + offset, y + cell - 11, dash, 3);
      ctx.fillRect(x + 8, y + offset, 3, dash);
      ctx.fillRect(x + cell - 11, y + offset, 3, dash);
    }
    ctx.fillRect(x + cell / 2 - 3, y + cell / 2 - 9, 6, 18);
    ctx.fillRect(x + cell / 2 - 9, y + cell / 2 - 3, 18, 6);
  }

  // 3) 墙体：立方块（正面深 + 顶面浅 + 6px 像素质感）；非像素风格走 drawSurface
  for (const wall of WALLS) {
    const parts = wall.split(',');
    const x = Number(parts[0]) * cell, y = Number(parts[1]) * cell;
    if (ART_STYLE !== 'blocky-pixel') { drawSurface(ctx, x, y, cell, cell - 12, wallTop, 23); continue; }
    ctx.fillStyle = wallFace;
    ctx.fillRect(x, y, cell, cell);
    ctx.fillStyle = wallTop;
    ctx.fillRect(x, y, cell, cell - 12);
    for (let gx = 0; gx < cell; gx += 6) {
      for (let gy = 0; gy < cell - 12; gy += 6) {
        const n = pixelHash(x + gx, y + gy, 23);
        if (n < 0.55) continue;
        ctx.fillStyle = pixelShade(wallTop, 0.86 + n * 0.3);
        ctx.fillRect(x + gx, y + gy, 6, 6);
      }
    }
    ctx.fillStyle = 'rgba(20,14,10,0.35)';
    ctx.fillRect(x, y + cell - 12, cell, 12);
    drawDecal(ctx, x, y, cell, cell - 12, 0.28);
  }
  void goalSet;
}

/** 静态层缓存：一张离屏画布，只在关卡变化时重烘。 */
let sokobanStaticLayer = null;
function sokobanStatic() {
  if (sokobanStaticLayer !== null) return sokobanStaticLayer;
  try {
    if (typeof document.createElement !== 'function') return null;
    const layer = document.createElement('canvas');
    layer.width = WORLD_W;
    layer.height = WORLD_H;
    if (!layer || typeof layer.getContext !== 'function') return null;
    const context = layer.getContext('2d');
    if (context === null || context === undefined) return null;
    context.setTransform(1, 0, 0, 1, 0, 0);
    drawSokobanStatic(context);
    sokobanStaticLayer = layer;
    return layer;
  } catch (error) {
    return null; // 离屏画布不可用时退回逐帧绘制
  }
}

/** 动态层：箱子（到位变绿打勾）+ 全身卡皮巴拉。 */
function drawSokobanScene(ctx) {
  const cell = GRID.cell;
  const goalSet = new Set(GOALS.map(function (goal) { return goal.col + ',' + goal.row; }));
  const layer = sokobanStatic();
  if (layer !== null) ctx.drawImage(layer, 0, 0);
  else drawSokobanStatic(ctx);

  for (const box of state.boxes) {
    const x = box.col * cell, y = box.row * cell;
    const onGoal = goalSet.has(box.col + ',' + box.row);
    const base = onGoal ? '#4ADE80' : (COLORS_ART.crate || '#C98A3E');
    if (ART_STYLE !== 'blocky-pixel') {
      drawSurface(ctx, x + 6, y + 6, cell - 12, cell - 12, base, 53);
      if (onGoal) {
        ctx.strokeStyle = PEN.ink; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(x + cell * 0.3, y + cell * 0.55); ctx.lineTo(x + cell * 0.45, y + cell * 0.7);
        ctx.lineTo(x + cell * 0.72, y + cell * 0.33); ctx.stroke();
      }
      continue;
    }
    ctx.fillStyle = base;
    ctx.fillRect(x + 6, y + 6, cell - 12, cell - 12);
    for (let gx = 6; gx < cell - 6; gx += 6) {
      for (let gy = 6; gy < cell - 6; gy += 6) {
        const n = pixelHash(x + gx, y + gy, 53);
        if (n < 0.5) continue;
        ctx.fillStyle = pixelShade(base, 0.84 + n * 0.28);
        ctx.fillRect(x + gx, y + gy, 6, 6);
      }
    }
    ctx.fillStyle = pixelShade(base, 0.62);
    ctx.fillRect(x + 6, y + cell / 2 - 3, cell - 12, 6);
    ctx.fillRect(x + cell / 2 - 3, y + 6, 6, cell - 12);
    ctx.fillStyle = 'rgba(20,14,10,0.35)';
    ctx.fillRect(x + 6, y + cell - 12, cell - 12, 3);
    // 孩子画的图案贴在箱子上：这样"我画的"出现在世界里的每一个箱子上
    drawDecal(ctx, x + 6, y + 6, cell - 12, cell - 12, 0.6);
    if (onGoal) {
      ctx.fillStyle = '#14532D';
      ctx.fillRect(x + cell / 2 - 10, y + cell / 2 + 6, 6, 6);
      ctx.fillRect(x + cell / 2 - 4, y + cell / 2 + 12, 6, 6);
      ctx.fillRect(x + cell / 2 + 2, y + cell / 2, 12, 6);
      ctx.fillRect(x + cell / 2 + 8, y + cell / 2 - 6, 6, 6);
    }
  }

  const player = DOC.project.scene.entities.find(function (entity) { return entity.kind === 'player'; });
  const point = player ? state.positions.get(player.id) : null;
  if (point) {
    if (Math.abs(point.x - lastPlayerX) > 0.5 || Math.abs(point.y - lastPlayerY) > 0.5) {
      if (point.x < lastPlayerX - 0.5) facing = { x: -1, y: 0 };
      if (point.x > lastPlayerX + 0.5) facing = { x: 1, y: 0 };
      pushTrail();
    }
    lastPlayerX = point.x; lastPlayerY = point.y;
    ctx.globalAlpha = 0.2;
    ctx.fillStyle = '#1B1209';
    ctx.fillRect(point.x - 20, point.y + 18, 40, 6);
    ctx.globalAlpha = 1;
    drawArt(ctx, 'player', point.x, point.y - 4, 13, player.id, facing.x < 0);
  }
}

let lastPlayerX = -1;
let lastPlayerY = -1;
function draw() {
  // 素材页（draw/preview）复用同一份播放器脚本，但那里没有真正的游戏画布：
  // 拿不到上下文就安静退出，绝不能抛错——一抛错后面的页面脚本就全不执行了。
  if (canvasElement === null || canvasElement === undefined || typeof canvasElement.getContext !== 'function') return;
  const ctx = canvasElement.getContext('2d');
  if (ctx === null || ctx === undefined) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = COLORS.background;
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  const view = camera();
  // 世界坐标 → 画布：放大 ZOOM 倍，并把相机视野铺满画布
  const scaleX = WORLD_W / view.viewW;
  const scaleY = WORLD_H / view.viewH;
  ctx.setTransform(scaleX, 0, 0, scaleY, -view.left * scaleX, -view.top * scaleY);
  if (JUMPCOUNT) {
    drawJumpcountScene(ctx);
    setHud('当前 ' + state.score + ' · 目标 ' + JUMP_LINE.target + ' · 已跳 ' + state.moves + ' / ' + DOC.project.rules.jumpcount.maxJumps +
      (paused ? ' · 已暂停' : '') + (state.terminal === null ? '' : ' · ' + reasonText(state.terminal.reason)));
    if (!DOC_INTACT) return;
    if (state.terminal) status.textContent = '本局结束（' + reasonText(state.terminal.reason) + '）。按 R 重来。';
    else status.textContent = paused ? '点「开始/继续」，左右键跳格，站对后按上键确认。' : '进行中…';
    return;
  }
  if (TYPING) {
    drawTypingScene(ctx);
    const done = state.collectedIds.size;
    const target = DOC.project.rules.typing.targetCount;
    const limit = DOC.project.rules.typing.timeLimitTicks;
    setHud('打对 ' + done + ' / ' + target + ' · 打错 ' + state.moves +
      (limit > 0 ? ' · 剩 ' + Math.max(0, Math.ceil((limit - state.tick) / 60)) + ' 秒' : '') +
      (paused ? ' · 已暂停' : '') + (state.terminal === null ? '' : ' · ' + reasonText(state.terminal.reason)));
    if (!DOC_INTACT) return;
    if (state.terminal) status.textContent = '本局结束（' + reasonText(state.terminal.reason) + '）。按 R 重来。';
    else status.textContent = paused ? '点「开始/继续」，然后直接敲键盘上的字母（不用点画布）。' : '进行中…直接打字。';
    return;
  }
  if (SEQUENCE) {
    drawSequenceScene(ctx);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const limit = DOC.project.rules.sequence.moveLimit;
    setHud('顺序 ' + state.collectedIds.size + ' / ' + SEQ_ITEMS.length + ' · 步数 ' + state.moves + (limit > 0 ? ' / ' + limit : '') +
      (DOC.project.rules.sequence.strictness === 'fail' ? ' · 错一次就结束' : ' · 错了从头来') +
      (paused ? ' · 已暂停' : '') + (state.terminal === null ? '' : ' · ' + reasonText(state.terminal.reason)));
    if (!DOC_INTACT) return;
    if (state.terminal) status.textContent = '本局结束（' + reasonText(state.terminal.reason) + '）。按 R 重来。';
    else status.textContent = paused
      ? '点「开始/继续」，按 1→' + SEQ_ITEMS.length + ' 的顺序走过去。'
      : '进行中…按编号顺序踩格子。';
    return;
  }
  if (MAZE) {
    drawMazeScene(ctx);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const limit = DOC.project.rules.maze.moveLimit;
    setHud('钥匙 ' + state.collectedIds.size + ' / ' + MAZE_KEYS.length + ' · 步数 ' + state.moves + (limit > 0 ? ' / ' + limit : '') +
      (paused ? ' · 已暂停' : '') + (state.terminal === null ? '' : ' · ' + reasonText(state.terminal.reason)));
    if (!DOC_INTACT) return;
    if (state.terminal) status.textContent = '本局结束（' + reasonText(state.terminal.reason) + '）。按 R 重来。';
    else status.textContent = paused ? '点「开始/继续」，用方向键一格一格走，走到绿门就赢。' : '进行中…';
    return;
  }
  if (BREAKOUT) {
    drawBreakoutScene(ctx);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const left = BRICKS.length - state.collectedIds.size;
    setHud((DOC.project.rules.breakout.match === 'prime' ? '质数模式 · ' : '') +
      '剩砖 ' + left + ' / ' + BRICKS.length + ' · 命 ' + Math.max(0, state.hp) +
      (paused ? ' · 已暂停' : '') + (state.terminal === null ? '' : ' · ' + reasonText(state.terminal.reason)));
    if (!DOC_INTACT) return;
    if (state.terminal) status.textContent = '本局结束（' + reasonText(state.terminal.reason) + '）。按 R 重来。';
    else status.textContent = paused ? '点「开始/继续」，用方向键左右移动挡板接住球。' : '进行中…';
    return;
  }
  if (SOKOBAN) {
    drawSokobanScene(ctx);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const limit = DOC.project.rules.sokoban.moveLimit;
    const onGoal = state.boxes.filter(function (box) { return GOALS.some(function (goal) { return goal.col === box.col && goal.row === box.row; }); }).length;
    setHud('箱子 ' + onGoal + ' / ' + state.boxes.length + ' 到位 · 步数 ' + state.moves + (limit > 0 ? ' / ' + limit : '') +
      (paused ? ' · 已暂停' : '') + (state.terminal === null ? '' : ' · ' + reasonText(state.terminal.reason)));
    if (!DOC_INTACT) return;
    if (state.terminal) status.textContent = '本局结束（' + reasonText(state.terminal.reason) + '）。按 R 重来。';
    else status.textContent = paused ? '点「开始/继续」，用方向键一格一格走。箱子只能推，推到墙角就推不回来了。' : '进行中…';
    return;
  }
  // 终点（跑酷）：立柱 + 横幅 + 竖直格子线，让孩子一眼看到目标
  if (PARKOUR) {
    const goalX = DOC.project.rules.parkour.goalX;
    const worldH = DOC.project.scene.height;
    ctx.fillStyle = 'rgba(37,99,235,0.18)';
    ctx.fillRect(goalX - 6, 0, 12, worldH);
    ctx.fillStyle = '#2563EB';
    ctx.fillRect(goalX - 4, 0, 4, worldH);
    ctx.fillRect(goalX + 10, 0, 4, worldH);
    for (let y = 0; y < worldH; y += 24) {
      ctx.fillStyle = (Math.floor(y / 24) % 2 === 0) ? '#FFFFFF' : '#2563EB';
      ctx.fillRect(goalX - 4 + 14, y, 10, 12);
    }
    ctx.fillStyle = '#2563EB';
    ctx.fillRect(goalX - 4, 0, 44, 26);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('终点', goalX + 18, 14);
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
  }

  // 平台（跑酷）：圆角矩形 + 顶部高光，让孩子一眼看出「能站的地方」
  for (const platform of PLATFORMS) {
    // 方块平台：正面（土）+ 顶面（草），用 6px 格纹表现像素质感
    const grass = COLORS_ART.straw || '#6BBF59';
    const dirt = COLORS_ART.bodyDark || '#8A5A36';
    const capH = Math.min(6, platform.h);
    ctx.fillStyle = dirt;
    ctx.fillRect(platform.x, platform.y, platform.w, platform.h);
    for (let gx = platform.x; gx < platform.x + platform.w; gx += 6) {
      for (let gy = platform.y; gy < platform.y + platform.h; gy += 6) {
        const n = pixelHash(gx, gy, 41);
        if (n < 0.5) continue;
        ctx.fillStyle = pixelShade(dirt, 0.86 + n * 0.26);
        ctx.fillRect(gx, gy, 6, 6);
      }
    }
    ctx.fillStyle = grass;
    ctx.fillRect(platform.x, platform.y, platform.w, capH);
    for (let gx = platform.x; gx < platform.x + platform.w; gx += 6) {
      const n = pixelHash(gx, platform.y, 17);
      ctx.fillStyle = pixelShade(grass, n > 0.5 ? 1.12 : 0.92);
      ctx.fillRect(gx, platform.y, 6, capH);
    }
    ctx.fillStyle = 'rgba(20,14,10,0.3)';
    ctx.fillRect(platform.x, platform.y + platform.h - 2, platform.w, 2);
    // 平台顶面贴一小块孩子的图案（按平台宽度铺，窄平台自动裁）
    drawDecal(ctx, platform.x, platform.y, Math.min(platform.w, platform.h * 4), capH, 0.5);
  }
  // 背景网格点：让孩子有"地面"感，纯代码、无素材
  ctx.fillStyle = 'rgba(0,0,0,0.05)';
  for (let gx = 40; gx < DOC.project.scene.width; gx += 80) {
    for (let gy = 40; gy < DOC.project.scene.height; gy += 80) {
      ctx.beginPath(); ctx.arc(gx, gy, 1.5, 0, TAU); ctx.fill();
    }
  }
  for (const kind of KIND_DRAW_ORDER) {
    for (const entity of DOC.project.scene.entities) {
      if (entity.kind !== kind) continue;
      const point = state.positions.get(entity.id);
      if (!point) continue;
      const radius = ENTITY_RADII[kind];
      const collected = state.collectedIds.has(entity.id);
      ctx.globalAlpha = collected ? 0.2 : 1;
      const flipped = kind === 'player' && facing.x < 0;
      const flippedGuard = kind === 'guard';
      // 主角是"全身卡皮巴拉"：走素材包零件画，看得见孩子画上去的帽子和围巾。
      // 其余实体走方块像素，让方块世界保持统一（风格组合 A）。
      const drawRadius = collected ? radius * 0.8 : radius;
      // 非方块风格：所有实体都用同一份零件，只是落笔方式不同（简笔/钢笔/速写/涂鸦）
      const drawn = (kind === 'player' || ART_STYLE !== 'blocky-pixel')
        ? drawArt(ctx, kind, point.x, point.y, drawRadius, entity.id, flipped || flippedGuard)
        : drawBlocky(ctx, kind, point.x, point.y, drawRadius, entity.id, flipped || flippedGuard);
      // 非像素风格：把孩子画的笔画按当前画风重新落笔（"他们的笔迹就是画风"）
      if (kind === 'player' && ART_STYLE !== 'blocky-pixel') {
        drawPenOverlay(ctx, point.x, point.y, drawRadius, ART_STYLE === 'line' ? 0.85 : ART_STYLE === 'ink' ? 0.8 : 0.55);
      }
      if (!drawn) {
        ctx.fillStyle = '#999999';
        ctx.beginPath(); ctx.arc(point.x, point.y, radius, 0, TAU); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (kind === 'guard' && state.chasingGuardIds.has(entity.id)) {
        ctx.strokeStyle = 'rgba(217,72,72,0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(point.x, point.y, radius * 1.7, 0, TAU); ctx.stroke();
      }
    }
  }
  // 子弹：小圆 + 淡拖尾（颜色取自调色板，不引入外部资源）
  const bulletRadius = (SHOOTER && DOC.project.rules.bullets) ? DOC.project.rules.bullets.radius : 4;
  for (const projectile of state.projectiles) {
    ctx.fillStyle = COLORS_ART.seed || '#1F2937';
    ctx.globalAlpha = 0.3;
    ctx.beginPath(); ctx.arc(projectile.x - projectile.vx / 240, projectile.y - projectile.vy / 240, bulletRadius * 0.8, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;
    ctx.beginPath(); ctx.arc(projectile.x, projectile.y, bulletRadius, 0, TAU); ctx.fill();
  }
  // 命中闪光（世界坐标内绘制，跟着 2× 相机放大）
  if (hitFlash > 0 && hitPoint) {
    const ratio = hitFlash / 14;
    ctx.globalAlpha = ratio * 0.55;
    ctx.fillStyle = '#EF4444';
    ctx.beginPath(); ctx.arc(hitPoint.x, hitPoint.y, 26 + (1 - ratio) * 34, 0, TAU); ctx.fill();
    ctx.globalAlpha = ratio;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath(); ctx.arc(hitPoint.x, hitPoint.y, 10 * ratio, 0, TAU); ctx.fill();
    ctx.globalAlpha = 1;
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // 子弹接近提示：越近音调越高（纯音频提示，不改模拟）
  if (SHOOTER && state.status === 'running' && state.projectiles.length > 0) {
    const player = DOC.project.scene.entities.find(function (entity) { return entity.kind === 'player'; });
    const point = player ? state.positions.get(player.id) : null;
    if (point) {
      let nearest = Infinity;
      for (const projectile of state.projectiles) {
        const dx = projectile.x - point.x, dy = projectile.y - point.y;
        const distance = Math.sqrt(dx * dx + dy * dy);
        if (distance < nearest) nearest = distance;
      }
      if (nearest < 150 && state.tick - lastWhisperTick >= 7) {
        lastWhisperTick = state.tick;
        const closeness = 1 - nearest / 150;
        blip(520 + closeness * 460, 520 + closeness * 460, 0.035, 'sine', 0.05 + closeness * 0.05);
      }
    }
  }
  // 移动轨迹：最近 8 帧的落点，越旧越淡（证明"角色真的在动"）
  for (let index = 0; index < trail.length; index += 1) {
    const sample = trail[index];
    const alpha = (index + 1) / trail.length * 0.28;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = COLORS_ART.player || '#2563EB';
    ctx.beginPath(); ctx.arc(sample.x, sample.y, ENTITY_RADII.player * 0.9, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // 炮塔（作者布置）与敌人（运行时波次）
  if (DEFENSE) {
    for (const tower of TOWERS) {
      ctx.fillStyle = COLORS_ART.metal || '#CBD5E1';
      ctx.beginPath(); ctx.arc(tower.x, tower.y, 16, 0, TAU); ctx.fill();
      ctx.fillStyle = COLORS_ART.edge || '#5B3A20';
      ctx.beginPath(); ctx.arc(tower.x, tower.y, 10, 0, TAU); ctx.fill();
      ctx.fillStyle = COLORS_ART.straw || '#E8B44A';
      ctx.fillRect(tower.x - 3, tower.y - 20, 6, 14);
    }
    for (const enemy of state.enemies) {
      ctx.fillStyle = COLORS_ART.rosette || '#6B3410';
      ctx.beginPath(); ctx.arc(enemy.x, enemy.y, 14, 0, TAU); ctx.fill();
      ctx.fillStyle = '#F87171';
      ctx.beginPath(); ctx.arc(enemy.x, enemy.y, 10, 0, TAU); ctx.fill();
      const total = DOC.project.rules.defend.enemyHp;
      const ratio = Math.max(0, Math.min(1, enemy.hp / total));
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.fillRect(enemy.x - 14, enemy.y - 24, 28, 4);
      ctx.fillStyle = '#22C55E';
      ctx.fillRect(enemy.x - 14, enemy.y - 24, 28 * ratio, 4);
    }
  }
  if (hitFlash > 0) hitFlash -= 1;
  const elapsed = state.tick / 60;
  const terminalText = state.terminal === null ? '' : ' · ' + reasonText(state.terminal.reason);
  if (DEFENSE) {
    const rules = DOC.project.rules.defend;
    setHud('血量 ' + Math.max(0, state.hp) + ' / ' + rules.hp +
      ' · 第 ' + Math.max(1, Math.min(rules.waves, state.wave)) + ' / ' + rules.waves + ' 波' +
      ' · 击杀 ' + state.killedEnemies + ' / ' + (rules.waves * rules.enemiesPerWave) +
      (paused ? ' · 已暂停' : '') + terminalText);
    if (!DOC_INTACT) return;
    if (state.terminal) status.textContent = '本局结束（' + reasonText(state.terminal.reason) + '）。按 R 重来。';
    else status.textContent = paused ? '点「开始/继续」后可用方向键移动躲开敌人。炮塔会自动开火。' : '进行中…';
    return;
  }
  if (JUMPCOUNT) {
    const cleared = terminal.reason === 'cleared';
    return {
      title: cleared ? '通关！' : '失败',
      line: '停在 ' + state.score + '（目标 ' + JUMP_LINE.target + '）· 跳了 ' + state.moves + ' 次 · 用时 ' + seconds + ' 秒' +
        (terminal.reason === 'defeated' ? ' · 位置不对或次数用完了' : terminal.reason === 'timeout' ? ' · 时间到了' : ''),
    };
  }
  if (TYPING) {
    const rules = DOC.project.rules.typing;
    const cleared = terminal.reason === 'cleared';
    return {
      title: cleared ? '通关！' : '失败',
      line: '打对 ' + state.collectedIds.size + ' / ' + rules.targetCount + ' 条 · 打错 ' + state.moves + ' 次 · 用时 ' + seconds + ' 秒' +
        (terminal.reason === 'timeout' ? ' · 时间到了' : ''),
    };
  }
  if (SEQUENCE) {
    const cleared = terminal.reason === 'cleared';
    return {
      title: cleared ? '通关！' : '失败',
      line: '按顺序完成 ' + state.collectedIds.size + ' / ' + SEQ_ITEMS.length + ' 个 · 走了 ' + state.moves + ' 步 · 用时 ' + seconds + ' 秒' +
        (DOC.project.rules.sequence.strictness === 'fail' ? ' · 踩错了顺序' : ''),
    };
  }
  if (BREAKOUT) {
    const cleared = terminal.reason === 'cleared';
    const left = BRICKS.length - state.collectedIds.size;
    return {
      title: cleared ? '通关！' : '失败',
      line: (cleared ? '把 ' + BRICKS.length + ' 块砖全打碎了' : '还剩 ' + left + ' 块砖') +
        (DOC.project.rules.breakout.match === 'prime' ? '（质数模式：打错砖会扣命）' : '') +
        ' · 碎砖 ' + state.collectedIds.size + ' · 剩余命 ' + Math.max(0, state.hp) + ' · 用时 ' + seconds + ' 秒',
    };
  }
  if (MAZE) {
    const reached = terminal.reason === 'goal';
    return {
      title: reached ? '通关！' : '失败',
      line: (reached ? '走到出口了' : '没走到出口') +
        ' · 走了 ' + state.moves + ' 步 · 钥匙 ' + state.collectedIds.size + ' / ' + MAZE_KEYS.length + ' · 用时 ' + seconds + ' 秒' +
        (terminal.reason === 'defeated' ? ' · 步数用完了' : ''),
    };
  }
  if (SOKOBAN) {
    const cleared = terminal.reason === 'cleared';
    const onGoal = state.boxes.filter(function (box) { return GOALS.some(function (goal) { return goal.col === box.col && goal.row === box.row; }); }).length;
    return {
      title: cleared ? '通关！' : '失败',
      line: (cleared ? '把 ' + state.boxes.length + ' 个箱子全部推到位' : '还有 ' + (state.boxes.length - onGoal) + ' 个箱子没到位') +
        ' · 走了 ' + state.moves + ' 步 · 推动了 ' + state.pushes + ' 次 · 用时 ' + seconds + ' 秒' +
        (terminal.reason === 'defeated' ? ' · 步数用完了' : ''),
    };
  }
  if (PARKOUR) {
    const player = DOC.project.scene.entities.find(function (entity) { return entity.kind === 'player'; });
    const point = player ? state.positions.get(player.id) : null;
    const goalX = DOC.project.rules.parkour.goalX;
    const progress = point ? Math.max(0, Math.min(100, Math.round(point.x / goalX * 100))) : 0;
    setHud('终点 ' + goalX + ' · 已跑 ' + (point ? Math.round(point.x) : 0) + '（' + progress + '%）' +
      (paused ? ' · 已暂停' : '') + terminalText);
    if (!DOC_INTACT) return;
    if (state.terminal) status.textContent = '本局结束（' + reasonText(state.terminal.reason) + '）。按 R 重来。';
    else status.textContent = paused ? '点「开始/继续」，用方向键左右移动，上键/W/空格跳。' : '进行中…';
    return;
  }
  // 只有收集族有 goal；生存族走到这里会 undefined（以前就是这么崩的，所以显式判空）
  const goalRule = SURVIVE ? null : DOC.project.rules.goal;
  const goalLabel = goalRule === null ? ''
    : goalRule.mode === 'exactly' ? '正好 ' + goalRule.targetScore + '（多了就爆）' : '目标 ' + goalRule.targetScore;
  setHud(SURVIVE
    ? '坚持 ' + elapsed.toFixed(1) + ' / ' + SURVIVE_SECONDS + ' 秒' + (paused ? ' · 已暂停' : '') + terminalText
    : '得分 ' + state.score + ' / ' + goalLabel +
      ' · 时间 ' + state.tick + ' tick' + (paused ? ' · 已暂停' : '') + terminalText);
  if (!DOC_INTACT) return; // 完整性错误提示优先，不被每帧状态覆盖
  if (state.terminal) {
    status.textContent = '本局结束（' + reasonText(state.terminal.reason) + '）。按 R 重来。';
  }
  else status.textContent = paused ? '点击「开始/继续」后可用方向键或 WASD 移动。' : '进行中…';
}

// ---- 通关结算：所有玩法共用一块面板 ----
const WIN_REASONS = ['win', 'survived', 'goal', 'cleared'];
function resultSummary() {
  const terminal = state.terminal;
  const seconds = (state.tick / 60).toFixed(1);
  if (DEFENSE) {
    const rules = DOC.project.rules.defend;
    const cleared = terminal.reason === 'cleared';
    return {
      title: cleared ? '通关！' : '失败',
      line: (cleared ? '守住 ' + rules.waves + ' 波敌人' : '在第 ' + state.wave + ' 波倒下了') +
        ' · 击杀 ' + state.killedEnemies + ' 个 · 剩余血量 ' + Math.max(0, state.hp) + ' / ' + rules.hp +
        ' · 用时 ' + seconds + ' 秒',
    };
  }
  if (JUMPCOUNT) {
    const cleared = terminal.reason === 'cleared';
    return {
      title: cleared ? '通关！' : '失败',
      line: '停在 ' + state.score + '（目标 ' + JUMP_LINE.target + '）· 跳了 ' + state.moves + ' 次 · 用时 ' + seconds + ' 秒' +
        (terminal.reason === 'defeated' ? ' · 位置不对或次数用完了' : terminal.reason === 'timeout' ? ' · 时间到了' : ''),
    };
  }
  if (TYPING) {
    const rules = DOC.project.rules.typing;
    const cleared = terminal.reason === 'cleared';
    return {
      title: cleared ? '通关！' : '失败',
      line: '打对 ' + state.collectedIds.size + ' / ' + rules.targetCount + ' 条 · 打错 ' + state.moves + ' 次 · 用时 ' + seconds + ' 秒' +
        (terminal.reason === 'timeout' ? ' · 时间到了' : ''),
    };
  }
  if (SEQUENCE) {
    const cleared = terminal.reason === 'cleared';
    return {
      title: cleared ? '通关！' : '失败',
      line: '按顺序完成 ' + state.collectedIds.size + ' / ' + SEQ_ITEMS.length + ' 个 · 走了 ' + state.moves + ' 步 · 用时 ' + seconds + ' 秒' +
        (DOC.project.rules.sequence.strictness === 'fail' ? ' · 踩错了顺序' : ''),
    };
  }
  if (BREAKOUT) {
    const cleared = terminal.reason === 'cleared';
    const left = BRICKS.length - state.collectedIds.size;
    return {
      title: cleared ? '通关！' : '失败',
      line: (cleared ? '把 ' + BRICKS.length + ' 块砖全打碎了' : '还剩 ' + left + ' 块砖') +
        (DOC.project.rules.breakout.match === 'prime' ? '（质数模式：打错砖会扣命）' : '') +
        ' · 碎砖 ' + state.collectedIds.size + ' · 剩余命 ' + Math.max(0, state.hp) + ' · 用时 ' + seconds + ' 秒',
    };
  }
  if (MAZE) {
    const reached = terminal.reason === 'goal';
    return {
      title: reached ? '通关！' : '失败',
      line: (reached ? '走到出口了' : '没走到出口') +
        ' · 走了 ' + state.moves + ' 步 · 钥匙 ' + state.collectedIds.size + ' / ' + MAZE_KEYS.length + ' · 用时 ' + seconds + ' 秒' +
        (terminal.reason === 'defeated' ? ' · 步数用完了' : ''),
    };
  }
  if (SOKOBAN) {
    const cleared = terminal.reason === 'cleared';
    const onGoal = state.boxes.filter(function (box) { return GOALS.some(function (goal) { return goal.col === box.col && goal.row === box.row; }); }).length;
    return {
      title: cleared ? '通关！' : '失败',
      line: (cleared ? '把 ' + state.boxes.length + ' 个箱子全部推到位' : '还有 ' + (state.boxes.length - onGoal) + ' 个箱子没到位') +
        ' · 走了 ' + state.moves + ' 步 · 推动了 ' + state.pushes + ' 次 · 用时 ' + seconds + ' 秒' +
        (terminal.reason === 'defeated' ? ' · 步数用完了' : ''),
    };
  }
  if (PARKOUR) {
    const player = DOC.project.scene.entities.find(function (entity) { return entity.kind === 'player'; });
    const point = player ? state.positions.get(player.id) : null;
    const goalX = DOC.project.rules.parkour.goalX;
    return {
      title: terminal.reason === 'goal' ? '通关！' : '失败',
      line: terminal.reason === 'goal'
        ? '用时 ' + seconds + ' 秒 · 跑到 x=' + Math.round(point ? point.x : 0) + '（终点 ' + goalX + '）'
        : (terminal.reason === 'fell' ? '掉出画面了 · 用时 ' + seconds + ' 秒' : '超时了 · 用时 ' + seconds + ' 秒'),
    };
  }
  if (SURVIVE) {
    const seconds2 = DOC.project.rules.survive.seconds;
    const survived = terminal.reason === 'survived';
    return {
      title: survived ? '通关！' : '失败',
      line: (survived ? '坚持满 ' + seconds2 + ' 秒' : '坚持了 ' + seconds + ' 秒（目标 ' + seconds2 + ' 秒）') +
        (SHOOTER ? ' · 挨了 ' + shotsFired + ' 发子弹中的 ' + shotsHit + ' 发' : '') +
        (terminal.reason === 'hit' ? ' · 被子弹打中' : terminal.reason === 'caught' ? ' · 被抓住' : ''),
    };
  }
  const collected = state.collectedIds.size;
  const target = DOC.project.rules.goal.targetScore;
  const overshot = DOC.project.rules.goal.mode === 'exactly' && state.score > target;
  return {
    title: terminal.reason === 'win' ? '通关！' : '失败',
    line: '得分 ' + state.score + ' / ' + (DOC.project.rules.goal.mode === 'exactly' ? '正好 ' + target : target) +
      ' · 收下 ' + collected + ' 个奖励 · 用时 ' + seconds + ' 秒' +
      (overshot ? ' · 多拿了 ' + (state.score - target) + ' 分，爆了' : '') +
      (terminal.reason === 'caught' ? ' · 被抓住' : terminal.reason === 'timeout' ? ' · 超时' : ''),
  };
}
let resultShown = false;
let touchpadElement = null;
function syncResult() {
  const terminal = state.terminal;
  if (terminal === null) {
    if (resultShown) { resultPanel.hidden = true; resultShown = false; }
    return;
  }
  if (resultShown) return;
  const summary = resultSummary();
  const isWin = WIN_REASONS.indexOf(terminal.reason) >= 0;
  saveRun(currentScore());
  clearStore(RESUME_KEY);
  refreshBestLine();
  resultBadge.textContent = isWin ? '🎉' : '💥';
  resultTitle.textContent = summary.title;
  resultLine.textContent = summary.line;
  resultPanel.hidden = false;
  resultShown = true;
  setTouchpadVisible(false);
}
function dismissResult() { resultPanel.hidden = true; resultShown = true; setTouchpadVisible(true); }
againButton.addEventListener('click', function () {
  resultPanel.hidden = true; resultShown = false; setTouchpadVisible(true); resetButton.click();
});
dismissButton.addEventListener('click', dismissResult);
if (shareButton !== null && codeBox !== null) {
  shareButton.addEventListener('click', function () {
    const code = challengeCode();
    if (code === null) { codeBox.textContent = '这份作品没有可用的作品 id，无法生成挑战码。'; return; }
    codeBox.textContent = code;
    codeBox.hidden = false;
    // 能复制就顺手复制；不能复制（无权限/无 API）也让码显示出来，孩子可以手抄
    try {
      if (navigator !== undefined && typeof navigator.clipboard === 'object' && navigator.clipboard !== null) {
        navigator.clipboard.writeText(code).catch(function () {});
      }
    } catch (error) { /* 忽略 */ }
  });
}
if (peerButton !== null && peerInput !== null && peerResult !== null) {
  peerButton.addEventListener('click', function () {
    const raw = String(peerInput.value || '').trim();
    if (raw === '') { peerResult.textContent = '先把朋友的挑战码粘进来。'; return; }
    let decoded;
    try { decoded = decodeSaveCode(raw); }
    catch (error) {
      const reason = error && error.code === 'E_CODE_CHECKSUM' ? '码不完整（可能复制时丢了字符）'
        : error && error.code === 'E_CODE_VERSION' ? '这个码不是当前版本的游戏生成的'
        : error && error.code === 'E_CODE_SHAPE' ? '这看起来不像一个挑战码'
        : '这个码读不出来';
      peerResult.textContent = reason;
      return;
    }
    if (GAME_ID === null || decoded.game !== GAME_ID) {
      peerResult.textContent = '这个码是另一份游戏生成的，只对那份游戏有效。';
      return;
    }
    const mine = record.best;
    const theirs = decoded.score;
    if (mine === null) { peerResult.textContent = '朋友的成绩：' + describeScore(theirs) + '。你还没通关，先试试。'; return; }
    const verdict = compareScores(mine, theirs);
    peerResult.textContent = '朋友 ' + describeScore(theirs) + ' · 你 ' + describeScore(mine) + ' · ' +
      (verdict === 'a' ? '你更厉害！' : verdict === 'b' ? '朋友更快，再来一次？' : '打成平手。');
  });
}
if (resumeButton !== null) {
  resumeButton.addEventListener('click', function () {
    if (applyResume(loadResume())) {
      paused = false;
      resumeButton.hidden = true;
      draw();
    }
  });
}

/** 真实输入路径：按住用 held，只点一下用缓冲（0.4 秒内有效）。runScript 不走这里，保持纯净。 */
function consumeBuffered() {
  if (bufferedDirection !== null) {
    bufferedTicks -= 1;
    if (bufferedTicks <= 0) bufferedDirection = null;
  }
  if (held.x !== 0 || held.y !== 0) return held;
  return bufferedDirection || held;
}
function frame(now) {
  if (!paused) {
    const delta = lastFrame === null ? 0 : Math.min(0.25, (now - lastFrame) / 1000);
    accumulator += delta;
    let steps = 0;
    while (accumulator >= STEP && steps < 5) {
      accumulator -= STEP;
      const movesBefore = state.moves;
      tickOnce(consumeBuffered());
      if (bufferedDirection !== null && state.moves !== movesBefore) { bufferedDirection = null; bufferedTicks = 0; }
      steps += 1;
    }
    if (steps === 5) accumulator = 0;
  }
  lastFrame = now;
  syncResult();
  draw();
  requestAnimationFrame(frame);
}

refreshBestLine();
if (resumeButton !== null) {
  const pending = loadResume();
  if (pending !== null && state.terminal === null) resumeButton.hidden = false;
}
if (!DOC_INTACT) {
  paused = true;
  startButton.disabled = true;
  status.textContent = '内嵌文档与平台构建不一致，已禁止开始（文件可能被改动）。';
} else {
  status.textContent = '点击「开始/继续」后可用方向键或 WASD 移动。';
}
/**
 * 输入处理：键盘事件同时绑在**画布和文档**上。
 *
 * 只绑画布是个真实的坑：页面刚打开时焦点还在 body 上，孩子按方向键什么也不会发生；
 * 打字游戏更严重——不点一下画布就一个字都打不进去。表现就是"卡死了"。
 * 两个 listener 走同一个处理函数，所以逻辑只有一份。
 */
function handleKeyDown(event) {
  // 打字族：字母/数字/空格/退格都直接送给 runtime；方向键不拦截（留给页面滚动）
  if (TYPING_INPUT) {
    const raw = String(event.key || '');
    if (raw === 'Backspace' || raw === ' ' || /^[A-Za-z0-9]$/.test(raw)) {
      event.preventDefault();
      if (paused && state.terminal === null && DOC_INTACT) { ensureAudio(); paused = false; }
      if (state.status === 'running') {
        const result = stepTick(state, { key: raw });
        state = result.state;
        events.push(...result.events);
        for (const item of result.events) playEventSound(item);
        if (state.terminal !== null) saveResume();
        draw();
      }
      return;
    }
  }
  const key = String(event.key || '').toLowerCase();
  if (['arrowleft', 'arrowright', 'arrowup', 'arrowdown', 'a', 'd', 'w', 's'].includes(key)) {
    event.preventDefault();
    keys.add(key);
    // 按方向键即开始：避免「按钮没点 / 焦点丢了」被误认为"不能移动"
    if (paused && state.terminal === null && DOC_INTACT) {
      ensureAudio();
      paused = false;
    }
    refreshHeld();
    // 记下这一下，等节拍到了再消费（0.4 秒内有效，过期就丢）
    if (held.x !== 0 || held.y !== 0) { bufferedDirection = { x: held.x, y: held.y }; bufferedTicks = 24; }
  }
}
function handleKeyUp(event) {
  keys.delete(String(event.key || '').toLowerCase());
  refreshHeld();
}
canvasElement.addEventListener('pointerdown', () => { canvasElement.focus(); });
setupTouchpad();
// 键盘只绑 document 一处：绑两处（画布 + document）时，画布上的按键会冒泡到 document，
// 同一次按键被处理两遍 —— 打字游戏会一个字进两次，直接打不出词。
// 绑 document 同时解决了"焦点不在画布上就卡死"的老问题。
document.addEventListener('keydown', handleKeyDown);
document.addEventListener('keyup', handleKeyUp);
/**
 * 触屏手柄：把触摸翻译成**同一套键盘事件**，复用 handleKeyDown/handleKeyUp。
 *
 * 为什么不另写一套输入逻辑：那样等于给游戏开了第二条输入通道，
 * 浏览器与 Node 的事件序列就可能对不上（C-7 的 parity 就是靠"只有一条通道"保住的）。
 * 这里只是"人造一次 keydown/keyup"，之后的处理与真键盘完全一致。
 */
/** 结算面板弹出时收起手柄：它是 fixed + z-index:20，会盖住弹窗按钮 */
function setTouchpadVisible(visible) {
  if (touchpadElement === null || touchpadElement === undefined) return;
  touchpadElement.style.display = visible ? '' : 'none';
}
function setupTouchpad() {
  const pad = document.getElementById('touchpad');
  if (pad === null || pad === undefined) return;
  const isTouch = (typeof window !== 'undefined' && ('ontouchstart' in window || (navigator && navigator.maxTouchPoints > 0)));
  if (!isTouch) return;
  touchpadElement = pad;
  pad.hidden = false;
  // 打字族要多一行放"点这里打字"；其余族只有方向键（两行就够，别留空行）
  pad.style.gridTemplateRows = TYPING_INPUT ? 'repeat(3, 56px)' : 'repeat(2, 56px)';
  for (const button of pad.querySelectorAll('.pad[data-key]')) {
    const key = String(button.dataset.key);
    const press = (event) => {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      handleKeyDown({ key: key, preventDefault: function () {} });
      // 手柄自身不该抢焦点，否则打字框会失焦
      if (button.blur) button.blur();
    };
    const release = (event) => {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      // 轻点（touchstart+touchend 落在同一帧）也必须真的走一格：
      // 抬指前把方向留在缓冲区里，下一帧由 consumeBuffered() 消费。键盘用的是同一套缓冲。
      const index = ['arrowleft', 'arrowright', 'arrowup', 'arrowdown'].indexOf(key);
      if (index >= 0) {
        bufferedDirection = { x: index === 0 ? -1 : index === 1 ? 1 : 0, y: index === 2 ? -1 : index === 3 ? 1 : 0 };
        bufferedTicks = 24;
      }
      handleKeyUp({ key: key, preventDefault: function () {} });
    };
    button.addEventListener('touchstart', press, { passive: false });
    button.addEventListener('touchend', release, { passive: false });
    button.addEventListener('touchcancel', release, { passive: false });
    // 鼠标/触控笔的点击也走同一条路（桌面调试时用）
    button.addEventListener('mousedown', press);
    button.addEventListener('mouseup', release);
    button.addEventListener('mouseleave', release);
  }
  // 打字族：手机上必须有"能唤起系统键盘"的输入框
  if (TYPING_INPUT) {
    const typeButton = document.getElementById('pad-type');
    const typeInput = document.getElementById('pad-input');
    if (typeButton !== null && typeInput !== null) {
      typeButton.hidden = false;
      typeButton.addEventListener('click', () => {
        typeInput.hidden = false;
        typeButton.hidden = true;
        typeInput.focus();
      });
      // 输入框只做"敲哪个键"的载体：keydown 会冒泡到 document，被统一处理
      typeInput.addEventListener('blur', () => {
        if (String(typeInput.value || '') === '') { typeInput.hidden = true; typeButton.hidden = false; }
      });
    }
  }
}
// 点页面任何地方都把焦点还给画布，但不抢输入框（题组之类的）
document.addEventListener('pointerdown', event => {
  const target = event && event.target;
  const tag = target && target.tagName ? String(target.tagName).toLowerCase() : '';
  if (tag === 'input' || tag === 'textarea') return;
  canvasElement.focus();
});
function loseFocus() {
  keys.clear(); held = { x: 0, y: 0 }; paused = true;
  saveResume();
  draw();
  // 说清"为什么停了"，否则孩子只会觉得卡死
  if (state.terminal === null && DOC_INTACT) status.textContent = '已暂停（窗口失去焦点）。按方向键或点「开始/继续」继续。';
}
canvasElement.addEventListener('blur', loseFocus);
window.addEventListener('blur', loseFocus);
document.addEventListener('visibilitychange', () => { if (document.hidden) loseFocus(); });
startButton.addEventListener('click', () => { ensureAudio(); paused = false; canvasElement.focus(); });
soundButton.addEventListener('click', () => {
  soundOn = !soundOn;
  soundButton.textContent = '音效：' + (soundOn ? '开' : '关');
  if (soundOn) { ensureAudio(); blip(880, 880, 0.05, 'sine', 0.08); }
});
resetButton.addEventListener('click', () => {
  state = rehydrate(INITIAL); events = []; keys.clear(); held = { x: 0, y: 0 }; paused = true; accumulator = 0; lastFrame = null; draw();
});
window.addEventListener('keydown', event => { if (String(event.key).toLowerCase() === 'r') { resetButton.click(); } });

// 供无头验收使用：按段执行固定输入（与 Node 侧 CC-SMOKE-01 完全相同的驱动方式）
window.__m0 = {
  runScript(segments) {
    state = rehydrate(INITIAL);
    events = [];
    keys.clear(); held = { x: 0, y: 0 }; paused = true; accumulator = 0; lastFrame = null;
    const collected = [];
    for (const segment of segments) {
      for (let index = 0; index < segment.ticks; index += 1) {
        if (state.status !== 'running') break;
        const result = tickOnce({ x: Math.sign(segment.x), y: Math.sign(segment.y) });
        if (result === null) break;
        collected.push.apply(collected, result.events);
      }
      if (state.status !== 'running') break;
    }
    return { events: collected, state: snapshotRun(state) };
  },
  snapshot() { return snapshotRun(state); },
  reset() { resetButton.click(); },
  constants() { return { STEP: STEP, kinds: KIND_DRAW_ORDER }; },
  held() { return { x: held.x, y: held.y }; },
  sound() { return soundOn; },
  // 预览用：按指定主题绘制一件素材（与游戏内完全同一份实现，无第二套画法）
  drawPreview(themeId, kind, x, y, radius, variantId) {
    const previous = COLORS_ART;
    COLORS_ART = artColors(themeId, null);
    drawArt(canvasElement.getContext('2d'), kind, x, y, radius, '', false, variantId);
    COLORS_ART = previous;
  },
  variants() { return (ART.variants || []).map(variant => ({ variantId: variant.variantId, name: variant.name, accessories: variant.accessories })); },
  // 只画一件配件（配件槽展示用），与游戏内同一份 drawArt 逻辑
  // 实时预览：把"正在画的零件"直接叠到角色身上（与正式渲染同一份 drawArt）
  // 画到任意 2D 上下文：涂鸦面板的"描图底"就用这个，保证与游戏内同一份 drawArt
  renderTo(ctx, themeId, kind, x, y, radius, extraParts) {
    const previous = COLORS_ART;
    COLORS_ART = artColors(themeId, null);
    drawArt(ctx, kind, x, y, radius, '', false, null, extraParts);
    COLORS_ART = previous;
    return true;
  },
  // 配件在 100×100 空间里的包围盒中心（面板用来提示"帽子画在这附近"）
  accessoryAnchors() {
    const result = [];
    for (const id of Object.keys(ART.accessories || {})) {
      const item = ART.accessories[id];
      let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
      for (const part of item.parts) {
        let points = [];
        if (part.points) points = part.points;
        else if (part.op === 'circle') points = [[part.cx - part.r, part.cy - part.r], [part.cx + part.r, part.cy + part.r]];
        else if (part.op === 'ellipse') points = [[part.cx - part.rx, part.cy - part.ry], [part.cx + part.rx, part.cy + part.ry]];
        else if (part.op === 'rect') points = [[part.x, part.y], [part.x + part.w, part.y + part.h]];
        else if (part.op === 'line') points = [[part.x1, part.y1], [part.x2, part.y2]];
        for (const point of points) {
          minX = Math.min(minX, point[0]); minY = Math.min(minY, point[1]);
          maxX = Math.max(maxX, point[0]); maxY = Math.max(maxY, point[1]);
        }
      }
      if (minX > maxX) continue;
      result.push({ id: id, slot: item.slot, name: item.name, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 });
    }
    return result;
  },
  drawAdHoc(themeId, kind, x, y, radius, extraParts) {
    const previous = COLORS_ART;
    COLORS_ART = artColors(themeId, null);
    drawArt(canvasElement.getContext('2d'), kind, x, y, radius, '', false, null, extraParts);
    COLORS_ART = previous;
  },
  palette() { return ART.palette; },
  drawAccessory(accessoryId, x, y, radius) {
    const item = (ART.accessories || {})[accessoryId];
    if (!item) return false;
    drawArt(canvasElement.getContext('2d'), 'player', x, y, radius, '', false,
      { variantId: 'accessory-only', accessories: [accessoryId], paletteOverrides: {} });
    return true;
  },
  packInfo() { return { packId: ART.packId, licence: ART.licence, kinds: Object.keys(ART.entities), scale: ART_SCALE, variants: (ART.variants || []).length, accessories: Object.keys(ART.accessories || {}) }; },
  toggleSound() { soundButton.click(); },
  playing() { return state.status; },
  paused() { return paused; },
  press(key) { keys.add(String(key).toLowerCase()); refreshHeld(); },
  release(key) { keys.delete(String(key).toLowerCase()); refreshHeld(); },
  blur() { keys.clear(); held = { x: 0, y: 0 }; paused = true; },
};

let lastFrame = null;
let accumulator = 0;
draw();
requestAnimationFrame(frame);
`;

/**
 * 播放器脚本会 getElementById 的全部元素。
 * 素材页（out/draw.html / out/preview.html）复用同一份播放器脚本，但它们不展示存档/分享控件，
 * 所以必须把这些元素以隐藏占位的形式补齐——否则脚本第一行就抛错（L1-07 就是抓这个的）。
 */
export const PLAYER_ELEMENT_IDS = [
  'play-canvas', 'hud', 'status', 'start', 'reset', 'sound',
  'result', 'result-badge', 'result-title', 'result-line', 'again', 'dismiss',
  'share-code', 'code-box', 'peer-code', 'peer-go', 'peer-result', 'best-line', 'resume',
  // 触屏手柄：素材页复用同一份播放器脚本，所以这三个元素也要在（隐藏占位即可）
  'touchpad', 'pad-type', 'pad-input',
] as const;
/** 素材页用的隐藏占位：让复用播放器脚本的页面也满足"引用即存在" */
export function hiddenPlayerElements(): string {
  // play-canvas 必须是真 canvas：播放器脚本首帧就调 getContext，
  // 用 <span> 占位会直接抛错，把后面所有脚本（含画板自己的逻辑）一起打死。
  return PLAYER_ELEMENT_IDS
    .map(id => (id === 'play-canvas'
      ? `<canvas id="${id}" width="960" height="540" hidden></canvas>`
      : `<span id="${id}" hidden></span>`))
    .join('');
}

/** 玩法族 → 浏览器侧的步进函数名。裁剪后每个包里只有其中一个，所以不能写成三元链。 */
const STEP_FUNCTION: Readonly<Record<Document['runtimeVersion'], string>> = {
  'collect-chase@1': 'stepRun',
  'survive@1': 'stepSurvive',
  'survive-shooter@1': 'stepSurvive',
  'parkour@1': 'stepParkour',
  'defense@1': 'stepDefense',
  'sokoban@1': 'stepSokoban',
  'breakout@1': 'stepBreakout',
  'maze@1': 'stepMaze',
  'sequence@1': 'stepSequence',
  'typing@1': 'stepTyping',
  'jumpcount@1': 'stepJumpcount',
};
export interface RenderOptions {
  readonly document: Document;
  /** 省略时按文档的 runtimeVersion 只内联它需要的那个引擎（体积减半） */
  readonly bundle?: BrowserBundle;
  readonly playable: PlayableRun;
  readonly title?: string;
  readonly palettes?: readonly ThemePalette[];
  readonly art?: EmbeddedArt;
  /** 显式指定贴花（测试用）；省略时从素材包里的孩子笔画自动生成 */
  readonly decal?: Decal | null;
}
/** 生成自包含 HTML。内容只取决于入参，不含时间戳/随机数。 */
export function renderHtml(options: RenderOptions): string {
  const { document, playable } = options;
  const bundle = options.bundle ?? buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  const recipeTitle = document.project.title;
  const title = options.title ?? `Nodon M0 · ${recipeTitle}`;
  const canonical = { doc: canonicalJson(document), initial: canonicalJson(playable.initial) };
  const palettes = options.palettes ?? loadThemePalettes();
  const art = options.art ?? loadEmbeddedArt();
  // 贴花：把孩子的笔画烘成 12×12 的整数网格（纯数字，不是位图），进播放器后只画 fillRect
  const decal = options.decal === undefined ? buildDecal(art) : options.decal;
  // 孩子笔迹 → 当前画风的笔触（只烘这一种，体积 ∝ 一种风格）
  const artStyle = document.project.presentation.artStyle;
  const penStrokes = (artStyle === 'doodle' || artStyle === 'line' || artStyle === 'ink' || artStyle === 'sketch')
    ? buildPenStrokes(art, artStyle as PenStyle)
    : null;
  const script = `(function(){\n'use strict';\n${bundle.script}\n${PLAYER_SCRIPT(document, playable.initial, canonical, palettes, art, decal, penStrokes)}\n})();`;
  if (/https?:\/\//.test(script)) throw new Error('E_HTML_EXTERNAL_URL');
  const style = [
    ':root{color-scheme:light}',
    'body{margin:0;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#F5F3EE;color:#1F2937}',
    'main{max-width:1000px;margin:0 auto;padding:16px}',
    'h1{font-size:18px;margin:0 0 8px}',
    'canvas{width:100%;max-width:960px;aspect-ratio:16/9;border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,.12);outline:none;display:block}',
    'canvas:focus{box-shadow:0 0 0 3px #2563EB55,0 2px 12px rgba(0,0,0,.12)}',
    'p{font-size:14px;line-height:1.6;margin:8px 0}',
    'button{font-size:14px;padding:8px 14px;margin:8px 8px 0 0;border-radius:8px;border:1px solid #D1D5DB;background:#fff;cursor:pointer}',
    'button:hover{background:#F3F4F6}',
    '#hud{font-variant-numeric:tabular-nums;font-weight:600}',
    // 给固定手柄留出空间，内容不会被盖住
    'main{padding-bottom:210px}',
    // 矮屏（手机横屏）：画布按可视高度收缩，别让手柄压在棋盘正中
    '@media (max-height:520px){canvas{max-height:58vh;width:auto;margin:0 auto;display:block}'
      + '.touchpad{grid-template-columns:repeat(3,48px);grid-template-rows:repeat(3,48px);right:6px;bottom:6px}'
      + 'main{padding-bottom:170px}h1{font-size:15px;margin:0 0 4px}p{font-size:12px;margin:4px 0}}',
    // 触屏手柄：只在触屏设备出现（JS 去掉 hidden）。touch-action:none 防止按住时页面滚动
    // 固定右下角：手机上必须"随时够得着"，又不能挡住棋盘中间（拇指可达区也在这里）
    '.touchpad{position:fixed;right:10px;bottom:10px;z-index:20;'
      + 'display:grid;grid-template-columns:repeat(3,56px);grid-template-rows:repeat(2,56px);gap:5px;'
      + 'padding:7px;border-radius:16px;background:rgba(255,255,255,.86);box-shadow:0 6px 24px rgba(0,0,0,.18);'
      + 'touch-action:none;user-select:none}',
    '.touchpad[hidden]{display:none}',
    '.touchpad .pad{border:3px solid #D1D5DB;border-radius:14px;background:#fff;font-size:20px;color:#374151;'
      + 'touch-action:none;-webkit-tap-highlight-color:transparent}',
    '.touchpad .pad:active{background:#E5E7EB}',
    '.touchpad .pad[data-key="arrowup"]{grid-area:1/2}',
    '.touchpad .pad[data-key="arrowleft"]{grid-area:2/1}',
    '.touchpad .pad[data-key="arrowdown"]{grid-area:2/2}',
    '.touchpad .pad[data-key="arrowright"]{grid-area:2/3}',
    '.touchpad .pad.wide{grid-area:3/1/4/4;font-size:16px;font-weight:600}',
    '.pad-input{grid-area:3/1/4/4;font-size:18px;padding:10px;border:3px solid #2563EB;border-radius:12px;'
      + 'width:100%;box-sizing:border-box}',
    '#status{color:#4B5563}',
    '.share{margin-top:14px;padding:12px;border:1px solid #E5E7EB;border-radius:10px;background:#fff}',
    '.share .row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
    '.share input{flex:1 1 260px;font-size:13px;padding:8px 10px;border:1px solid #D1D5DB;border-radius:8px}',
    '.code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;word-break:break-all;'
      + 'background:#F9FAFB;border:1px dashed #D1D5DB;border-radius:8px;padding:8px;user-select:all}',
    '.result{position:fixed;inset:0;background:rgba(31,41,55,.45);display:flex;align-items:center;justify-content:center;padding:16px}',
    '.result[hidden]{display:none}',
    '.result .card{background:#fff;border-radius:16px;padding:22px 26px;max-width:420px;width:100%;box-shadow:0 12px 40px rgba(0,0,0,.25);text-align:center}',
    '.result .card p{margin:6px 0}',
    '.result #result-badge{font-size:42px;line-height:1;margin:0 0 6px}',
    '.result h2{font-size:20px;margin:0 0 6px}',
    '.result #result-line{color:#4B5563;font-size:14px}',
    '.result .row{display:flex;gap:10px;justify-content:center;margin-top:16px}',
    '.result button{font-size:14px;padding:9px 16px;border-radius:9px;border:1px solid #D1D5DB;background:#fff;cursor:pointer}',
    '.result #again{background:#2563EB;border-color:#2563EB;color:#fff}',
  ].join('');
  return [
    '<!DOCTYPE html>',
    '<html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<title>${escapeHtml(title)}</title>`,
    `<style>${style}</style>`,
    '</head><body><main>',
    `<h1>${escapeHtml(title)}</h1>`,
    '<canvas id="play-canvas" width="960" height="540" tabindex="0" aria-label="游戏画面"></canvas>',
    '<div id="touchpad" class="touchpad" hidden>',
    '  <button class="pad" data-key="arrowup" type="button" aria-label="上">▲</button>',
    '  <button class="pad" data-key="arrowleft" type="button" aria-label="左">◀</button>',
    '  <button class="pad" data-key="arrowdown" type="button" aria-label="下">▼</button>',
    '  <button class="pad" data-key="arrowright" type="button" aria-label="右">▶</button>',
    '  <button id="pad-type" class="pad wide" type="button" hidden>点这里打字</button>',
    '  <input id="pad-input" class="pad-input" type="text" inputmode="text" autocomplete="off"',
    '         autocapitalize="off" autocorrect="off" spellcheck="false" hidden aria-label="打字输入" />',
    '</div>',
    '<p id="hud" aria-live="polite"></p>',
    '<p id="status" aria-live="polite"></p>',
    '<button id="start" type="button">开始/继续</button>',
    '<button id="reset" type="button">重来</button>',
    '<button id="sound" type="button">音效：开</button>',
    '<div id="result" class="result" hidden>',
    '  <div class="card">',
    '    <p id="result-badge"></p>',
    '    <h2 id="result-title"></h2>',
    '    <p id="result-line"></p>',
    '    <p id="code-box" class="code" hidden></p>',
    '    <div class="row">',
    '      <button id="again" type="button">再玩一次</button>',
    '      <button id="dismiss" type="button">看看画面</button>',
    '      <button id="share-code" type="button">生成挑战码</button>',
    '    </div>',
    '  </div>',
    '</div>',
    '<section class="share">',
    '  <p id="best-line"></p>',
    '  <div class="row">',
    '    <button id="resume" type="button" hidden>继续上次</button>',
    '  </div>',
    '  <div class="row">',
    '    <input id="peer-code" type="text" placeholder="粘贴朋友的挑战码" autocomplete="off" spellcheck="false">',
    '    <button id="peer-go" type="button">比一比</button>',
    '  </div>',
    '  <p id="peer-result"></p>',
    '</section>',
    '<p>方向键或 WASD 移动；失去焦点会自动暂停。本文件是单文件、离线可玩，不含任何外部请求；成绩只存在这台设备上。</p>',
    '</main>',
    `<script>const canvasElement=document.getElementById('play-canvas');const hud=document.getElementById('hud');const status=document.getElementById('status');const startButton=document.getElementById('start');const resetButton=document.getElementById('reset');\n${script}</script>`,
    '</body></html>',
  ].join('\n');
}
function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
