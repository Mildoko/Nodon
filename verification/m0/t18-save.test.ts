/**
 * T18 存档与分享。
 *
 * 约束决定了形态：单文件、离线、能发微信、没有服务器。所以"存档"必须是一段
 * **能贴在聊天框里的字符串**，并且要在任何设备上还原。
 *
 * 这里要证明的四件事：
 *   1. 码本身可靠：往返一致、篡改必被拒、别的地图的码必须被拒
 *   2. 成绩真的存下来：通关后 localStorage 里有记录，刷新后还在
 *   3. 续玩真的能续：推箱子的步数/箱子位置能从存档恢复
 *   4. 存档不破坏确定性：有存档和没存档，跑同一串输入必须产生同一串事件
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import {
  CodeError, compareScores, crc32, decodeSaveCode, encodeSaveCode, gameIdOf, type SaveCode,
} from '../../src/runtime/index.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';
import { buildBrowserBundle } from '../../src/m0/bundle.js';
import { preparePlayableRun, renderHtml } from '../../src/m0/render.js';
import { loadPlayer } from './harness.js';
import type { Document } from '../../src/domain/index.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const GAME = gameIdOf(`sha256:${'a'.repeat(64)}`);

function documentFor(text: string): Document {
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  assert.equal(decision.action, 'proceed', `${text} → ${decision.action}/${decision.reasonCode ?? ''}`);
  return materialize(catalogue, brief, decision).document;
}
function htmlOf(document: Document): string {
  const bundle = buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  return renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });
}
const challenge = (moves: number, ticks: number, cleared = true, game = GAME): SaveCode => ({
  v: 1, kind: 'challenge', game, score: { moves, ticks, cleared },
});

test('T18-01 码可靠：往返一致、固定不变、能贴进聊天框', () => {
  const code = encodeSaveCode(challenge(12, 731));
  // 同一份存档必须编出同一个码（否则"我的是这个码"没法对账）
  assert.equal(encodeSaveCode(challenge(12, 731)), code);
  assert.equal(decodeSaveCode(code).score.moves, 12);
  assert.equal(decodeSaveCode(code).game, GAME);
  // 长度要求：孩子可能要手抄，超过 200 字符就不现实
  assert.ok(code.length < 200, `挑战码 ${code.length} 字符太长了`);
  assert.match(code, /^NODON1\.[A-Za-z0-9_-]+\.[0-9a-f]{8}$/);
  // 带续玩状态的码会长一些，但也要在可复制范围内
  const withResume = encodeSaveCode({
    v: 1, kind: 'save', game: GAME, score: { moves: 3, ticks: 120, cleared: false },
    resume: { cell: { col: 3, row: 7 }, boxes: [{ id: 'b1', col: 5, row: 2 }, { id: 'b2', col: 5, row: 6 }], moves: 3, pushed: 1, collected: ['k1'] },
  });
  assert.ok(withResume.length < 220, `存档码 ${withResume.length} 字符太长`);
  const resumed = decodeSaveCode(withResume).resume!;
  assert.deepEqual(resumed.cell, { col: 3, row: 7 });
  assert.equal(resumed.boxes.length, 2);
  assert.deepEqual(resumed.collected, ['k1']);
});

test('T18-02 坏码一律拒绝，且给出能看懂的原因', () => {
  const code = encodeSaveCode(challenge(12, 731));
  const cases: readonly [string, string, string][] = [
    ['空输入', '', 'E_CODE_EMPTY'],
    ['不是码', '我今天玩了一个游戏', 'E_CODE_SHAPE'],
    ['版本不对', 'NODON2.abc.12345678', 'E_CODE_VERSION'],
    ['少了字符', code.slice(0, -3), 'E_CODE_CHECKSUM'],
    ['改了一个字符', code.slice(0, 12) + (code[12] === 'A' ? 'B' : 'A') + code.slice(13), 'E_CODE_CHECKSUM'],
    ['校验位乱写', code.slice(0, code.lastIndexOf('.') + 1) + 'deadbeef', 'E_CODE_CHECKSUM'],
  ];
  for (const [label, input, expected] of cases) {
    assert.throws(() => decodeSaveCode(input), (error: unknown) => error instanceof CodeError && error.code === expected, label);
  }
  // 合法 CRC 但结构不对：宁可拒绝，也不要把半个存档塞进游戏
  const payload = '{"v":1,"k":"c","g":"short","s":{"m":1,"t":1,"c":true}}';
  const forged = `NODON1.${Buffer.from(payload, 'ascii').toString('base64url')}.${crc32(payload)}`;
  assert.throws(() => decodeSaveCode(forged), (error: unknown) => error instanceof CodeError && error.code === 'E_CODE_FIELD');
  // 步数为负也要拒
  const negative = '{"v":1,"k":"c","g":"' + GAME + '","s":{"m":-1,"t":1,"c":true}}';
  const negativeCode = `NODON1.${Buffer.from(negative, 'ascii').toString('base64url')}.${crc32(negative)}`;
  assert.throws(() => decodeSaveCode(negativeCode), (error: unknown) => error instanceof CodeError && error.code === 'E_CODE_FIELD');
});

test('T18-03 成绩比较规则：通关优先，然后步数少，再然后用时短', () => {
  assert.equal(compareScores({ moves: 12, ticks: 731, cleared: true }, { moves: 15, ticks: 600, cleared: true }), 'a');
  assert.equal(compareScores({ moves: 12, ticks: 731, cleared: true }, { moves: 12, ticks: 700, cleared: true }), 'b');
  assert.equal(compareScores({ moves: 12, ticks: 731, cleared: true }, { moves: 12, ticks: 731, cleared: true }), 'tie');
  // 没通关的一方不算赢，哪怕步数更少
  assert.equal(compareScores({ moves: 2, ticks: 90, cleared: false }, { moves: 40, ticks: 3000, cleared: true }), 'b');
  assert.equal(compareScores({ moves: 2, ticks: 90, cleared: false }, { moves: 1, ticks: 80, cleared: false }), 'tie');
});

/** 推箱子第一关的已知通关路线（32 步 / 12 次推动）：上4·右1·右6·下5·上2·左6·下2·右6 */
const SOKOBAN_WIN_PATH = [[4, 0, -1], [1, 1, 0], [6, 1, 0], [5, 0, 1], [2, 0, -1], [6, -1, 0], [2, 0, 1], [6, 1, 0]] as const;

