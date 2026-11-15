/**
 * 孩子笔迹 → 五种画风的"笔触"（构建期，Node 侧）。
 *
 * 为什么放在构建期而不是运行时：
 *   1. 笔画简化（RDP）与重采样是纯计算，放在构建期只做一次，播放器里只剩搬数据
 *   2. 结果是一串**整数/定点数**的笔触段，进 HTML 后仍然可复现（不依赖任何随机）
 *   3. 播放器里不需要引入任何库——这决定了单文件能不能继续离线
 *
 * 与外面方案的取舍（详见 docs/t28-kid-art-pipeline.md）：
 *   - 孩子在我们的画板上画 → 本来就是**矢量折线**，不需要栅格化，更不需要矢量化
 *   - 纸面/照片作品才需要"栅格 → 矢量"，那是构建期的一条独立工具链（imagetracerjs，Unlicense）
 *   - 神经风格迁移（AdaIN/AnimeGAN 等）不可用：输出是位图，且不可复现
 */
import type { ArtPack } from './asset.js';

/** 一段笔触：中心线 + 起止宽度（定点到 0.01），渲染时按段画梯形/粗线 */
export interface PenSegment {
  readonly x1: number; readonly y1: number;
  readonly x2: number; readonly y2: number;
  readonly w1: number; readonly w2: number;
}
export interface PenStroke {
  readonly fill: string;
  readonly segments: readonly PenSegment[];
}
export type PenStyle = 'doodle' | 'line' | 'ink' | 'sketch';

interface Point { readonly x: number; readonly y: number }

const round2 = (value: number): number => Math.round(value * 100) / 100;

/** Ramer–Douglas–Peucker：把一笔手绘折线压到"看得出形状"的最少点（确定性、无随机） */
export function simplifyStroke(points: readonly Point[], tolerance = 0.6): Point[] {
  if (points.length <= 2) return points.map(point => ({ ...point }));
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = true;
  keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [start, end] = stack.pop()!;
    if (end - start < 2) continue;
    const first = points[start]!;
    const last = points[end]!;
    const dx = last.x - first.x;
    const dy = last.y - first.y;
    const length = Math.hypot(dx, dy) || 1;
    let farthest = -1;
    let farthestDistance = 0;
    for (let index = start + 1; index < end; index += 1) {
      const point = points[index]!;
      // 点到线段距离
      const distance = Math.abs(dy * (point.x - first.x) - dx * (point.y - first.y)) / length;
      if (distance > farthestDistance) { farthestDistance = distance; farthest = index; }
    }
    if (farthestDistance > tolerance && farthest > 0) {
      keep[farthest] = true;
      stack.push([start, farthest], [farthest, end]);
    }
  }
  return points.filter((_, index) => keep[index]).map(point => ({ ...point }));
}

/** 按固定弧长重采样：让笔触段长度均匀，宽度过渡才不会忽粗忽细 */
export function resampleStroke(points: readonly Point[], step = 1.5): Point[] {
  if (points.length < 2) return points.map(point => ({ ...point }));
  const output: Point[] = [{ ...points[0]! }];
  let carry = 0;
  for (let index = 0; index + 1 < points.length; index += 1) {
    const from = points[index]!;
    const to = points[index + 1]!;
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    if (distance === 0) continue;
    let travelled = step - carry;
    while (travelled <= distance) {
      const ratio = travelled / distance;
      output.push({ x: from.x + (to.x - from.x) * ratio, y: from.y + (to.y - from.y) * ratio });
      travelled += step;
    }
    carry = distance - (travelled - step);
  }
  const last = points[points.length - 1]!;
  const tail = output[output.length - 1]!;
  if (Math.hypot(last.x - tail.x, last.y - tail.y) > step * 0.4) output.push({ ...last });
  return output;
}

/** 压感模型：两端细、中间粗（像真的用笔画一笔） */
export function taperWidth(ratio: number, base: number, minimum = 0.35): number {
  const head = Math.min(1, ratio / 0.15);
  const tail = Math.min(1, (1 - ratio) / 0.15);
  const factor = minimum + (1 - minimum) * Math.min(head, tail);
  return round2(base * factor);
}

