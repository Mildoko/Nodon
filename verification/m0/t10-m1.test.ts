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
import { ModelBriefError, inferUnsupported, normalizeModelBrief, parseModelBrief, promptContract } from '../../src/m1/brief-protocol.js';
import { buildRequest, interpret, stubTransport, toBrief } from '../../src/m1/interpret.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const table = {
  '做一个猫追老鼠的游戏，别太难': '{"mode":"collect","softTags":["relaxed"],"goal":6}',
  '躲开守卫坚持30秒': '{"mode":"survive","seconds":30}',
  '守卫会开枪，我要活20秒': '{"mode":"shooter","seconds":20}',
  '跳平台跑到终点': '{"mode":"parkour"}',
  '放几个炮塔守住，敌人来五波': '{"mode":"defense","waves":5}',
  '要物理引擎和抛物线': '{"mode":"collect","unsupported":"physics"}',
  '来个好玩的': '{"mode":"unknown","clarify":"你想要收集、躲避还是跳跃类的游戏？"}',
};

test('T12-01 模型输出必须通过 schema：未知字段/越界/非 JSON 一律拒绝', () => {
  assert.doesNotThrow(() => parseModelBrief('{"mode":"collect","goal":6}'));
  const bad: readonly [string, string][] = [
    ['非 JSON', '做一个游戏吧'],
    ['未知字段', '{"mode":"collect","passed":true}'],
    ['未知 mode', '{"mode":"mmorpg"}'],
    ['枚举外的软标签', '{"mode":"collect","softTags":["funny"]}'],
    ['goal 不是整数', '{"mode":"collect","goal":6.5}'],
    ['counts 结构错', '{"mode":"collect","counts":5}'],
  ];
  for (const [label, raw] of bad) {
    assert.throws(() => parseModelBrief(raw), ModelBriefError, label);
  }
});

test('T12-02 与玩法无关的字段由程序丢弃（小模型会把所有字段填满）', () => {
  // parkour 不接受守卫/计时 → 丢弃，但玩法族保留
  const parkour = normalizeModelBrief(parseModelBrief('{"mode":"parkour","counts":{"guard":1},"timerEnabled":true}'));
  assert.equal(parkour.brief.mode, 'parkour');
  assert.equal(parkour.brief.counts, undefined);
  assert.equal(parkour.brief.timerEnabled, undefined);
  assert.deepEqual([...parkour.dropped].sort(), ['counts', 'timerEnabled']);

  // defense 同理
  const defense = normalizeModelBrief(parseModelBrief('{"mode":"defense","timerEnabled":true,"goal":5}'));
  assert.equal(defense.brief.timerEnabled, undefined);
  assert.equal(defense.brief.goal, undefined);

  // 拒答优先：unsupported 与 clarify 同时出现时只留 unsupported（且必须有原文证据）
  const both = normalizeModelBrief(parseModelBrief('{"mode":"collect","unsupported":"physics","clarify":"要物理引擎吗"}'), '要物理引擎和抛物线');
  assert.equal(both.brief.unsupported, 'physics');
  assert.equal(both.brief.clarify, undefined);
  // 幻觉出来的 unsupported 必须被丢掉（原文里没有对应关键词）
  const hallucinated = normalizeModelBrief(parseModelBrief('{"mode":"collect","unsupported":"physics"}'), '收集橘子拿到10分');
  assert.equal(hallucinated.brief.unsupported, undefined);
  assert.deepEqual([...hallucinated.dropped], ['unsupported']);
  // 墙体/迷宫已经是受支持玩法（sokoban/maze），模型若还报 walls 必须被丢弃
  // walls 已从模型枚举里移除，模型不可能再输出它（下面的断言就是这条契约）
  assert.throws(() => parseModelBrief('{"mode":"maze","unsupported":"walls"}'), ModelBriefError, 'walls 不应再是可用的 unsupported 值');


  // 越界数值直接丢掉（不 clamp、不猜）
  const outOfRange = normalizeModelBrief(parseModelBrief('{"mode":"survive","seconds":3}'));
  assert.equal(outOfRange.brief.seconds, undefined);
  assert.deepEqual([...outOfRange.dropped], ['seconds']);
  // 合法值保留
  assert.equal(normalizeModelBrief(parseModelBrief('{"mode":"survive","seconds":30}')).brief.seconds, 30);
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
  const model = parseModelBrief(table['要物理引擎和抛物线']!);
  const brief = toBrief(model, '要物理引擎和抛物线');
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'unsupported');
  assert.equal(decision.reasonCode, 'physics');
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

test('T12-11 文本是权威：unsupported 由原文证据决定，模型只能确认', () => {
  // 原文有"墙"，模型漏了 → 程序补上
  const inferred = normalizeModelBrief(parseModelBrief('{"mode":"collect"}'), '要物理引擎和抛物线');
  assert.equal(inferred.brief.unsupported, 'physics');
  assert.deepEqual([...inferred.restated], ['unsupported']);

  // 原文没有对应能力，模型说有 → 丢弃
  const hallucinated = normalizeModelBrief(parseModelBrief('{"mode":"collect","unsupported":"physics"}'), '收集橘子拿到10分');
  assert.equal(hallucinated.brief.unsupported, undefined);

  // 墙/迷宫已经不是"不支持"，原文提到也不该推断成 unsupported
  assert.equal(inferUnsupported('做个迷宫游戏'), undefined);
  assert.equal(inferUnsupported('做一个带墙壁的迷宫'), undefined);
  // 联网仍然不支持
  assert.equal(inferUnsupported('我想做多人联网对战'), 'network');

  // 联网/发布/上传/代码都能从原文推断
  assert.equal(inferUnsupported('我想做多人联网对战'), 'network');
  assert.equal(inferUnsupported('能公开到社区吗'), 'publish');
  assert.equal(inferUnsupported('上传我画的猫当主角'), 'asset_upload');
  assert.equal(inferUnsupported('写段代码控制角色'), 'script');
});