test('T18-04 通关后成绩落盘，刷新（新播放器同一存储）后还在，且次数累加', () => {
  const document = documentFor('做一个推箱子游戏');
  const html = htmlOf(document);
  const moveTicks = (document as unknown as { project: { rules: { sokoban: { moveTicks: number } } } }).project.rules.sokoban.moveTicks;
  const storage = new Map<string, string>();
  const player = loadPlayer(html, { storage });
  player.start();
  const segments = SOKOBAN_WIN_PATH.map(([cells, x, y]) => ({ ticks: cells * moveTicks, x, y }));
  const ran = player.runScript(segments);
  assert.equal((ran.state as { terminal?: { reason?: string } }).terminal?.reason, 'cleared', '这条路线应当通关');
  const saved = player.storage();
  const keys = Object.keys(saved);
  assert.equal(keys.length >= 1, true, `通关后必须写存档，实际键：${JSON.stringify(keys)}`);
  const recordKey = keys.find(key => key.startsWith('nodon.record.v1:'));
  assert.ok(recordKey !== undefined, '缺少成绩记录键');
  const record = JSON.parse(saved[recordKey!]!) as { v: number; plays: number; best: { moves: number; cleared: boolean } };
  assert.equal(record.v, 1);
  assert.equal(record.plays, 1);
  assert.equal(record.best.cleared, true, '通关必须记成 cleared');
  assert.equal(record.best.moves, 32, `最好成绩必须是最少步数，实际 ${record.best.moves}`);

  // "刷新"：同一份 storage 再开一次
  const again = loadPlayer(html, { storage });
  assert.match(String(again.nodes['best-line']?.textContent ?? ''), /最好成绩/, '刷新后必须显示上次的最好成绩');
  assert.match(String(again.nodes['best-line']?.textContent ?? ''), /32 步/, '最好成绩要具体到步数');
  // 再通一局，但这一局更差（步数更多）：最好成绩不能被覆盖。
  // 做法是把"更好的一局"先塞进存储，然后跑 32 步的当前路线，看它会不会顶掉 20 步。
  const worse = loadPlayer(html, { storage });
  const recordKeyAgain = Object.keys(worse.storage()).find(key => key.startsWith('nodon.record.v1:'))!;
  storage.set(recordKeyAgain, JSON.stringify({ v: 1, best: { moves: 20, ticks: 500, cleared: true }, plays: 3 }));
  const fast = loadPlayer(html, { storage });
  fast.start();
  assert.equal((fast.runScript(segments).state as { terminal?: { reason?: string } }).terminal?.reason, 'cleared');
  const after = JSON.parse(fast.storage()[recordKeyAgain]!) as { plays: number; best: { moves: number } };
  assert.equal(after.plays, 4, '每局都要计入次数');
  assert.equal(after.best.moves, 20, '更慢的一局不能覆盖最好成绩');
});

