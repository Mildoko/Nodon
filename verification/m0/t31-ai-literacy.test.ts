/**
 * T31 AI 素养层：让孩子在做游戏的过程里遇到 AI 的真实特性。
 *
 * 这一层的价值判断标准只有一条：**卡片上的事实必须来自程序，不能来自模型的自述**。
 * 所以每条断言都在核对"这张卡是被什么事实触发的"，而不是"文案好不好"。
 *
 * 八课对应八种真实情况：说不清 / AI 会瞎说 / AI 起草 / 确定性 / 可解释 / 信息损耗 / 可验证 / 数据决定行为。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildAiCard, buildResultAiCard } from '../../src/m1/ai-card.js';
import { normalizeModelBrief, parseModelBrief } from '../../src/m1/brief-protocol.js';
import type { ModelBrief } from '../../src/m1/brief-protocol.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const lessons = (JSON.parse(readFileSync('config/ai-lessons.json', 'utf8')) as {
  lessons: { id: string; title: string; concept: string; oneLiner: string; phrase: string; task: string; teacherScript: string[] }[];
}).lessons;
const templates = (JSON.parse(readFileSync('config/templates.json', 'utf8')) as {
  templates: { id: string; aiSkill?: string; subject?: string }[];
}).templates;

/** 用给定的文本与模型输出走一遍真实管线，拿到卡 */
function cardFor(text: string, modelJson: string | null) {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  const normalized = modelJson === null ? null : normalizeModelBrief(parseModelBrief(modelJson), text);
  return buildAiCard({
    brief, decision,
    model: (normalized?.brief ?? null) as ModelBrief | null,
    dropped: normalized?.droppedDetails ?? [],
    restated: normalized?.restated ?? [],
    catalogue,
  });
}

test('T31-01 八课都在，且每课的句子都能真的生成出游戏', () => {
  assert.equal(lessons.length, 8, `应当有 8 课，实际 ${lessons.length}`);
  for (const lesson of lessons) {
    assert.ok(lesson.title.length > 0 && lesson.concept.length > 0 && lesson.task.length > 0, lesson.id);
    assert.ok(lesson.teacherScript.length >= 3, `${lesson.id} 的教师脚本至少要 3 步`);
    const brief = parseBrief(lesson.phrase);
    const decision = select(catalogue, brief);
    // AI-01 那课故意用一句"说不清"的话，其余必须能落地
    if (lesson.id === 'AI-01') continue;
    assert.equal(decision.action, 'proceed', `${lesson.id} 的句子应当能生成：${lesson.phrase} → ${decision.reasonCode ?? decision.action}`);
    assert.doesNotThrow(() => materialize(catalogue, brief, decision), lesson.id);
  }
  // AI-01 的句子必须真的"说不清"，否则这一课不成立
  const vague = select(catalogue, parseBrief(lessons.find(item => item.id === 'AI-01')!.phrase));
  assert.equal(vague.action, 'clarify', 'AI-01 的输入必须是会让系统反问的那种');
});

test('T31-02 模型编了实质性字段 → 讲「AI 也会瞎说」', () => {
  const card = cardFor('做一个推箱子游戏', '{"mode":"sokoban","goal":9,"counts":{"guard":1}}');
  assert.equal(card.lessonId, 'AI-02');
  assert.match(card.evidence, /模型/, '证据必须点明是模型说的');
  assert.match(card.evidence, /没有这个要求|丢掉/, '证据必须说明程序处理了这件事');
});

test('T31-03 模型习惯性填空（unsupported 无据）→ 讲「信息损耗」，不是「瞎说」', () => {
  // 小模型几乎每次都塞一个 unsupported 占位：把它当成"AI 会瞎说"会让每张卡都一样
  const card = cardFor('做一个打砖块游戏', '{"mode":"breakout","unsupported":"physics"}');
  assert.equal(card.lessonId, 'AI-06', `应当讲能力边界，实际 ${card.lessonId}`);
  assert.match(card.evidence, /填空|没有这个要求/);
});

