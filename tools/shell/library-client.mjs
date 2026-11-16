/**
 * 浏览器侧「我的内容库」——被 make-shell 内联进主页。
 *
 * 为什么单独成文件：主页脚本已经很长，把这块拆出来既能单独读，也避免每次改动都在
 * 一个巨大的模板字符串里做手术（历史上两次语法错都是这么来的）。
 *
 * 三类内容的复用含义不同，必须分开说清：
 *   词表 → 完整可复用（题组本身就是数据）
 *   关卡 → 存"原句 + 参数"，复用 = 按同样输入再生成一次（确定性保证结果一致）
 *   画作 → 存笔画，生成游戏时带给服务端，作为素材并用（贴花 + 笔触画风）
 */
export const LIBRARY_CLIENT = String.raw`
// ---- 我的内容库 ----
const LIB_KEY = 'nodon.library.v1';
const DRAW_KEY = 'nodon.draw.v1';
const LIB_LIMITS = { words: 20, wordsPerSet: 30, levels: 20, drawings: 12, strokesPerDrawing: 80, pointsPerStroke: 240, nameChars: 20 };
let library = loadLibrary();
let lastGeneration = null;

function fingerprintOf(text) {
  let first = 0x811c9dc5, second = 0x01000193;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = (second + code * (index + 1)) >>> 0;
  }
  return first.toString(16).padStart(8, '0') + second.toString(16).padStart(8, '0');
}
function cleanName(name, fallback) {
  const trimmed = String(name || '').trim();
  return (trimmed.length === 0 ? fallback : trimmed).slice(0, LIB_LIMITS.nameChars);
}
function normalizeWords(items) {
  const output = [];
  for (const raw of items || []) {
    const token = String(raw || '').trim();
    if (token.length === 0) continue;
    const valid = /^[A-Za-z0-9 ]+$/.test(token) || /^[^=]{1,8}=[A-Za-z0-9 ]+$/.test(token);
    if (!valid || output.indexOf(token) >= 0) continue;
    output.push(token);
    if (output.length >= LIB_LIMITS.wordsPerSet) break;
  }
  return output;
}
function loadLibrary() {
  try {
    const raw = JSON.parse(window.localStorage.getItem(LIB_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      return {
        version: 1,
        words: Array.isArray(raw.words) ? raw.words : [],
        levels: Array.isArray(raw.levels) ? raw.levels : [],
        drawings: Array.isArray(raw.drawings) ? raw.drawings : [],
      };
    }
  } catch (error) { /* 忽略 */ }
  return { version: 1, words: [], levels: [], drawings: [] };
}
function saveLibrary() {
  try { window.localStorage.setItem(LIB_KEY, JSON.stringify(library)); return true; }
  catch (error) { setLibNote('存不下（本机存储已满）：先删掉几条再试。'); return false; }
}
function setLibNote(text) {
  const node = document.getElementById('lib-note');
  if (node) node.textContent = text;
}
function libAddWords(name, items) {
  const cleaned = normalizeWords(items);
  if (cleaned.length === 0) { setLibNote('词表是空的（汉字要写成 猫=mao 这种）。'); return null; }
  if (library.words.length >= LIB_LIMITS.words) { setLibNote('词表最多存 ' + LIB_LIMITS.words + ' 份。'); return null; }
  const id = 'w-' + fingerprintOf(cleaned.join('|'));
  if (library.words.some(function (entry) { return entry.id === id; })) { setLibNote('这份词表已经存过了。'); return null; }
  const entry = { id: id, name: cleanName(name, '词表 ' + (library.words.length + 1)), items: cleaned, createdAt: Date.now() };
  library = { version: 1, words: [entry].concat(library.words), levels: library.levels, drawings: library.drawings };
  saveLibrary(); renderLibrary();
  setLibNote('已存：' + entry.name);
  return entry;
}
function libAddLevel(input) {
  if (!input || !input.text) { setLibNote('没有原句，存不下。'); return null; }
  if (library.levels.length >= LIB_LIMITS.levels) { setLibNote('关卡最多存 ' + LIB_LIMITS.levels + ' 个。'); return null; }
  const id = 'l-' + fingerprintOf(input.text + '|' + JSON.stringify(input.edits || {}) + '|' + String(input.recipeId || ''));
  if (library.levels.some(function (entry) { return entry.id === id; })) { setLibNote('这一关已经存过了。'); return null; }
  const entry = {
    id: id, name: cleanName(input.name, '第 ' + (library.levels.length + 1) + ' 关'),
    text: input.text, edits: input.edits || {}, recipeId: String(input.recipeId || ''),
    semanticHash: String(input.semanticHash || ''), createdAt: Date.now(),
  };
  library = { version: 1, words: library.words, levels: [entry].concat(library.levels), drawings: library.drawings };
  saveLibrary(); renderLibrary();
  setLibNote('已存：' + entry.name + '（复用时会按同样输入再生成一次）');
  return entry;
}
function libAddDrawing(name, strokes) {
  const cleaned = [];
  for (const stroke of strokes || []) {
    const points = (stroke.points || [])
      .filter(function (point) { return Array.isArray(point) && point.length === 2 && isFinite(point[0]) && isFinite(point[1]); })
      .slice(0, LIB_LIMITS.pointsPerStroke);
    if (points.length < 2) continue;
    cleaned.push({ points: points, color: String(stroke.color || 'body'), width: Number(stroke.width || 2) });
    if (cleaned.length >= LIB_LIMITS.strokesPerDrawing) break;
  }
  if (cleaned.length === 0) { setLibNote('还没有笔画。'); return null; }
  if (library.drawings.length >= LIB_LIMITS.drawings) { setLibNote('画作最多存 ' + LIB_LIMITS.drawings + ' 份。'); return null; }
  const id = 'd-' + fingerprintOf(JSON.stringify(cleaned));
  if (library.drawings.some(function (entry) { return entry.id === id; })) { setLibNote('这幅画已经存过了。'); return null; }
  const entry = { id: id, name: cleanName(name, '画作 ' + (library.drawings.length + 1)), strokes: cleaned, createdAt: Date.now() };
  library = { version: 1, words: library.words, levels: library.levels, drawings: [entry].concat(library.drawings) };
  saveLibrary(); renderLibrary();
  setLibNote('已存：' + entry.name + '（生成游戏时会把这一笔带进去）');
  return entry;
}
function libRemove(kind, id) {
  if (kind === 'words') library = { version: 1, words: library.words.filter(function (entry) { return entry.id !== id; }), levels: library.levels, drawings: library.drawings };
  else if (kind === 'levels') library = { version: 1, words: library.words, levels: library.levels.filter(function (entry) { return entry.id !== id; }), drawings: library.drawings };
  else library = { version: 1, words: library.words, levels: library.levels, drawings: library.drawings.filter(function (entry) { return entry.id !== id; }) };
  saveLibrary(); renderLibrary();
  setLibNote('已删除。');
}
function rememberGeneration(payload, text) {
  if (!payload || payload.ok !== true) return;
  const words = payload.brief && Array.isArray(payload.brief.words) ? payload.brief.words : null;
  const artStyle = payload.brief && payload.brief.presentation ? payload.brief.presentation.artStyle : undefined;
  lastGeneration = {
    text: text,
    words: words,
    recipeId: String(payload.recipeId || ''),
    semanticHash: String(payload.semanticHash || ''),
    edits: artStyle ? { artStyle: artStyle } : {},
  };
}
function libCard(entry, meta, actions) {
  const card = document.createElement('div');
  card.className = 'libcard';
  const name = document.createElement('span');
  name.className = 'libname'; name.textContent = entry.name;
  const metaNode = document.createElement('div');
  metaNode.className = 'libmeta'; metaNode.textContent = meta;
  const row = document.createElement('div');
  row.className = 'librow';
  for (const action of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = action.label;
    if (action.className) button.className = action.className;
    button.addEventListener('click', action.run);
    row.appendChild(button);
  }
  card.appendChild(name); card.appendChild(metaNode); card.appendChild(row);
  return card;
}
async function generateWithDrawing(drawing) {
  setLibNote('正在用这幅画生成一个游戏…');
  try {
    const response = await fetch('/generate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: (ask && ask.value.trim()) || '做一个推箱子游戏', drawing: { name: drawing.name, strokes: drawing.strokes } }),
    });
    const payload = await response.json();
    if (payload.ok !== true) { setLibNote('生成失败：' + String(payload.reason || payload.error || '未知')); return; }
    setLibNote('已生成：' + String(payload.summary || '') + '（箱子/砖块上会用到你画的笔画）');
    window.open(encodeURI(payload.file), '_blank', 'noopener');
  } catch (error) { setLibNote('请求失败：' + error.message); }
}
async function regenerateLevel(entry) {
  setLibNote('正在按原句与参数重新生成…');
  try {
    const response = await fetch('/remix', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: entry.text, edits: entry.edits || {} }),
    });
    const payload = await response.json();
    if (payload.ok !== true) { setLibNote('生成失败：' + String(payload.reason || payload.error || '未知')); return; }
    const same = !entry.semanticHash || payload.semanticHash === entry.semanticHash;
    setLibNote('已重新生成 ' + String(payload.summary || '') + (same ? '（与存档一致）' : '（注意：与存档不一致）'));
    window.open(encodeURI(payload.file), '_blank', 'noopener');
  } catch (error) { setLibNote('请求失败：' + error.message); }
}
function renderLibrary() {
  const wordsBox = document.getElementById('lib-words');
  const levelsBox = document.getElementById('lib-levels');
  const drawingsBox = document.getElementById('lib-drawings');
  if (!wordsBox || !levelsBox || !drawingsBox) return;
  wordsBox.textContent = '';
  if (library.words.length === 0) wordsBox.innerHTML = '<p class="libempty">还没有词表。生成一个打字游戏后点「存这份词表」。</p>';
  for (const entry of library.words) {
    wordsBox.appendChild(libCard(entry, entry.items.join(' '), [
      { label: '用这份词表生成', className: 'primary', run: function () {
          ask.value = '打字游戏，用这些词：' + entry.items.join(' ');
          showTab('free'); ask.focus(); setLibNote('已填进输入框：按「生成游戏」。');
        } },
      { label: '删除', className: 'danger', run: function () { libRemove('words', entry.id); } },
    ]));
  }
  levelsBox.textContent = '';
  if (library.levels.length === 0) levelsBox.innerHTML = '<p class="libempty">还没有关卡。生成一次之后点「存这一关」。</p>';
  for (const entry of library.levels) {
    levelsBox.appendChild(libCard(entry, entry.text + ' · ' + entry.recipeId, [
      { label: '重新生成这一关', className: 'primary', run: function () { regenerateLevel(entry); } },
      { label: '删除', className: 'danger', run: function () { libRemove('levels', entry.id); } },
    ]));
  }
  drawingsBox.textContent = '';
  let draft = null;
  try { draft = JSON.parse(window.localStorage.getItem(DRAW_KEY) || 'null'); } catch (error) { draft = null; }
  if (draft && Array.isArray(draft.strokes) && draft.strokes.length > 0) {
    drawingsBox.appendChild(libCard({ name: (draft.name || '画板草稿') + '（刚画的）' }, draft.strokes.length + ' 笔 · 来自画板', [
      { label: '带进新游戏', className: 'primary', run: function () { generateWithDrawing(draft); } },
      { label: '存进内容库', run: function () { libAddDrawing(draft.name, draft.strokes); } },
    ]));
  }
  for (const entry of library.drawings) {
    drawingsBox.appendChild(libCard(entry, entry.strokes.length + ' 笔', [
      { label: '带进新游戏', className: 'primary', run: function () { generateWithDrawing(entry); } },
      { label: '删除', className: 'danger', run: function () { libRemove('drawings', entry.id); } },
    ]));
  }
  if (library.drawings.length === 0 && !(draft && Array.isArray(draft.strokes) && draft.strokes.length > 0)) {
    drawingsBox.innerHTML = '<p class="libempty">还没有画作。去「画板 ↗」画一笔、导出，再回到这里。</p>';
  }
}
`;