test('T18-05 续玩：推箱子走到一半离开，再打开能接着走（步数与箱子位置都恢复）', () => {
  const document = documentFor('做一个推箱子游戏');
  const html = htmlOf(document);
  const storage = new Map<string, string>();
  const first = loadPlayer(html, { storage });
  first.start();
  // 按住右键走几步，然后失焦（模拟切窗口/关标签）
  for (let frame = 1; frame <= 60; frame += 1) {
    first.press('arrowRight');
    first.frame()?.(frame * 16);
  }
  const movesBefore = first.snapshot()['moves'] as number;
  assert.ok(movesBefore > 0, '应该已经走了几步');
  first.blur();
  const resumeKey = Object.keys(first.storage()).find(key => key.startsWith('nodon.resume.v1:'));
  assert.ok(resumeKey !== undefined, '失焦时必须写续玩存档');
  const resumed = JSON.parse(first.storage()[resumeKey!]!) as { cell: { col: number; row: number }; moves: number };

  // "刷新"：同一份 storage 再开一次，点「继续上次」
  const second = loadPlayer(html, { storage });
  assert.equal(second.nodes['resume']?.hidden, false, '有续玩存档时「继续上次」必须出现');
  second.nodes['resume']?.click?.();
  assert.equal(second.nodes['resume']?.hidden, true, '点了「继续上次」后按钮要收起');
  const state = second.snapshot();
  assert.equal(state['moves'], resumed.moves, '继续后步数必须与存档一致');
  const player = (document.project.scene as unknown as { entities: { id: string; x: number; y: number }[] }).entities[0]!;
  const point = (state['positions'] as Record<string, { x: number; y: number }>)[player.id]!;
  assert.equal(point.x, resumed.cell.col * 60 + 30, '玩家的格子位置必须恢复');
  // 通关后必须清掉续玩存档（否则下次打开会"继续"到一局已经结束的游戏）
  const moveTicks = (document as unknown as { project: { rules: { sokoban: { moveTicks: number } } } }).project.rules.sokoban.moveTicks;
  const finisher = loadPlayer(html, { storage });
  finisher.start();
  const won = finisher.runScript(SOKOBAN_WIN_PATH.map(([cells, x, y]) => ({ ticks: cells * moveTicks, x, y })));
  assert.equal((won.state as { terminal?: { reason?: string } }).terminal?.reason, 'cleared');
  assert.equal(Object.keys(finisher.storage()).some(key => key.startsWith('nodon.resume.v1:')), false, '通关后要清掉续玩存档');
});

