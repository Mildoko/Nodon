/**
 * T46 澄清时给 2–3 个"能做的选项"。
 *
 * 为什么这条要单独测：选项是唯一一处"程序替孩子写一句话"的地方。
 * 一旦选项本身生成不出来，就变成更坏的东西——**它看起来像承诺，实际是空头支票**。
 * 所以每个选项都必须用 toBrief + select 真跑一遍（不碰模型，纯程序）。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { suggestOptions } from '../../src/m1/suggest.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { select } from '../../src/m0/select.js';
import { toBrief } from '../../src/m1/interpret.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');

test('T46-01 给 2–3 个选项，label 与句子都不重复，且不含外链', () => {
  for (const text of ['更好玩一点', '随便做一个', '做个好游戏', '']) {
    const options = suggestOptions(text);
    assert.ok(options.length >= 2 && options.length <= 3, `「${text}」给了 ${options.length} 个选项`);
    assert.equal(new Set(options.map(option => option.label)).size, options.length, '选项名重复');
    assert.equal(new Set(options.map(option => option.text)).size, options.length, '句子重复');
    for (const option of options) {
      assert.ok(option.text.length >= 2, '选项句子太短');
      assert.equal(/https?:/.test(option.text), false, '选项里带外链');
    }
  }
});

test('T46-02 每个选项都必须真的能生成（选项不能是空头支票）', () => {
  // 把 11 个族的种子全捞出来（通过多条输入触发不同轮转起点）
  const seen = new Map<string, { label: string; text: string; mode: string }>();
  for (const text of ['更好玩一点', '随便做一个', '做个好游戏', '你来决定吧', '做个有意思的', '我想要个游戏']) {
    for (const option of suggestOptions(text, 3)) seen.set(option.mode, option);
  }
  assert.ok(seen.size >= 6, `只覆盖了 ${seen.size} 个玩法的选项`);
  for (const option of seen.values()) {
    const brief = toBrief({ mode: option.mode as never }, option.text);
    const decision = select(catalogue, brief);
    assert.equal(decision.action, 'proceed', `选项「${option.label}」（${option.text}）生成不了：${decision.action}/${decision.reasonCode}`);
    assert.notEqual(decision.recipeId, undefined);
  }
});

test('T46-03 同样的输入给同样的选项（不用 Math.random），且不推荐孩子刚说过的玩法', () => {
  assert.deepEqual(suggestOptions('随便做一个'), suggestOptions('随便做一个'));
  // 已经说了"糖果"就不该再推荐收集
  const options = suggestOptions('想要糖果那种，但没想好怎么玩');
  assert.equal(options.some(option => option.mode === 'collect'), false, '推荐了孩子刚提过的玩法');
});

test('T46-04 外壳接上了：澄清时出按钮、点按钮填句子并直接生成', () => {
  const shell = readFileSync('out/index.html', 'utf8');
  assert.equal(shell.includes('id="suggest"'), true, '缺少选项容器');
  assert.equal(shell.includes('function renderSuggestions'), true, '缺少渲染函数');
  assert.equal(shell.includes('renderSuggestions(payload.suggestions)'), true, '生成失败时没有渲染选项');
  // 点选项 = 填句子 + 直接点生成（不该让孩子再按一次）
  assert.equal(/button\.addEventListener\('click', \(\) => \{\s*ask\.value = option\.text;[\s\S]{0,200}go\.click\(\);/.test(shell), true, '点选项没有直接触发生成');
  // 成功时要清掉旧选项，否则上一句的按钮会留在屏幕上
  assert.equal(shell.includes('renderSuggestions([])'), true, '生成成功后没有清掉旧选项');
  // 给孩子看的话里不能出现 reasonCode
  assert.equal(shell.includes("'这句话我没听清要哪种玩法"), true, '澄清文案还是原始的 clarify/low_information');
});

test('T46-05 服务端只在 clarify 时给选项，其余情况为空', () => {
  const serve = readFileSync('tools/shell/serve.mjs', 'utf8');
  assert.equal(serve.includes("decision.action === 'clarify' ? suggestOptions(text) : []"), true, '服务端逻辑改动了（选项应当只在澄清时给）');
  assert.equal(serve.includes('suggestions'), true, '响应里没有 suggestions 字段');
});
