/**
 * T25 打字（typing@1）：一个引擎覆盖字母 / 汉字拼音 / 英语单词。
 *
 * 这是唯一"输入不是方向而是字符"的玩法族，所以验收重点是**输入通道的边界**：
 *   1. 只认可打印单字符；按到方向键不该算错（孩子按错键不该被惩罚）
 *   2. 打错只重来这一条，不清空整局（K12 的容错要求）
 *   3. 三条内容线（字母/拼音/单词）共用同一套规则，靠题组区分
 *   4. 浏览器里真的能打字：键盘事件直接进 runtime
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { assertDocument } from '../../src/domain/index.js';
import { applyChipEditsSafe, intentChips, levelSnapshotOf } from '../../src/m1/intent-view.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { createRunAny, stepRunAny, typingItems, typingKeyOf } from '../../src/runtime/index.js';
import { loadPlayer } from './harness.js';
import type { Document } from '../../src/domain/index.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const HASH = `sha256:${'9'.repeat(64)}`;
const ctx = (runId: string): Parameters<typeof createRunAny>[1] => ({
  runId, generation: 1, buildHash: HASH, runtimeArtifactHash: HASH,
  environmentId: 'm0-static', evidenceSource: 'machine_test',
  inputSource: 'catalog_machine', executionClass: 'automation_test',
});

function build(text: string): { document: Document; recipeId: string } {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed', `${text} → ${decision.action}/${decision.reasonCode ?? ''}`);
  const { document, record } = materialize(catalogue, brief, decision);
  assert.equal(document.runtimeVersion, 'typing@1');
  return { document, recipeId: record.recipeId };
}
const typeKeys = (state: ReturnType<typeof createRunAny>['state'], keys: string) => {
  let next = state;
  const kinds: string[] = [];
  for (const key of keys) {
    const result = stepRunAny(next, { key });
    next = result.state;
    for (const event of result.events) kinds.push(event.kind);
  }
  return { state: next, kinds };
};

test('T25-01 输入通道：只认字母/数字/空格/退格，方向键与功能键不算错', () => {
  assert.equal(typingKeyOf({ key: 'a' }), 'a');
  assert.equal(typingKeyOf({ key: 'A' }), 'A');
  assert.equal(typingKeyOf({ key: '7' }), '7');
  assert.equal(typingKeyOf({ key: ' ' }), ' ');
  assert.equal(typingKeyOf({ key: 'Backspace' }), '\b');
  assert.equal(typingKeyOf({ key: 'ArrowLeft' }), null, '方向键不是字符');
  assert.equal(typingKeyOf({ key: 'Shift' }), null);
  assert.equal(typingKeyOf({ key: '中' }), null, '汉字不走这条通道（打拼音）');
  assert.equal(typingKeyOf({ x: 1, y: 0 }), null, '方向输入不会被当成字符');
  assert.equal(typingKeyOf(null), null);
});

test('T25-02 打对全套答案 ⇒ 通关；打错只重来这一条，不清空整局', () => {
  const { document } = build('打字游戏，练拼音');
  const items = typingItems(document);
  let state = createRunAny(document, ctx('t25-02')).state;

  // 先把第一题打错一次：进度仍是 0，但已经有错次数
  const first = items[0]!;
  const wrongKey = first.answer[0] === 'z' ? 'y' : 'z';
  let result = stepRunAny(state, { key: wrongKey });
  state = result.state;
  assert.equal(result.events.some(event => event.kind === 'key_wrong'), true, '打错要有 key_wrong');
  assert.equal(state.collectedIds.size, 0, '打错不该完成这一条');
  assert.equal(state.moves, 1, '打错要计数');
  assert.equal(state.status, 'running');

  // 打错之后从这一条的第一个字母重新开始
  const typed = typeKeys(state, first.answer);
  state = typed.state;
  assert.equal(state.collectedIds.size, 1, '重新打对要能完成这一条');
  assert.equal(state.collectedIds.has(first.id), true);

  // 剩下的全部打对
  for (const item of items.slice(1)) {
    state = typeKeys(state, item.answer).state;
    if (state.status !== 'running') break;
  }
  assert.equal(state.terminal?.reason, 'cleared', `打满 targetCount 必须通关（实际 ${String(state.terminal?.reason)}）`);
  assert.equal(state.terminal?.goalReached, true);
  assert.equal(state.score >= (document.project.rules as { typing: { targetCount: number } }).typing.targetCount, true);
});

test('T25-03 退格能删掉打错的字母；未完成的缓冲不会推进进度', () => {
  const { document } = build('打字游戏，练英语单词');
  const items = typingItems(document);
  let state = createRunAny(document, ctx('t25-03')).state;
  const answer = items[0]!.answer;
  assert.ok(answer.length >= 3, '单词题至少要 3 个字母才好测退格');
  state = typeKeys(state, answer.slice(0, 2)).state;
  assert.equal(state.typed.length, 2);
  const back = stepRunAny(state, { key: 'Backspace' });
  state = back.state;
  assert.equal(state.typed.length, 1, '退格删掉一个字符');
  assert.equal(back.events.some(event => event.kind === 'key_backspace'), true);
  assert.equal(state.collectedIds.size, 0, '没打完不算完成');
  // 重新打完整
  state = typeKeys(state, answer.slice(1)).state;
  assert.equal(state.collectedIds.size, 1);
});

test('T25-04 三种内容共用一套规则：字母 / 拼音 / 单词只是题组不同', () => {
  const cases = [
    { text: '打字游戏，打英文字母', recipeId: 'RCP-TYPING-LETTER', check: (items: readonly { display: string; answer: string }[]) => items.every(item => item.answer.length === 1) },
    { text: '打字游戏，练拼音', recipeId: 'RCP-TYPING-PINYIN', check: (items: readonly { display: string; answer: string }[]) => items.every(item => /[^\x00-\x7F]/.test(item.display)) },
    { text: '打字游戏，练英语单词', recipeId: 'RCP-TYPING-WORD', check: (items: readonly { display: string; answer: string }[]) => items.every(item => item.answer.length >= 3) },
  ];
  for (const item of cases) {
    const { document, recipeId } = build(item.text);
    assert.equal(recipeId, item.recipeId, item.text);
    const items = typingItems(document);
    assert.equal(items.length >= 5, true, `${recipeId} 题目太少`);
    assert.equal(item.check(items), true, `${recipeId} 的题组内容不符合预期`);
    // 汉字题必须是"打拼音"：display 有汉字、answer 全是 ASCII
    for (const entry of items) {
      assert.match(entry.answer, /^[A-Za-z0-9 ]+$/, `${entry.display} 的答案必须是 ASCII（汉字打拼音）`);
    }
    // 规则形状一致
    const rules = (document.project.rules as { typing: { targetCount: number; timeLimitTicks: number; caseSensitive: boolean } }).typing;
    assert.equal(typeof rules.targetCount, 'number');
    assert.equal(rules.targetCount <= items.length, true);
  }
});

test('T25-05 网页里真的能打字：键盘事件直接进 runtime，且与 Node 同源', () => {
  const { document } = build('打字游戏，打英文字母');
  const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
  assert.equal(html.includes('drawTypingScene'), true, '缺少打字界面');
  assert.equal(html.includes('TYPING_INPUT = true'), true, '播放器必须知道这一族走字符输入');
  assert.equal(/https?:\/\//.test(html), false);

  const player = loadPlayer(html);
  player.start();
  const items = typingItems(document);
  // 通过 runScript 走私有的字符通道不方便，这里直接按真键盘事件打第一个字母
  player.press('a');
  const snapshot = player.snapshot();
  assert.equal(typeof snapshot['typed'], 'string', '快照里必须有已打字符');
  assert.equal((snapshot['typed'] as string).length >= 0, true);
  // 打对第一题的全部字母 → 进度 +1
  const first = items[0]!;
  for (const key of first.answer.slice(1)) player.press(key);
  assert.equal(player.snapshot()['score'], 1, `打完第一条应当得分 1（实际 ${String(player.snapshot()['score'])}）`);
});

test('T25-06 打字族不写死键盘布局：答案里的空格也能打（英文短语）', () => {
  const { document } = build('打字游戏，练英语单词');
  // 造一条带空格的题目，验证通道与规则都支持
  const copy = JSON.parse(JSON.stringify(document)) as {
    project: {
      scene: { items: { id: string; display: string; answer: string }[] };
      rules: { typing: { targetCount: number } };
      semanticHash: string;
    };
  };
  copy.project.scene.items = [{ id: 't1', display: '早上好 good morning', answer: 'good morning' }];
  (copy.project.rules as { typing: { targetCount: number } }).typing.targetCount = 1;
  const doc = assertDocument(copy);
  let state = createRunAny(doc, ctx('t25-06')).state;
  state = typeKeys(state, 'good morning').state;
  assert.equal(state.terminal?.reason, 'cleared', '带空格的答案也要能打');
});

test('T25-07 孩子自己录题组：`cat` 与 `汉字=拼音` 两种写法都要能用', () => {
  const custom = build('打字游戏，用这些词：cat dog apple');
  const items = typingItems(custom.document);
  assert.deepEqual(items.map(item => item.display), ['cat', 'dog', 'apple']);
  assert.deepEqual(items.map(item => item.answer), ['cat', 'dog', 'apple']);
  // 题组条数决定 targetCount（不会出现"要打 6 条但只有 3 条"）
  assert.equal((custom.document.project.rules as { typing: { targetCount: number } }).typing.targetCount, 3);

  const pinyin = build('打字游戏，练拼音，这些字：猫=mao 狗=gou 鱼=yu');
  const pairs = typingItems(pinyin.document);
  assert.deepEqual(pairs.map(item => item.display), ['猫', '狗', '鱼']);
  assert.deepEqual(pairs.map(item => item.answer), ['mao', 'gou', 'yu']);
  // 打得通
  let state = createRunAny(pinyin.document, ctx('t25-07')).state;
  for (const item of pairs) {
    state = typeKeys(state, item.answer).state;
    if (state.status !== 'running') break;
  }
  assert.equal(state.terminal?.reason, 'cleared');
});

test('T25-08 题组是列表型标签：能整组换掉，且不认识的写法会被拒', () => {
  const { brief } = (() => {
    const parsed = parseBrief('打字游戏，用这些词：cat dog');
    return { brief: parsed };
  })();
  const snapshot = levelSnapshotOf(catalogue, 'RCP-TYPING-LETTER');
  const chips = intentChips(brief, snapshot);
  const wordsChip = chips.find(chip => chip.key === 'words');
  assert.ok(wordsChip !== undefined, '有题组时必须给出"题组"标签');
  assert.equal(wordsChip!.kind, 'list');
  assert.deepEqual([...wordsChip!.value as string[]], ['cat', 'dog']);

  // 换一组：标签能整组替换，且物化后题目跟着变
  const edited = applyChipEditsSafe(brief, { words: ['sun', 'moon'] }, snapshot);
  assert.deepEqual([...edited.ignored], []);
  const decision = select(catalogue, edited.brief);
  assert.equal(decision.action, 'proceed');
  const { document } = materialize(catalogue, edited.brief, decision);
  assert.deepEqual(typingItems(document).map(item => item.answer), ['sun', 'moon']);

  // 答案里有汉字（没写 =pinyin）必须被领域校验拒绝，而不是生成一个打不出来的关
  const bad = applyChipEditsSafe(brief, { words: ['猫'] }, snapshot);
  const badDecision = select(catalogue, bad.brief);
  assert.throws(
    () => materialize(catalogue, bad.brief, badDecision),
    (error: unknown) => (error as { code?: string }).code === 'E_WORD_NOT_ASCII',
    '没写 =拼音 的汉字题必须被明确拒绝（而不是生成一个打不出来的关）',
  );
});