test('T18-06 挑战码：同一份游戏能生成、能比对；别的地图的码必须被拒', () => {
  const document = documentFor('做一个推箱子游戏');
  const html = htmlOf(document);
  const player = loadPlayer(html, { storage: new Map<string, string>() });
  player.start();
  player.runScript([{ ticks: 2000, x: 1, y: 0 }]);
  // 生成挑战码
  player.nodes['share-code']?.click?.();
  const code = String(player.nodes['code-box']?.textContent ?? '').trim();
  assert.match(code, /^NODON1\./, `挑战码应当显示出来，实际：${code.slice(0, 40)}`);
  const decoded = decodeSaveCode(code);
  assert.equal(decoded.kind, 'challenge');
  assert.equal(decoded.game, gameIdOf(document.project.semanticHash), '挑战码必须绑定这份作品');

  // 朋友发来一个更快的成绩（同一个游戏）
  const friend = encodeSaveCode({ v: 1, kind: 'challenge', game: decoded.game, score: { moves: 1, ticks: 60, cleared: true } });
  player.nodes['peer-code'].value = friend;
  player.nodes['peer-go']?.click?.();
  const verdict = String(player.nodes['peer-result']?.textContent ?? '');
  assert.match(verdict, /朋友/, `应给出对比结果，实际：${verdict}`);

  // 别的地图生成的码：必须拒绝，而不是给出一个假成绩
  const otherGame = encodeSaveCode(challenge(1, 60, true, gameIdOf(`sha256:${'b'.repeat(64)}`)));
  player.nodes['peer-code'].value = otherGame;
  player.nodes['peer-go']?.click?.();
  assert.match(String(player.nodes['peer-result']?.textContent ?? ''), /另一份游戏/);

  // 坏码：给出可读原因，不能崩
  player.nodes['peer-code'].value = 'NODON1.zzz.deadbeef';
  player.nodes['peer-go']?.click?.();
  const badVerdict = String(player.nodes['peer-result']?.textContent ?? '');
  assert.ok(badVerdict.length > 0 && !badVerdict.includes('undefined'), `坏码要有可读提示，实际：${badVerdict}`);
});

test('T18-07 存档不破坏确定性：有存档和没存档，同一串输入的事件序列必须一致', () => {
  const document = documentFor('做一个推箱子游戏');
  const html = htmlOf(document);
  const segments = [{ ticks: 400, x: 1, y: 0 }, { ticks: 200, x: 0, y: 1 }] as const;

  const clean = loadPlayer(html, { storage: new Map<string, string>() });
  clean.start();
  const cleanEvents = (clean.runScript(segments).events as { kind: string; tick: number }[]).map(event => ({ kind: event.kind, tick: event.tick }));

  // 带着一份"已经玩过"的存档再跑一遍：事件必须完全一样
  const storage = new Map<string, string>();
  const seeded = loadPlayer(html, { storage });
  seeded.start();
  seeded.runScript([{ ticks: 120, x: 0, y: -1 }]);
  seeded.blur();
  const dirty = loadPlayer(html, { storage });
  dirty.start();
  const dirtyEvents = (dirty.runScript(segments).events as { kind: string; tick: number }[]).map(event => ({ kind: event.kind, tick: event.tick }));
  assert.deepEqual(dirtyEvents, cleanEvents, '存档不能在后台改动游戏状态');
});

test('T18-08 单文件仍然离线：存档不引入任何外部请求，也不把成绩写进 HTML', () => {
  const document = documentFor('做一个打砖块游戏');
  const html = htmlOf(document);
  for (const pattern of [/https?:\/\//, /\bfetch\s*\(/, /XMLHttpRequest/, /<script[^>]+\bsrc=/]) {
    assert.equal(pattern.test(html), false, `命中 ${String(pattern)}`);
  }
  // 源码里出现 localStorage 是必须的，但它只是本地读写
  assert.equal(html.includes('localStorage'), true, '必须用 localStorage（离线可用）');
  // 生成的 HTML 里不能带任何具体成绩：成绩是运行时写进去的，不是烤进文件的
  const raw = readFileSync('config/recipe-catalogue.json', 'utf8');
  void raw;
  assert.equal(/"plays":\s*\d/.test(html), false, 'HTML 里不应预置成绩记录');
});
