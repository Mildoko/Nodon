/**
 * 手机横屏 + 真触摸事件冒烟（Playwright，hasTouch + isMobile）。
 *
 * 为什么必须单独一套：触屏是唯一"只在真设备上才存在"的输入。
 * node:vm 里没有触摸事件，桌面冒烟也不模拟手指，所以：
 *   - 手柄有没有出现在视口内
 *   - 轻点一下到底会不会走一格（touchstart+touchend 同帧就是这个坑）
 *   - 打字族能不能唤起系统键盘并打出字
 * 这些只能真跑。两个真 bug 就是这里抓的：手柄在折叠线以下 / 轻点落在同一帧。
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

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const workDir = mkdtempSync(join(tmpdir(), 'nodon-touch-'));
const problems = [];
const check = (condition, message) => { if (!condition) problems.push(message); };

function writeGame(text) {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  if (decision.action !== 'proceed') throw new Error(`${text} → ${decision.action}`);
  const { document } = materialize(catalogue, brief, decision);
  const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  const file = join(workDir, `${document.project.projectId}.html`);
  writeFileSync(file, html, 'utf8');
  return pathToFileURL(file).href;
}

const browser = await chromium.launch();
// 手机横屏（iPhone 12 横放）：390x844 转置
const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });

try {
  // ---- 方向类：轻点必须走一格 ----
  for (const [id, text] of [['sokoban', '做一个推箱子游戏'], ['breakout', '做一个打砖块游戏'], ['maze', '做一个迷宫游戏'], ['jumpcount', '数轴跳跃，每次跳3格']]) {
    const page = await context.newPage();
    page.on('pageerror', error => problems.push(`${id}: 未捕获异常 ${error.message.split('\n')[0]}`));
    await page.goto(writeGame(text));
    await page.waitForTimeout(250);
    check(await page.isVisible('#touchpad'), `${id}: 手柄没有显示`);
    const padBox = await page.locator('#touchpad').boundingBox();
    check(padBox !== null && padBox.y + padBox.height <= 390 && padBox.x + padBox.width <= 844, `${id}: 手柄超出视口（手机上够不着）`);
    const canvasBox = await page.locator('#play-canvas').boundingBox();
    const overlaps = padBox !== null && canvasBox !== null
      && !(padBox.x > canvasBox.x + canvasBox.width || padBox.x + padBox.width < canvasBox.x
        || padBox.y > canvasBox.y + canvasBox.height || padBox.y + padBox.height < canvasBox.y);
    check(overlaps === false, `${id}: 手柄压在棋盘上`);

    const right = await page.locator('.pad[data-key="arrowright"]').boundingBox();
    const before = await page.evaluate(() => window.__m0.snapshot());
    for (let index = 0; index < 8; index += 1) {
      await page.touchscreen.tap(right.x + right.width / 2, right.y + right.height / 2);
      await page.waitForTimeout(40);
    }
    await page.waitForTimeout(250);
    const after = await page.evaluate(() => window.__m0.snapshot());
    check(after.tick > before.tick, `${id}: 轻点 8 次 tick 没变化（${before.tick} → ${after.tick}）`);
    await page.close();
  }

  // ---- 打字类：唤起系统键盘并打出字 ----
  const typingPage = await context.newPage();
  typingPage.on('pageerror', error => problems.push(`typing: 未捕获异常 ${error.message.split('\n')[0]}`));
  await typingPage.goto(writeGame('打字游戏，打英文字母'));
  await typingPage.waitForTimeout(250);
  check(await typingPage.isVisible('#pad-type'), 'typing: 缺少"点这里打字"');
  await typingPage.tap('#pad-type');
  await typingPage.waitForTimeout(150);
  check(await typingPage.evaluate(() => document.activeElement && document.activeElement.id === 'pad-input'), 'typing: 点完之后输入框没有拿到焦点');
  await typingPage.keyboard.type('abcdef');
  await typingPage.waitForTimeout(400);
  const typingSnap = await typingPage.evaluate(() => window.__m0.snapshot());
  check((typingSnap.score ?? 0) >= 5, `typing: 打出 6 个字母只得了 ${typingSnap.score} 分`);
  // 通关后手柄要收起（不能盖住弹窗按钮）
  check(!(await typingPage.isVisible('.pad[data-key="arrowup"]')), 'typing: 结算弹窗弹出时手柄没有收起');
  await typingPage.close();
} catch (error) {
  problems.push('执行失败: ' + error.message.split('\n')[0]);
} finally {
  await context.close();
  await browser.close();
  rmSync(workDir, { recursive: true, force: true });
}

if (problems.length > 0) {
  console.log('FAIL');
  for (const problem of problems) console.log('  -', problem);
  process.exit(1);
}
console.log('PASS  手机横屏真触摸：4 族轻点可走 / 手柄在视口内且不压棋盘 / 打字族可唤起键盘 / 结算收起手柄');
