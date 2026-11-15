/**
 * 方块贴花：把孩子的笔画烘成方块表面的纹理。
 *
 * 为什么不是"把笔画当图片贴上去"：
 *   - 位图在浏览器/系统之间栅格化不一致，会直接破掉 C-7（同一份存档字节一致）；
 *   - 方块世界的语言是"格子"，像素化后的笔画才是同一个世界里的东西。
 *
 * 做法：取素材包里孩子画的那些 `path` 零件（点已经是 0.5 量化的折线），
 * 沿折线按 1 单位步长采样，映射到 N×N 的格子上，得到一张**纯整数网格**。
 *   1. 全部使用整数运算（采样步长取整、坐标取整），任何机器算出来都一样
 *   2. 输出是数字数组不是图片，单文件里不带任何位图
 *   3. 渲染时只是若干个 fillRect——和方块本身同一套绘制方式
 *
 * 格子里的颜色保留素材包的调色板键（如 'bodyDark'），渲染时再按主题解析成具体色值，
 * 这样贴花会跟着主题走，不会在深色主题里糊成一片。
 */
import { canonicalJson } from '../domain/index.js';
import type { Accessory, ArtPack } from './asset.js';

/** 贴花格数：12×12 = 144 格，够看出形状，又不至于让每个方块多画上百个矩形 */
export const DECAL_SIZE = 12;
/** 采样步长：折线上每 1 个单位取一个点，避免近邻点跳过整格 */
const SAMPLE_STEP = 1;

export interface DecalCell { readonly i: number; readonly fill: string }
export interface Decal {
  /** 内容哈希：孩子改了画，id 就变（HTML 字节也会变，便于对账） */
  readonly id: string;
  readonly size: number;
  /** 按格子序号升序；同一格后画的覆盖先画的 */
  readonly cells: readonly DecalCell[];
}

interface Stroke { readonly points: readonly (readonly [number, number])[]; readonly fill: string }

/** 收集孩子画的笔画：只认 kid 槽位里的 path（手写素材不参与贴花） */
export function kidStrokes(pack: Pick<ArtPack, 'accessories'>): readonly Stroke[] {
  const strokes: Stroke[] = [];
  const ids = Object.keys(pack.accessories).sort();
  for (const id of ids) {
    const accessory: Accessory | undefined = pack.accessories[id];
    if (accessory === undefined) continue;
    if (accessory.slot !== 'kid') continue;
    for (const part of accessory.parts) {
      if (part.op !== 'path' && part.op !== 'polygon') continue;
      const points = (part.points ?? []).map(point => [point[0], point[1]] as const);
      if (points.length < 2) continue;
      strokes.push({ points, fill: part.fill });
    }
  }
  return strokes;
}

/** 折线按整数步长采样成格子序号（含端点，避免线段接缝处缺格） */
function sampleCells(strokes: readonly Stroke[], size: number): Map<number, string> {
  const points: [number, number, string][] = [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const stroke of strokes) {
    for (const [x, y] of stroke.points) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (points.length === 0 && minX === Infinity) return new Map();
  // 笔画的外接框映射到整块格子：孩子画得小也能铺满方块
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const toCell = (value: number, min: number, span: number): number => {
    const ratio = (value - min) / span;
    return Math.max(0, Math.min(size - 1, Math.round(ratio * (size - 1))));
  };
  for (const stroke of strokes) {
    for (let index = 0; index + 1 < stroke.points.length; index += 1) {
      const start = stroke.points[index]!;
      const end = stroke.points[index + 1]!;
      const dx = end[0] - start[0];
      const dy = end[1] - start[1];
      const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / SAMPLE_STEP));
      for (let step = 0; step <= steps; step += 1) {
        const x = start[0] + (dx * step) / steps;
        const y = start[1] + (dy * step) / steps;
        points.push([x, y, stroke.fill]);
      }
    }
  }
  const cells = new Map<number, string>();
  for (const [x, y, fill] of points) {
    const col = toCell(x, minX, spanX);
    const row = toCell(y, minY, spanY);
    // 后画的覆盖先画的：同一个格子以最后一次落笔的颜色为准
    cells.set(row * size + col, fill);
  }
  return new Map([...cells.entries()].sort((left, right) => left[0] - right[0]));
}

export function buildDecal(pack: Pick<ArtPack, 'accessories' | 'palette'>): Decal | null {
  const strokes = kidStrokes(pack);
  if (strokes.length === 0) return null;
  const sampled = sampleCells(strokes, DECAL_SIZE);
  if (sampled.size === 0) return null;
  const cells: DecalCell[] = [...sampled.entries()].map(([index, fill]) => ({ i: index, fill }));
  const id = `decal:${canonicalJson({ size: DECAL_SIZE, cells })}`;
  return { id: hashOf(id), size: DECAL_SIZE, cells };
}

/** 稳定的短 id（不引加密库，只用于对账与断言） */
function hashOf(text: string): string {
  let h1 = 0x811C9DC5;
  let h2 = 0x01000193;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = (h1 ^ code) >>> 0;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 = (h2 + code * (index + 1)) >>> 0;
  }
  return `decal:${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
