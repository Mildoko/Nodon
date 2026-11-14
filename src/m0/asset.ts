/**
 * 素材注册表（L2）：零件化素材包 + 许可 + 哈希。
 *
 * 为什么是"零件 + 绘图指令"而不是 png/svg 文件：
 * - 零下载、零许可风险（本仓库原创，CC0-1.0）；
 * - 可塑性来自零件与调色板，而不是贴图：换配色/换零件就能出新角色；
 * - 单文件体积可控（整包 JSON 只有几 KB），仍能发微信；
 * - 与 Node 侧和浏览器侧共用同一份数据，不存在"两套图"。
 *
 * 真实 CC0 图片包要接进来时，只需在同一 registry 里加一个 pack，
 * 渲染层按 packId 取用，不需要改玩法/模拟代码。
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { EntityKind } from '../domain/index.js';

export type DrawOp = 'circle' | 'ellipse' | 'rect' | 'polygon' | 'line' | 'path';
export interface Part {
  readonly op: DrawOp;
  readonly fill: string;
  readonly cx?: number; readonly cy?: number;
  readonly r?: number; readonly rx?: number; readonly ry?: number;
  readonly x?: number; readonly y?: number; readonly w?: number; readonly h?: number;
  readonly x1?: number; readonly y1?: number; readonly x2?: number; readonly y2?: number;
  readonly width?: number;
  /** polygon 与 path 共用；孩子涂鸦用 path（折线，不用位图，保证跨平台字节一致） */
  readonly points?: readonly (readonly [number, number])[];
  readonly closed?: boolean;
}
export interface EntityArt { readonly box: readonly [number, number]; readonly parts: readonly Part[] }
export interface Accessory { readonly slot: string; readonly name: string; readonly parts: readonly Part[] }
export interface Variant {
  readonly variantId: string;
  readonly name: string;
  readonly accessories: readonly string[];
  readonly paletteOverrides: Readonly<Record<string, string>>;
}
export interface ArtPack {
  readonly packId: string;
  readonly name: string;
  readonly licence: string;
  readonly licenceNote: string;
  readonly source: string;
  readonly palette: Readonly<Record<string, string>>;
  readonly themeOverrides: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly entities: Readonly<Record<EntityKind, EntityArt>>;
  /** 视觉尺寸 = 碰撞直径 × scale（只影响绘制，不影响模拟） */
  readonly entityScale: Readonly<Record<EntityKind, number>>;
  readonly accessories: Readonly<Record<string, Accessory>>;
  readonly variants: readonly Variant[];
  readonly defaultVariantId: string;
  readonly partsHash: string;
}
export interface AssetRegistry {
  readonly registryVersion: string;
  readonly palettes: readonly string[];
  readonly defaultPackId: string;
  readonly packs: readonly ArtPack[];
}

export const ASSET_REGISTRY_PATH = 'config/asset-registry.json';
const REQUIRED_ENTITIES: readonly EntityKind[] = ['player', 'guard', 'normal', 'high'];

/** 统一的零件校验：孩子涂鸦生成的 path 也走这里，和手写素材一个标准。 */
export const PART_LIMITS = Object.freeze({ maxPointsPerPart: 240, maxParts: 120, minX: 0, maxX: 100 });

export function validatePart(part: Part, at: string, pack: Pick<ArtPack, 'palette'>): void {
  if (!(part.fill in pack.palette)) fail(`${at}/fill`, `颜色键未定义 ${String(part.fill)}`);
  if (part.op === 'path' || part.op === 'polygon') {
    const points = part.points ?? [];
    if (points.length < 2) fail(`${at}/points`, '至少 2 个点');
    if (points.length > PART_LIMITS.maxPointsPerPart) fail(`${at}/points`, `点数超过 ${PART_LIMITS.maxPointsPerPart}`);
    for (const [index, point] of points.entries()) {
      if (!Array.isArray(point) || point.length !== 2) fail(`${at}/points/${index}`, '点必须是 [x,y]');
      for (const value of point) {
        if (typeof value !== 'number' || !Number.isFinite(value)) fail(`${at}/points/${index}`, '坐标必须是有限数');
        if (value < PART_LIMITS.minX || value > PART_LIMITS.maxX) fail(`${at}/points/${index}`, `坐标越界 ${value}`);
      }
    }
  }
  if (part.op === 'path') {
    if (part.width === undefined || !(part.width > 0) || part.width > 12) fail(`${at}/width`, '线宽必须在 (0, 12]');
  }
}

