/**
 * T32 审核挑战（A1）：把"AI 会瞎说"变成可玩的一关。
 *
 * 一个"AI 素养"练习如果自己的题目也是编的，就自相矛盾了。所以三条铁律：
 *   1. 题目必须来自**真实的一次生成**（程序刚刚丢了什么，就考什么）
 *   2. 没有编造时**不出题**（宁可今天玩不到，也不编题）
 *   3. 答案位置不能固定（否则孩子两次就学会"选最后一个"），但位置必须可复现
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { normalizeModelBrief, parseModelBrief } from '../../src/m1/brief-protocol.js';
import { buildAuditQuiz } from '../../src/m1/audit-quiz.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');

/** E4B 的真实输出形态：每个字段都填一遍 + 一个习惯性的 unsupported */
const TYPICAL = JSON.stringify({
  mode: 'sokoban', goal: 0, normalValue: 0, highValue: 0, speed: 0, detectRadius: 0,
  timerEnabled: false, timerLimit: 0, counts: { guard: 0, normal: 0, high: 0 }, seconds: 0, waves: 0,
  softTags: [], unsupported: 'physics',
});

function quizFor(text: string, modelJson: string | null) {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  const normalized = modelJson === null ? null : normalizeModelBrief(parseModelBrief(modelJson), text);
  return buildAuditQuiz({
    brief, model: (normalized?.brief ?? null) as never,
    dropped: normalized?.droppedDetails ?? [],
    catalogue,
    ...(decision.recipeId === undefined ? {} : { recipeId: decision.recipeId }),
  });
}

test('T32-01 真的出现了编造才出题：恰好一条"编的"，其余都是真的', () => {
  const quiz = quizFor('做一个推箱子游戏', TYPICAL);
  assert.ok(quiz !== null, '模型编了 unsupported 时必须出题');
  const fabricated = quiz!.options.filter(option => option.fabricated);
  assert.equal(fabricated.length, 1, '只能有一条编的，否则题目无解');
  assert.equal(quiz!.answerId, fabricated[0]!.id);
  assert.ok(quiz!.options.length >= 3, `选项太少：${quiz!.options.length}`);
  // 选项文字不能出现对象序列化的痕迹
  for (const option of quiz!.options) assert.equal(option.text.includes('[object'), false, option.text);
});

test('T32-02 没有编造就不出题（不能为了凑题去编一个没发生过的现象）', () => {
  // 模型什么都没多说：只有空输出
  assert.equal(quizFor('做一个推箱子游戏', '{"mode":"sokoban"}'), null);
  // 只有 0/false 占位：那不是"编了一个要求"，不算编造
  const zerosOnly = JSON.stringify({ mode: 'sokoban', goal: 0, timerLimit: 0, counts: { guard: 0, normal: 0, high: 0 } });
  assert.equal(quizFor('做一个推箱子游戏', zerosOnly), null, '全 0 占位不该被当成编造');
});

test('T32-03 优先考最典型的幻觉：模型声称"不支持某能力"', () => {
  const quiz = quizFor('做一个推箱子游戏', TYPICAL);
  const answer = quiz!.options.find(option => option.fabricated)!;
  assert.match(answer.text, /不支持/, `应当考"不支持的能力"，实际考的是 ${answer.text}`);
  assert.match(answer.explain, /原话里没有这个要求|幻觉|编/, '解释要说清为什么它是编的');
  assert.match(quiz!.concept, /幻觉/);
});

test('T32-04 答案位置会变，但同一输入必须可复现', () => {
  const positions = new Set<number>();
  for (const text of ['做一个推箱子游戏', '做一个迷宫游戏', '按顺序走格子', '打字游戏，练拼音', '做一个打砖块游戏']) {
    const quiz = quizFor(text, TYPICAL);
    assert.ok(quiz !== null, text);
    positions.add(quiz!.options.findIndex(option => option.fabricated));
    // 同一输入两次：位置与内容必须一致
    assert.deepEqual(quizFor(text, TYPICAL), quiz, `${text}: 出题必须可复现`);
  }
  assert.ok(positions.size >= 2, `答案位置太固定（都在 ${[...positions].join(',')}），孩子两次就学会选固定位置`);
});

test('T32-05 题目里不许出现模型的自由文本', () => {
  const withChatter = JSON.stringify({ mode: 'sokoban', unsupported: 'physics', clarify: '你想要什么玩法呢朋友' });
  const quiz = quizFor('做一个推箱子游戏', withChatter);
  assert.ok(quiz !== null);
  const dump = JSON.stringify(quiz);
  assert.equal(dump.includes('你想要什么玩法呢朋友'), false, '模型的废话不能进题目');
});

test('T32-06 真的选项要说得出来源（孩子自己说的 / 这份配方本来就有）', () => {
  const quiz = quizFor('做一个推箱子游戏', TYPICAL)!;
  for (const option of quiz.options.filter(item => !item.fabricated)) {
    assert.ok(option.explain.length > 0, `${option.text} 缺少"为什么它是真的"`);
    assert.match(option.explain, /你明确说了|本来就有|程序根据|程序按/, option.explain);
  }
});

test('T32-07 外壳里有这道题：面板、选项、本地战绩都在', async () => {
  const { readFileSync } = await import('node:fs');
  const html = readFileSync('out/index.html', 'utf8');
  assert.equal(html.includes('id="auditbox"'), true, '缺少审核挑战面板');
  assert.equal(html.includes('找出 AI 编的那一条'), true);
  assert.equal(html.includes("nodon.audit.v1"), true, '战绩要存本地（离线可用）');
  assert.equal(/https?:\/\//.test(html), false, '外壳仍然零外链');
});
