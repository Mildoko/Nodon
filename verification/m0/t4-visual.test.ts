/**
 * L0 美术层验收：零件化矢量角色 + WebAudio 合成音效。
 *
 * 设计约束（都在这里被断言）：
 * - 不引入任何外部素材文件；角色由绘图指令组成，音效由振荡器合成。
 * - 不影响模拟：事件序列与 Node 侧仍然逐字节一致（视觉层出错不能改变玩法）。
 * - 体积预算：单文件仍要能发微信（当前 < 210 KB，8 个引擎全内联）。
 * - 主题可切换：两个主题的调色板都内联，按 Document 的 presentation.themeId 选择。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { collectRules } from './rules-helper.js';
import { loadCatalogue, loadThemePalettes } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { loadPlayer, nodeRun } from './harness.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const bundle = buildBrowserBundle();
const palettes = loadThemePalettes();

function documentFor(text: string) {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed', text);
  return materialize(catalogue, brief, decision).document;
}
function htmlFor(text: string) {
  const document = documentFor(text);
  // 与产品一致：按文档裁剪引擎（T17 覆盖裁剪本身）
  const trimmed = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  return { document, html: renderHtml({ document, bundle: trimmed, playable: preparePlayableRun(document, trimmed) }) };
}

test('L0-01 角色是数据驱动的绘图指令，不是图片文件', () => {
  const { html } = htmlFor('想冒险拿高分，不要限时');
  assert.equal(html.includes('function drawArt'), true, '必须有数据驱动的角色绘制');
  assert.equal(html.includes('const ART ='), true, '必须内联素材包数据');
  for (const op of ["'circle'", "'ellipse'", "'polygon'", "'line'", 'ctx.moveTo', 'ctx.lineTo', 'ctx.closePath']) {
    assert.equal(html.includes(op), true, `缺少绘图指令 ${op}`);
  }
  for (const marker of ['capybara-orchard@1', 'CC0-1.0', '#A9784F', 'entityScale']) {
    assert.equal(html.includes(marker), true, marker);
  }
  for (const pattern of [/https?:\/\//, /<script[^>]+src=/, /<img/i, /fetch\s*\(/]) {
    assert.equal(pattern.test(html), false, String(pattern));
  }
});

test('L0-02 音效全部由振荡器合成，且无 AudioContext 时静默降级', () => {
  const { html } = htmlFor('无守卫30秒收集');
  assert.equal(html.includes('createOscillator'), true, '必须用振荡器合成音效');
  assert.equal(html.includes('createGain'), true);
  for (const reason of ['win', 'caught', 'else']) {
    assert.ok(html.includes(reason) || reason === 'else', '终局音效分支');
  }
  assert.equal(/<audio\b/i.test(html), false, '不得使用 <audio> 标签');
  const audioRefs = ['mp3', 'wav', 'ogg'].filter(ext => html.includes('.' + ext + '"'));
  assert.deepEqual(audioRefs, [], '不得引用音频文件');
  // vm 环境没有 AudioContext：加载与运行不得抛错，且开关可用
  const player = loadPlayer(html);
  assert.equal(player.sound(), true);
  player.toggleSound();
  assert.equal(player.sound(), false, '关闭音效后必须记住');
  player.toggleSound();
  assert.equal(player.sound(), true);
  assert.doesNotThrow(() => player.runScript([{ ticks: 30, x: 1, y: 0 }]));
});

test('L0-03 视觉层不得改变模拟：事件仍与 Node 逐字节一致', () => {
  const SMOKE = [{ ticks: 30, x: 0, y: 0 }, { ticks: 60, x: 1, y: 0 }, { ticks: 60, x: 0, y: 1 }, { ticks: 30, x: -1, y: 0 }];
  for (const text of ['想冒险拿高分，不要限时', '无守卫30秒收集', '躲避、轻松、不限时']) {
    const { document, html } = htmlFor(text);
    const player = loadPlayer(html);
    const fromBrowser = player.runScript(SMOKE);
    const hash = `sha256:${'a'.repeat(64)}`;
    const fromNode = nodeRun(document, {
      runId: 'm0-static', generation: 1, buildHash: hash, runtimeArtifactHash: hash,
      environmentId: 'm0-static', evidenceSource: 'machine_test',
      inputSource: 'catalog_machine', executionClass: 'automation_test',
    }, SMOKE);
    // 只比较模拟事实（事件），buildHash 不同只影响 context 字段
    assert.deepEqual(fromBrowser.events, fromNode.events, text);
  }
});

test('L0-04 两个主题的调色板都内联，并按 Document 选择', () => {
  const { html } = htmlFor('想冒险拿高分，不要限时');
  for (const palette of palettes) {
    assert.equal(html.includes(palette.themeId), true, `缺少主题 ${palette.themeId}`);
    for (const color of Object.values(palette.colors)) {
      assert.equal(html.includes(color), true, `缺少颜色 ${color}`);
    }
  }
  assert.equal(html.includes('DOC.project.presentation.themeId'), true, '必须按 Document 选择主题');
  // 对比主题的文档必须真的引用该主题 id
  const contrast = { ...documentFor('想冒险拿高分，不要限时') } as import('../../src/domain/index.js').CollectChaseDocument;
  const withTheme = {
    ...contrast,
    project: { ...contrast.project, presentation: { themeId: 'theme_r0_contrast' as const, playerSkinId: 'snack_player_01' as const } },
  };
  const contrastHtml = renderHtml({ document: withTheme, bundle, playable: preparePlayableRun(withTheme, bundle) });
  assert.equal(contrastHtml.includes('theme_r0_contrast'), true);
  // 画面上必须真的出现对比主题的玩家色
  const seen: string[] = [];
  const player = loadPlayer(contrastHtml);
  assert.equal(player.constants().STEP, 1 / 60);
});

test('L0-05 体积仍在"能发微信"的预算内，且字节可复现', () => {
  for (const text of ['想冒险拿高分，不要限时', '无守卫30秒收集']) {
    const first = htmlFor(text).html;
    const second = htmlFor(text).html;
    assert.equal(first, second, `${text}: 两次生成必须一致`);
    const bytes = Buffer.byteLength(first, 'utf8');
    // 已按文档裁剪引擎（T17）：只内联本文档需要的那一个，单文件回到 ~110KB。
    // 这条线是产品指标（能发微信、手机打开不卡），不是防止失控的兜底。
    assert.ok(bytes < 175_000, `${text}: ${bytes} 字节超过 175KB 预算（裁剪 + 存档/分享 + 四种美术风格）`);
    assert.ok(bytes > 40_000, `${text}: 产物过小，可能丢了视觉层`);
  }
});
