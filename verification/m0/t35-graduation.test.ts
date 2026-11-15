/**
 * T35 结业挑战与结业卡：课程要有起点，也要有终点。
 *
 * 三题全部**由程序判定**（不是老师看图给分）：
 *   C1 说清楚 → 规则解析器 + select 必须正好落到目标配方
 *   C2 抓幻觉 → 选项来自一次**真实的 E4B 输出**（fixture），答对才过
 *   C3 你来改 → 改标签后 materialize 必须落到目标配方
 *
 * 结业卡把"可核对的部分"（成绩码，绑定作品）与"自述的部分"（课程统计）分开写。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  buildGraduationCard, buildGraduationQuiz, canStartGraduation, checkClearRequest, checkHallucination, checkRemix,
  type Graduation, type GraduationTask,
} from '../../src/m1/graduation.js';
import { decodeSaveCode } from '../../src/runtime/save.js';

const graduation = JSON.parse(readFileSync('config/graduation.json', 'utf8')) as Graduation;
const task = (id: string): GraduationTask => graduation.tasks.find(item => item.id === id)!;

test('T35-01 三题都在，且每题都写了"程序怎么判定"', () => {
  assert.equal(graduation.tasks.length, 3);
  assert.deepEqual(graduation.tasks.map(item => item.id), ['C1', 'C2', 'C3']);
  for (const item of graduation.tasks) {
    assert.ok(item.title.length > 0 && item.prompt.length > 0, item.id);
    assert.ok(['recipe', 'fabricatedField'].includes(item.expect.kind), `${item.id} 缺少判定方式`);
  }
  assert.equal(canStartGraduation(4, 5), false, '没学完五课不能开始结业挑战');
  assert.equal(canStartGraduation(5, 5), true);
});

test('T35-02 C1 说清楚：含糊不过、说得偏不过、正好才过', () => {
  assert.equal(checkClearRequest('', 'RCP-SOKOBAN-HARD').pass, false, '空输入不过');
  assert.equal(checkClearRequest('更好玩一点', 'RCP-SOKOBAN-HARD').pass, false, '含糊的要被反问，不能过');
  const off = checkClearRequest('做一个推箱子游戏', 'RCP-SOKOBAN-HARD');
  assert.equal(off.pass, false, '做出 2 箱的关不算过关');
  assert.match(off.reason, /RCP-SOKOBAN/);
  const ok = checkClearRequest('做一个推箱子游戏，三个箱子', 'RCP-SOKOBAN-HARD');
  assert.equal(ok.pass, true);
  assert.match(ok.reason, /RCP-SOKOBAN-HARD/);
});

test('T35-03 C2 抓幻觉：题目来自真实模型输出，点错要点名为什么它是真的', () => {
  const quiz = buildGraduationQuiz(task('C2'));
  assert.ok(quiz !== null, '第二题必须能构造出题目');
  const answer = quiz!.options.find(option => option.fabricated)!;
  assert.equal(answer.field, task('C2').expect.field, '答案字段与配置一致');
  assert.equal(checkHallucination(task('C2'), answer.field).pass, true);
  const wrongField = quiz!.options.find(option => !option.fabricated && option.field !== answer.field)!.field;
  const wrong = checkHallucination(task('C2'), wrongField);
  assert.equal(wrong.pass, false);
  assert.match(wrong.reason, /真的/, '答错要说明"这条是真的"，而不是只说错了');
});

test('T35-04 C3 你来改：只有真的改到目标关卡才算过', () => {
  assert.equal(checkRemix('做一个推箱子游戏', {}, 'RCP-SOKOBAN-HARD').pass, false, '不改不算过');
  assert.equal(checkRemix('做一个推箱子游戏', { boxes: 2 }, 'RCP-SOKOBAN-HARD').pass, false);
  const ok = checkRemix('做一个推箱子游戏', { boxes: 3 }, 'RCP-SOKOBAN-HARD');
  assert.equal(ok.pass, true);
  assert.match(ok.reason, /RCP-SOKOBAN-HARD/);
});

test('T35-05 结业卡：可核对的部分与自述的部分分开放，且码能解回', () => {
  const hash = `sha256:${'a'.repeat(64)}`;
  const card = buildGraduationCard({
    unitsDone: 5, unitsTotal: 5, auditCaught: 3, auditTried: 4, graduated: true,
    scoreMoves: 12, scoreTicks: 900, gameSemanticHash: hash,
  });
  assert.equal(card.title.includes('结业'), true);
  const text = card.text;
  assert.match(text, /完成 5 \/ 5 课/);
  assert.match(text, /3\/4/);
  assert.match(text, /成绩码：NODON1\./);
  // 码必须能解回，并绑定这份作品
  const decoded = decodeSaveCode(card.code);
  assert.equal(decoded.kind, 'challenge');
  assert.equal(decoded.game, hash.slice('sha256:'.length, 'sha256:'.length + 16));
  assert.equal(decoded.score.moves, 12);
  // 卡片自己说明"哪部分能被别人验证、哪部分不能"——不能含糊
  assert.match(text, /可以粘回/, '要说清码能被核对');
  assert.match(text, /本地记录|无法被外人验证/, '要说清统计是自述');
});

test('T35-06 未结业时不发"证书"：标题与结业状态一致', () => {
  const card = buildGraduationCard({
    unitsDone: 5, unitsTotal: 5, auditCaught: 0, auditTried: 0, graduated: false,
    scoreMoves: 0, scoreTicks: 0, gameSemanticHash: `sha256:${'b'.repeat(64)}`,
  });
  assert.equal(card.title, '尚未结业');
  assert.match(card.text, /未通过/);
  assert.equal(decodeSaveCode(card.code).score.cleared, false);
});

test('T35-07 外壳里有结业入口、三题面板与结业卡，且脚本可解析', () => {
  const html = readFileSync('out/index.html', 'utf8');
  assert.equal(html.includes('id="gradbox"'), true, '缺少结业面板');
  assert.equal(html.includes('id="start-graduation"'), true, '缺少开始入口');
  assert.equal(html.includes('id="grad-card-text"'), true, '缺少结业卡');
  assert.equal(html.includes('结业挑战'), true);
  // 判定不复制到页面：C2 的选项在构建期内联，C1/C3 走 /grade
  assert.equal(html.includes("fetch('/grade'"), true, 'C1/C3 的判定必须走 /grade');
  assert.equal(html.includes('GRAD_QUIZ'), true, 'C2 的题目要构建期内联');
  const start = html.indexOf('<script>');
  const end = html.lastIndexOf('</script>');
  assert.doesNotThrow(() => new Function(html.slice(start + 8, end)), '外壳脚本必须能解析');
});
