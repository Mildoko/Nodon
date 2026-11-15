// M1：一句话 → 模型解析意图 → 程序选配方/材料化 → 单文件游戏
// 用法：node tools/m1/interpret-demo.mjs "想做一个猫追老鼠的游戏" [out.html]
// 需要环境变量：NODON_MODEL_BASE_URL / NODON_MODEL_API_KEY / NODON_MODEL_ID
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { interpret, httpTransport } from '../../dist-m0/src/m1/interpret.js';
import { loadCatalogue } from '../../dist-m0/src/m0/catalogue.js';
import { select } from '../../dist-m0/src/m0/select.js';
import { materialize } from '../../dist-m0/src/m0/materialize.js';
import { buildBrowserBundle } from '../../dist-m0/src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../dist-m0/src/m0/render.js';

if (!existsSync('dist-m0/src/m1/interpret.js')) {
  console.error('缺少编译产物，请先执行：npm run m0:build');
  process.exit(2);
}
const text = process.argv[2];
if (text === undefined) {
  console.error('用法: node tools/m1/interpret-demo.mjs "一句中文需求" [输出路径]');
  process.exit(2);
}
const target = resolve(process.argv[3] ?? 'out/m1.html');

try {
  const { brief, model, raw } = await interpret(httpTransport({}), text);
  console.log('模型原始输出：', raw.replace(/\s+/g, ' ').slice(0, 240));
  console.log('解析结果：', JSON.stringify(model));
  const catalogue = loadCatalogue('config/recipe-catalogue.json');
  const decision = select(catalogue, brief);
  console.log('程序决策：', decision.action, decision.recipeId ?? '', decision.reasonCode ?? '');
  if (decision.action !== 'proceed') {
    console.error('未生成：模型意图没能落到受支持的配方上');
    process.exit(1);
  }
  const { document, record } = materialize(catalogue, brief, decision);
  const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, html, 'utf8');
  console.log(`配方 ${record.recipeId} · 玩法 ${document.runtimeVersion} · 已写出 ${target}（${html.length} 字符）`);
} catch (error) {
  console.error('失败：', error.code ?? '', error.message);
  process.exit(1);
}
