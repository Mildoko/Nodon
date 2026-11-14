// 素材包生成器：卡皮巴拉果园（原创 CC0，零件化，无任何下载文件）
// 用法：node tools/m0/make-asset-registry.mjs  → config/asset-registry.json
// 零件坐标系统一为 100×100 的归一化盒子，渲染时按实体半径缩放。
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const P = {
  body: '#A9784F', bodyDark: '#8A5A36', snout: '#D9B08C', eye: '#2B2118', light: '#FFFFFF',
  blush: '#F2A6A6', accent: '#F59E0B', leaf: '#4D7C0F', rind: '#15803D', flesh: '#EF4444',
  jaguar: '#D98C3F', jaguarDark: '#A9641F', rosette: '#6B3410', seed: '#1F2937',
};
const OPS = ['circle', 'ellipse', 'rect', 'polygon', 'line'];

// 卡皮巴拉（玩家）：朝向右侧，圆润，特征是方头、小耳、突出口鼻
const player = {
  box: [100, 100],
  parts: [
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
    { op: 'circle', cx: 66, cy: 39, r: 3.4, fill: 'eye' },                      // 眼睛
    { op: 'circle', cx: 67.2, cy: 38, r: 1.2, fill: 'light' },                  // 高光
    { op: 'line', x1: 60, y1: 56, x2: 68, y2: 57.5, width: 1.4, fill: 'bodyDark' }, // 嘴
  ],
};

// 美洲豹（守卫）：同尺寸，斑点 + 怒眉，追人时靠渲染层的红圈提示
const guard = {
  box: [100, 100],
  parts: [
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
    { op: 'circle', cx: 68, cy: 40, r: 3.2, fill: 'eye' },                      // 眼睛
    { op: 'circle', cx: 78, cy: 41, r: 3.2, fill: 'eye' },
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
    { op: 'polygon', points: [[18, 66], [22, 44], [34, 30], [50, 24], [66, 30], [78, 44], [82, 66]], fill: 'rind' },
    { op: 'polygon', points: [[22, 64], [26, 46], [36, 34], [50, 29], [64, 34], [74, 46], [78, 64]], fill: 'flesh' },
    { op: 'ellipse', cx: 38, cy: 48, rx: 3, ry: 4.5, fill: 'seed' },
    { op: 'ellipse', cx: 50, cy: 42, rx: 3, ry: 4.5, fill: 'seed' },
    { op: 'ellipse', cx: 62, cy: 48, rx: 3, ry: 4.5, fill: 'seed' },
    { op: 'ellipse', cx: 32, cy: 40, rx: 3, ry: 4.5, fill: 'light' },           // 反光
  ],
};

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
  entityScale: { player: 1.7, guard: 1.7, normal: 1.15, high: 1.3 },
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
const partCount = Object.values(pack.entities).reduce((sum, entity) => sum + entity.parts.length, 0);
if (partCount < 30) problems.push(`零件总数过少：${partCount}`);
if (pack.licence !== 'CC0-1.0') problems.push('本包必须是 CC0-1.0');
for (const [kind, scale] of Object.entries(pack.entityScale)) {
  if (typeof scale !== 'number' || scale < 0.5 || scale > 3) problems.push(`entityScale.${kind} 越界 ${String(scale)}`);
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
  packs: [{ ...pack, partsHash: hash(pack.entities) }],
};
writeFileSync('config/asset-registry.json', `${JSON.stringify(registry, null, 2)}\n`, 'utf8');
console.log(`OK 写出 config/asset-registry.json`);
console.log(`  pack=${pack.packId} 实体=${Object.keys(pack.entities).length} 零件=${partCount} 颜色键=${Object.keys(P).length}`);
console.log(`  partsHash=${registry.packs[0].partsHash.slice(0, 26)}…`);
