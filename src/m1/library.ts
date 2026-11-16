/**
 * 我的内容库（localStorage，离线、无账号）。
 *
 * 三类内容，各自的"复用"含义不同，必须分开说清，不要混成一个"收藏夹"：
 *
 *   词表  —— 完整可复用：存下来，下次直接拿它出题（题组本身就是数据）
 *   关卡  —— **配方 + 参数 + 原句**，不是完整文档；复用 = 按同样的输入再生成一次
 *             （因为生成是确定性的，所以结果必然一样；semanticHash 用于核对）
 *   画作  —— 存笔画：下次生成游戏时可以把这一笔作为素材带进去
 *
 * 三条硬规则：
 *   1. 有上限（条数与单项长度），超了就拒绝并说原因——不能悄悄把 localStorage 塞爆
 *   2. 去重（同一份内容不存两遍），并把重复的那条 id 返回给调用方
 *   3. 读出来的数据必须校验；坏数据一律丢弃，不能让一条坏记录毁掉整个库
 */

export const LIBRARY_VERSION = 1;
export const LIBRARY_KEY = 'nodon.library.v1';
export const LIBRARY_LIMITS = Object.freeze({
  words: 20,
  wordsPerSet: 30,
  levels: 20,
  drawings: 12,
  strokesPerDrawing: 80,
  pointsPerStroke: 240,
  nameChars: 20,
});

export interface WordSet { readonly id: string; readonly name: string; readonly items: readonly string[]; readonly createdAt: number }
export interface SavedLevel {
  readonly id: string; readonly name: string;
  /** 生成这句话时用的原句 */
  readonly text: string;
  /** 改过的标签（键 → 值） */
  readonly edits: Readonly<Record<string, number | boolean | string | null>>;
  readonly recipeId: string;
  /** 生成出来的作品 hash，用于核对"复用还是同一份" */
  readonly semanticHash: string;
  readonly createdAt: number;
}
export interface Stroke { readonly points: readonly (readonly [number, number])[]; readonly color: string; readonly width: number }
export interface Drawing { readonly id: string; readonly name: string; readonly strokes: readonly Stroke[]; readonly createdAt: number }

export interface Library {
  readonly version: number;
  readonly words: readonly WordSet[];
  readonly levels: readonly SavedLevel[];
  readonly drawings: readonly Drawing[];
}

export type LibraryKind = 'words' | 'levels' | 'drawings';
export interface SaveResult<T> {
  readonly ok: boolean;
  readonly library: Library;
  readonly entry?: T;
  /** 已存在时返回既有 id */
  readonly existingId?: string;
  readonly reason?: string;
}

export function emptyLibrary(): Library {
  return { version: LIBRARY_VERSION, words: [], levels: [], drawings: [] };
}

/** 内容指纹：用于去重（不用随机数，同样的内容永远同一个 id） */
function fingerprint(text: string): string {
  let first = 0x811c9dc5;
  let second = 0x01000193;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    first = Math.imul(first ^ code, 0x01000193) >>> 0;
    second = (second + code * (index + 1)) >>> 0;
  }
  return `${first.toString(16).padStart(8, '0')}${second.toString(16).padStart(8, '0')}`;
}

const cleanName = (name: string | undefined, fallback: string): string => {
  const trimmed = String(name ?? '').trim();
  return (trimmed.length === 0 ? fallback : trimmed).slice(0, LIBRARY_LIMITS.nameChars);
};

/** 词表：只留字母/数字/空格 与 汉字=拼音 两种写法；去空、去重、限长 */
export function normalizeWords(items: readonly string[]): string[] {
  const output: string[] = [];
  for (const raw of items) {
    const token = String(raw ?? '').trim();
    if (token.length === 0) continue;
    const valid = /^[A-Za-z0-9 ]+$/.test(token) || /^[^=]{1,8}=[A-Za-z0-9 ]+$/.test(token);
    if (!valid) continue;
    if (output.includes(token)) continue;
    output.push(token);
    if (output.length >= LIBRARY_LIMITS.wordsPerSet) break;
  }
  return output;
}

