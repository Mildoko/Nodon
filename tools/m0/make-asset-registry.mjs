// 素材包生成器：卡皮巴拉果园（原创 CC0，零件化，无任何下载文件）
// 用法：node tools/m0/make-asset-registry.mjs  → config/asset-registry.json
// 零件坐标系统一为 100×100 的归一化盒子，渲染时按实体半径缩放。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const P = {
  body: '#A9784F', bodyDark: '#8A5A36', snout: '#D9B08C', eye: '#2B2118', light: '#FFFFFF',
  blush: '#F2A6A6', accent: '#F59E0B', leaf: '#4D7C0F', rind: '#15803D', flesh: '#EF4444',
  jaguar: '#D98C3F', jaguarDark: '#A9641F', rosette: '#6B3410', seed: '#1F2937',
  edge: '#5B3A20', edgeSoft: '#7A5230',
  straw: '#E8B44A', strawDark: '#C08A2A', fabric: '#EF4444', fabricDark: '#B91C1C',
  metal: '#CBD5E1', glass: '#93C5FD', petal: '#F9A8D4', petalCore: '#FDE047', plume: '#F87171',
};
const OPS = ['circle', 'ellipse', 'rect', 'polygon', 'line', 'path'];

// 卡皮巴拉（玩家）：朝向右侧，圆润，特征是方头、小耳、突出口鼻
const player = {
  box: [100, 100],
  parts: [
    // 描边（先画深色大一圈，再叠身体）：25px 尺度下靠轮廓认角色
    { op: 'ellipse', cx: 47, cy: 58, rx: 32.5, ry: 24.5, fill: 'edge' },
    { op: 'ellipse', cx: 66, cy: 45, rx: 23.5, ry: 19.5, fill: 'edge' },
    { op: 'ellipse', cx: 57, cy: 28, rx: 7, ry: 8, fill: 'edge' },
    { op: 'ellipse', cx: 71, cy: 27, rx: 7, ry: 8, fill: 'edge' },
    { op: 'ellipse', cx: 47, cy: 58, rx: 31, ry: 23, fill: 'body' },            // 身体
    { op: 'ellipse', cx: 40, cy: 78, rx: 8, ry: 5, fill: 'bodyDark' },          // 后脚
    { op: 'ellipse', cx: 56, cy: 79, rx: 8, ry: 5, fill: 'bodyDark' },          // 前脚
    { op: 'ellipse', cx: 66, cy: 45, rx: 22, ry: 18, fill: 'body' },            // 头
    { op: 'ellipse', cx: 57, cy: 28, rx: 5.5, ry: 6.5, fill: 'bodyDark' },      // 左耳
    { op: 'ellipse', cx: 71, cy: 27, rx: 5.5, ry: 6.5, fill: 'bodyDark' },      // 右耳
    { op: 'ellipse', cx: 81, cy: 51, rx: 9, ry: 7, fill: 'snout' },             // 口鼻
    { op: 'circle', cx: 78.5, cy: 49, r: 1.4, fill: 'eye' },                    // 鼻孔
    { op: 'circle', cx: 84.5, cy: 49, r: 1.4, fill: 'eye' },
    { op: 'ellipse', cx: 63, cy: 47, rx: 4.5, ry: 3, fill: 'blush' },           // 腮红
    { op: 'circle', cx: 66, cy: 40, r: 6.2, fill: 'light' },                    // 眼白
    { op: 'circle', cx: 66, cy: 40.5, r: 3.6, fill: 'eye' },                    // 瞳孔（放大到 7% 盒高）
    { op: 'circle', cx: 67.4, cy: 38.6, r: 1.5, fill: 'light' },                // 高光
    { op: 'line', x1: 60, y1: 56, x2: 68, y2: 57.5, width: 1.4, fill: 'bodyDark' }, // 嘴
  ],
};

