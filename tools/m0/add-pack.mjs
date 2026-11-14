// 把孩子画的素材并入素材包：npm run m0:assets:add -- out/my-drawing.json [--registry path]
// 校验 → 转成 path 零件 → 追加 accessory + variant → 重算 partsHash → 写回注册表。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { loadAssetRegistry, paletteFor, partsHashOf } from '../../dist-m0/src/m0/asset.js';
import { KidAssetError, buildFragment, mergeFragment, validateDrawing } from '../../dist-m0/src/m0/draw.js';

const args = process.argv.slice(2);
const file = args[0];
const asDefault = args.includes('--default');
const registryFlag = args.indexOf('--registry');
const registryPath = registryFlag >= 0 ? args[registryFlag + 1] : 'config/asset-registry.json';

if (file === undefined || file.startsWith('--')) {
  console.error('用法: node tools/m0/add-pack.mjs <涂鸦.json> [--default] [--registry config/asset-registry.json]');
  process.exit(2);
}
if (!existsSync('dist-m0/src/m0/draw.js')) {
  console.error('缺少 dist-m0/，请先执行：npm run m0:build');
  process.exit(2);
}
if (!existsSync(file)) {
  console.error(`找不到文件：${file}`);
  process.exit(2);
}

const registry = loadAssetRegistry(registryPath);
const packIndex = registry.packs.findIndex(pack => pack.packId === registry.defaultPackId);
const pack = registry.packs[packIndex];
if (pack === undefined) {
  console.error('注册表里没有默认包');
  process.exit(1);
}

try {
  const drawing = JSON.parse(readFileSync(file, 'utf8'));
  const palette = paletteFor(pack, 'theme_snack');
  validateDrawing(drawing, palette);
  const fragment = buildFragment(drawing, palette, pack.variants.length + 1);
  const merged = mergeFragment(pack, fragment);

  const nextPack = {
    ...pack, accessories: merged.accessories, variants: merged.variants,
    defaultVariantId: asDefault ? fragment.variantId : merged.defaultVariantId,
  };
  nextPack.partsHash = partsHashOf({ ...nextPack, entities: nextPack.entities });
  const nextRegistry = {
    ...registry,
    packs: registry.packs.map((item, index) => (index === packIndex ? nextPack : item)),
  };
  // 写回前用注册表自己的校验器复核一遍（不接受"作者说合法"）
  loadAssetRegistry(registryPath);
  writeFileSync(registryPath, `${JSON.stringify(nextRegistry, null, 2)}\n`, 'utf8');
  console.log(`已并入 ${fragment.accessoryId}（${fragment.stats.strokes} 笔 / ${fragment.stats.points} 点）`);
  console.log(`变体 ${fragment.variantId}「${fragment.name}」，包内现在有 ${nextPack.variants.length} 个变体`);
  if (asDefault) console.log(`已把它设为默认外观：之后生成的游戏里，卡皮巴拉就是「${fragment.name}」`);
  console.log('重新生成预览与游戏：npm run m0:preview && npm run m0:demo -- "想冒险拿高分，不要限时" out/risk.html');
} catch (error) {
  if (error instanceof KidAssetError) {
    console.error(`未被接受：${error.code} ${error.message}`);
    process.exit(1);
  }
  if (error instanceof Error && error.message.startsWith('E_ASSET_REGISTRY')) {
    console.error(`注册表校验失败：${error.message}`);
    process.exit(1);
  }
  throw error;
}
