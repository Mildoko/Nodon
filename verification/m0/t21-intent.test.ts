/**
 * T21 意图可见（D1 可编辑标签 / D3 程序给理由 / D5 让孩子审 AI）。
 *
 * 这一层的价值全在"诚实"两个字上，所以每条断言都盯着"这句话有没有依据"：
 *   - 标签必须能原样还原成 Brief（改一下就能重新物化，且**不需要模型**）
 *   - 理由必须来自 `Decision` 的真实字段（改了配方/筛选就必须跟着变）
 *   - 被忽略的字段必须说得出原因，而且不能被模型"填满 18 个字段"的噪音淹掉
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { normalizeModelBrief, type DropDetail } from '../../src/m1/brief-protocol.js';
import { applyChipEdits, describeIgnored, explainDecision, intentChips, recipeFacts } from '../../src/m1/intent-view.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');

function briefOf(text: string) {
  const brief = parseBrief(text);
  return { brief, decision: select(catalogue, brief) };
}

test('T21-01 标签是 Brief 的忠实投影：不改动时应用回去必须一字不差', () => {
  let withRemovable = 0;
  const samples = ['想冒险拿高分，不要限时', '做一个推箱子游戏，三个箱子，有点难', '做一个打砖块游戏', '迷宫，要拿钥匙才能出去', '生存模式，坚持20秒不被抓'];
  for (const text of samples) {
    const { brief } = briefOf(text);
    const chips = intentChips(brief);
    // 边界：标签只能暴露 Brief 合同里真的有的字段。
    // "三个箱子" 不是 Brief 的字段（箱子数由配方决定），所以这族可能只有"玩法"一枚标签——
    // 这时由 D3 的事实说明补位（"「推箱子·三重」：3 个箱子、最多 60 步"）。
    const removable = chips.filter(chip => chip.removable);
    const facts = explainDecision(catalogue, brief, select(catalogue, brief));
    assert.equal(removable.length >= 1 || facts.length >= 1, true,
      `${text}: 既没有可删的约束、也没有事实说明，孩子就什么都看不到`);
    // 每枚标签的 key 必须能在 Brief 里找到对应字段（不允许出现"界面有、数据没有"的标签）
    for (const chip of chips) {
      // mode 与 artStyle 是"总是显示"的设置项：Brief 里可以没有，界面上给的是默认值
      if (chip.key === 'mode' || chip.key === 'artStyle') continue;
      const path = chip.key.split('.');
      const root = (brief as unknown as Record<string, unknown>)[path[0]!];
      assert.notEqual(root, undefined, `${text}: 标签 ${chip.key} 在 Brief 里不存在`);
      if (path.length === 2) {
        // counts.* 是对象、softTags.* 是数组，两种都要能对上
        if (Array.isArray(root)) {
          assert.equal(root.includes(path[1]), true, `${text}: 标签 ${chip.key} 不在数组里`);
        } else {
          const nested = root as Record<string, unknown>;
          assert.notEqual(nested[path[1]!], undefined, `${text}: 标签 ${chip.key} 的嵌套字段不存在`);
        }
      }
    }
    // 不改任何东西 → 应用回去必须与原来等价
    const roundTrip = applyChipEdits(brief, {});
    assert.deepEqual(roundTrip.counts, brief.counts, `${text}: counts 必须保留成对象`);
    assert.deepEqual([...roundTrip.softTags].sort(), [...brief.softTags].sort());
    assert.equal(roundTrip.mode, brief.mode);
    // 并且还能继续物化（说明标签层没有把 Brief 弄坏）
    const decision = select(catalogue, roundTrip);
    assert.equal(decision.action, 'proceed', `${text}: 标签回写后应当仍可选出配方`);
    assert.doesNotThrow(() => materialize(catalogue, roundTrip, decision));
    if (removable.length > 0) withRemovable += 1;
  }
  // 大多数族必须真的有可改的东西（只有"玩法"一枚标签的族不该超过 1 个）
  assert.ok(withRemovable >= samples.length - 1, `只有 ${withRemovable}/${samples.length} 个样本有可改标签`);
});

test('T21-02 改一枚标签就能改出不同的游戏，全程不经过模型', () => {
  const { brief } = briefOf('想冒险拿高分，不要限时');
  const base = select(catalogue, brief);
  assert.equal(base.recipeId, 'RCP-RISK');
  // 打开计时 → 必须换到带计时的配方
  const withTimer = applyChipEdits(brief, { timerEnabled: true });
  const timed = select(catalogue, withTimer);
  assert.equal(timed.action, 'proceed');
  assert.notEqual(timed.recipeId, base.recipeId, '打开计时后配方必须变化');
  assert.equal(timed.recipeId, 'RCP-TIMED-RISK');
  // 删掉一条偏好 → 仍然可物化
  const relaxed = applyChipEdits(brief, { 'softTags.high_rewards': null });
  assert.equal(select(catalogue, relaxed).action, 'proceed');
  assert.equal([...relaxed.softTags].includes('high_rewards'), false);
});

test('T21-03 改标签改出矛盾时必须给出澄清，而不是抛 E_MODIFIER_WRITE_PATH', () => {
  const { brief } = briefOf('做一个推箱子游戏');
  // 推箱子里要 2 个守卫是自相矛盾的：无守卫族
  const contradictory = applyChipEdits(brief, { 'counts.guard': 2 });
  const decision = select(catalogue, contradictory);
  assert.equal(decision.action, 'clarify', '无守卫族里要守卫必须走澄清');
  assert.equal(decision.reasonCode, 'contradiction', '不能把天书错误抛给孩子');
});

test('T21-04 理由来自 Decision 的真实字段（改一个输入，理由必须跟着变）', () => {
  const risky = briefOf('想冒险拿高分，不要限时');
  const riskyWhy = explainDecision(catalogue, risky.brief, risky.decision).join('\n');
  assert.match(riskyWhy, /冒险/, '应当说明命中的偏好');
  assert.match(riskyWhy, /冒险争分/, '应当点名选中的配方');
  assert.match(riskyWhy, /1 个守卫/, '应当说出配方给了什么（来自目录默认值）');

  // 换一句没有偏好的话：理由里不该再出现"冒险"
  const plain = briefOf('做一个打砖块游戏');
  const plainWhy = explainDecision(catalogue, plain.brief, plain.decision).join('\n');
  assert.equal(/冒险/.test(plainWhy), false, '没提冒险就不许说冒险');
  assert.match(plainWhy, /60 块砖/, '应当说出砖块数量');

  // 澄清类：理由必须说清"为什么没生成"
  const vague = briefOf('更好玩一点');
  assert.match(explainDecision(catalogue, vague.brief, vague.decision).join('\n'), /没有能落地的约束/);
});

test('T21-05 配方事实表必须与目录一致（防止理由里写出编造的数字）', () => {
  for (const recipe of catalogue.recipes) {
    const facts = recipeFacts(catalogue, recipe.recipeId);
    if (recipe.defaults.sokoban !== undefined) {
      assert.equal(facts.some(text => text.includes(`${recipe.defaults.sokoban!.boxes.length} 个箱子`)), true, recipe.recipeId);
      assert.equal(facts.some(text => text.includes(`${recipe.defaults.sokoban!.boxes.length} 个箱子`) || text.includes('步')), true);
    }
    if (recipe.defaults.bricks !== undefined) {
      assert.equal(facts.some(text => text.includes(`${recipe.defaults.bricks!.length} 块砖`)), true, recipe.recipeId);
    }
    if (recipe.defaults.maze !== undefined) {
      const keys = recipe.defaults.maze.keys.length;
      assert.equal(keys === 0 || facts.some(text => text.includes(`${keys} 把钥匙`)), true, recipe.recipeId);
    }
  }
});

test('T21-06 被忽略的字段要说原因，而且不能被模型的"填满 18 个字段"淹掉', () => {
  // 真实场景：E4B 会把每个字段都填一遍（0 / false 占位）
  const raw = JSON.stringify({
    mode: 'collect', goal: 0, normalValue: 0, highValue: 0, speed: 0, detectRadius: 0,
    timerEnabled: false, timerLimit: 0, counts: { guard: 0, normal: 0, high: 0 },
    seconds: 0, waves: 0, softTags: ['adventure'], unsupported: 'walls',
  });
  const normalized = normalizeModelBrief(JSON.parse(raw) as never, '想冒险拿高分，不要限时');
  const lines = describeIgnored(normalized.droppedDetails);
  assert.ok(lines.length > 0, '至少要有一条');
  assert.ok(lines.length <= 4, `噪音太多：${lines.length} 条（应当 ≤3 条 + 一条汇总）`);
  // 每一条都必须有原因关键词，不能只是字段名
  for (const line of lines) {
    assert.match(line.text, /已忽略/, line.text);
    assert.equal(/AI 说过「[\w.]+」/.test(line.text), false, `字段名没翻译成人话：${line.text}`);
  }
  // "walls 没有证据"必须被明确说出来（这是教孩子"AI 会瞎说"的那一条）
  assert.equal(lines.some(line => line.text.includes('不支持')), true, '没有证据的不支持必须列出来');
});

test('T21-07 丢弃原因分类正确：用不上 / 超范围 / 没证据 / 没给值', () => {
  const one = (detail: DropDetail): string => {
    const lines = describeIgnored([detail]);
    assert.equal(lines.length, 1, '单条输入应当只翻出一句');
    return lines[0]!.text;
  };
  assert.match(one({ field: 'seconds', reason: 'not_applicable', value: 30 }), /这个玩法用不上/);
  const ranged = one({ field: 'goal', reason: 'out_of_range', detail: '120 超出 1–99', value: 120 });
  assert.match(ranged, /超出范围/);
  assert.match(ranged, /120/);
  assert.match(one({ field: 'unsupported', reason: 'no_evidence', detail: '原文里没有对应说法' }), /你并没有这样要求/);
  const garbage = one({ field: 'counts.normal', reason: 'garbage', detail: '模型没给值（这个玩法必须有奖励）', value: 0 });
  assert.match(garbage, /普通奖励数量/, '字段名要翻成人话');
  assert.match(garbage, /不是有效取值|没给值/);
  // 超过 3 条时压成"还有 N 条"，不许刷屏
  const many = describeIgnored([
    { field: 'seconds', reason: 'not_applicable', value: 30 },
    { field: 'waves', reason: 'not_applicable', value: 5 },
    { field: 'goal', reason: 'out_of_range', detail: '120 超出 1–99', value: 120 },
    { field: 'speed', reason: 'out_of_range', detail: '900 超出 20–200', value: 900 },
  ]);
  assert.equal(many.length, 4);
  assert.match(many[3]!.text, /还有 1 条/);
  // 0 占位在 not_applicable / out_of_range 里要被过滤掉（那是噪音，不是"AI 说了什么"）
  const noisy = describeIgnored([
    { field: 'goal', reason: 'out_of_range', detail: '0 超出 1–99', value: 0 },
    { field: 'timerEnabled', reason: 'not_applicable', value: false },
  ]);
  assert.deepEqual(noisy, [], '0/false 占位不该出现在"AI 说了什么"里');
});

test('T21-08 不可改的键必须被忽略而不是变成天书错误（请求可以手写，界面不会给出）', async () => {
  const { applyChipEditsSafe } = await import('../../src/m1/intent-view.js');
  // 注意：不带"几个箱子"，否则关卡参数会把难度钉死（T22 覆盖这条优先级）
  const { brief } = briefOf('做一个推箱子游戏，难一点');
  // 推箱子里没有守卫：这个键不在 chips 里
  const safe = applyChipEditsSafe(brief, { 'counts.guard': 0, difficulty: 'easy' }, { boxes: 3 });
  assert.deepEqual([...safe.ignored], ['counts.guard'], '应当点名被忽略的键');
  assert.equal(safe.brief.difficulty, 'easy', '可改的键照常生效');
  const decision = select(catalogue, safe.brief);
  assert.equal(decision.action, 'proceed');
  assert.doesNotThrow(() => materialize(catalogue, safe.brief, decision), '不许再抛 E_MODIFIER_WRITE_PATH');
  assert.equal(materialize(catalogue, safe.brief, decision).record.recipeId, 'RCP-SOKOBAN');
});