// 美洲豹（守卫）：同尺寸，斑点 + 怒眉，追人时靠渲染层的红圈提示
const guard = {
  box: [100, 100],
  parts: [
    { op: 'ellipse', cx: 45, cy: 58, rx: 31.5, ry: 23.5, fill: 'edge' },        // 描边
    { op: 'ellipse', cx: 68, cy: 45, rx: 22.5, ry: 18.5, fill: 'edge' },
    { op: 'ellipse', cx: 45, cy: 58, rx: 30, ry: 22, fill: 'jaguar' },          // 身体
    { op: 'ellipse', cx: 38, cy: 77, rx: 8, ry: 5, fill: 'jaguarDark' },
    { op: 'ellipse', cx: 54, cy: 78, rx: 8, ry: 5, fill: 'jaguarDark' },
    { op: 'circle', cx: 34, cy: 54, r: 4, fill: 'rosette' },                    // 斑点
    { op: 'circle', cx: 48, cy: 50, r: 4.5, fill: 'rosette' },
    { op: 'circle', cx: 42, cy: 66, r: 3.5, fill: 'rosette' },
    { op: 'polygon', points: [[56, 30], [62, 18], [68, 32]], fill: 'jaguarDark' }, // 耳朵
    { op: 'polygon', points: [[72, 30], [79, 19], [83, 34]], fill: 'jaguarDark' },
    { op: 'ellipse', cx: 68, cy: 45, rx: 21, ry: 17, fill: 'jaguar' },          // 头
    { op: 'ellipse', cx: 82, cy: 51, rx: 8, ry: 6.5, fill: 'snout' },
    { op: 'circle', cx: 68, cy: 40, r: 6.2, fill: 'light' },                    // 眼白
    { op: 'circle', cx: 68, cy: 40.5, r: 3.6, fill: 'eye' },
    { op: 'circle', cx: 78, cy: 41, r: 6.2, fill: 'light' },
    { op: 'circle', cx: 78, cy: 41.5, r: 3.6, fill: 'eye' },
    { op: 'line', x1: 62, y1: 33, x2: 72, y2: 36, width: 2.2, fill: 'rosette' }, // 怒眉
    { op: 'line', x1: 84, y1: 35, x2: 75, y2: 37, width: 2.2, fill: 'rosette' },
    { op: 'line', x1: 82, y1: 52, x2: 93, y2: 48, width: 0.9, fill: 'light' },   // 胡须
    { op: 'line', x1: 82, y1: 55, x2: 93, y2: 56, width: 0.9, fill: 'light' },
  ],
};

// 橘子（普通奖励，1 分）：卡皮巴拉最爱
const normal = {
  box: [100, 100],
  parts: [
    { op: 'circle', cx: 50, cy: 54, r: 27.5, fill: 'edge' },
    { op: 'circle', cx: 50, cy: 54, r: 26, fill: 'accent' },
    { op: 'polygon', points: [[50, 30], [58, 20], [52, 18]], fill: 'leaf' },     // 叶
    { op: 'line', x1: 50, y1: 30, x2: 50, y2: 24, width: 3, fill: 'leaf' },      // 蒂
    { op: 'circle', cx: 41, cy: 44, r: 5, fill: 'light' },                       // 高光
    { op: 'line', x1: 34, y1: 60, x2: 38, y2: 64, width: 1.2, fill: 'bodyDark' },// 纹理
    { op: 'line', x1: 62, y1: 62, x2: 66, y2: 58, width: 1.2, fill: 'bodyDark' },
  ],
};

