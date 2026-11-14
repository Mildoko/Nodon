/**
 * L1：孩子的涂鸦 → 与素材包同一份零件格式。
 *
 * 关键取舍：**不用位图**。
 * canvas 栅格化在不同浏览器/系统/GPU 上字节不同，会直接破坏 C-7（单文件即事实）
 * 与 C-8（冻结向量）。折线路径是纯数字，跨平台字节一致、几 KB、可校验。
 *
 * 本模块是"涂鸦 → 可注册素材"的**唯一**转换与校验入口：
 * 面板（out/draw.html）与 CLI（tools/m0/add-pack.mjs）都调它，避免两套规则。
 */
import type { Part } from './asset.js';

export interface KidStroke {
  /** 归一化坐标（0–100），步长 0.5；面板负责量化，这里负责校验 */
  readonly points: readonly (readonly [number, number])[];
  /** 调色板键（必须已存在，避免孩子画出未定义颜色） */
  readonly color: string;
  /** 线宽 1–8 */
  readonly width: number;
}
export interface KidDrawing {
  readonly name: string;
  readonly strokes: readonly KidStroke[];
}
export interface KidFragment {
  readonly kind: 'nodon-kid-asset@1';
  readonly name: string;
  readonly accessoryId: string;
  readonly variantId: string;
  readonly parts: readonly Part[];
  readonly stats: { readonly strokes: number; readonly points: number };
}

export const KID_LIMITS = Object.freeze({
  maxStrokes: 60,
  minPointsPerStroke: 2,
  maxPointsPerStroke: 200,
  maxTotalPoints: 2000,
  minWidth: 1,
  maxWidth: 8,
  step: 0.5,
});

export class KidAssetError extends Error {
  readonly code: string;
  constructor(code: string, detail = '') {
    super(detail === '' ? code : `${code}: ${detail}`);
    this.name = 'KidAssetError';
    this.code = code;
  }
}

const isQuantized = (value: number): boolean =>
  Number.isFinite(value) && Math.abs(value * 2 - Math.round(value * 2)) < 1e-9;

export function validateDrawing(drawing: unknown, palette: Readonly<Record<string, string>>): KidDrawing {
  if (drawing === null || typeof drawing !== 'object') throw new KidAssetError('E_DRAWING_SHAPE');
  const candidate = drawing as KidDrawing;
  const name = String(candidate.name ?? '').trim();
  if (name.length === 0 || name.length > 24) throw new KidAssetError('E_DRAWING_NAME', '名字需要 1–24 个字符');
  if (!Array.isArray(candidate.strokes)) throw new KidAssetError('E_DRAWING_STROKES');
  if (candidate.strokes.length === 0) throw new KidAssetError('E_DRAWING_EMPTY', '至少画一笔');
  if (candidate.strokes.length > KID_LIMITS.maxStrokes) throw new KidAssetError('E_DRAWING_TOO_MANY_STROKES', String(candidate.strokes.length));
  let totalPoints = 0;
  for (const [index, stroke] of candidate.strokes.entries()) {
    const at = `strokes[${index}]`;
    if (stroke === null || typeof stroke !== 'object') throw new KidAssetError('E_STROKE_SHAPE', at);
    if (!(stroke.color in palette)) throw new KidAssetError('E_STROKE_COLOR', `${at}: ${String(stroke.color)}`);
    if (!(typeof stroke.width === 'number') || !Number.isFinite(stroke.width)
      || stroke.width < KID_LIMITS.minWidth || stroke.width > KID_LIMITS.maxWidth) {
      throw new KidAssetError('E_STROKE_WIDTH', `${at}: ${String(stroke.width)}`);
    }
    if (!Array.isArray(stroke.points) || stroke.points.length < KID_LIMITS.minPointsPerStroke) {
      throw new KidAssetError('E_STROKE_POINTS', `${at}: 至少 ${KID_LIMITS.minPointsPerStroke} 个点`);
    }
    if (stroke.points.length > KID_LIMITS.maxPointsPerStroke) throw new KidAssetError('E_STROKE_POINTS_MAX', `${at}: ${stroke.points.length}`);
    totalPoints += stroke.points.length;
    for (const [pointIndex, point] of stroke.points.entries()) {
      if (!Array.isArray(point) || point.length !== 2) throw new KidAssetError('E_STROKE_POINT_SHAPE', `${at}/${pointIndex}`);
      for (const value of point) {
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) {
          throw new KidAssetError('E_STROKE_POINT_RANGE', `${at}/${pointIndex}: ${String(value)}`);
        }
        if (!isQuantized(value)) throw new KidAssetError('E_STROKE_POINT_STEP', `${at}/${pointIndex}: ${String(value)} 必须是 0.5 的倍数`);
      }
    }
  }
  if (totalPoints > KID_LIMITS.maxTotalPoints) throw new KidAssetError('E_DRAWING_TOO_MANY_POINTS', String(totalPoints));
  return { name, strokes: candidate.strokes };
}

