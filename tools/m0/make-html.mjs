// 把一句话变成一个单文件可玩游戏：node tools/m0/make-html.mjs "想冒险拿高分，不要限时" [out.html]
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadCatalogue } from '../../dist-m0/src/m0/catalogue.js';
import { parseBrief } from '../../dist-m0/src/m0/brief.js';
import { select } from '../../dist-m0/src/m0/select.js';
import { materialize } from '../../dist-m0/src/m0/materialize.js';
import { buildBrowserBundle } from '../../dist-m0/src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../dist-m0/src/m0/render.js';

if (!existsSync('dist-m0/src/m0/render.js')) {
  console.error('缺少编译产物 dist-m0/，请先执行：npm run m0:build');
  process.exit(2);
}
const text = process.argv[2];
if (text === undefined) { console.error('用法: node tools/m0/make-html.mjs "<一句话需求>" [输出路径]'); process.exit(2); }
const target = resolve(process.argv[3] ?? 'out/game.html');
const catalogue = loadCatalogue('config/recipe-catalogue.json');
const brief = parseBrief(text);
const decision = select(catalogue, brief);
if (decision.action !== 'proceed') {
  console.error(`未能生成：${decision.action} ${decision.reasonCode ?? ''}`.trim());
  process.exit(1);
}
const { document } = materialize(catalogue, brief, decision);
const bundle = buildBrowserBundle();
const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, html, 'utf8');
console.log(`recipe=${decision.recipeId} modifiers=[${(decision.modifiers ?? []).join(',')}]`);
console.log(`项目=${document.project.projectId} goal=${document.project.rules.goal.targetScore} 实体=${document.project.scene.entities.length}`);
console.log(`已写出 ${target}（${html.length} 字节，单文件、离线可玩）`);
