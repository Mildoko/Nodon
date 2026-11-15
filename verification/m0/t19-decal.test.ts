/**
 * T19 方块贴花：把孩子的笔画烘成方块表面的纹理。
 *
 * 这条路线的三个红线，都必须用脚本守住：
 *   1. **不是位图**：贴花是 12×12 的整数网格，单文件里不许出现 data:image
 *   2. **不破坏确定性**：同一份素材包烘出来的网格必须逐字节一致（网格顺序、颜色都定死）
 *   3. **不掉性能**：76 块砖逐格画 = 5000+ 次调用/帧，这个玩法会直接变卡
 *      （推箱子当年就是这么修好的，所以这里要有人盯着）
 */
import assert from 'node:assert/strict';
import test from 'node:test';

import { buildDecal, DECAL_SIZE, kidStrokes } from '../../src/m0/decal.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { loadEmbeddedArt, preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { loadPlayer } from './harness.js';
import type { Document } from '../../src/domain/index.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const art = loadEmbeddedArt();

function documentFor(text: string): Document {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed', `${text} → ${decision.action}/${decision.reasonCode ?? ''}`);
  return materialize(catalogue, brief, decision).document;
}
function htmlOf(document: Document, decal?: ReturnType<typeof buildDecal>): string {
  const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  return renderHtml({
    document, bundle, playable: preparePlayableRun(document, bundle),
    ...(decal === undefined ? {} : { decal }),
  });
}

test('T19-01 贴花来自孩子真的画过的东西（不是凭空生成的纹理）', () => {
  const strokes = kidStrokes(art);
  assert.ok(strokes.length > 0, '素材包里必须有孩子画的笔画');
  const points = strokes.reduce((total, stroke) => total + stroke.points.length, 0);
  assert.ok(points > 100, `孩子笔画的总点数太少：${points}`);
  const decal = buildDecal(art);
  assert.ok(decal !== null, '有孩子笔画就必须能烘出贴花');
  assert.equal(decal!.size, DECAL_SIZE);
  // 覆盖度：不能全空（等于没贴），也不能全满（等于一块色板）
  const ratio = decal!.cells.length / (DECAL_SIZE * DECAL_SIZE);
  assert.ok(ratio > 0.1 && ratio < 0.95, `贴花覆盖率 ${(ratio * 100).toFixed(0)}% 不合理`);
});

test('T19-02 网格是整数且可复现：同素材同结果，改笔画就换 id', () => {
  const first = buildDecal(art)!;
  const second = buildDecal(art)!;
  assert.equal(first.id, second.id);
  assert.deepEqual(second.cells, first.cells);
  // 格子序号必须升序、唯一、在界内；颜色必须是调色板里存在的键
  let previous = -1;
  for (const cell of first.cells) {
    assert.ok(Number.isInteger(cell.i), '格子序号必须是整数');
    assert.ok(cell.i > previous, `格子序号必须严格升序：${cell.i} 出现在 ${previous} 之后`);
    assert.ok(cell.i >= 0 && cell.i < DECAL_SIZE * DECAL_SIZE, `格子序号越界：${cell.i}`);
    assert.equal(cell.fill in art.palette, true, `颜色键 ${cell.fill} 不在调色板里`);
    previous = cell.i;
  }
  // 孩子在画板上多画一笔 → 贴花必须变（否则"孩子画的"这个说法就是假的）
  const decorated = {
    ...art,
    accessories: {
      ...art.accessories,
      'kid-test': {
        slot: 'kid' as const, name: 'test',
        parts: [{ op: 'path' as const, points: [[10, 10], [90, 90]] as [number, number][], width: 3, fill: 'body' }],
      },
    },
  };
  const changed = buildDecal(decorated as typeof art);
  assert.ok(changed !== null);
  assert.notEqual(changed!.id, first.id, '多画一笔后贴花 id 必须变化');
});

test('T19-03 没有孩子画过东西时不出贴花（不能给孩子看莫名其妙的纹理）', () => {
  const empty = {
    ...art,
    accessories: Object.fromEntries(Object.entries(art.accessories).filter(([, accessory]) => accessory.slot !== 'kid')),
  };
  assert.equal(kidStrokes(empty as typeof art).length, 0);
  assert.equal(buildDecal(empty as typeof art), null);
  // 生成器也要能接受"没有贴花"：页面照常出，只是方块回到程序纹理
  const document = documentFor('做一个推箱子游戏');
  const html = htmlOf(document, null);
  assert.equal(html.includes('const DECAL = null'), true);
});