/** 涂鸦 → 折线零件（path op）。坐标已量化，输出可逐字节复现。 */
export function strokesToParts(drawing: KidDrawing): Part[] {
  return drawing.strokes.map(stroke => ({
    op: 'path' as const,
    points: stroke.points.map(point => [point[0], point[1]] as const),
    width: stroke.width,
    fill: stroke.color,
  }));
}

const slug = (text: string): string => {
  const ascii = text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return ascii.length > 0 ? ascii.slice(0, 20) : 'drawing';
};

/** 涂鸦 → 可直接并入 registry 的片段（accessory + variant 两个身份）。 */
export function buildFragment(drawing: unknown, palette: Readonly<Record<string, string>>, sequence = 1): KidFragment {
  const valid = validateDrawing(drawing, palette);
  const parts = strokesToParts(valid);
  const points = parts.reduce((sum, part) => sum + (part.points?.length ?? 0), 0);
  const suffix = String(sequence).padStart(2, '0');
  return {
    kind: 'nodon-kid-asset@1',
    name: valid.name,
    accessoryId: `kid-${slug(valid.name)}-${suffix}`,
    variantId: `kid-${suffix}`,
    parts,
    stats: { strokes: parts.length, points },
  };
}

/** 片段并入包：追加配件与变体（纯函数，返回新 pack 内容，不做 I/O）。 */
export function mergeFragment(pack: {
  readonly accessories: Readonly<Record<string, { readonly slot: string; readonly name: string; readonly parts: readonly Part[] }>>;
  readonly variants: readonly {
    readonly variantId: string; readonly name: string;
    readonly accessories: readonly string[]; readonly paletteOverrides: Readonly<Record<string, string>>;
  }[];
  readonly defaultVariantId: string;
}, fragment: KidFragment): { accessories: Record<string, { slot: string; name: string; parts: Part[] }>; variants: (typeof pack.variants)[number][]; defaultVariantId: string } {
  if (!fragment.kind.startsWith('nodon-kid-asset@')) throw new KidAssetError('E_FRAGMENT_KIND', fragment.kind);
  if (fragment.accessoryId in pack.accessories) throw new KidAssetError('E_FRAGMENT_DUPLICATE', fragment.accessoryId);
  if (pack.variants.some(variant => variant.variantId === fragment.variantId)) {
    throw new KidAssetError('E_FRAGMENT_DUPLICATE', fragment.variantId);
  }
  const accessories: Record<string, { slot: string; name: string; parts: Part[] }> = {};
  for (const [id, item] of Object.entries(pack.accessories)) {
    accessories[id] = { slot: item.slot, name: item.name, parts: [...item.parts] };
  }
  accessories[fragment.accessoryId] = { slot: 'kid', name: fragment.name, parts: [...fragment.parts] };
  const variants = [
    ...pack.variants,
    { variantId: fragment.variantId, name: fragment.name, accessories: [fragment.accessoryId], paletteOverrides: {} },
  ];
  return { accessories, variants, defaultVariantId: pack.defaultVariantId };
}
