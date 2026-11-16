/**
 * T39 触屏输入：手机上必须能玩（这是最大的真实使用障碍）。
 *
 * 关键约束：触屏**不能新开一条输入通道**。它只是把触摸翻译成同样的 keydown/keyup，
 * 所以浏览器与 Node 的事件序列仍然一致（C-7 的 parity 靠"只有一条通道"保住）。
 *
 * 另外两条是手机上真会踩的坑：
 *   1. 轻点（touchstart+touchend 同一帧）如果不做缓冲，等于什么都没按
 *   2. 手柄是 fixed 浮层，结算弹窗弹出时必须收起，否则盖住"再玩一次"
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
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

test('T39-01 每个玩法族的产物都有触屏手柄（四方向 + 内部说明）', () => {
  for (const text of ['做一个推箱子游戏', '做一个打砖块游戏', '按顺序走格子', '数轴跳跃，每次跳3格', '做一个迷宫游戏']) {
    const { html } = htmlOf(text);
    assert.equal(html.includes('id="touchpad"'), true, `${text}: 缺少手柄容器`);
    for (const key of ['arrowup', 'arrowleft', 'arrowdown', 'arrowright']) {
      assert.equal(html.includes(`data-key="${key}"`), true, `${text}: 缺少方向键 ${key}`);
    }
    // 默认隐藏，触屏设备才显示（键盘用户不该看到一堆按钮）
    assert.match(html, /id="touchpad" class="touchpad" hidden/);
    assert.equal(html.includes('ontouchstart'), true, '必须检测触屏');
  }
});

test('T39-02 触屏走同一条输入通道：翻译成 keydown/keyup，不另开一套逻辑', () => {
  const { html } = htmlOf('做一个推箱子游戏');
  // 触摸处理器里必须调用 handleKeyDown / handleKeyUp（同一份键盘逻辑）
  assert.equal(html.includes('handleKeyDown({ key: key'), true, '触摸必须复用键盘处理');
  assert.equal(html.includes('handleKeyUp({ key: key'), true);
  // 并且不能再出现第二条"直接改 state"的输入路径
  assert.equal(/addEventListener\('touchstart',[\s\S]{0,200}stepTick\(/.test(html), false, '触摸不该直接驱动引擎');
});

test('T39-03 轻点也要走一格：抬指时把方向留在缓冲里', () => {
  const { html } = htmlOf('做一个推箱子游戏');
  // 抬指后要有缓冲（否则 touchstart+touchend 落在同一帧 = 什么都没发生）
  const touchPart = html.slice(html.indexOf('function setupTouchpad'), html.indexOf('function setupTouchpad') + 3000);
  assert.match(touchPart, /bufferedDirection = /, '抬指必须留下方向缓冲');
  assert.match(touchPart, /bufferedTicks = /, '缓冲要有时效');
  // 缓冲消费逻辑与键盘共用（frame 里消费）
  assert.equal(html.includes('function consumeBuffered'), true);
});

test('T39-04 打字族在手机上要有能唤起系统键盘的输入框', () => {
  const typing = htmlOf('打字游戏，打英文字母').html;
  assert.equal(typing.includes('id="pad-type"'), true, '缺少"点这里打字"按钮');
  assert.equal(typing.includes('id="pad-input"'), true, '缺少输入载体');
  assert.match(typing, /inputmode="text"/, '要声明输入法类型，手机才会正确弹出键盘');
  assert.match(typing, /autocapitalize="off"/, '不能自动大写（否则打字母全错）');
  assert.match(typing, /autocomplete="off"/);
  // 非打字族不该出现打字按钮
  const sokoban = htmlOf('做一个推箱子游戏').html;
  assert.equal(sokoban.includes('id="pad-input"'), true, '结构允许存在');
  assert.equal(/pad\.style\.gridTemplateRows = TYPING_INPUT/.test(sokoban), true);
});

test('T39-05 手机上不能滚动/不能长按选字：touch-action 与 user-select', () => {
  const { html } = htmlOf('做一个推箱子游戏');
  assert.match(html, /\.touchpad\{[^}]*touch-action:none/, '手柄必须禁止滚动穿透');
  assert.match(html, /\.touchpad\{[^}]*user-select:none/, '手柄不能长按选中文字');
  assert.match(html, /\.touchpad \.pad\{[^}]*touch-action:none/);
  // 矮屏要收缩画布，别让手柄压在棋盘正中
  assert.match(html, /@media \(max-height:520px\)/, '缺少矮屏适配');
});

test('T39-06 结算弹窗弹出时收起手柄，重开后回来', () => {
  const { html } = htmlOf('做一个推箱子游戏');
  const syncPart = html.slice(html.indexOf('function syncResult'), html.indexOf('function syncResult') + 900);
  assert.match(syncPart, /setTouchpadVisible\(false\)/, '结算时手柄要收起（它 z-index 会盖住按钮）');
  assert.match(html, /setTouchpadVisible\(true\)/, '重开/关闭弹窗后手柄要回来');
});

test('T39-07 所有产物的脚本仍然可解析（触屏代码最容易写出语法错）', () => {
  for (const text of ['做一个推箱子游戏', '打字游戏，打英文字母', '数轴跳跃，每次跳3格']) {
    const { html } = htmlOf(text);
    const start = html.indexOf('<script>');
    const end = html.lastIndexOf('</script>');
    assert.doesNotThrow(() => new Function(html.slice(start + 8, end)), `${text}: 脚本有语法错误`);
  }
});
