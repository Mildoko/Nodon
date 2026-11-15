/**
 * T28 输入焦点：这一局"卡死"的真正原因。
 *
 * 报障原话：进行中的这一局好像卡死了。查下来不是模拟卡住，是**键盘事件只绑在画布上**：
 *   - 页面刚打开时焦点在 body，按方向键什么都不会发生
 *   - 打字游戏更严重：不点一下画布，一个字都打不进去
 *   - 切一下窗口（window blur）就 paused = true，且没有任何提示
 *
 * 修法是键盘只绑 document 一处（绑两处会让同一次按键被处理两遍），
 * 并且失焦时明确告诉孩子"已暂停，按方向键或点开始继续"。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { loadPlayer } from './harness.js';
import type { Document } from '../../src/domain/index.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');

function htmlOf(text: string): { html: string; document: Document } {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed', text);
  const { document } = materialize(catalogue, brief, decision);
  const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  return { html: renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) }), document };
}

test('T28-01 键盘只绑一处：不能同一次按键被处理两遍', () => {
  const { html } = htmlOf('打字游戏，打英文字母');
  // 只允许 document 上的 keydown；画布上再绑一次会让每个字符进两次
  const canvasBindings = (html.match(/canvasElement\.addEventListener\('keydown'/g) ?? []).length;
  assert.equal(canvasBindings, 0, '键盘不能再绑在画布上（会与 document 重复处理）');
  assert.equal((html.match(/document\.addEventListener\('keydown'/g) ?? []).length, 1, '键盘必须绑在 document 上');
});

test('T28-02 打字游戏不需要先点画布：页面级按键就能打完整关', () => {
  const { html, document } = htmlOf('打字游戏，打英文字母');
  const player = loadPlayer(html);
  player.start();
  const items = (document.project.scene as unknown as { items: { answer: string }[] }).items;
  const target = (document.project.rules as { typing: { targetCount: number } }).typing.targetCount;
  for (const item of items.slice(0, target)) {
    for (const key of item.answer) player.pressGlobal(key);
  }
  const snapshot = player.snapshot();
  assert.equal(snapshot['score'], target, `页面级按键应当打满 ${target} 条（实际 ${String(snapshot['score'])}）`);
  assert.equal((snapshot['terminal'] as { reason?: string } | null)?.reason, 'cleared');
  // 每次按键只进一次：打对 6 条，错次数必须是 0
  assert.equal(snapshot['moves'], 0, '同一次按键被处理两遍时会多出错误，错次数必须为 0');
});

test('T28-03 方向键也走页面级：焦点不在画布上照样能走', () => {
  const { html } = htmlOf('做一个推箱子游戏');
  const player = loadPlayer(html);
  player.start();
  for (let frame = 1; frame <= 40; frame += 1) {
    player.pressGlobal('ArrowRight');
    player.frame()?.(frame * 16);
  }
  assert.ok((player.snapshot()['moves'] as number) > 0, '页面级方向键应当能移动角色');
});

test('T28-04 失焦暂停要说原因，按一下方向键就能继续', () => {
  const { html } = htmlOf('做一个推箱子游戏');
  const player = loadPlayer(html);
  player.start();
  assert.equal(player.paused(), false);
  player.blur();
  assert.equal(player.paused(), true, '失焦要暂停');
  const text = String(player.nodes['status']?.textContent ?? '');
  assert.match(text, /已暂停/, '必须有"已暂停"的提示');
  assert.match(text, /方向键|开始/, '必须告诉孩子怎么继续');
  // 页面级方向键直接恢复
  player.pressGlobal('ArrowRight');
  player.frame()?.(16);
  assert.equal(player.paused(), false, '按方向键应当自动继续');
  assert.ok((player.snapshot()['moves'] as number) >= 0);
});

test('T28-05 点页面任意处会把焦点还给画布，但输入框例外（题组/挑战码要能输入）', () => {
  const { html } = htmlOf('做一个推箱子游戏');
  // 代码层面确认：pointerdown 里有 input/textarea 的豁免
  assert.match(html, /tag === 'input' \|\| tag === 'textarea'/, '点输入框时不能抢焦点，否则题组/挑战码打不了字');
  assert.equal(html.includes("canvasElement.addEventListener('pointerdown'"), true);
});
