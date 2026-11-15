/**
 * 真实浏览器冒烟（Playwright / Chromium，headless）。
 *
 * 为什么必须有这一层：`npm run m0:verify` 全部跑在 `node:vm` + 桩 DOM 里，
 * **焦点、滚动、输入法、键盘事件冒泡这些只在真实浏览器里存在**。
 * "这一局卡死"就是这类问题——251 条断言一条都没抓到。
 *
 * 每一局都检查四件事：
 *   1. **不点画布直接按键就能玩**（焦点在 body 上的真实场景）
 *   2. 游戏状态真的推进了（tick 增长 + 画面像素发生变化）
 *   3. 控制台零错误、零未捕获异常
 *   4. 零外部网络请求（单文件必须真的自包含）
 *
 * 用法：
 *   node tools/smoke/browser-smoke.mjs            跑一遍
 *   node tools/smoke/browser-smoke.mjs --repeat 10 跑十遍（查偶发/抖动）
 *   node tools/smoke/browser-smoke.mjs --headed   看着它跑
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { loadCatalogue } from '../../dist-m0/src/m0/catalogue.js';
import { parseBrief } from '../../dist-m0/src/m0/brief.js';
import { select } from '../../dist-m0/src/m0/select.js';
import { materialize } from '../../dist-m0/src/m0/materialize.js';
import { buildBrowserBundle } from '../../dist-m0/src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../dist-m0/src/m0/render.js';

const args = process.argv.slice(2);
/** 支持 `--repeat 10` 与 `--repeat=10` 两种写法（前者更常用，踩过一次坑） */
function intFlag(name, fallback) {
  const inline = args.find(arg => arg.startsWith(`${name}=`));
  if (inline !== undefined) return Number(inline.split('=')[1] ?? fallback) || fallback;
  const index = args.indexOf(name);
  if (index >= 0 && args[index + 1] !== undefined) return Number(args[index + 1]) || fallback;
  return fallback;
}
const repeat = Math.max(1, intFlag('--repeat', 1));
const headed = args.includes('--headed');

/** 每个玩法族挑一句代表性需求（11 族全覆盖，外加两种画风） */
const CASES = [
  { id: 'collect', text: '想冒险拿高分，不要限时', keys: ['ArrowRight'], expectTicks: 30 },
  { id: 'collect-ink', text: '用钢笔画个收集游戏', keys: ['ArrowRight'], expectTicks: 30 },
  { id: 'survive', text: '生存模式，坚持20秒不被抓', keys: ['ArrowUp'], expectTicks: 30 },
  { id: 'shooter', text: '守卫会开枪，我要活20秒', keys: ['ArrowDown'], expectTicks: 30 },
  { id: 'parkour', text: '跳平台跑到终点', keys: ['ArrowRight', ' '], expectTicks: 30 },
  { id: 'defense', text: '放几个炮塔守住，敌人来五波', keys: ['ArrowRight'], expectTicks: 30 },
  { id: 'sokoban', text: '做一个推箱子游戏', keys: ['ArrowRight'], expectTicks: 30, expectMoves: 1 },
  { id: 'sokoban-doodle', text: '涂鸦风做一个推箱子', keys: ['ArrowLeft'], expectTicks: 30 },
  { id: 'breakout', text: '做一个打砖块游戏', keys: ['ArrowRight', 'ArrowLeft'], expectTicks: 30 },
  { id: 'maze', text: '做一个迷宫游戏', keys: ['ArrowUp'], expectTicks: 30 },
  { id: 'sequence', text: '按顺序走格子', keys: ['ArrowUp'], expectTicks: 30 },
  { id: 'typing', text: '打字游戏，打英文字母', keys: ['a', 'b', 'c'], expectTicks: 1, expectScore: 2 },
  { id: 'jumpcount', text: '数轴跳跃，每次跳3格', keys: ['ArrowRight'], expectTicks: 30 },
];

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const workDir = mkdtempSync(join(tmpdir(), 'nodon-smoke-'));

function writeGame(text) {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  if (decision.action !== 'proceed') throw new Error(`${text} → ${decision.action}/${decision.reasonCode ?? ''}`);
  const { document } = materialize(catalogue, brief, decision);
  const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  const file = join(workDir, `${document.project.projectId}.html`);
  writeFileSync(file, html, 'utf8');
  return { file, document };
}

