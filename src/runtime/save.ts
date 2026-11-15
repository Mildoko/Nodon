/**
 * 存档 / 挑战码编解码（浏览器与 Node 共用同一份实现）。
 *
 * 为什么不用 JSON 文件或服务器：单文件、离线、能发微信是这个产品的硬约束。
 * 所以"存档"必须是一段**能贴在聊天框里的字符串**，而且要能在任何设备上还原。
 *
 * 格式：`NODON1.<base64url(payload JSON)>.<crc32 十六进制>`
 *   - 前缀带版本号：以后要换格式，旧码能被明确拒绝而不是解析出乱码
 *   - CRC32 自校验：孩子手抄/复制粘贴丢字符时能立刻说"码不完整"，而不是给出一个奇怪的成绩
 *   - payload 的键顺序固定、无空格：同一份存档在任何机器上编出来的码完全一样
 *   - payload 里带 `game`（作品 semanticHash）：拿别的地图的码来比成绩必须被拒
 *
 * 不使用 btoa/TextEncoder/Buffer：这三个在不同运行环境里可用性不一致，
 * 自己实现 base64 与 CRC32 只需要几十行，且字节级可复现。
 */

export const CODE_PREFIX = 'NODON1';
export type CodeKind = 'save' | 'challenge';

/** 一局的可比较成绩。数值型全部取"越小越好"或"越大越好"，由 kind 决定怎么比。 */
export interface RunScore {
  /** 走/推了多少步（网格玩法有意义，其它玩法为 0） */
  readonly moves: number;
  /** 用时 tick */
  readonly ticks: number;
  /** 通关与否 */
  readonly cleared: boolean;
}
/** 网格玩法的续玩进度（只存空间上可恢复的东西，不存中间物理状态） */
export interface ResumeState {
  readonly cell: { readonly col: number; readonly row: number };
  readonly boxes: readonly { readonly id: string; readonly col: number; readonly row: number }[];
  readonly moves: number;
  readonly pushed: number;
  readonly collected: readonly string[];
}
export interface SaveCode {
  readonly v: 1;
  readonly kind: CodeKind;
  /** 作品 id（semanticHash 的前 16 位十六进制）：码只对同一个游戏有效 */
  readonly game: string;
  readonly score: RunScore;
  readonly resume?: ResumeState;
}

/** 作品 semanticHash → 短 id。取前 16 位十六进制：足够区分关卡，又能让码短一半（孩子要手抄） */
export function gameIdOf(semanticHash: string): string {
  const match = /^sha256:([0-9a-f]{16})/.exec(String(semanticHash));
  if (match === null) throw new CodeError('E_CODE_FIELD', `semanticHash 格式不对：${String(semanticHash).slice(0, 12)}…`);
  return match[1]!;
}

export class CodeError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CodeError';
    this.code = code;
  }
}

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function bytesToBase64Url(bytes: readonly number[]): string {
  let output = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const b0 = bytes[index] ?? 0;
    const b1 = bytes[index + 1] ?? 0;
    const b2 = bytes[index + 2] ?? 0;
    const chunk = (b0 << 16) | (b1 << 8) | b2;
    output += BASE64URL[(chunk >> 18) & 63]!;
    output += BASE64URL[(chunk >> 12) & 63]!;
    output += index + 1 < bytes.length ? BASE64URL[(chunk >> 6) & 63]! : '';
    output += index + 2 < bytes.length ? BASE64URL[chunk & 63]! : '';
  }
  return output;
}
function base64UrlToBytes(text: string): number[] {
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    const value = BASE64URL.indexOf(char);
    if (value < 0) throw new CodeError('E_CODE_CHARSET', `码里有非法字符：${char}`);
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 255);
    }
  }
  return bytes;
}
/** 只处理 ASCII 载荷（我们的 payload 全是数字与十六进制），避免依赖 TextEncoder */
function asciiToBytes(text: string): number[] {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code > 127) throw new CodeError('E_CODE_ASCII', '存档码载荷必须是 ASCII');
    bytes.push(code);
  }
  return bytes;
}
function bytesToAscii(bytes: readonly number[]): string {
  let output = '';
  for (const byte of bytes) output += String.fromCharCode(byte);
  return output;
}

