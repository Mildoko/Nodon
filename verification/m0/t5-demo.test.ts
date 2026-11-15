import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { collectRules } from './rules-helper.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { DemoRefused, runDemo } from '../../src/m0/demo.js';
import { loadPlayer, nodeRun } from './harness.js';
import { canonicalJson } from '../../src/domain/index.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const bundle = buildBrowserBundle();

/** G5 的三条冻结输入与期望（M0_PLAN T5 卡） */
const CASES = [
  {
    text: '无守卫30秒收集',
    recipeId: 'RCP-TIMED',
    modifiers: ['MOD-TIMER-LIMIT'],
    check: (result: ReturnType<typeof runDemo>) => {
      assert.equal(collectRules(result.document).timer.enabled, true);
      assert.equal(collectRules(result.document).timer.limit, 30);
      assert.equal(result.document.project.scene.entities.filter(entity => entity.kind === 'guard').length, 0);
    },
  },
  {
    text: '想冒险拿高分，不要限时',
    recipeId: 'RCP-RISK',
    modifiers: [],
    check: (result: ReturnType<typeof runDemo>) => {
      assert.equal(collectRules(result.document).timer.enabled, false);
      assert.equal(collectRules(result.document).goal.targetScore, 6);
      assert.equal(result.document.project.scene.entities.filter(entity => entity.kind === 'guard').length, 1);
    },
  },
  {
    text: '躲避、轻松、不限时',
    recipeId: 'RCP-DODGE-COLLECT',
    modifiers: ['MOD-RELAXED-GUARDS'],
    check: (result: ReturnType<typeof runDemo>) => {
      assert.deepEqual(collectRules(result.document).guards, { speed: 60, detectRadius: 100 });
      assert.equal(result.document.project.scene.entities.filter(entity => entity.kind === 'guard').length, 2);
    },
  },
] as const;

const sorted = (values: readonly string[]): string => [...values].sort().join(',');

test('T5-01 三句话各自命中预期配方、显式改动与关键参数', () => {
  for (const item of CASES) {
    const result = runDemo(item.text);
    assert.equal(result.decision.action, 'proceed', item.text);
    assert.equal(result.decision.recipeId, item.recipeId, item.text);
    assert.equal(sorted(result.decision.modifiers ?? []), sorted(item.modifiers), item.text);
    assert.ok(result.summary.length >= 3, '必须给出「你的要求→采用配方→成品」的解释');
    assert.equal(result.summary.some(line => line.includes(item.recipeId)), true, 'summary 必须写明采用的配方');
    item.check(result);
  }
});