export function partsHashOf(pack: ArtPack): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(pack.entities), 'utf8').digest('hex')}`;
}

export function loadAssetRegistry(path = ASSET_REGISTRY_PATH): AssetRegistry {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  assertRegistry(parsed);
  return parsed;
}

function fail(path: string, message: string): never {
  throw new Error(`E_ASSET_REGISTRY ${path}: ${message}`);
}
export function assertRegistry(input: unknown): asserts input is AssetRegistry {
  if (input === null || typeof input !== 'object') fail('/', '必须是对象');
  const registry = input as AssetRegistry;
  if (registry.registryVersion !== 'nodon-assets@1') fail('/registryVersion', `未知版本 ${String(registry.registryVersion)}`);
  if (!Array.isArray(registry.packs) || registry.packs.length === 0) fail('/packs', '至少一个包');
  const ids = new Set<string>();
  for (const [index, pack] of registry.packs.entries()) {
    const at = `/packs/${index}`;
    if (ids.has(pack.packId)) fail(`${at}/packId`, `重复 ${pack.packId}`);
    ids.add(pack.packId);
    if (pack.licence !== 'CC0-1.0') fail(`${at}/licence`, `未通过许可筛查：${String(pack.licence)}`);
    if (typeof pack.licenceNote !== 'string' || pack.licenceNote.length < 8) fail(`${at}/licenceNote`, '必须写清许可来源');
    for (const kind of REQUIRED_ENTITIES) {
      const art = pack.entities[kind];
      if (art === undefined || !Array.isArray(art.parts) || art.parts.length === 0) fail(`${at}/entities/${kind}`, '缺少零件');
      for (const [partIndex, part] of art.parts.entries()) {
        if (typeof part.fill !== 'string' || !(part.fill in pack.palette)) {
          fail(`${at}/entities/${kind}/${partIndex}/fill`, `颜色键未定义 ${String(part.fill)}`);
        }
        validatePart(part, `${at}/entities/${kind}/${partIndex}`, pack);
      }
    }
    for (const kind of REQUIRED_ENTITIES) {
      const scale = pack.entityScale?.[kind];
      if (typeof scale !== 'number' || !Number.isFinite(scale) || scale < 0.5 || scale > 3) fail(`${at}/entityScale/${kind}`, '必须在 0.5–3');
    }
    // 配件与变体：可塑性的来源，必须自洽（变体只能引用已登记配件、只能覆盖已定义颜色键）
    const accessories = pack.accessories as Record<string, Accessory>;
    for (const [accessoryId, accessory] of Object.entries(accessories)) {
      if (!Array.isArray(accessory.parts) || accessory.parts.length === 0) fail(`${at}/accessories/${accessoryId}`, '没有零件');
      for (const [index, part] of accessory.parts.entries()) {
        if (!(part.fill in pack.palette)) fail(`${at}/accessories/${accessoryId}/${index}/fill`, `颜色键未定义 ${String(part.fill)}`);
        validatePart(part, `${at}/accessories/${accessoryId}/${index}`, pack);
      }
    }
    const variantIds = new Set<string>();
    for (const variant of pack.variants as readonly Variant[]) {
      if (variantIds.has(variant.variantId)) fail(`${at}/variants`, `重复 ${variant.variantId}`);
      variantIds.add(variant.variantId);
      for (const accessoryId of variant.accessories) {
        if (!(accessoryId in accessories)) fail(`${at}/variants/${variant.variantId}`, `未知配件 ${accessoryId}`);
      }
      for (const [key, value] of Object.entries(variant.paletteOverrides)) {
        if (!(key in pack.palette)) fail(`${at}/variants/${variant.variantId}/${key}`, '覆盖了未定义的颜色键');
        if (!/^#[0-9A-Fa-f]{6}$/.test(value)) fail(`${at}/variants/${variant.variantId}/${key}`, '需要 #RRGGBB');
      }
    }
    if (!variantIds.has(pack.defaultVariantId)) fail(`${at}/defaultVariantId`, '指向不存在的变体');
    if (pack.partsHash !== partsHashOf(pack)) fail(`${at}/partsHash`, '零件哈希不匹配（素材被改动过）');
  }
  if (!ids.has(registry.defaultPackId)) fail('/defaultPackId', '指向不存在的包');
  return;
}
export function packById(registry: AssetRegistry, packId: string): ArtPack {
  const pack = registry.packs.find(item => item.packId === packId);
  if (pack === undefined) fail('/packs', `找不到 ${packId}`);
  return pack;
}
/** 主题覆盖 + 基础调色板合并后的最终颜色表。 */
export function paletteFor(pack: ArtPack, themeId: string): Record<string, string> {
  return { ...pack.palette, ...(pack.themeOverrides[themeId] ?? {}) };
}