test('T19-04 贴花不是位图：HTML 里只有数字网格，没有图片数据', () => {
  const document = documentFor('做一个推箱子游戏');
  const html = htmlOf(document);
  assert.equal(/data:image\//.test(html), false, '不许出现图片 data URI');
  assert.equal(/;base64,/.test(html), false, '不许出现 base64 位图');
  assert.equal(html.includes('const DECAL = {"id":"decal:'), true, '贴花必须以数字网格形式内联');
  assert.equal(html.includes('function drawDecal'), true, '必须有贴花绘制函数');
  // 网格里的每一格都必须是 {i,fill} 这种纯数据
  const match = /const DECAL = (\{.*?\});\n/s.exec(html.replace(/\n/g, '\n'));
  if (match !== null) {
    const parsed = JSON.parse(match[1]!) as { size: number; cells: { i: number; fill: string }[] };
    assert.equal(parsed.size, DECAL_SIZE);
    assert.ok(parsed.cells.every(cell => Number.isInteger(cell.i) && typeof cell.fill === 'string'));
  }
});

test('T19-05 贴花真的画在方块上：推箱子箱子上出现孩子的图案', () => {
  const document = documentFor('做一个推箱子游戏');
  const counts: Record<string, number> = {};
  const store: Record<string | symbol, unknown> = {};
  const counting = (): ProxyHandler<Record<string | symbol, unknown>> => ({
    get: (target, property) => {
      if (property in target) return target[property];
      return () => { const key = String(property); counts[key] = (counts[key] ?? 0) + 1; };
    },
    set: (target, property, value) => { target[property] = value; return true; },
  });
  const player = loadPlayer(htmlOf(document), { context: new Proxy(store, counting()) });
  player.start();
  player.frame()?.(16);
  for (const key of Object.keys(counts)) delete counts[key];
  for (let index = 2; index <= 11; index += 1) player.frame()?.(16 * index);
  // 有贴花：每个箱子一次 drawImage（烘好的小图），三个箱子 ⇒ >=3
  assert.ok((counts['drawImage'] ?? 0) >= 3, `箱子必须贴花，实际 drawImage ${counts['drawImage'] ?? 0} 次`);

  // 关掉贴花后这份调用必须消失
  const without = { ...counts };
  for (const key of Object.keys(counts)) delete counts[key];
  const plain = loadPlayer(htmlOf(document, null), { context: new Proxy(store, counting()) });
  plain.start();
  plain.frame()?.(16);
  for (const key of Object.keys(counts)) delete counts[key];
  for (let index = 2; index <= 11; index += 1) plain.frame()?.(16 * index);
  assert.equal((counts['drawImage'] ?? 0) < (without['drawImage'] ?? 0), true, '关掉贴花后 drawImage 必须变少');
});

test('T19-06 贴花不能把玩法画卡：单帧绘图调用要留在预算内', () => {
  // 打砖块一屏 76 块砖。逐格 fillRect 的版本实测 5000+ 次/帧，这个玩法会明显掉帧；
  // 烘成小图后每块砖只多 1 次 drawImage。
  for (const text of ['做一个打砖块游戏', '做一个推箱子游戏', '做一个迷宫游戏']) {
    const document = documentFor(text);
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
    for (let index = 2; index <= 11; index += 1) player.frame()?.(16 * index);
    const perFrame = Object.values(counts).reduce((total, value) => total + value, 0) / 10;
    assert.ok(perFrame < 2000, `${text}: 稳态单帧 ${Math.round(perFrame)} 次绘图调用，太贵`);
  }
});

test('T19-07 贴花不破坏确定性：两次生成的 HTML 逐字节一致', () => {
  for (const text of ['做一个推箱子游戏', '做一个打砖块游戏']) {
    const first = htmlOf(documentFor(text));
    const second = htmlOf(documentFor(text));
    assert.equal(first, second, `${text}: 两次生成必须完全一致`);
    assert.equal(htmlOf(documentFor(text)) === first, true, `${text}: 第三次生成也必须一致`);
  }
});