test('T5-02 每条产出都是单文件、可复现、与渲染管线完全一致', () => {
  for (const item of CASES) {
    const first = runDemo(item.text);
    const second = runDemo(item.text);
    assert.equal(first.html, second.html, `${item.text}: 两次生成必须完全相同`);
    // 与 T4 已验证的渲染管线逐字节一致（证明 demo 没有走另一条路）
    // 注意：demo 现在按文档裁剪引擎，所以对照侧也必须用同一份裁剪包
    const trimmed = buildBrowserBundle({ runtimeVersion: first.document.runtimeVersion });
    const direct = renderHtml({ document: first.document, bundle: trimmed, playable: preparePlayableRun(first.document, trimmed) });
    assert.equal(first.html, direct, `${item.text}: demo 必须复用同一渲染管线`);
    for (const pattern of [/https?:\/\//, /<script[^>]+\bsrc=/, /<link\b/i, /\bfetch\s*\(/, /XMLHttpRequest/]) {
      assert.equal(pattern.test(first.html), false, `${item.text}: 命中 ${String(pattern)}`);
    }
    // 裁剪后只内联该玩法族的引擎：收集类有 stepRun，其它族没有
    assert.equal(first.html.includes('function stepRun'), first.document.runtimeVersion === 'collect-chase@1',
      `${item.text}: 只应内联本文档需要的引擎`);
    assert.ok(first.html.length > 20_000, `${item.text}: 产物过小`);
  }
});

test('T5-03 三个产物互不相同（真的生成了三个不同的游戏）', () => {
  const htmls = CASES.map(item => runDemo(item.text).html);
  assert.equal(new Set(htmls).size, 3, '三条输入必须产出三个不同的文件');
  const hashes = CASES.map(item => runDemo(item.text).document.project.semanticHash);
  assert.equal(new Set(hashes).size, 3, 'semanticHash 必须互不相同');
});

test('T5-04 CLI 路径（npm run m0:demo）真的能写出文件，且与库调用逐字节一致', () => {
  const dir = join(tmpdir(), `m0-t5-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  try {
    for (const item of CASES) {
      const target = join(dir, `${item.recipeId}.html`);
      const stdout = execFileSync(process.execPath, ['tools/m0/demo.mjs', item.text, target], { encoding: 'utf8' });
      assert.match(stdout, new RegExp(item.recipeId), 'CLI 必须打印采用的配方');
      assert.match(stdout, /已写出/);
      const written = readFileSync(target, 'utf8');
      assert.equal(written, runDemo(item.text).html, `${item.text}: CLI 产物必须与库调用一致`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('T5-05 不能生成时必须明确拒绝并给出原因码，不得静默产出', () => {
  for (const [text, reason] of [['公开发布到社区', 'publish'], ['更好玩一点', 'low_information'],
    ['不要2个守卫，不限时', 'ambiguous_input'], ['生存加目标10分', 'contradiction']] as const) {
    assert.throws(() => runDemo(text), (error: unknown) => error instanceof DemoRefused
      && error.decision.reasonCode === reason, text);
  }
  // CLI 的错误退出码与信息
  let exitCode = 0;
  let stderr = '';
  try {
    execFileSync(process.execPath, ['tools/m0/demo.mjs', '公开发布到社区'], { encoding: 'utf8', stdio: 'pipe' });
  } catch (error) {
    const failure = error as { status?: number; stderr?: string };
    exitCode = failure.status ?? -1;
    stderr = failure.stderr ?? '';
  }
  assert.equal(exitCode, 1, '拒绝时必须退出码 1');
  assert.match(stderr, /未能生成：.*unsupported/);
});

test('T5-06 决策与材料化仍然满足 T2/T3 的冻结边界（回归）', () => {
  // 三句话都必须出现在 53 条设计预期里，或至少与之一致
  const caseTexts = catalogue.cases
    .filter(item => item.input.type === 'text')
    .map(item => item.input.type === 'text' ? item.input.text : '');
  for (const item of CASES) {
    const decision = select(catalogue, parseBrief(item.text));
    assert.equal(decision.recipeId, item.recipeId, `${item.text} 与 T2 冻结边界不一致`);
    if (caseTexts.includes(item.text)) {
      const matched = catalogue.cases.find(entry => entry.input.type === 'text' && entry.input.text === item.text);
      assert.equal(matched?.expect.recipeId, item.recipeId);
    }
  }
});

test('T5-07 三个产物都做浏览器↔Node parity（T5 自己覆盖，不靠 T4 间接证明）', () => {
  const SMOKE = JSON.parse(readFileSync('verification/inputs/smoke.json', 'utf8')) as {
    segments: readonly { ticks: number; x: number; y: number }[];
  };
  for (const item of CASES) {
    const result = runDemo(item.text);
    const player = loadPlayer(result.html);
    const fromBrowser = player.runScript(SMOKE.segments);
    const fromNode = nodeRun(result.document, {
      runId: 'm0-static', generation: 1,
      buildHash: result.bundleHash, runtimeArtifactHash: result.bundleHash,
      environmentId: 'm0-static', evidenceSource: 'machine_test',
      inputSource: 'catalog_machine', executionClass: 'automation_test',
    }, SMOKE.segments);
    assert.deepEqual(fromBrowser.events, fromNode.events, `${item.text}: 事件必须与 Node 逐字节一致`);
    assert.equal(canonicalJson(fromBrowser.state), canonicalJson(fromNode.state), `${item.text}: 终局快照一致`);
    // 完整性自检在合法产物上必须通过
    assert.equal(player.integrity().includes('不一致'), false, item.text);
  }
});
