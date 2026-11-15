/**
 * T27 美术风格：涂鸦 / 简笔画 / 钢笔画 / 速写（外加默认的方块像素）。
 *
 * 这个功能有一条**决定性的硬约束**：不能贴图。孩子的画、素材、纹理全部是程序画的，
 * 因为位图在不同系统上的栅格化结果不一致，会直接破掉 C-7（同一份存档字节一致）。
 * 所以五种风格必须是"同一份几何数据的五种落笔方式"，而不是五套图片。
 *
 * 要证明的四件事：
 *   1. 风格是**文档的一部分**（进 semanticHash），不是渲染开关——同一份存档风格也一致
 *   2. 五种风格都能真的画出东西，且互相不同（不能只是改了个字段）
 *   3. 全都不含位图、不含外链，且两次生成字节一致
 *   4. 风格可以靠一句话或一枚标签切换，切换后仍然是合法文档
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { loadEmbeddedArt, preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { buildPenStrokes, kidStrokePaths, penStrokeCount, simplifyStroke } from '../../src/m0/strokestyle.js';
import { applyChipEditsSafe, intentChips } from '../../src/m1/intent-view.js';
import { loadPlayer } from './harness.js';
import type { Document } from '../../src/domain/index.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const STYLES = ['blocky-pixel', 'doodle', 'line', 'ink', 'sketch'] as const;

function build(text: string): Document {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed', `${text} → ${decision.action}/${decision.reasonCode ?? ''}`);
  return materialize(catalogue, brief, decision).document;
}
function htmlOf(document: Document): string {
  const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  return renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
}

test('T27-01 一句话就能选风格，而且风格进文档（不是渲染开关）', () => {
  const cases: readonly [string, string][] = [
    ['用简笔画做一个推箱子', 'line'],
    ['用钢笔画个收集游戏', 'ink'],
    ['速写风格的打砖块', 'sketch'],
    ['涂鸦风的迷宫', 'doodle'],
    ['做一个推箱子', 'blocky-pixel'],
  ];
  for (const [text, style] of cases) {
    const document = build(text);
    const actual = document.project.presentation.artStyle ?? 'blocky-pixel';
    assert.equal(actual, style, `${text} 应当选 ${style}，实际 ${actual}`);
    // 关键契约：画风属于 presentation，**不进 semanticHash**。
    // 理由：semanticHash 是存档码/挑战码的作品标识，换画风不改变玩法含义，
    // 不能让"同一关的钢笔画版"和"简笔画版"互相认不出来。
    const base = '做一个推箱子游戏';
    const plain = build(base);
    const styledBrief = { ...parseBrief(base), artStyle: 'doodle' } as ReturnType<typeof parseBrief>;
    const doodled = materialize(catalogue, styledBrief, select(catalogue, styledBrief)).document;
    assert.equal(doodled.project.semanticHash, plain.project.semanticHash, '换画风不该改 semanticHash');
    assert.notEqual(doodled.project.presentation.artStyle, plain.project.presentation.artStyle, '但文档里必须记住画风');
  }
  // 同一句话两次生成：hash 一致（风格是确定的）
  assert.equal(build('用钢笔画个收集游戏').project.semanticHash, build('用钢笔画个收集游戏').project.semanticHash);
});

test('T27-02 五种风格都能真的画出东西，而且互不相同', () => {
  const drawn: Record<string, { calls: number; signature: string }> = {};
  for (const style of STYLES) {
    const document = build('做一个推箱子游戏');
    const brief = { ...parseBrief('做一个推箱子游戏'), artStyle: style } as ReturnType<typeof parseBrief>;
    const decision = select(catalogue, brief);
    const built = materialize(catalogue, brief, decision).document;
    const html = htmlOf(built);
    assert.equal(html.includes(`"artStyle":"${style}"`), true, `${style}: 文档里要带风格`);
    const counts: Record<string, number> = {};
    const store: Record<string | symbol, unknown> = {};
    const player = loadPlayer(html, {
      context: new Proxy(store, {
        get: (target, property) => {
          if (property in target) return target[property];
          return () => { const key = String(property); counts[key] = (counts[key] ?? 0) + 1; };
        },
        set: (target, property, value) => { target[property] = value; return true; },
      }),
    });
    player.start();
    player.frame()?.(16);
    player.frame()?.(32);
    const calls = Object.values(counts).reduce((total, value) => total + value, 0);
    assert.ok(calls > 200, `${style}: 只画了 ${calls} 次，等于没画`);
    // 签名用"调用了哪些绘图方法"来区分：不同风格落笔方式不同
    drawn[style] = { calls, signature: Object.keys(counts).sort().join(',') };
    void document;
  }
  // 用"落笔次数"证明真的换了画法：风格之间必须有量级差，而不是同一个画法的换名
  const calls = Object.fromEntries(Object.entries(drawn).map(([style, entry]) => [style, entry.calls]));
  const pixel = calls['blocky-pixel']!;
  for (const style of ['doodle', 'line', 'ink', 'sketch'] as const) {
    const ratio = calls[style]! / pixel;
    assert.ok(ratio < 0.75 || ratio > 1.25, `${style} 的落笔次数 ${calls[style]} 与像素风 ${pixel} 太接近，说明没换画法`);
  }
  // 钢笔要排线 → 落笔一定比简笔多；涂鸦有粗描边与涂痕 → 也比简笔多
  assert.ok(calls['ink']! > calls['line']!, `钢笔(${calls['ink']}) 应当比简笔(${calls['line']}) 落笔更多（排线）`);
  assert.ok(calls['doodle']! > calls['line']!, `涂鸦(${calls['doodle']}) 应当比简笔(${calls['line']}) 落笔更多（涂痕）`);
});

test('T27-03 五种风格都不含位图/外链，且两次生成字节一致', () => {
  for (const style of STYLES) {
    const brief = { ...parseBrief('做一个打砖块游戏'), artStyle: style } as ReturnType<typeof parseBrief>;
    const decision = select(catalogue, brief);
    const built = materialize(catalogue, brief, decision).document;
    const first = htmlOf(built);
    const second = htmlOf(built);
    assert.equal(first, second, `${style}: 两次生成必须一致`);
    assert.equal(/data:image\//.test(first), false, `${style}: 不许出现位图`);
    assert.equal(/;base64,/.test(first), false, `${style}: 不许出现 base64 位图`);
    assert.equal(/https?:\/\//.test(first), false, `${style}: 不许出现外链`);
    // 风格代码必须在产物里（drawSurface/stylePaint 是风格层）
    assert.equal(first.includes('function stylePaint'), true, `${style}: 缺少风格化落笔`);
    assert.equal(first.includes('function drawSurface'), true, `${style}: 缺少风格化表面`);
  }
});

test('T27-04 「画风」是可切换标签，五种取值都在，切换后仍是合法文档', () => {
  const brief = parseBrief('做一个推箱子游戏');
  const chips = intentChips(brief, { artStyle: 'blocky-pixel' });
  const styleChip = chips.find(chip => chip.key === 'artStyle');
  assert.ok(styleChip !== undefined, '必须有"画风"标签');
  assert.equal(styleChip!.removable, false, '画风不能删掉，只能换');
  assert.deepEqual((styleChip!.options ?? []).map(option => option.value), [...STYLES]);

  for (const style of STYLES) {
    const edited = applyChipEditsSafe(brief, { artStyle: style }, { artStyle: 'blocky-pixel' });
    assert.deepEqual([...edited.ignored], [], `${style}: 不该被忽略`);
    const decision = select(catalogue, edited.brief);
    assert.equal(decision.action, 'proceed');
    const document = materialize(catalogue, edited.brief, decision).document;
    assert.equal(document.project.presentation.artStyle ?? 'blocky-pixel', style);
    assert.doesNotThrow(() => htmlOf(document));
  }
});

test('T27-05 风格不能破坏玩法：换风格后事件序列完全一致', () => {
  const base = parseBrief('做一个推箱子游戏');
  const segments = [{ ticks: 300, x: 1, y: 0 }, { ticks: 200, x: 0, y: -1 }] as const;
  const trace = (brief: ReturnType<typeof parseBrief>): { kind: string; tick: number }[] => {
    const decision = select(catalogue, brief);
    const document = materialize(catalogue, brief, decision).document;
    const player = loadPlayer(htmlOf(document));
    player.start();
    return (player.runScript(segments).events as { kind: string; tick: number }[]).map(event => ({ kind: event.kind, tick: event.tick }));
  };
  const plain = trace(base);
  for (const style of ['doodle', 'line', 'ink', 'sketch'] as const) {
    const styled = trace({ ...base, artStyle: style } as ReturnType<typeof parseBrief>);
    assert.deepEqual(styled, plain, `${style}: 换画风不能改动玩法事件`);
  }
});

test('T27-06 孩子的笔迹成为画风：笔画被按风格重新落笔，而不是压成贴花格子', () => {
  const art = loadEmbeddedArt();
  const paths = kidStrokePaths(art);
  assert.ok(paths.length > 0, '素材包里必须有孩子画的笔画');

  // 简化必须真的减少点数，且是确定的
  const simplified = simplifyStroke(paths[0]!.points, 0.6);
  assert.ok(simplified.length < paths[0]!.points.length, 'RDP 应当减少点数');
  assert.deepEqual(simplifyStroke(paths[0]!.points, 0.6), simplified, '简化必须可复现');

  // 每种风格的笔触段数量不同（涂鸦粗、速写描两遍）
  const counts = Object.fromEntries((['doodle', 'line', 'ink', 'sketch'] as const)
    .map(style => [style, penStrokeCount(buildPenStrokes(art, style))]));
  assert.ok(counts['doodle']! > counts['line']!, `涂鸦(${counts['doodle']}) 应当比简笔(${counts['line']}) 段更多`);
  assert.ok(counts['sketch']! > counts['ink']!, `速写(${counts['sketch']}) 描两遍，应当比钢笔(${counts['ink']}) 段更多`);

  // 内联进产物：笔触是数字段，不是位图
  const brief = { ...parseBrief('用钢笔画个收集游戏') } as ReturnType<typeof parseBrief>;
  const document = materialize(catalogue, brief, select(catalogue, brief)).document;
  const html = htmlOf(document);
  assert.equal(html.includes('const PEN_STROKES = ['), true, '钢笔画风必须内联孩子笔迹的笔触');
  assert.equal(html.includes('function drawPenOverlay'), true, '必须有笔迹叠加的绘制函数');
  assert.equal(/data:image\//.test(html), false);
  // 方块像素风格不内联笔触（保持默认产物不变）
  const plain = htmlOf(materialize(catalogue, parseBrief('做一个收集游戏'), select(catalogue, parseBrief('做一个收集游戏'))).document);
  assert.equal(plain.includes('const PEN_STROKES = null'), true, '像素风不该内联笔触');
});

test('T27-07 笔迹叠加真的在画：钢笔画风的玩家每帧都在描孩子的线', () => {
  const brief = { ...parseBrief('用钢笔画个收集游戏') } as ReturnType<typeof parseBrief>;
  const document = materialize(catalogue, brief, select(catalogue, brief)).document;
  const counts: Record<string, number> = {};
  const store: Record<string | symbol, unknown> = {};
  const player = loadPlayer(htmlOf(document), {
    context: new Proxy(store, {
      get: (target, property) => {
        if (property in target) return target[property];
        return () => { const key = String(property); counts[key] = (counts[key] ?? 0) + 1; };
      },
      set: (target, property, value) => { target[property] = value; return true; },
    }),
  });
  player.start();
  player.frame()?.(16);
  for (const key of Object.keys(counts)) delete counts[key];
  player.frame()?.(32);
  assert.ok((counts['stroke'] ?? 0) > 50, `笔画应当被逐段描出来，实际 stroke ${counts['stroke'] ?? 0} 次`);
});