export function saveWords(library: Library, name: string, items: readonly string[], now = 0): SaveResult<WordSet> {
  const cleaned = normalizeWords(items);
  if (cleaned.length === 0) return { ok: false, library, reason: '词表是空的（或者写法不对：汉字要写成 猫=mao）' };
  if (library.words.length >= LIBRARY_LIMITS.words) return { ok: false, library, reason: `词表最多存 ${LIBRARY_LIMITS.words} 份` };
  const id = `w-${fingerprint(cleaned.join('|'))}`;
  const existing = library.words.find(entry => entry.id === id);
  if (existing !== undefined) return { ok: false, library, existingId: existing.id, reason: '这份词表已经存过了' };
  const entry: WordSet = { id, name: cleanName(name, `词表 ${library.words.length + 1}`), items: cleaned, createdAt: now };
  return { ok: true, entry, library: { ...library, words: [entry, ...library.words] } };
}

export function saveLevel(
  library: Library,
  input: { name?: string; text: string; edits: Readonly<Record<string, number | boolean | string | null>>; recipeId: string; semanticHash: string },
  now = 0,
): SaveResult<SavedLevel> {
  const text = String(input.text ?? '').trim();
  if (text.length === 0) return { ok: false, library, reason: '没有原句，存不下' };
  if (input.recipeId.length === 0 || !/^sha256:[0-9a-f]{64}$/.test(input.semanticHash)) {
    return { ok: false, library, reason: '这一关缺少配方或作品 hash，存下来也没法复用' };
  }
  if (library.levels.length >= LIBRARY_LIMITS.levels) return { ok: false, library, reason: `关卡最多存 ${LIBRARY_LIMITS.levels} 个` };
  const id = `l-${fingerprint(text + '|' + JSON.stringify(input.edits || {}) + '|' + input.recipeId)}`;
  const existing = library.levels.find(entry => entry.id === id);
  if (existing !== undefined) return { ok: false, library, existingId: existing.id, reason: '这一关已经存过了' };
  const entry: SavedLevel = {
    id, name: cleanName(input.name, `第 ${library.levels.length + 1} 关`),
    text, edits: { ...(input.edits || {}) }, recipeId: input.recipeId, semanticHash: input.semanticHash, createdAt: now,
  };
  return { ok: true, entry, library: { ...library, levels: [entry, ...library.levels] } };
}

export function saveDrawing(library: Library, name: string, strokes: readonly Stroke[], now = 0): SaveResult<Drawing> {
  const cleaned: Stroke[] = [];
  for (const stroke of strokes) {
    const points = stroke.points
      .filter(point => Array.isArray(point) && point.length === 2 && Number.isFinite(point[0]) && Number.isFinite(point[1]))
      .slice(0, LIBRARY_LIMITS.pointsPerStroke)
      .map(point => [point[0], point[1]] as const);
    if (points.length < 2) continue;
    cleaned.push({ points, color: String(stroke.color ?? 'body'), width: Number(stroke.width ?? 2) });
    if (cleaned.length >= LIBRARY_LIMITS.strokesPerDrawing) break;
  }
  if (cleaned.length === 0) return { ok: false, library, reason: '还没有笔画' };
  if (library.drawings.length >= LIBRARY_LIMITS.drawings) return { ok: false, library, reason: `画作最多存 ${LIBRARY_LIMITS.drawings} 份` };
  const id = `d-${fingerprint(JSON.stringify(cleaned))}`;
  const existing = library.drawings.find(entry => entry.id === id);
  if (existing !== undefined) return { ok: false, library, existingId: existing.id, reason: '这幅画已经存过了' };
  const entry: Drawing = { id, name: cleanName(name, `画作 ${library.drawings.length + 1}`), strokes: cleaned, createdAt: now };
  return { ok: true, entry, library: { ...library, drawings: [entry, ...library.drawings] } };
}