// 西瓜（特别奖励，5 分）：卡皮巴拉泡澡梗
const high = {
  box: [100, 100],
  parts: [
    { op: 'polygon', points: [[16, 68], [20, 43], [33, 27], [50, 21], [67, 27], [80, 43], [84, 68]], fill: 'edge' },
    { op: 'polygon', points: [[18, 66], [22, 44], [34, 30], [50, 24], [66, 30], [78, 44], [82, 66]], fill: 'rind' },
    { op: 'polygon', points: [[22, 64], [26, 46], [36, 34], [50, 29], [64, 34], [74, 46], [78, 64]], fill: 'flesh' },
    { op: 'ellipse', cx: 38, cy: 48, rx: 3, ry: 4.5, fill: 'seed' },
    { op: 'ellipse', cx: 50, cy: 42, rx: 3, ry: 4.5, fill: 'seed' },
    { op: 'ellipse', cx: 62, cy: 48, rx: 3, ry: 4.5, fill: 'seed' },
    { op: 'ellipse', cx: 32, cy: 40, rx: 3, ry: 4.5, fill: 'light' },           // 反光
  ],
};

// 配件（可换零件槽）：帽子 / 围巾 / 眼镜 / 花 / 皇冠
const accessories = {
  hat_straw: {
    slot: 'head', name: '草帽',
    parts: [
      { op: 'ellipse', cx: 64, cy: 26, rx: 27, ry: 7, fill: 'straw' },
      { op: 'ellipse', cx: 64, cy: 15, rx: 15, ry: 11, fill: 'straw' },
      { op: 'rect', x: 49, y: 21, w: 30, h: 4.5, fill: 'strawDark' },
    ],
  },
  hat_party: {
    slot: 'head', name: '派对帽',
    parts: [
      { op: 'polygon', points: [[64, 2], [50, 26], [78, 26]], fill: 'fabric' },
      { op: 'circle', cx: 64, cy: 3, r: 4, fill: 'straw' },
      { op: 'line', x1: 55, y1: 22, x2: 73, y2: 22, width: 1.2, fill: 'metal' },
    ],
  },
  crown: {
    slot: 'head', name: '小皇冠',
    parts: [
      { op: 'polygon', points: [[50, 26], [53, 13], [59, 22], [64, 9], [69, 22], [75, 13], [78, 26]], fill: 'straw' },
      { op: 'circle', cx: 53, cy: 12, r: 1.8, fill: 'petalCore' },
      { op: 'circle', cx: 64, cy: 8, r: 2.2, fill: 'petalCore' },
      { op: 'circle', cx: 75, cy: 12, r: 1.8, fill: 'petalCore' },
    ],
  },
  scarf_red: {
    slot: 'neck', name: '围巾',
    parts: [
      { op: 'ellipse', cx: 58, cy: 64, rx: 16, ry: 6, fill: 'fabric' },
      { op: 'polygon', points: [[44, 64], [38, 80], [46, 82], [50, 66]], fill: 'fabricDark' },
    ],
  },
  glasses: {
    slot: 'face', name: '眼镜',
    parts: [
      { op: 'circle', cx: 66, cy: 39, r: 6.5, fill: 'glass' },
      { op: 'circle', cx: 78, cy: 40, r: 5.5, fill: 'glass' },
      { op: 'line', x1: 72.5, y1: 39.5, x2: 73.5, y2: 39.5, width: 1.6, fill: 'metal' },
    ],
  },
  flower: {
    slot: 'ear', name: '小花',
    parts: [
      { op: 'circle', cx: 52, cy: 24, r: 3.4, fill: 'petal' },
      { op: 'circle', cx: 57, cy: 21, r: 3.4, fill: 'petal' },
      { op: 'circle', cx: 56, cy: 27, r: 3.4, fill: 'petal' },
      { op: 'circle', cx: 55, cy: 24, r: 2, fill: 'petalCore' },
    ],
  },
};