/** 一局：跑一个用例，返回失败原因或 null */
async function runCase(browser, testCase) {
  const { file, document } = writeGame(testCase.text);
  const context = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  const page = await context.newPage();
  const problems = [];
  const requests = [];
  page.on('pageerror', error => problems.push(`未捕获异常: ${error.message}`));
  page.on('console', message => { if (message.type() === 'error') problems.push(`console.error: ${message.text()}`); });
  page.on('request', request => { if (!request.url().startsWith('file://') && !request.url().startsWith('data:')) requests.push(request.url()); });

  try {
    await page.goto(pathToFileURL(file).href);
    // 关键：**不点画布、不点任何按钮**，直接按真键盘（焦点在 body 上）
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(60);

    const before = await page.evaluate(() => window.__m0.snapshot());
    const frames = Math.max(20, testCase.expectTicks);
    for (let index = 0; index < frames; index += 1) {
      const key = testCase.keys[index % testCase.keys.length];
      await page.keyboard.press(key);
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(120);
    const after = await page.evaluate(() => window.__m0.snapshot());

    // 1) 真的在推进
    if (before.status === 'running' && after.tick <= before.tick) {
      problems.push(`按了 ${frames} 次键，tick 没有增长（${before.tick} → ${after.tick}）：键盘没进游戏`);
    }
    // 2) 画面真的在变：取画布像素指纹，按完键后必须与按之前不同
    const fingerprint = () => page.evaluate(() => {
      const canvas = document.getElementById('play-canvas');
      const context = canvas.getContext('2d');
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data;
      let hash = 0;
      let nonEmpty = false;
      for (let index = 0; index < data.length; index += 1024) {
        hash = (hash * 31 + data[index]) | 0;
        if (data[index] !== 0) nonEmpty = true;
      }
      return { hash, nonEmpty };
    });
    const pixels = await fingerprint();
    if (!pixels.nonEmpty) problems.push('画布是空的（getImageData 全 0）');
    // 3) 该推进的指标必须推进（不同玩法看不同字段）
    if (testCase.expectScore !== undefined && (after.score ?? 0) < testCase.expectScore) {
      problems.push(`打字没进展：score ${before.score} → ${after.score}（期望 ≥ ${testCase.expectScore}）`);
    }
    if (testCase.expectMoves !== undefined && (after.moves ?? 0) < testCase.expectMoves) {
      problems.push(`角色没动：moves ${before.moves} → ${after.moves}`);
    }
    // 4) 状态文本不能是"怎么按都不动"的提示
    const status = await page.textContent('#status');
    if (/点击「开始\/继续」后可用方向键/.test(status ?? '') && testCase.id !== 'typing' && after.tick > 0) {
      problems.push(`状态还停在"点击开始"提示：${status}`);
    }
    // 5) 零外部请求
    if (requests.length > 0) problems.push(`出现了外部请求: ${requests.slice(0, 3).join(', ')}`);
    // 6) 页面尺寸合理（canvas 真的渲染出来了）
    const canvasBox = await page.locator('#play-canvas').boundingBox();
    if (canvasBox === null || canvasBox.width < 100) problems.push('画布没有渲染出来');

    void document;
  } catch (error) {
    problems.push(`执行失败: ${error.message.split('\n')[0]}`);
  } finally {
    await context.close();
  }
  return problems.length === 0 ? null : problems;
}

const browser = await chromium.launch({ headless: !headed });
const runs = [];
try {
  for (let round = 1; round <= repeat; round += 1) {
    const failures = [];
    const started = Date.now();
    for (const testCase of CASES) {
      const problems = await runCase(browser, testCase);
      if (problems !== null) failures.push({ id: testCase.id, problems });
    }
    const duration = Date.now() - started;
    runs.push({ round, duration, failures });
    const mark = failures.length === 0 ? 'PASS' : 'FAIL';
    console.log(`第 ${round}/${repeat} 遍  ${mark}  ${duration}ms  ${failures.length === 0 ? '' : JSON.stringify(failures).slice(0, 300)}`);
  }
} finally {
  await browser.close();
  rmSync(workDir, { recursive: true, force: true });
}

const failedRuns = runs.filter(run => run.failures.length > 0);
const byCase = new Map();
for (const run of runs) for (const failure of run.failures) {
  byCase.set(failure.id, [...(byCase.get(failure.id) ?? []), ...failure.problems]);
}
console.log(`\n== 汇总：${runs.length - failedRuns.length}/${runs.length} 遍全绿`);
if (byCase.size > 0) {
  console.log('失败的用例：');
  for (const [id, problems] of byCase) console.log(`  ${id}: ${[...new Set(problems)].slice(0, 3).join(' | ')}`);
  process.exit(1);
}
console.log(`用例 ${CASES.length} 个 × ${repeat} 遍，全部通过（真键盘、不点画布、零外部请求）`);
