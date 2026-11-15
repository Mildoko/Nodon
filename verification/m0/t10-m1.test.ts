/**
 * M1 验收：模型 phase（P03 §8）。
 *
 * 要证明的核心是**不可信**：模型的输出只有通过 schema 与语义一致性检查才能进入程序，
 * 且它只决定"要什么"，不决定"怎么实现"——配方/数量/布局/校验仍在程序侧。
 * 所有测试都用 stub 传输层，不发网络请求。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { canonicalSHA256, validatePlayability } from '../../src/domain/index.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { ModelBriefError, parseModelBrief, promptContract } from '../../src/m1/brief-protocol.js';
import { buildRequest, interpret, stubTransport, toBrief } from '../../src/m1/interpret.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const table = {
  '做一个猫追老鼠的游戏，别太难': '{"mode":"collect","softTags":["relaxed"],"goal":6}',
  '躲开守卫坚持30秒': '{"mode":"survive","seconds":30}',
  '守卫会开枪，我要活20秒': '{"mode":"shooter","seconds":20}',
  '跳平台跑到终点': '{"mode":"parkour"}',
  '放几个炮塔守住，敌人来五波': '{"mode":"defense","waves":5}',
  '做一个带墙壁迷宫的': '{"mode":"collect","unsupported":"walls"}',
  '来个好玩的': '{"mode":"unknown","clarify":"你想要收集、躲避还是跳跃类的游戏？"}',
};

test('T12-01 模型输出必须通过 schema：未知字段/越界/非 JSON 一律拒绝', () => {
  assert.doesNotThrow(() => parseModelBrief('{"mode":"collect","goal":6}'));
  const bad: readonly [string, string][] = [
    ['非 JSON', '做一个游戏吧'],
    ['未知字段', '{"mode":"collect","passed":true}'],
    ['未知 mode', '{"mode":"mmorpg"}'],
    ['goal 越界', '{"mode":"collect","goal":100}'],
    ['counts 越界', '{"mode":"collect","counts":{"normal":13}}'],
    ['软标签越界', '{"mode":"collect","softTags":["funny"]}'],
    ['cfg 不是整数', '{"mode":"collect","goal":6.5}'],
  ];
  for (const [label, raw] of bad) {
    assert.throws(() => parseModelBrief(raw), ModelBriefError, label);
  }
});

test('T12-02 模型自相矛盾必须拒绝（不是"取其一"）', () => {
  assert.throws(() => parseModelBrief('{"mode":"parkour","counts":{"guard":1}}'), /E_MODEL_CONTRADICTION/);
  assert.throws(() => parseModelBrief('{"mode":"defense","timerEnabled":true}'), /E_MODEL_CONTRADICTION/);
  assert.throws(() => parseModelBrief('{"mode":"collect","unsupported":"walls","clarify":"要墙吗"}'), /E_MODEL_CONTRADICTION/);
});

test('T12-03 模型只决定意图：转成 Brief 后程序侧字段必须是空的/默认的', () => {
  const brief = toBrief({ mode: 'collect', goal: 6, softTags: ['relaxed'] }, '任何文本');
  assert.equal(brief.authorized, true);
  assert.equal(brief.mode, 'collect');
  assert.equal(brief.goal, 6);
  assert.deepEqual(brief.positions, [], '模型不得提供坐标');
  assert.deepEqual(brief.swaps, []);
  assert.deepEqual(brief.forbiddenKinds, []);
  assert.deepEqual(brief.requiredActiveKinds, []);
  assert.equal(brief.gentlePressure, false);
  assert.equal(brief.primaryExperience, 'relaxed');
});

test('T12-04 五种玩法都能从模型意图走到可玩作品', () => {
  const cases = [
    ['做一个猫追老鼠的游戏，别太难', 'collect-chase@1'],
    ['躲开守卫坚持30秒', 'survive@1'],
    ['守卫会开枪，我要活20秒', 'survive-shooter@1'],
    ['跳平台跑到终点', 'parkour@1'],
    ['放几个炮塔守住，敌人来五波', 'defense@1'],
  ] as const;
  for (const [text, runtime] of cases) {
    const model = parseModelBrief(table[text]!);
    const brief = toBrief(model, text);
    const decision = select(catalogue, brief);
    assert.equal(decision.action, 'proceed', `${text} → ${String(decision.reasonCode)}`);
    const { document } = materialize(catalogue, brief, decision);
    assert.equal(document.runtimeVersion, runtime, text);
    assert.equal(validatePlayability(document).playable, true, text);
  }
});

test('T12-05 模型说"不支持"就照做，程序不替它换玩法', () => {
  const model = parseModelBrief(table['做一个带墙壁迷宫的']!);
  const brief = toBrief(model, '做一个带墙壁迷宫的');
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'unsupported');
  assert.equal(decision.reasonCode, 'walls');
});

test('T12-06 模型要求澄清就澄清，不静默生成', async () => {
  const result = await interpret(stubTransport(table), '来个好玩的');
  assert.equal(result.model.mode, 'unknown');
  assert.equal(result.model.clarify !== undefined, true);
  assert.deepEqual(result.brief.ambiguities, ['model_clarify']);
  const decision = select(catalogue, result.brief);
  assert.equal(decision.action, 'clarify');
});

test('T12-07 同一意图两次运行产出字节一致的文档（模型不引入不确定性）', async () => {
  const a = await interpret(stubTransport(table), '做一个猫追老鼠的游戏，别太难');
  const b = await interpret(stubTransport(table), '做一个猫追老鼠的游戏，别太难');
  const docA = materialize(catalogue, a.brief, select(catalogue, a.brief)).document;
  const docB = materialize(catalogue, b.brief, select(catalogue, b.brief)).document;
  assert.equal(canonicalSHA256(docA as never), canonicalSHA256(docB as never));
});

test('T12-08 请求合同与 schema 同源，且不泄露程序内部结构', () => {
  const request = buildRequest('做一个塔防');
  for (const marker of ['collect', 'survive', 'shooter', 'parkour', 'defense', 'unknown']) {
    assert.equal(request.system.includes(marker), true, `合同缺少 mode ${marker}`);
  }
  assert.equal(request.system.includes('"additionalProperties":false'), true, '合同必须禁止未知字段');
  assert.equal(/candidateHash|semanticHash|expectedValue/.test(request.system), false, '不得把程序内部结构发给模型');
  assert.equal(request.user, '作者的需求：做一个塔防');
  assert.equal(promptContract().includes('不要输出坐标'), true);
});

test('T12-09 作者明确写了波数就照做：模型 waves → 文档 rules.defend.waves', async () => {
  const result = await interpret(stubTransport(table), '放几个炮塔守住，敌人来五波');
  const decision = select(catalogue, result.brief);
  assert.equal(decision.action, 'proceed');
  const { document } = materialize(catalogue, result.brief, decision);
  assert.equal(document.runtimeVersion, 'defense@1');
  assert.equal(document.project.rules.defend.waves, 5, '作者说五波就必须是五波');
});

test('T12-10 程序侧解析器（无模型）不携带 waves，互不干扰', () => {
  const brief = toBrief({ mode: 'defense' }, '放几个炮塔守住');
  assert.equal(brief.waves, undefined, '模型没给波数时不得凭空指定');
});