// 变体：身体 + 配件组合 + 毛色覆盖 ⇒ 一个身体变出 12 个角色
const variantSpecs = [
  ['经典', [], {}],
  ['草帽', ['hat_straw'], {}],
  ['派对帽', ['hat_party'], { body: '#A9784F' }],
  ['小皇冠', ['crown'], { body: '#B08968' }],
  ['围巾', ['scarf_red'], {}],
  ['眼镜', ['glasses'], { body: '#9C7350' }],
  ['小花', ['flower'], { body: '#C89B72' }],
  ['灰毛', [], { body: '#9AA0A6', bodyDark: '#6B7280', snout: '#D6D3D1' }],
  ['深棕', [], { body: '#7A5230', bodyDark: '#5B3A20', snout: '#C9A98A' }],
  ['奶油', [], { body: '#D9B892', bodyDark: '#B89368', snout: '#F2DFC4' }],
  ['全套', ['hat_straw', 'scarf_red', 'glasses'], { body: '#B08968' }],
  ['花冠', ['crown', 'flower', 'scarf_red'], { body: '#C89B72' }],
];
const variants = variantSpecs.map(([name, itemIds, paletteOverrides], index) => ({
  variantId: `cpb-${String(index + 1).padStart(2, '0')}`,
  name,
  accessories: itemIds,
  paletteOverrides,
}));

const pack = {
  packId: 'capybara-orchard@1',
  name: '卡皮巴拉果园',
  licence: 'CC0-1.0',
  licenceNote: '本仓库原创（无任何下载素材），按 CC0-1.0 释出：可商用、可修改、无需署名',
  source: 'hand-authored canvas primitives (tools/m0/make-asset-registry.mjs)',
  palette: P,
  themeOverrides: {
    theme_r0_contrast: { body: '#8C6A45', bodyDark: '#6E4F31', accent: '#F97316', jaguar: '#C2762F' },
  },
  entities: { player, guard, normal, high },
  // 视觉尺寸 = 碰撞直径 × scale；玩法判定仍用 domain 的半径，绝不影响模拟
  // 视觉尺寸 ≈ 碰撞直径的 1.15 倍（之前 1.7 倍会让“看着还没碰到就被抓”）
  entityScale: { player: 1.15, guard: 1.15, normal: 1.15, high: 1.3 },
  accessories,
  variants,
  defaultVariantId: 'cpb-01',
};

