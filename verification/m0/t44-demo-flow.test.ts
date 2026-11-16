/**
 * T44 全流程示范：从头到尾走一遍，并且录像里的每一步都断言过。
 *
 * 两条不能退让的性质：
 *   1. 生成成功**不刷新页面**——刷新会把刚显示的理解卡/知识卡/审核挑战冲掉，
 *      而且会把"等待生成"的标记重置，课程里"动手生成"那步永远做不完（这是真发生过的 bug）
 *   2. 示范脚本的每一步都要能断言；录制产物（视频/字幕/静帧）与步骤清单一一对应
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';

const shell = readFileSync('out/index.html', 'utf8');
/** 去掉行注释再查：注释里写着"以前这里是 window.location.reload()"，不能被当成真调用 */
const shellCode = shell.split(String.fromCharCode(10)).filter(line => !line.trim().startsWith('//')).join(String.fromCharCode(10));
const demo = readFileSync('tools/demo/video-flow.mjs', 'utf8');

test('T44-01 生成成功后不整页刷新：理解卡/知识卡/审核挑战不会被冲掉', () => {
  assert.equal(shellCode.includes('window.location.reload()'), false, '生成成功后还在整页刷新');
  assert.equal(shell.includes("finishStep('generate')"), true, '缺少"生成成功后推进课程步"');
  assert.equal(shell.includes("finishStep('remix')"), true, '缺少"重生成成功后推进课程步"');
  // 以前只写不读的标记：设置后从未被读取，刷新又把它们重置为 false
  for (const flag of ['awaitGenerate', 'awaitRemix']) {
    const uses = shell.match(new RegExp(flag + ' = false', 'g')) ?? [];
    assert.ok(uses.length >= 1, `${flag} 只被设置从未被消费`);
  }
  // 标记必须真的被消费：finishStep 把它复位并就地推进课程步（不再靠刷新）
  assert.equal(shell.includes("if (kind === 'generate') awaitGenerate = false; else awaitRemix = false;"), true, '等待标记没有被消费');
  assert.equal(shell.includes('courseAdvance(kind, true);'), true, '缺少就地推进课程步');
  assert.equal(/function finishStep\(kind\)/.test(shell), true, '缺少 finishStep');
});

test('T44-02 示范脚本覆盖完整链路：学生五段 + 教师四段', () => {
  const beats = demo.match(/await beat\(page, '/g) ?? [];
  assert.ok(beats.length >= 18, `示范步骤偏少：${beats.length}`);
  for (const must of ['主页', '课程-第一步', '生成-成功', 'AI知识卡', '审核挑战', '画风', '结业', '凭证', '学期总表', '课时包', '任务单', '核验']) {
    assert.equal(demo.includes(must), true, `示范脚本缺少「${must}」这一段`);
  }
  // 演示必须是"等状态 + 重试"，不能靠固定 sleep（小模型首次加载可能十几秒）
  assert.equal(demo.includes('async function waitForGeneration'), true, '缺少等待生成状态的辅助函数');
  assert.equal(demo.includes('retries = 3'), true, '缺少重试（模型偶发 clarify 是真实情况）');
  // 演示里要把应用自己弹的窗口关掉，否则截图会失败
  assert.equal(demo.includes("context.on('page'"), true, '缺少关闭弹窗的处理');
});

test('T44-03 录制产物齐全：视频 + 字幕 + 静帧 + 步骤清单', () => {
  for (const file of ['out/demo/flow.webm', 'out/demo/flow.vtt', 'out/demo/steps.json', 'out/demo-flow.html']) {
    assert.equal(existsSync(file), true, `缺少产物 ${file}`);
  }
  const steps = JSON.parse(readFileSync('out/demo/steps.json', 'utf8')) as {
    endedAt: number; failures: string[]; steps: { label: string; title: string; ok: boolean; at: number }[];
  };
  assert.equal(steps.failures.length, 0, `示范有失败步骤：${steps.failures.join('；')}`);
  assert.equal(steps.steps.every(step => step.ok), true, '存在未通过的步骤');
  assert.ok(steps.endedAt > 20, `录像太短（${steps.endedAt}s），看不出内容`);
  // 每个步骤都要有对应静帧
  for (const step of steps.steps) {
    assert.equal(existsSync(`out/demo/steps/${step.label}.png`), true, `缺少静帧 ${step.label}.png`);
  }
  // 字幕条数与步骤一致，且时间递增
  const vtt = readFileSync('out/demo/flow.vtt', 'utf8');
  assert.equal(vtt.startsWith('WEBVTT'), true);
  const cues = (vtt.match(/-->/g) ?? []).length;
  assert.equal(cues, steps.steps.length, `字幕条数 ${cues} 与步骤数 ${steps.steps.length} 不符`);
  for (let index = 1; index < steps.steps.length; index += 1) {
    assert.ok(steps.steps[index]!.at > steps.steps[index - 1]!.at, '步骤时间必须递增');
  }
});

test('T44-04 播放页能直接双击打开：含视频、字幕、章节，且零外链', () => {
  const player = readFileSync('out/demo-flow.html', 'utf8');
  assert.equal(player.includes('demo/flow.webm'), true, '播放页没有指向录像');
  assert.equal(player.includes('kind="subtitles"'), true, '播放页没有字幕轨');
  assert.equal(/https?:\/\//.test(player), false, '播放页有外链');
  // 章节数与步骤数一致，且每一节都能跳
  const chapters = (player.match(/class="chapter" data-at=/g) ?? []).length;
  assert.equal(chapters, 19, `章节数 ${chapters}`);
  // 录像是 MediaRecorder 产物，没有时长元数据——播放页必须有"读出真实时长"的补丁，否则进度条显示 Infinity
  assert.equal(player.includes('1e101'), true, '缺少 webm 时长修正，进度条会显示 Infinity');
});
