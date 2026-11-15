/**
 * T22 关卡参数进 Brief + 学习向模板。
 *
 * 之前"三个箱子"这句话程序是**没听进去**的：Brief 里没有箱子数，
 * 关卡只能靠难度正则猜，界面上也改不了。这条测试盯三件事：
 *   1. 关卡参数能被原文表达、能被标签改、能被 select 硬过滤（对不上就澄清，不凑一个最像的）
 *   2. 关键词与关卡参数打架时谁优先，必须有明确且说得出的规则
 *   3. 学习向关卡必须真的能过（推箱子交给求解器，迷宫交给连通性）
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { validatePlayability } from '../../src/domain/index.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { inferLevelParams, parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { intentChips, applyChipEditsSafe, levelSnapshotOf } from '../../src/m1/intent-view.js';
import type { Brief } from '../../src/m0/brief.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');

function pick(text: string): { brief: Brief; action: string; recipeId?: string; reasonCode?: string } {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  return { brief, action: decision.action, ...(decision.recipeId === undefined ? {} : { recipeId: decision.recipeId }), ...(decision.reasonCode === undefined ? {} : { reasonCode: decision.reasonCode }) };
}

test('T22-01 关卡参数能从原文里读出来（中文数字 + 阿拉伯数字）', () => {
  assert.deepEqual(inferLevelParams('推箱子，三个箱子'), { boxes: 3 });
  assert.deepEqual(inferLevelParams('推箱子，4个箱子'), { boxes: 4 });
  assert.deepEqual(inferLevelParams('迷宫，要两把钥匙'), { keys: 2 });
  assert.deepEqual(inferLevelParams('打砖块，5行砖'), { brickRows: 5 });
  // 别的玩法的"三个"不关箱子的事
  assert.deepEqual(inferLevelParams('收集三个糖果'), {});
  // 超出范围的不认（不猜）
  assert.deepEqual(inferLevelParams('推箱子，九个箱子'), {});
});

test('T22-02 箱子数决定选哪一关；库里没有的箱子数必须澄清，不许凑', () => {
  assert.equal(pick('推箱子，两个箱子').recipeId, 'RCP-SOKOBAN');
  assert.equal(pick('做一个推箱子游戏，三个箱子').recipeId, 'RCP-SOKOBAN-HARD');
  const missing = pick('推箱子，四个箱子');
  assert.equal(missing.action, 'clarify');
  assert.equal(missing.reasonCode, 'level_unsupported', '要说清"没有这一关"，而不是随便给一关');
});

test('T22-03 钥匙数决定关卡，且"提到钥匙"就一定要有钥匙', () => {
  assert.equal(pick('迷宫，要拿钥匙才能出去').recipeId, 'RCP-MAZE-KEYS');
  assert.equal(pick('迷宫，两把钥匙').recipeId, 'RCP-MAZE-KEYS');
  assert.equal(pick('做一个迷宫游戏').recipeId, 'RCP-MAZE');
  // 关键词与难度规则打架时：钥匙优先（否则会被推到最难的"单向迷宫"）
  assert.equal(pick('迷宫，要拿钥匙才能出去，难一点').recipeId, 'RCP-MAZE-KEYS');
});

test('T22-04 砖行数决定打砖块关卡', () => {
  assert.equal(pick('打砖块，4行砖').recipeId, 'RCP-BREAKOUT');
  assert.equal(pick('打砖块，5行砖').recipeId, 'RCP-BREAKOUT-HARD');
});

test('T22-05 关卡参数是标签，改它就能换关（不经过模型）', () => {
  const { brief } = pick('做一个推箱子游戏');
  const level = levelSnapshotOf(catalogue, 'RCP-SOKOBAN');
  const chips = intentChips(brief, level);
  const boxesChip = chips.find(chip => chip.key === 'boxes');
  assert.ok(boxesChip !== undefined, '推箱子必须给出"箱子"标签');
  assert.equal(boxesChip!.value, 2, '默认值应当来自当前关卡');
  // 改成 3 个箱子 → 换到三重关
  const edited = applyChipEditsSafe(brief, { boxes: 3 }, level);
  assert.deepEqual([...edited.ignored], []);
  const decision = select(catalogue, edited.brief);
  assert.equal(decision.action, 'proceed');
  assert.equal(decision.recipeId, 'RCP-SOKOBAN-HARD');
  assert.doesNotThrow(() => materialize(catalogue, edited.brief, decision));
  // 改成 4 个 → 明确澄清
  const tooMany = select(catalogue, applyChipEditsSafe(brief, { boxes: 4 }, level).brief);
  assert.equal(tooMany.action, 'clarify');
  assert.equal(tooMany.reasonCode, 'level_unsupported');
});

test('T22-06 学习向模板都在，且都能落到真的关卡上', () => {
  const learn = [
    { phrase: '推箱子，对称的', recipeId: 'RCP-SOKOBAN-SYMMETRY' },
    { phrase: '推箱子，一步三思的那种', recipeId: 'RCP-SOKOBAN-TIGHT' },
    { phrase: '迷宫，要拿钥匙才能出去', recipeId: 'RCP-MAZE-KEYS' },
    { phrase: '迷宫，要走单向通道那种', recipeId: 'RCP-MAZE' },
    { phrase: '打砖块，我要研究反弹角度', recipeId: 'RCP-BREAKOUT' },
    { phrase: '限时30秒的收集游戏，不要守卫', recipeId: 'RCP-TIMED' },
  ];
  for (const item of learn) {
    const result = pick(item.phrase);
    assert.equal(result.action, 'proceed', `${item.phrase} → ${result.reasonCode ?? result.action}`);
    assert.equal(result.recipeId, item.recipeId, `${item.phrase} 应当落到 ${item.recipeId}`);
    const brief = parseBrief(item.phrase);
    const decision = select(catalogue, brief);
    assert.doesNotThrow(() => materialize(catalogue, brief, decision), `${item.phrase} 必须可物化`);
  }
});

test('T22-07 学习向关卡真的能过：对称关与一步三思关的目标都可达', () => {
  for (const recipeId of ['RCP-SOKOBAN-SYMMETRY', 'RCP-SOKOBAN-TIGHT', 'RCP-MAZE-ONEWAY']) {
    const decision = { action: 'proceed' as const, recipeId, writeSet: {}, modifiers: [] };
    const brief = parseBrief('做一个推箱子游戏');
    const { document } = materialize(catalogue, brief, decision);
    const playability = validatePlayability(document);
    assert.equal(playability.playable, true, `${recipeId}: ${JSON.stringify(playability.errors)}`);
  }
});

test('T22-08 模板卡与目录不冲突：每张学习卡的 phrase 都能被识别成对应玩法族', () => {
  const templates = JSON.parse(readFileSync('config/templates.json', 'utf8')) as {
    templates: { id: string; phrase: string; mode: string; subject?: string }[];
  };
  const learnCards = templates.templates.filter(card => typeof card.subject === 'string');
  assert.equal(learnCards.length >= 6, true, `学习向模板至少要 6 张，实际 ${learnCards.length}`);
  for (const card of learnCards) {
    const brief = parseBrief(card.phrase);
    assert.equal(brief.mode, card.mode, `${card.id}: 识别成 ${brief.mode}，卡上写的是 ${card.mode}`);
    // 学科标签要能一眼看懂：格式是"学科·要点"
    assert.match(card.subject!, /^(数学|物理|逻辑|思维|语文|英语|科学|美术)·/, `${card.id}: 学科标签格式不对：${card.subject}`);
  }
});