// ---- 校验 ----
const problems = [];
for (const [kind, entity] of Object.entries(pack.entities)) {
  if (!Array.isArray(entity.parts) || entity.parts.length === 0) problems.push(`${kind}: 没有零件`);
  for (const [index, part] of entity.parts.entries()) {
    if (!OPS.includes(part.op)) problems.push(`${kind}[${index}]: 未知绘图指令 ${String(part.op)}`);
    if (!(part.fill in P)) problems.push(`${kind}[${index}]: 颜色键未定义 ${String(part.fill)}`);
    const coords = Object.entries(part).filter(([key]) => /^(cx|cy|x|y|x1|y1|x2|y2|r|rx|ry|w|h)$/.test(key));
    for (const [key, value] of coords) {
      if (typeof value !== 'number' || !Number.isFinite(value)) problems.push(`${kind}[${index}].${key} 非有限数`);
      if (value < -10 || value > 110) problems.push(`${kind}[${index}].${key}=${value} 超出归一化盒子`);
    }
    if (part.op === 'polygon') {
      if (!Array.isArray(part.points) || part.points.length < 3) problems.push(`${kind}[${index}]: polygon 需要至少 3 个点`);
      for (const point of part.points ?? []) {
        if (!Array.isArray(point) || point.length !== 2 || point.some(value => typeof value !== 'number' || value < -10 || value > 110)) {
          problems.push(`${kind}[${index}]: polygon 点非法 ${JSON.stringify(point)}`);
        }
      }
    }
  }
}
for (const [id, item] of Object.entries(accessories)) {
  if (!Array.isArray(item.parts) || item.parts.length === 0) problems.push(`配件 ${id}: 没有零件`);
  for (const part of item.parts) {
    if (!OPS.includes(part.op)) problems.push(`配件 ${id}: 未知指令 ${String(part.op)}`);
    if (!(part.fill in P)) problems.push(`配件 ${id}: 颜色键未定义 ${String(part.fill)}`);
  }
}
const variantIds = new Set();
for (const variant of variants) {
  if (variantIds.has(variant.variantId)) problems.push(`变体重复 ${variant.variantId}`);
  variantIds.add(variant.variantId);
  for (const itemId of variant.accessories) {
    if (!(itemId in accessories)) problems.push(`变体 ${variant.variantId} 引用未知配件 ${itemId}`);
  }
  for (const [key, value] of Object.entries(variant.paletteOverrides)) {
    if (!(key in P)) problems.push(`变体 ${variant.variantId} 覆盖了未定义颜色键 ${key}`);
    if (typeof value !== 'string' || !/^#[0-9A-Fa-f]{6}$/.test(value)) problems.push(`变体 ${variant.variantId}.${key} 非法颜色`);
  }
}
if (variants.length < 8) problems.push(`变体过少：${variants.length}`);
if (!variantIds.has(pack.defaultVariantId)) problems.push('defaultVariantId 指向不存在的变体');
let kidCount = 0;
let kidPoints = 0;
const partCount = Object.values(pack.entities).reduce((sum, entity) => sum + entity.parts.length, 0);
if (partCount < 30) problems.push(`零件总数过少：${partCount}`);
if (pack.licence !== 'CC0-1.0') problems.push('本包必须是 CC0-1.0');
for (const [kind, scale] of Object.entries(pack.entityScale)) {
  if (typeof scale !== 'number' || scale < 0.5 || scale > 3) problems.push(`entityScale.${kind} 越界 ${String(scale)}`);
}



// ---- 收编孩子作品（verification/m0/kid-assets/*.json）----
// 生成器是注册表的唯一作者，孩子作品作为输入文件参与生成，避免"重跑冲掉别人的画"。
const kidDir = 'verification/m0/kid-assets';
let defaultVariantId = pack.defaultVariantId;
if (existsSync(kidDir)) {
  const files = readdirSync(kidDir).filter(name => name.endsWith('.json')).sort();
  let highest = 0;
  for (const file of files) {
    const drawing = JSON.parse(readFileSync(join(kidDir, file), 'utf8'));
    const sequence = Number.isSafeInteger(drawing.sequence) ? drawing.sequence : pack.variants.length + 1;
    const { buildFragment } = await import('../../dist-m0/src/m0/draw.js');
    const fragment = buildFragment(drawing, P, sequence);
    if (fragment.accessoryId in pack.accessories) problems.push(`孩子作品重复：${fragment.accessoryId}`);
    pack.accessories[fragment.accessoryId] = { slot: 'kid', name: fragment.name, parts: fragment.parts };
    pack.variants.push({ variantId: fragment.variantId, name: fragment.name, accessories: [fragment.accessoryId], paletteOverrides: {} });
    if (sequence >= highest) { highest = sequence; defaultVariantId = fragment.variantId; }
    kidCount += 1;
    kidPoints += fragment.stats.points;
  }
}

if (problems.length > 0) {
  console.error('素材包自检失败：');
  for (const problem of problems) console.error(' -', problem);
  process.exit(1);
}
const hash = (value) => `sha256:${createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex')}`;
const registry = {
  registryVersion: 'nodon-assets@1',
  generatedBy: 'tools/m0/make-asset-registry.mjs',
  palettes: ['theme_snack', 'theme_r0_contrast'],
  defaultPackId: pack.packId,
  packs: [{ ...pack, defaultVariantId, partsHash: hash(pack.entities) }],
};
writeFileSync('config/asset-registry.json', `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
console.log(`OK 写出 config/asset-registry.json`);
console.log(`  pack=${pack.packId} 实体=${Object.keys(pack.entities).length} 基础零件=${partCount} 手写配件=${Object.keys(pack.accessories).length - kidCount} 变体=${pack.variants.length} 颜色键=${Object.keys(P).length}`);
console.log(`  孩子作品=${kidCount} 件（${kidPoints} 点）默认外观=${defaultVariantId}`);
console.log(`  partsHash=${registry.packs[0].partsHash.slice(0, 26)}…`);
