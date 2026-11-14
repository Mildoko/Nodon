/**
 * 第二个玩法族（survive@1）验收。
 *
 * 要证明的事：
 * 1. 语义真的不同：胜利条件从"收满分"变成"活够 N 秒"，且没有奖励。
 * 2. 引擎仍然确定性：同输入同事件序列，浏览器↔Node 一致。
 * 3. 收集玩法**完全没被影响**：冻结向量与 K-G01 必须原样通过（在 t4 里）。
 * 4. 边界：无守卫/带奖励/生存+目标分 等非法组合必须被拒。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertDocument, canonicalSHA256, validatePlayability, type SurviveDocument } from '../../src/domain/index.js';
import { createRunAny, stepRunAny, createSurviveRun, stepSurvive } from '../../src/runtime/index.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize, MaterializeError } from '../../src/m0/materialize.js';
import { buildBrowserBundle, bundleHash } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { loadPlayer } from './harness.js';
import { surviveRules } from './rules-helper.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const HASH = `sha256:${'e'.repeat(64)}`;
const context = {
  runId: 'm0-survive', generation: 1, buildHash: HASH, runtimeArtifactHash: HASH,
  environmentId: 'm0-static', evidenceSource: 'machine_test',
  inputSource: 'catalog_machine', executionClass: 'automation_test',
} as const;

function surviveDocumentFor(text: string): SurviveDocument {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed', `${text} → ${String(decision.reasonCode)}`);
  const { document } = materialize(catalogue, brief, decision);
  assert.equal(document.runtimeVersion, 'survive@1', text);
  return document;
}

test('T6-01 生存配方：无奖励、至少一个守卫、秒数合法', () => {
  const surviveRecipes = catalogue.recipes.filter(recipe => recipe.runtimeVersion === 'survive@1');
  assert.equal(surviveRecipes.length, 2, '必须有 2 个生存配方');
  for (const recipe of surviveRecipes) {
    const document = surviveDocumentFor(recipe.recipeId === 'RCP-SURVIVE' ? '生存模式，坚持20秒' : '两个守卫，坚持30秒');
    const rules = surviveRules(document);
    assert.equal(rules.survive.seconds % 5, 0);
    assert.ok(rules.survive.seconds >= 10 && rules.survive.seconds <= 300);
    const guards = document.project.scene.entities.filter(entity => entity.kind === 'guard').length;
    assert.ok(guards >= 1, '生存必须有威胁');
    assert.equal(document.project.scene.entities.filter(entity => entity.kind === 'normal' || entity.kind === 'high').length, 0, '生存不应有奖励');
    assert.equal(validatePlayability(document).playable, true);
  }
});

test('T6-02 逃得掉：不主动送死就能活够 20 秒获胜（reason=survived）', () => {
  const document = surviveDocumentFor('生存模式，坚持20秒');
  let state = createSurviveRun(document, context).state;
  // 一直向左跑，远离守卫（LP-DODGE-SPLIT 的守卫在右侧）
  let ticks = 0;
  while (state.status === 'running' && ticks < 3000) {
    state = stepSurvive(state, { x: -1, y: 0 }).state;
    ticks += 1;
  }
  assert.equal(state.status, 'ended');
  assert.equal(state.terminal?.reason, 'survived', '活够时间应当获胜');
  assert.equal(state.tick, surviveRules(document).survive.seconds * 60, '胜利必须发生在 exactly seconds×60 tick');
});

test('T6-03 送死会被抓（reason=caught），且不是"超时"', () => {
  const document = surviveDocumentFor('生存模式，坚持20秒');
  const guard = document.project.scene.entities.find(entity => entity.kind === 'guard');
  const player = document.project.scene.entities.find(entity => entity.kind === 'player');
  assert.ok(guard && player);
  // 朝守卫方向走
  const dx = Math.sign(guard.x - player.x) as -1 | 0 | 1;
  const dy = Math.sign(guard.y - player.y) as -1 | 0 | 1;
  let state = createSurviveRun(document, context).state;
  let ticks = 0;
  while (state.status === 'running' && ticks < 3000) {
    state = stepSurvive(state, { x: dx, y: dy }).state;
    ticks += 1;
  }
  assert.equal(state.terminal?.reason, 'caught');
  assert.equal(state.terminal?.caught, true);
  assert.ok(state.tick < surviveRules(document).survive.seconds * 60, '被抓必须早于胜利时间');
});

test('T6-04 确定性：同脚本两次运行事件序列一致，且不含墙钟', () => {
  const document = surviveDocumentFor('两个守卫，坚持30秒');
  const run = (): string => {
    let state = createRunAny(document, context).state;
    const events: unknown[] = [];
    for (let index = 0; index < 240; index += 1) {
      if (state.status !== 'running') break;
      const result = stepRunAny(state, { x: index % 2 === 0 ? 1 : -1, y: 0 });
      state = result.state;
      events.push(...result.events);
    }
    return canonicalSHA256(events as never);
  };
  assert.equal(run(), run());
  const serialized = JSON.stringify(createSurviveRun(document, context).events);
  assert.equal(/Date|performance|now\(/.test(serialized), false);
});

test('T6-05 浏览器与 Node 同源：survive 也走同一份引擎', () => {
  const document = surviveDocumentFor('生存模式，坚持20秒');
  const bundle = buildBrowserBundle();
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  assert.equal(html.includes('function stepSurvive'), true, '单文件必须内联 survive 引擎');
  assert.equal(html.includes("const SURVIVE = DOC.runtimeVersion === 'survive@1'"), true, '播放器必须按玩法族分发');
  const player = loadPlayer(html);
  const script = [{ ticks: 300, x: -1, y: 0 }];
  const fromBrowser = player.runScript(script);
  let state = createSurviveRun(document, {
    runId: 'm0-static', generation: 1, buildHash: bundleHash(bundle), runtimeArtifactHash: bundleHash(bundle),
    environmentId: 'm0-static', evidenceSource: 'machine_test',
    inputSource: 'catalog_machine', executionClass: 'automation_test',
  }).state;
  const nodeEvents: unknown[] = [];
  for (const segment of script) {
    for (let index = 0; index < segment.ticks; index += 1) {
      if (state.status !== 'running') break;
      const result = stepSurvive(state, { x: -1, y: 0 });
      state = result.state;
      nodeEvents.push(...result.events);
    }
  }
  assert.deepEqual(fromBrowser.events, nodeEvents, '浏览器事件必须与 Node 逐字节一致');
});

test('T6-06 非法组合必须被拒：无守卫、带奖励、生存+目标分', () => {
  const document = surviveDocumentFor('生存模式，坚持20秒');
  const rules = surviveRules(document);
  // 无守卫
  const noGuard = {
    ...document,
    project: {
      ...document.project,
      scene: { ...document.project.scene, entities: document.project.scene.entities.filter(entity => entity.kind !== 'guard') },
    },
  };
  assert.throws(() => assertDocument(noGuard), /至少需要 1 个守卫/);
  // 带奖励
  const withReward = {
    ...document,
    project: {
      ...document.project,
      scene: {
        ...document.project.scene,
        entities: [...document.project.scene.entities, { id: 'n1', kind: 'normal' as const, x: 300, y: 300 }],
      },
    },
  };
  assert.throws(() => assertDocument(withReward), /不领取奖励|Too close/);
  // 生存 + 目标分 = 两个玩法族的规则混用
  const mixed = select(catalogue, parseBrief('生存加目标10分'));
  assert.equal(mixed.action, 'clarify');
  assert.equal(mixed.reasonCode, 'contradiction');
  // 秒数非法
  const badSeconds = { ...document, project: { ...document.project, rules: { ...rules, survive: { seconds: 7 } } } };
  assert.throws(() => assertDocument(badSeconds), /survive|10/);
});

test('T6-07 材料化：生存不接受奖励类写集，秒数取 brief', () => {
  const brief = parseBrief('生存模式，坚持45秒');
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed');
  const { document } = materialize(catalogue, brief, decision);
  assert.equal(surviveRules(document).survive.seconds, 45);
  assert.throws(() => materialize(catalogue, brief, {
    ...decision,
    writeSet: { ...(decision.writeSet ?? {}), 'MOD-REWARDS': ['rules.rewards.highValue'] },
  }), (error: unknown) => error instanceof MaterializeError && error.code === 'E_MODIFIER_WRITE_PATH');
});
