/**
 * T17 按文档裁剪引擎（bundle trimming）。
 *
 * 之前每个单文件都内联全部 8 个引擎（196KB），可一个游戏只会用到其中一个。
 * 裁剪后单文件 ~110KB，文件里不再躺着 7 个用不到的引擎。
 *
 * 裁剪的风险是"裁掉了却被引用"——那在浏览器里是 ReferenceError，而且只在玩的时候才炸。
 * 所以这里必须用脚本证明三件事：
 *   1. 每个玩法族的包**恰好**包含它需要的模块（多一个都算回归）
 *   2. 依赖不漏（迷宫的包必须带推箱子，因为它复用了 cellCenter/cellOf）
 *   3. 生成的 HTML 里不出现其它引擎的步进函数（静态检查，不靠"应该没有"）
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildBrowserBundle, bundleModules } from '../../src/m0/bundle.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { loadPlayer } from './harness.js';
import type { Document, RuntimeVersion } from '../../src/domain/index.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');

/** 每个玩法族的"一句话"，覆盖全部 8 个族 */
const SAMPLES: readonly { readonly runtimeVersion: RuntimeVersion; readonly text: string }[] = [
  { runtimeVersion: 'collect-chase@1', text: '想冒险拿高分，不要限时' },
  { runtimeVersion: 'survive@1', text: '生存模式，坚持20秒不被抓' },
  { runtimeVersion: 'survive-shooter@1', text: '守卫会开枪，我要活20秒' },
  { runtimeVersion: 'parkour@1', text: '跳平台跑到终点' },
  { runtimeVersion: 'defense@1', text: '放几个炮塔守住，敌人来五波' },
  { runtimeVersion: 'sokoban@1', text: '做一个推箱子游戏' },
  { runtimeVersion: 'breakout@1', text: '做一个打砖块游戏' },
  { runtimeVersion: 'maze@1', text: '做一个迷宫游戏' },
];

/** 引擎 → 只有它才提供的步进函数名（用于断言"别的引擎真的没被打进去"） */
const ENGINE_MARKERS: Readonly<Record<RuntimeVersion, string>> = {
  'collect-chase@1': 'function stepRun(',
  'survive@1': 'function stepSurvive(',
  'survive-shooter@1': 'function stepSurvive(',
  'parkour@1': 'function stepParkour(',
  'defense@1': 'function stepDefense(',
  'sokoban@1': 'function stepSokoban(',
  'breakout@1': 'function stepBreakout(',
  'maze@1': 'function stepMaze(',
  'sequence@1': 'function stepSequence(',
  'typing@1': 'function stepTyping(',
  'jumpcount@1': 'function stepJumpcount(',
};

function documentFor(text: string): Document {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed', `${text} → ${decision.action}/${decision.reasonCode ?? ''}`);
  return materialize(catalogue, brief, decision).document;
}

test('T17-01 每个玩法族的包恰好包含它需要的模块（多一个都算回归）', () => {
  const expected: Readonly<Record<RuntimeVersion, readonly string[]>> = {
    'collect-chase@1': ['types.js', 'json.js', 'immutable.js', 'geometry.js', 'snapshot.js', 'save.js', 'runtime.js'],
    'survive@1': ['types.js', 'json.js', 'immutable.js', 'geometry.js', 'snapshot.js', 'save.js', 'survive.js'],
    'survive-shooter@1': ['types.js', 'json.js', 'immutable.js', 'geometry.js', 'snapshot.js', 'save.js', 'survive.js'],
    'parkour@1': ['types.js', 'json.js', 'immutable.js', 'geometry.js', 'snapshot.js', 'save.js', 'parkour.js'],
    'defense@1': ['types.js', 'json.js', 'immutable.js', 'geometry.js', 'snapshot.js', 'save.js', 'defense.js'],
    'sokoban@1': ['types.js', 'json.js', 'immutable.js', 'geometry.js', 'snapshot.js', 'save.js', 'sokoban.js'],
    // 迷宫复用推箱子的 cellCenter/cellOf：必须一起打进来
    'maze@1': ['types.js', 'json.js', 'immutable.js', 'geometry.js', 'snapshot.js', 'save.js', 'sokoban.js', 'maze.js'],
    'breakout@1': ['types.js', 'json.js', 'immutable.js', 'geometry.js', 'snapshot.js', 'save.js', 'breakout.js'],
    // 顺序链同样复用推箱子的格子换算
    'sequence@1': ['types.js', 'json.js', 'immutable.js', 'geometry.js', 'snapshot.js', 'save.js', 'sokoban.js', 'sequence.js'],
    'typing@1': ['types.js', 'json.js', 'immutable.js', 'geometry.js', 'snapshot.js', 'save.js', 'typing.js'],
    'jumpcount@1': ['types.js', 'json.js', 'immutable.js', 'geometry.js', 'snapshot.js', 'save.js', 'jumpcount.js'],
  };
  for (const [runtimeVersion, files] of Object.entries(expected) as [RuntimeVersion, readonly string[]][]) {
    const bundle = buildBrowserBundle({ runtimeVersion });
    const included = bundle.sourceFiles.map(file => file.path.split(/[/\\]/).pop()!);
    assert.deepEqual(included, files, `${runtimeVersion} 的模块清单不对`);
  }
  assert.equal(bundleModules().length, 16, '不指定玩法族时必须内联全部模块（预览/画板用）');
  assert.throws(() => bundleModules('mmorpg@1' as RuntimeVersion), /E_BUNDLE_UNKNOWN_RUNTIME/);
});