test('T31-04 系统反问 → 讲「说清楚才算数」；重复同一句两次得到的卡也一致', () => {
  const card = cardFor('更好玩一点', null);
  assert.equal(card.lessonId, 'AI-01');
  assert.match(card.evidence, /反问/);
  const again = cardFor('更好玩一点', null);
  assert.deepEqual(again, card, '同一输入必须得到同一张卡（卡片也要可复现）');
});

test('T31-05 有真实的筛选/改动 → 讲「可解释」，且证据里的数字来自 Decision', () => {
  const card = cardFor('想冒险拿高分，不要限时', null);
  assert.equal(card.lessonId, 'AI-05', `应当讲可解释，实际 ${card.lessonId}`);
  const brief = parseBrief('想冒险拿高分，不要限时');
  const decision = select(catalogue, brief);
  const excluded = (decision.hardFiltered ?? []).length;
  assert.match(card.evidence, new RegExp(String(excluded)), `证据里的排除数必须来自 Decision（${excluded}）`);
});

test('T31-06 模型漏了原文说过的要求 → 也讲「AI 也会瞎说」（反向不可靠）', () => {
  const card = cardFor('你要物理引擎和抛物线', '{"mode":"collect"}');
  // 原文明确要"物理引擎" → 程序按原文补回 unsupported；同时这也在能力边界上
  assert.ok(['AI-02', 'AI-06'].includes(card.lessonId), `实际 ${card.lessonId}`);
  assert.ok(card.evidence.length > 0);
});

test('T31-07 玩完之后的卡：通关讲「可验证」，没通关讲「数据决定行为」', () => {
  const win = buildResultAiCard({ cleared: true, moves: 12 });
  assert.equal(win.lessonId, 'AI-07');
  assert.match(win.evidence, /12 步/);
  assert.match(win.evidence, /码/, '通关卡要讲挑战码能核对');
  const lose = buildResultAiCard({ cleared: false, moves: 5 });
  assert.equal(lose.lessonId, 'AI-08');
  assert.match(lose.evidence, /数据/);
});

test('T31-08 卡片里不许出现模型的原始文本', () => {
  const modelJson = '{"mode":"sokoban","unsupported":"physics","clarify":"你想要什么玩法呢朋友"}';
  const card = cardFor('做一个推箱子游戏', modelJson);
  assert.equal(card.evidence.includes('你想要什么玩法呢朋友'), false, '模型的自由文本不能进卡片');
  assert.equal(card.evidence.includes('{'), false, '不能把模型 JSON 原样贴给孩子');
  // 卡片只由程序事实构成：同样的输入 + 不同措辞的自由文本 → 卡片完全相同
  const other = cardFor('做一个推箱子游戏', '{"mode":"sokoban","unsupported":"physics","clarify":"完全不同的一句话"}');
  assert.deepEqual(other, card, '模型自由文本的变化不该影响卡片');
});

test('T31-09 模板与课时表对齐：每张卡都标了它最适合教的 AI 概念', () => {
  const ids = new Set(lessons.map(lesson => lesson.id));
  for (const template of templates) {
    assert.equal(typeof template.aiSkill, 'string', `${template.id} 缺少 aiSkill`);
    assert.equal(ids.has(template.aiSkill!), true, `${template.id} 指向了不存在的课 ${template.aiSkill}`);
  }
  // 每课都要有入口：AI-07（可验证）是"玩完之后"的卡，不需要模板指向它
  for (const lesson of lessons) {
    if (lesson.id === 'AI-07') continue;
    assert.ok(templates.some(template => template.aiSkill === lesson.id), `${lesson.id} 没有任何模板指向它`);
  }
});

test('T31-10 外壳里真的有这些入口：AI 素养课 + 知识卡面板', () => {
  const html = readFileSync('out/index.html', 'utf8');
  for (const lesson of lessons) assert.equal(html.includes(lesson.title), true, `外壳缺少课程 ${lesson.id} 的卡片`);
  assert.equal(html.includes('id="aibox"'), true, '缺少 AI 知识卡面板');
  assert.equal(html.includes('AI 知识卡'), true);
  assert.equal(/https?:\/\//.test(html), false, '外壳仍然零外链');
});