export function removeFromLibrary(library: Library, kind: LibraryKind, id: string): Library {
  if (kind === 'words') return { ...library, words: library.words.filter(entry => entry.id !== id) };
  if (kind === 'levels') return { ...library, levels: library.levels.filter(entry => entry.id !== id) };
  return { ...library, drawings: library.drawings.filter(entry => entry.id !== id) };
}

export function renameInLibrary(library: Library, kind: LibraryKind, id: string, name: string): Library {
  const next = cleanName(name, '未命名');
  const patch = <T extends { id: string; name: string }>(list: readonly T[]): T[] =>
    list.map(entry => (entry.id === id ? { ...entry, name: next } : entry));
  if (kind === 'words') return { ...library, words: patch(library.words) };
  if (kind === 'levels') return { ...library, levels: patch(library.levels) };
  return { ...library, drawings: patch(library.drawings) };
}

/** 读出来的数据必须能过校验：一条坏记录就丢掉它，别让整个库作废 */
export function parseLibrary(raw: unknown): Library {
  if (raw === null || typeof raw !== 'object') return emptyLibrary();
  const record = raw as Record<string, unknown>;
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
  const words: WordSet[] = list(record['words']).flatMap((item): WordSet[] => {
    if (item === null || typeof item !== 'object') return [];
    const entry = item as Record<string, unknown>;
    const items = normalizeWords(list(entry['items']).map(value => String(value)));
    if (items.length === 0 || typeof entry['id'] !== 'string') return [];
    return [{ id: entry['id'], name: cleanName(String(entry['name'] ?? ''), '词表'), items, createdAt: Number(entry['createdAt'] ?? 0) }];
  });
  const levels: SavedLevel[] = list(record['levels']).flatMap((item): SavedLevel[] => {
    if (item === null || typeof item !== 'object') return [];
    const entry = item as Record<string, unknown>;
    const text = String(entry['text'] ?? '').trim();
    const recipeId = String(entry['recipeId'] ?? '');
    const semanticHash = String(entry['semanticHash'] ?? '');
    if (text.length === 0 || recipeId.length === 0 || !/^sha256:[0-9a-f]{64}$/.test(semanticHash)) return [];
    return [{
      id: String(entry['id'] ?? `l-${fingerprint(text)}`), name: cleanName(String(entry['name'] ?? ''), '关卡'),
      text, edits: (entry['edits'] !== null && typeof entry['edits'] === 'object' ? entry['edits'] : {}) as SavedLevel['edits'],
      recipeId, semanticHash, createdAt: Number(entry['createdAt'] ?? 0),
    }];
  });
  const drawings: Drawing[] = list(record['drawings']).flatMap((item): Drawing[] => {
    if (item === null || typeof item !== 'object') return [];
    const entry = item as Record<string, unknown>;
    const strokes = list(entry['strokes']).flatMap((stroke): Stroke[] => {
      if (stroke === null || typeof stroke !== 'object') return [];
      const raw = stroke as Record<string, unknown>;
      const points = list(raw['points']).flatMap((point): (readonly [number, number])[] => {
        if (!Array.isArray(point) || point.length !== 2) return [];
        const x = Number(point[0]), y = Number(point[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return [];
        return [[x, y] as const];
      });
      if (points.length < 2) return [];
      return [{ points, color: String(raw['color'] ?? 'body'), width: Number(raw['width'] ?? 2) }];
    });
    if (strokes.length === 0 || typeof entry['id'] !== 'string') return [];
    return [{ id: entry['id'], name: cleanName(String(entry['name'] ?? ''), '画作'), strokes, createdAt: Number(entry['createdAt'] ?? 0) }];
  });
  return { version: LIBRARY_VERSION, words, levels, drawings };
}

/** 词表 → 生成用的那句话（孩子点「用这份词表」时直接填进输入框） */
export function wordsToPhrase(set: WordSet): string {
  return `打字游戏，用这些词：${set.items.join(' ')}`;
}

/** 关卡 → 复用时要发的请求（原句 + 参数，服务端按同样输入再生成一次） */
export function levelToRequest(level: SavedLevel): { text: string; edits: SavedLevel['edits'] } {
  return { text: level.text, edits: level.edits };
}