const CRC_TABLE: readonly number[] = (() => {
  const table: number[] = [];
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xEDB88320 ^ (value >>> 1) : value >>> 1;
    table.push(value >>> 0);
  }
  return table;
})();
export function crc32(text: string): string {
  let crc = 0xFFFFFFFF;
  for (const byte of asciiToBytes(text)) crc = CRC_TABLE[(crc ^ byte) & 255]! ^ (crc >>> 8);
  return ((crc ^ 0xFFFFFFFF) >>> 0).toString(16).padStart(8, '0');
}

/**
 * 线路格式：键名全部缩写（k/g/s/m/t/c/r/p/b/u/x）。
 * 一个带续玩状态的码从 332 字符降到 ~200 —— 码是要给孩子抄/贴的，长度有实际成本。
 * 对外 API（SaveCode）保持可读，压缩只发生在编解码这一层。
 */
function canonicalPayload(input: SaveCode): string {
  const resume = input.resume === undefined ? '' : ',"r":{' +
    `"p":[${input.resume.cell.col},${input.resume.cell.row}],` +
    `"b":[${input.resume.boxes.map(box => `["${box.id}",${box.col},${box.row}]`).join(',')}],` +
    `"m":${input.resume.moves},"u":${input.resume.pushed},` +
    `"x":[${input.resume.collected.map(id => `"${id}"`).join(',')}]}`;
  return `{"v":${input.v},"k":"${input.kind === 'save' ? 's' : 'c'}","g":"${input.game}",` +
    `"s":{"m":${input.score.moves},"t":${input.score.ticks},"c":${input.score.cleared}}${resume}}`;
}

/** 编码：payload → 可粘贴的码 */
export function encodeSaveCode(input: SaveCode): string {
  const payload = canonicalPayload(input);
  return `${CODE_PREFIX}.${bytesToBase64Url(asciiToBytes(payload))}.${crc32(payload)}`;
}

/** 解码：任何不合法的码都抛出带 code 的 CodeError（UI 用它给出可读提示） */
export function decodeSaveCode(text: string): SaveCode {
  const trimmed = String(text ?? '').trim();
  if (trimmed === '') throw new CodeError('E_CODE_EMPTY', '没有输入码');
  const parts = trimmed.split('.');
  if (parts.length !== 3) throw new CodeError('E_CODE_SHAPE', '码的格式不对（应该有三段）');
  const [prefix, body, checksum] = parts as [string, string, string];
  if (prefix !== CODE_PREFIX) throw new CodeError('E_CODE_VERSION', `不认识的码版本：${prefix}`);
  let payload: string;
  try {
    payload = bytesToAscii(base64UrlToBytes(body));
  } catch (error) {
    if (error instanceof CodeError) throw error;
    throw new CodeError('E_CODE_BASE64', '码内容损坏');
  }
  if (crc32(payload).toLowerCase() !== checksum.toLowerCase()) {
    throw new CodeError('E_CODE_CHECKSUM', '码不完整（有字符丢失或被改动）');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    throw new CodeError('E_CODE_JSON', '码内容无法解析');
  }
  return assertSaveCode(parsed);
}

function positiveInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new CodeError('E_CODE_FIELD', `${field} 必须是非负整数`);
  }
  return value;
}