export interface PenStyleOptions {
  /** 笔触基础宽度（以单位盒 100 为基准） */
  readonly baseWidth: number;
  /** 简笔/钢笔不加粗；涂鸦要粗；速写要细而淡 */
  readonly taper: boolean;
  /** 重采样步长（单位盒坐标） */
  readonly step: number;
}

export const PEN_STYLE_OPTIONS: Readonly<Record<PenStyle, PenStyleOptions>> = {
  // step 是重采样步长：段数 ∝ 1/step，直接决定内联体积（每段 6 个定点数）
  doodle: { baseWidth: 4.2, taper: true, step: 2.4 },
  line: { baseWidth: 2.0, taper: false, step: 3 },
  ink: { baseWidth: 1.6, taper: true, step: 3 },
  sketch: { baseWidth: 1.3, taper: true, step: 2.4 },
};

/** 把一笔画按某种画风切成带宽度的笔触段 */
export function stylizeStroke(points: readonly Point[], style: PenStyle): PenSegment[] {
  const options = PEN_STYLE_OPTIONS[style];
  const simplified = simplifyStroke(points, style === 'sketch' ? 0.9 : 0.6);
  const sampled = resampleStroke(simplified, options.step);
  if (sampled.length < 2) return [];
  const segments: PenSegment[] = [];
  for (let index = 0; index + 1 < sampled.length; index += 1) {
    const from = sampled[index]!;
    const to = sampled[index + 1]!;
    const ratio1 = index / (sampled.length - 1);
    const ratio2 = (index + 1) / (sampled.length - 1);
    segments.push({
      x1: round2(from.x), y1: round2(from.y), x2: round2(to.x), y2: round2(to.y),
      w1: options.taper ? taperWidth(ratio1, options.baseWidth) : options.baseWidth,
      w2: options.taper ? taperWidth(ratio2, options.baseWidth) : options.baseWidth,
    });
  }
  return segments;
}

/** 收集素材包里孩子画的笔画（按 id 排序，保证可复现） */
export function kidStrokePaths(pack: Pick<ArtPack, 'accessories'>): { fill: string; points: Point[] }[] {
  const output: { fill: string; points: Point[] }[] = [];
  for (const id of Object.keys(pack.accessories).sort()) {
    const accessory = pack.accessories[id];
    if (accessory === undefined || accessory.slot !== 'kid') continue;
    for (const part of accessory.parts) {
      if (part.op !== 'path' && part.op !== 'polygon') continue;
      const points = (part.points ?? []).map(point => ({ x: point[0], y: point[1] }));
      if (points.length < 2) continue;
      output.push({ fill: part.fill, points });
    }
  }
  return output;
}

/**
 * 构建期产出：只烘焙**这一份作品用到的那一种画风**。
 *
 * 体积原因：四种全烘要 100KB+，而一个游戏只用一种；每段 6 个定点数，
 * 段数由重采样步长决定（见 PEN_STYLE_OPTIONS.step）。
 */
export function buildPenStrokes(pack: Pick<ArtPack, 'accessories'>, style: PenStyle): PenStroke[] {
  const strokes = kidStrokePaths(pack);
  const output: PenStroke[] = [];
  for (const stroke of strokes) {
    const segments = stylizeStroke(stroke.points, style);
    if (segments.length > 0) output.push({ fill: stroke.fill, segments });
  }
  // 速写：整笔再描一遍（偏移由坐标算出，不是随机）——手绘草稿的"重线"
  if (style === 'sketch') {
    return output.concat(output.map(stroke => ({
      fill: stroke.fill,
      segments: stroke.segments.map(segment => ({
        ...segment,
        x1: round2(segment.x1 + 0.7), y1: round2(segment.y1 - 0.5),
        x2: round2(segment.x2 + 0.7), y2: round2(segment.y2 - 0.5),
        w1: round2(segment.w1 * 0.7), w2: round2(segment.w2 * 0.7),
      })),
    })));
  }
  return output;
}

export function penStrokeCount(pen: readonly PenStroke[]): number {
  return pen.reduce((total, stroke) => total + stroke.segments.length, 0);
}
