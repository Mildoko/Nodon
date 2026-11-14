// 生成 T4 的冻结事件向量：win / caught / timeout 三个真终局锚点。
// 用法：node tools/m0/make-frozen-vector.mjs   （需要先 npm run m0:build）
import { readFileSync, writeFileSync } from 'node:fs';
import { createRun, stepRun, snapshotRun } from '../../dist-m0/src/runtime/index.js';
import { canonicalSHA256 } from '../../dist-m0/src/domain/index.js';
import { loadCatalogue } from '../../dist-m0/src/m0/catalogue.js';
import { parseBrief } from '../../dist-m0/src/m0/brief.js';
import { select } from '../../dist-m0/src/m0/select.js';
import { materialize } from '../../dist-m0/src/m0/materialize.js';
import { buildBrowserBundle } from '../../dist-m0/src/m0/bundle.js';
import { preparePlayableRun } from '../../dist-m0/src/m0/render.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const bundle = buildBrowserBundle();
const dir = value => (value > 0 ? 1 : value < 0 ? -1 : 0);

function build(text) {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  if (decision.action !== 'proceed') throw new Error(`not proceed: ${text} -> ${decision.action}`);
  const { document } = materialize(catalogue, brief, decision);
  return { document, playable: preparePlayableRun(document, bundle, 'm0-static') };
}

/** 贪心脚本：每 tick 朝最近的未领取奖励移动一步（确定性，无随机）。 */
function greedyScript(document, maxTicks) {
  let state = createRun(document, preparePlayableRun(document, bundle, 'm0-static').context).state;
  const rewards = document.project.scene.entities.filter(entity => entity.kind === 'normal' || entity.kind === 'high');
  const segments = [];
  let last = null;
  for (let index = 0; index < maxTicks; index += 1) {
    if (state.status !== 'running') break;
    const points = rewards
      .filter(reward => !state.collectedIds.has(reward.id))
      .map(reward => ({ reward, point: state.positions.get(reward.id) ?? { x: reward.x, y: reward.y } }));
    if (points.length === 0) break;
    const player = state.positions.get(document.project.scene.entities.find(entity => entity.kind === 'player').id);
    points.sort((left, right) => {
      const dl = (left.point.x - player.x) ** 2 + (left.point.y - player.y) ** 2;
      const dr = (right.point.x - player.x) ** 2 + (right.point.y - player.y) ** 2;
      return dl !== dr ? dl - dr : (left.reward.id < right.reward.id ? -1 : 1);
    });
    const target = points[0].point;
    const step = { x: dir(target.x - player.x), y: dir(target.y - player.y) };
    if (last !== null && last.x === step.x && last.y === step.y) last.ticks += 1;
    else { last = { ticks: 1, x: step.x, y: step.y }; segments.push(last); }
    state = stepRun(state, step).state;
  }
  return segments;
}

function run(document, context, segments) {
  let state = createRun(document, context).state;
  const events = [];
  for (const segment of segments) {
    for (let index = 0; index < segment.ticks; index += 1) {
      if (state.status !== 'running') break;
      const result = stepRun(state, { x: dir(segment.x), y: dir(segment.y) });
      state = result.state;
      events.push(...result.events);
    }
    if (state.status !== 'running') break;
  }
  return { events, state: snapshotRun(state) };
}

// CC-SMOKE-01 的 180 tick 序列（计划 T4 卡的字面判据）
const smoke = JSON.parse(readFileSync('verification/inputs/smoke.json', 'utf8'));

const plans = [
  { id: 'win', brief: '做个轻松收集游戏，不计时', makeScript: document => greedyScript(document, 1200) },
  { id: 'caught', brief: '想冒险，把g1放在(200,270)', makeScript: () => [{ ticks: 180, x: 0, y: 0 }] },
  { id: 'timeout', brief: '无守卫30秒收集', makeScript: () => [{ ticks: 1900, x: 0, y: 0 }] },
  { id: 'smoke', brief: '想冒险拿高分，不要限时', makeScript: () => smoke.segments, scriptId: smoke.scriptId },
];

const vectors = plans.map(plan => {
  const { document, playable } = build(plan.brief);
  const script = plan.makeScript(document);
  const { events, state } = run(document, playable.context, script);
  const terminal = state.terminal === null ? null : state.terminal.reason;
  // smoke 向量的语义锚点不是终局，而是「事件数/分数」与规划脚本长度
  if (plan.id === 'smoke') {
    const expectedTicks = smoke.segments.reduce((sum, segment) => sum + segment.ticks, 0);
    if (state.tick !== expectedTicks) throw new Error(`smoke tick ${state.tick} != ${expectedTicks}`);
  } else if (terminal !== plan.id) throw new Error(`${plan.id} 未达到预期终局，得到 ${String(terminal)}`);
  return {
    id: plan.id,
    scriptId: plan.scriptId ?? 'CC-M0-TERMINALS',
    brief: plan.brief,
    recipeId: document.project.projectId,
    semanticHash: document.project.semanticHash,
    script,
    eventSha256: canonicalSHA256(events),
    eventCount: events.length,
    terminal,
    score: state.score,
    tick: state.tick,
  };
});

const record = {
  generatedBy: 'tools/m0/make-frozen-vector.mjs',
  note: '由同一份 runtime 生成并冻结，用于检测事件语义的意外漂移；不是外部验收证据',
  scriptId: 'CC-M0-TERMINALS',
  vectors,
};
writeFileSync('verification/m0/frozen-event-vector.json', `${JSON.stringify(record, null, 2)}\n`, 'utf8');
for (const vector of vectors) {
  console.log(`${vector.id.padEnd(8)} events=${String(vector.eventCount).padStart(4)} tick=${String(vector.tick).padStart(5)} score=${vector.score} sha=${vector.eventSha256.slice(0, 22)}…`);
}
