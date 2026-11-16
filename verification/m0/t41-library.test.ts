/**
 * T41 内容沉淀：词表 / 关卡 / 画作能被存下来并复用。
 *
 * 三类内容的"复用"含义不同，必须分开断言——
 * 把它们混成一个"收藏夹"是这类功能最常见的错误：
 *   词表  → 完整复用（题组本身就是数据）
 *   关卡  → 存"原句 + 参数"，复用＝按同样输入再生成一次（确定性保证结果一致）
 *   画作  → 存笔画，生成时带给服务端并入素材（贴花 + 笔触）
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  emptyLibrary, levelToRequest, LIBRARY_LIMITS, normalizeWords, parseLibrary, removeFromLibrary,
  renameInLibrary, saveDrawing, saveLevel, saveWords, wordsToPhrase,
} from '../../src/m1/library.js';

test('T41-01 词表：只留合法写法、去重、有上限，且同一份不会存两遍', () => {
  const base = emptyLibrary();
  const first = saveWords(base, '课本第五课', ['cat', 'dog', 'cat', '猫=mao', '乱写的=中文', '', 'site  word']);
  assert.equal(first.ok, true);
  assert.deepEqual(first.entry!.items, ['cat', 'dog', '猫=mao', 'site  word'], '空的/非法的/重复的都要剔掉');
  const again = saveWords(first.library, '换个名字', ['cat', 'dog', '猫=mao', 'site  word']);
  assert.equal(again.ok, false);
  assert.equal(again.existingId, first.entry!.id, '重复内容要指出已有那条');
  assert.equal(again.library.words.length, 1, '重复不能新增');
  // 上限
  let library = base;
  for (let index = 0; index < LIBRARY_LIMITS.words; index += 1) {
    library = saveWords(library, `表${index}`, [`word${index}`]).library;
  }
  assert.equal(saveWords(library, 'overflow', ['last']).ok, false, '超过上限必须拒绝');
  // 单项也有上限
  const many = Array.from({ length: LIBRARY_LIMITS.wordsPerSet + 10 }, (_, index) => `w${index}`);
  assert.equal(normalizeWords(many).length, LIBRARY_LIMITS.wordsPerSet);
});

test('T41-02 关卡：存的是原句+参数+作品hash；缺 hash 就存不下（没法核对）', () => {
  const hash = `sha256:${'a'.repeat(64)}`;
  const saved = saveLevel(emptyLibrary(), { name: '三箱关', text: '推箱子，三个箱子', edits: { boxes: 3 }, recipeId: 'RCP-SOKOBAN-HARD', semanticHash: hash });
  assert.equal(saved.ok, true);
  assert.equal(saved.entry!.text, '推箱子，三个箱子');
  assert.equal(saved.entry!.recipeId, 'RCP-SOKOBAN-HARD');
  assert.equal(saved.entry!.semanticHash, hash);
  // 复用时发出去的请求＝原句+参数
  assert.deepEqual(levelToRequest(saved.entry!), { text: '推箱子，三个箱子', edits: { boxes: 3 } });
  // 没有 hash → 拒绝（否则无法核对"复用是不是同一份"）
  assert.equal(saveLevel(emptyLibrary(), { text: 'x', edits: {}, recipeId: 'RCP-RISK', semanticHash: '' }).ok, false);
  // 同一关不存两遍
  assert.equal(saveLevel(saved.library, { text: '推箱子，三个箱子', edits: { boxes: 3 }, recipeId: 'RCP-SOKOBAN-HARD', semanticHash: hash }).ok, false);
});

test('T41-03 画作：笔画会被清洗（坏点丢弃、坐标有限、笔数有上限）', () => {
  const saved = saveDrawing(emptyLibrary(), '我的帽子', [
    { points: [[[] as unknown as number, 1] as unknown as readonly [number, number], [10, 10], [20, 20]], color: 'body', width: 2 } as never,
    { points: [[10, 10], [Number.NaN, 3], [30, 30]], color: 'body', width: 2 },
    { points: [[1, 1]], color: 'body', width: 2 } as never,
  ]);
  assert.equal(saved.ok, true, '至少有一笔合法就要能存');
  const strokes = saved.entry!.strokes;
  assert.equal(strokes.length, 2, '只剩两笔合法的（只有一个点的那笔被丢掉）');
  for (const stroke of strokes) {
    for (const point of stroke.points) {
      assert.equal(Number.isFinite(point[0]) && Number.isFinite(point[1]), true, '坐标必须有限');
    }
  }
  assert.equal(saveDrawing(emptyLibrary(), '空的', []).ok, false, '没有笔画不能存');
});

test('T41-04 坏数据不会毁掉整库：一条坏记录只丢它自己', () => {
  const parsed = parseLibrary({
    version: 1,
    words: [{ id: 'w-1', name: '好的', items: ['cat', 'dog'], createdAt: 1 }, { id: 'w-2' }, 'garbage', null],
    levels: [
      { id: 'l-1', name: '好的', text: '做一个推箱子游戏', edits: {}, recipeId: 'RCP-SOKOBAN', semanticHash: `sha256:${'b'.repeat(64)}`, createdAt: 1 },
      { id: 'l-2', name: '坏的', text: 'x', recipeId: 'RCP-RISK', semanticHash: 'not-a-hash' },
    ],
    drawings: [{ id: 'd-1', name: '好的', strokes: [{ points: [[1, 2], [3, 4]], color: 'body', width: 2 }], createdAt: 1 }, { id: 'd-2', strokes: [] }],
  });
  assert.equal(parsed.words.length, 1, '坏词表要丢掉');
  assert.equal(parsed.levels.length, 1, 'hash 不合法的关卡要丢掉');
  assert.equal(parsed.drawings.length, 1, '没有笔画的画作要丢掉');
  // 完全不是对象 → 空库，而不是崩
  assert.deepEqual(parseLibrary(null).words, []);
  assert.deepEqual(parseLibrary('nope').levels, []);
});

test('T41-05 往返一致、重命名、删除都只动目标那一条', () => {
  let library = emptyLibrary();
  const first = saveWords(library, '第一份', ['cat']);
  library = first.library;
  const second = saveWords(library, '第二份', ['dog']);
  library = second.library;
  assert.equal(library.words.length, 2);
  const roundTrip = parseLibrary(JSON.parse(JSON.stringify(library)));
  assert.deepEqual(roundTrip, library, '存进去再读出来必须一致');
  const renamed = renameInLibrary(library, 'words', first.entry!.id, '改过的名字');
  assert.equal(renamed.words.find(entry => entry.id === first.entry!.id)!.name, '改过的名字');
  assert.equal(renamed.words.find(entry => entry.id === second.entry!.id)!.name, '第二份', '别的条目不能被动到');
  const removed = removeFromLibrary(renamed, 'words', first.entry!.id);
  assert.equal(removed.words.length, 1);
  assert.equal(removed.words[0]!.id, second.entry!.id);
  // 名字有长度上限
  assert.ok(renameInLibrary(library, 'words', first.entry!.id, 'x'.repeat(50)).words[0]!.name.length <= LIBRARY_LIMITS.nameChars);
});

test('T41-06 词表能直接变成一句话；外壳里有「我的内容」与保存按钮', () => {
  const saved = saveWords(emptyLibrary(), '课本', ['cat', 'dog']);
  assert.equal(wordsToPhrase(saved.entry!), '打字游戏，用这些词：cat dog');
  const html = readFileSync('out/index.html', 'utf8');
  assert.equal(html.includes('id="tab-lib-btn"'), true, '外壳缺少「我的内容」入口');
  assert.equal(html.includes('id="lib-words"'), true, '缺少词表区块');
  assert.equal(html.includes('id="lib-levels"'), true, '缺少关卡区块');
  assert.equal(html.includes('id="lib-drawings"'), true, '缺少画作区块');
  assert.equal(html.includes('id="save-words"'), true, '缺少「存这份词表」');
  assert.equal(html.includes('id="save-level"'), true, '缺少「存这一关」');
  // 只绑一处 #tab-lib（曾因脚本重复插入出现两个，导致整页选择器错乱）
  assert.equal((html.match(/id="tab-lib"/g) ?? []).length, 1);
  assert.equal((html.match(/id="tab-lib-btn"/g) ?? []).length, 1);
  assert.equal(/https?:\/\//.test(html), false);
});

test('T41-07 画板会把草稿存本地，主页能读到它（画作不必走命令行）', () => {
  const draw = readFileSync('out/draw.html', 'utf8');
  assert.equal(draw.includes('nodon.draw.v1'), true, '画板导出时要存一份本地草稿');
  const html = readFileSync('out/index.html', 'utf8');
  assert.equal(html.includes("'nodon.draw.v1'"), true, '主页要能读画板草稿');
  assert.equal(html.includes('function generateWithDrawing'), true, '缺少"带进新游戏"');
  const server = readFileSync('tools/shell/serve.mjs', 'utf8');
  assert.match(server, /withDraftDrawing/, '服务端必须能把草稿笔画并入素材');
  assert.match(server, /kid-draft/, '并入时要挂到 kid 槽位');
});