/** 结构校验：宁可拒绝，也不要把半个存档塞进游戏 */
export function assertSaveCode(input: unknown): SaveCode {
  if (input === null || typeof input !== 'object') throw new CodeError('E_CODE_FIELD', '码内容不是对象');
  const record = input as Record<string, unknown>;
  if (record['v'] !== 1) throw new CodeError('E_CODE_VERSION', '只支持 v=1 的存档');
  const kindRaw = record['k'];
  if (kindRaw !== 's' && kindRaw !== 'c') throw new CodeError('E_CODE_FIELD', 'k 只能是 s/c');
  const kind: CodeKind = kindRaw === 's' ? 'save' : 'challenge';
  const game = record['g'];
  if (typeof game !== 'string' || !/^[0-9a-f]{16}$/.test(game)) throw new CodeError('E_CODE_FIELD', 'game 必须是作品短 id');
  const score = record['s'];
  if (score === null || typeof score !== 'object') throw new CodeError('E_CODE_FIELD', '缺少成绩');
  const scoreRecord = score as Record<string, unknown>;
  const moves = positiveInteger(scoreRecord['m'], 'score.moves');
  const ticks = positiveInteger(scoreRecord['t'], 'score.ticks');
  const cleared = scoreRecord['c'];
  if (typeof cleared !== 'boolean') throw new CodeError('E_CODE_FIELD', 'score.cleared 必须是布尔');
  let resume: ResumeState | undefined;
  const rawResume = record['r'];
  if (rawResume !== undefined) {
    if (rawResume === null || typeof rawResume !== 'object') throw new CodeError('E_CODE_FIELD', 'resume 结构不对');
    const resumeRecord = rawResume as Record<string, unknown>;
    const cell = resumeRecord['p'];
    if (!Array.isArray(cell) || cell.length !== 2) throw new CodeError('E_CODE_FIELD', 'resume.cell 结构不对');
    const col = positiveInteger(cell[0], 'resume.cell.col');
    const row = positiveInteger(cell[1], 'resume.cell.row');
    const boxesRaw = resumeRecord['b'];
    if (!Array.isArray(boxesRaw)) throw new CodeError('E_CODE_FIELD', 'resume.boxes 必须是数组');
    const boxes = boxesRaw.map((item: unknown) => {
      if (!Array.isArray(item) || item.length !== 3) throw new CodeError('E_CODE_FIELD', 'resume.boxes 项必须是 [id,col,row]');
      if (typeof item[0] !== 'string') throw new CodeError('E_CODE_FIELD', 'resume.boxes.id 必须是字符串');
      return {
        id: item[0],
        col: positiveInteger(item[1], 'resume.boxes.col'),
        row: positiveInteger(item[2], 'resume.boxes.row'),
      };
    });
    const collectedRaw = resumeRecord['x'];
    if (!Array.isArray(collectedRaw)) throw new CodeError('E_CODE_FIELD', 'resume.collected 必须是数组');
    const collected = collectedRaw.map((item: unknown) => {
      if (typeof item !== 'string') throw new CodeError('E_CODE_FIELD', 'resume.collected 项必须是字符串');
      return item;
    });
    resume = {
      cell: { col, row }, boxes,
      moves: positiveInteger(resumeRecord['m'], 'resume.moves'),
      pushed: positiveInteger(resumeRecord['u'], 'resume.pushed'),
      collected,
    };
  }
  return { v: 1, kind, game, score: { moves, ticks, cleared }, ...(resume === undefined ? {} : { resume }) };
}

/** 成绩比较：通关优先，其次步数少，再次用时短。返回 'a' | 'b' | 'tie' */
export function compareScores(a: RunScore, b: RunScore): 'a' | 'b' | 'tie' {
  if (a.cleared !== b.cleared) return a.cleared ? 'a' : 'b';
  // 只有通关才比步数与用时；没通关的一律不算"更好"
  if (!a.cleared) return 'tie';
  if (a.moves !== b.moves) return a.moves < b.moves ? 'a' : 'b';
  if (a.ticks !== b.ticks) return a.ticks < b.ticks ? 'a' : 'b';
  return 'tie';
}
/** 孩子看得懂的一句话 */
export function describeScore(score: RunScore): string {
  if (!score.cleared) return '没通关';
  return `${score.moves} 步 · ${(score.ticks / 60).toFixed(1)} 秒`;
}
