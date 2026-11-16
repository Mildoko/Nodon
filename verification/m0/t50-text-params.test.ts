/**
 * T50 关卡参数与题组必须从原文抽出来（M1 路径也要）。
 *
 * 真出过的 bug：`inferLevelParams` / `inferWords` 只写在 M0 的 `parseBrief` 里，
 * M1 的 `toBrief`（模型那条路）从来没调用过。后果是课程里两节课白讲：
 *   - 「喂什么数据」：学生写"用这些词：cat dog apple"，出来的还是默认字母题
 *   - 「参数也有范围」：学生写"四个箱子"，箱子数根本没被读出来，失败演示没失败
 *
 * 这两个是**数据**不是意图：程序能确定性读出来，不该指望小模型。
 * 测试全部走纯函数（toBrief 接一个手写的模型输出），不跑模型。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { toBrief } from '../../src/m1/interpret.js';
import { parseBrief } from '../../src/m0/brief.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const stub = (mode: string) => ({ mode } as Parameters<typeof toBrief>[0]);
const decide = (text: string, mode: string) => select(catalogue, toBrief(stub(mode), text));

test('T50-01 箱子数从原文读出来，并决定选哪一关', () => {
  assert.equal(toBrief(stub('sokoban'), '推箱子，三个箱子').boxes, 3);
  assert.equal(decide('推箱子，三个箱子', 'sokoban').recipeId, 'RCP-SOKOBAN-HARD');
  assert.equal(toBrief(stub('sokoban'), '推箱子，对称的').boxes, 2, '对称关是两箱');
  assert.equal(decide('推箱子，对称的', 'sokoban').recipeId, 'RCP-SOKOBAN-SYMMETRY');
});

test('T50-02 超出范围的参数必须"选不出来"，而不是悄悄给个默认值', () => {
  const brief = toBrief(stub('sokoban'), '仓库推箱子，四个箱子');
  assert.equal(brief.boxes, 4, '原文说四个箱子，就必须读到 4');
  const decision = decide('仓库推箱子，四个箱子', 'sokoban');
  assert.notEqual(decision.action, 'proceed', '库里没有四箱的关，不能照样生成');
  assert.equal(decision.reasonCode, 'level_unsupported');
});

test('T50-03 题组从原文读出来，并按题组形状选题（不是按有没有"单词"两个字）', () => {
  const words = toBrief(stub('typing'), '打字游戏，用这些词：cat dog apple book sun').words ?? [];
  assert.equal(words.length, 5);
  assert.equal(words[0], 'cat');
  // 没有"单词"二字，但题组是英文词 → 单词题
  assert.equal(decide('打字游戏，用这些词：cat dog apple book sun', 'typing').recipeId, 'RCP-TYPING-WORD');
  // 汉字=拼音 → 拼音题
  assert.equal(decide('打字游戏，用这些词：猫=mao 狗=gou', 'typing').recipeId, 'RCP-TYPING-PINYIN');
  // 单个字母 → 字母题
  assert.equal(decide('打字游戏，用这些词：a s d f', 'typing').recipeId, 'RCP-TYPING-LETTER');
});

test('T50-04 词表要真的进到作品里（不是只进了 brief）', () => {
  const brief = toBrief(stub('typing'), '打字游戏，用这些词：cat dog apple');
  const decision = select(catalogue, brief);
  const { document } = materialize(catalogue, brief, decision);
  // 题组在场景的 items 里（scene.typing 是 rules 那边的形状，别找错地方）
  const scene = document.project.scene as unknown as { items?: { answer: string; display: string }[] };
  const answers = (scene.items ?? []).map(item => item.answer);
  assert.deepEqual(answers, ['cat', 'dog', 'apple'], `作品里的题目是 ${answers.join(',')}`);
});

test('T50-05 课程里那几句关键句子：M0 与 M1 两条路得到同一关', () => {
  const cases: [string, string][] = [
    ['限时30秒的收集游戏，不要守卫', 'collect'],
    ['打砖块，我要研究反弹角度', 'breakout'],
    ['推箱子，对称的', 'sokoban'],
    ['推箱子，一步三思的那种', 'sokoban'],
    ['迷宫，要拿钥匙才能出去', 'maze'],
    ['按顺序走格子', 'sequence'],
    ['做一个迷宫游戏', 'maze'],
  ];
  for (const [text, mode] of cases) {
    const viaModel = decide(text, mode).recipeId;

    const viaParser = select(catalogue, parseBrief(text)).recipeId;
    assert.equal(viaModel, viaParser, `「${text}」两条路不一致：M1 ${viaModel} vs M0 ${viaParser}`);
  }
  // 课程配置里标的配方也必须与这条链一致
  const course = JSON.parse(readFileSync('config/course.json', 'utf8')) as { units: { steps: { id: string; text?: string; recipeId?: string; expectFailure?: boolean }[] }[] };
  const steps = course.units.flatMap(unit => unit.steps).filter(step => step.recipeId !== undefined);
  for (const step of steps) {
    assert.equal(select(catalogue, parseBrief(step.text as string)).recipeId, step.recipeId, `${step.id} 与课程配置不一致`);
  }
});