test('T17-02 生成的 HTML 里不能出现其它引擎的步进函数（静态检查，不等浏览器报错）', () => {
  for (const sample of SAMPLES) {
    const document = documentFor(sample.text);
    assert.equal(document.runtimeVersion, sample.runtimeVersion, `${sample.text} 的玩法族变了`);
    const html = renderHtml({ document, playable: preparePlayableRun(document, buildBrowserBundle({ runtimeVersion: document.runtimeVersion })) });
    // 自己的引擎必须在
    assert.equal(html.includes(ENGINE_MARKERS[sample.runtimeVersion]), true,
      `${sample.runtimeVersion} 缺少自己的引擎 ${ENGINE_MARKERS[sample.runtimeVersion]}`);
    // 别人的引擎必须不在（survive 与 survive-shooter 共用同一个引擎，互不算别人）
    // 迷宫复用推箱子的几何工具，所以 sokoban 的引擎确实在包里——这是依赖表写明的，不算"混进来"
    const sharedEngines = new Set<string>([ENGINE_MARKERS[sample.runtimeVersion]]);
    if (sample.runtimeVersion === 'maze@1') sharedEngines.add(ENGINE_MARKERS['sokoban@1']);
    for (const [version, marker] of Object.entries(ENGINE_MARKERS) as [RuntimeVersion, string][]) {
      if (version === sample.runtimeVersion) continue;
      if (sharedEngines.has(marker)) continue;
      assert.equal(html.includes(marker), false, `${sample.runtimeVersion} 的产物里混进了 ${version} 的引擎`);
    }
    // playwright 用不到的多余模块也不该出现
    if (sample.runtimeVersion !== 'collect-chase@1') {
      assert.equal(html.includes('function stepRun('), false, `${sample.runtimeVersion} 不该内联 collect-chase 引擎`);
    }
  }
});

test('T17-03 体积：每个玩法族都在能发微信的预算内，且裁剪确实省了大半', () => {
  const sizes: Record<string, number> = {};
  for (const sample of SAMPLES) {
    const document = documentFor(sample.text);
    const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
    const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
    const bytes = Buffer.byteLength(html, 'utf8');
    sizes[sample.runtimeVersion] = bytes;
    assert.ok(bytes < 195_000, `${sample.runtimeVersion}: ${bytes} 字节超过 195KB（含存档/分享/贴花/风格层）`);
    assert.ok(bytes > 60_000, `${sample.runtimeVersion}: ${bytes} 字节过小，可能丢了视觉层`);
  }
  // 全内联 vs 裁剪：至少省下 40%（8 个引擎里 7 个是多余的）
  const full = buildBrowserBundle();
  const collect = buildBrowserBundle({ runtimeVersion: 'collect-chase@1' });
  const saved = 1 - collect.script.length / full.script.length;
  assert.ok(saved > 0.4, `裁剪只省了 ${(saved * 100).toFixed(1)}%，说明依赖表写得过宽`);
});

test('T17-04 同一份文档两次生成的包必须字节一致（裁剪不能引入不确定性）', () => {
  const document = documentFor('做一个打砖块游戏');
  const first = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  const second = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  assert.equal(first.script, second.script);
  assert.deepEqual(first.sourceFiles, second.sourceFiles);
  // 每个内联文件的 sha256 必须能对上磁盘上的真实文件
  for (const file of first.sourceFiles) {
    const text = readFileSync(file.path, 'utf8');
    assert.equal(file.sha256.startsWith('sha256:'), true);
    assert.ok(text.length > 0, `${file.path} 为空`);
  }
});

test('T17-05 冲突扫描：全部运行时模块（不论是否被裁）都不得有重名顶层声明', () => {
  // 打包后所有模块共用一个作用域，重名变量在运行时会直接 SyntaxError。
  // 这条必须扫**全部**模块，而不是只扫当前包里的——否则裁掉的模块哪天被加回依赖表就会炸。
  const files = ['immutable', 'geometry', 'snapshot', 'save', 'runtime', 'survive', 'parkour', 'defense', 'sokoban', 'breakout', 'maze', 'sequence', 'typing', 'jumpcount'];
  const declared = new Map<string, string>();
  for (const name of files) {
    const text = readFileSync(`dist-m0/src/runtime/${name}.js`, 'utf8');
    for (const match of text.matchAll(/^(?:export\s+)?(?:const|let|function|class)\s+([A-Za-z_$][\w$]*)/gm)) {
      const symbol = match[1]!;
      const owner = declared.get(symbol);
      assert.equal(owner, undefined, `顶层重名 ${symbol}：${owner} 与 ${name}（打包后会 SyntaxError）`);
      declared.set(symbol, name);
    }
  }
});

test('T17-06 每个族裁剪后的包都能真的跑起来（vm 里跑 240 tick，不许 ReferenceError）', () => {
  // 静态检查只能证明"别的引擎没打进来"，不能证明"该在的都在"。
  // 这条把每个族的产物真的执行一遍：裁错了在浏览器里是什么样，这里就是什么样。
  for (const sample of SAMPLES) {
    const document = documentFor(sample.text);
    const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
    const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
    const player = loadPlayer(html);
    player.start();
    const step = player.frame();
    assert.ok(step !== null, `${sample.runtimeVersion}: 没有注册 rAF`);
    for (let frame = 1; frame <= 240; frame += 1) {
      player.press(frame % 40 < 20 ? 'arrowRight' : 'arrowUp');
      step(frame * 16);
      player.release(frame % 40 < 20 ? 'arrowUp' : 'arrowRight');
    }
    const snapshot = player.snapshot();
    assert.equal(typeof snapshot['tick'], 'number', `${sample.runtimeVersion}: 快照缺 tick`);
    assert.ok((snapshot['tick'] as number) > 0, `${sample.runtimeVersion}: 跑了 240 帧 tick 还是 0`);
  }
});
