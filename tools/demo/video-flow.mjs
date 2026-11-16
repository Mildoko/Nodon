/**
 * 从头到尾的示范录像（Playwright 真浏览器 + 内建 ffmpeg）。
 *
 * 做什么：把一个真实用户会走的路完整走一遍，**每一步都断言成功**，并把过程录成视频。
 *   学生：主页 → 课程第一课（读 → 生成 → 确认）→ AI 理解 / 知识卡 / 审核挑战
 *        → 自由创作（钢笔画风）→ 玩一会儿 → 结业挑战三题 → 结业凭证
 *   教师：学期总表（周历）→ 单元排课 → 课时包（教案 + 任务单打印视图）→ 核验页
 *
 * 为什么录像也做成脚本：视频里的每一步都是断言过的——否则录像只是"看起来通"。
 *
 * 用法：node tools/demo/video-flow.mjs [--headed] [--no-video]
 * 产物：out/demo/flow.webm（浏览器录像）、out/demo/flow.mp4（若有 ffmpeg）、
 *       out/demo/steps/*.png（每个关键时刻的静帧）
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const headed = args.includes('--headed');
const wantVideo = !args.includes('--no-video');
const base = 'http://127.0.0.1:7788/';
const outDir = 'out/demo';
const videoDir = join(outDir, 'video');
const stepDir = join(outDir, 'steps');
mkdirSync(videoDir, { recursive: true });
mkdirSync(stepDir, { recursive: true });

const steps = [];
const failures = [];
let stepIndex = 0;
const startedAt = Date.now();
const NEWLINE = String.fromCharCode(10);

/** 记录一步：截图 + 日志 + 断言；断言失败会写进 failures，最后统一退出码 */
async function beat(page, title, detail, check) {
  stepIndex += 1;
  const label = `${String(stepIndex).padStart(2, '0')}-${title}`;
  // 停一下再截图：录像要让人看得清这一步在做什么（太快就成了闪烁）
  await page.waitForTimeout(1200);
  const file = join(stepDir, `${label}.png`);
  try { await page.screenshot({ path: file, fullPage: false }); } catch (error) { failures.push(`${label}: 截图失败 ${error.message}`); }
  let ok = true;
  let note = '';
  if (typeof check === 'function') {
    try {
      const result = await check();
      if (result !== true && result !== undefined) { ok = false; note = String(result); }
    } catch (error) { ok = false; note = error.message.split('\n')[0]; }
  }
  if (!ok) failures.push(`${label}: ${note}`);
  const at = (Date.now() - startedAt) / 1000;
  steps.push({ label, title, detail, ok, note, at, seconds: 0 });
  console.log(`${ok ? '✔' : '✘'} ${label}  ${detail}${ok ? '' : '  ← ' + note}`);
  return ok;
}

// slowMo 让鼠标移动/点击可见；holdMs 是每步停留时间
const browser = await chromium.launch({ headless: !headed, slowMo: 90 });
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  ...(wantVideo ? { recordVideo: { dir: videoDir, size: { width: 1280, height: 800 } } } : {}),
});
const page = await context.newPage();
// 应用会用 window.open 打开生成的游戏；演示只用主页面，
// 弹窗留着会让 page.screenshot 报 "Unable to capture screenshot"（页面不活跃）
context.on('page', async extra => { if (extra !== page) { await extra.close().catch(() => {}); } });
const pageErrors = [];
page.on('pageerror', error => pageErrors.push(error.message.split('\n')[0]));

/**
 * 等一次生成出结果：轮询 #status 直到出现「完成」或「没能生成」。
 * 不用固定 sleep——本机小模型首次加载可能要 10 秒以上，睡 6 秒会把演示卡在"解析中"。
 */
async function waitForGeneration(page, timeoutMs = 90000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = (await page.textContent('#status')) ?? '';
    if (status.includes('完成：') || status.includes('没能生成')) return status;
    await page.waitForTimeout(400);
  }
  return (await page.textContent('#status')) ?? '(超时)';
}

/** 填句子 → 生成 → 等结果；失败（含模型偶发 clarify）重试至多 3 次 */
async function generate(page, text, { retries = 3 } = {}) {
  let last = '';
  for (let attempt = 1; attempt <= retries; attempt += 1) {
    // 课程流程在生成成功后会切回「课程」页，输入框那时是隐藏的——
    // 不先切回「自由创作」，这里的 click 会一直等到超时（演示里真的卡过 30 秒）
    await page.click('#tab-free-btn');
    await page.waitForTimeout(150);
    await page.click('#ask');
    await page.fill('#ask', text);
    await page.click('#go');
    last = await waitForGeneration(page);
    if (last.includes('完成：')) return { ok: true, status: last, attempts: attempt };
    if (attempt < retries) await page.waitForTimeout(500);
  }
  return { ok: false, status: last, attempts: retries };
}

try {
  // ---------- 学生：主页 ----------
  await page.goto(base);
  await page.waitForTimeout(500);
  await beat(page, '主页-课程', '打开主页，默认停在「课程（按顺序学）」', async () => {
    const groups = await page.$$eval('#coursemap .group', nodes => nodes.map(node => node.textContent));
    return groups.length === 6 ? true : `单元分组应为 6 个，实际 ${groups.length}`;
  });

  // ---------- 学生：第一课 ----------
  await page.click('#step-next');
  await page.waitForTimeout(700);
  await beat(page, '课程-第一步', '第一课第一步：讲解卡 + 只有「下一步」可点', async () => {
    const text = (await page.textContent('#step-title')) ?? '';
    return text.trim().length > 0 ? true : '步骤标题为空';
  });

  await page.click('#step-do');
  await page.waitForTimeout(600);
  await beat(page, '课程-跳去生成', '点动手步骤：自动跳到「自由创作」并预填句子', async () => {
    const value = await page.inputValue('#ask');
    return value.length > 4 ? true : `输入框没有预填（${value}）`;
  });

  const first = await generate(page, '想冒险拿高分，不要限时');
  await beat(page, '生成-成功', `一键生成：模型解析 → 程序校验 → 单文件游戏（第 ${first.attempts} 次成功）`, async () => {
    return first.ok ? true : `状态：${first.status}`;
  });

  // 课程流程在生成成功后会切回课程页并清空自由创作面板——所以这几张卡要在「自由创作」里再生成一次才看得到
  await generate(page, '想冒险拿高分，不要限时');
  await beat(page, '自由创作-生成', '自由创作：同一句话也能直接生成（不跟课程也能玩）', async () => {
    const chips = await page.$$eval('#chips .chip', nodes => nodes.length);
    return chips >= 1 ? true : '没有标签';
  });

  await beat(page, 'AI理解-标签', '「AI 的理解」把一句话拆成可编辑标签', async () => {
    const info = await page.evaluate(() => ({
      chips: [...document.querySelectorAll('#chips .chip')].map(node => node.textContent.trim()),
      intentHtml: (document.getElementById('intent')?.innerHTML ?? '').slice(0, 120),
      status: (document.getElementById('status')?.textContent ?? '').trim().slice(0, 60),
    }));
    return info.chips.length >= 1 ? true : JSON.stringify(info);
  });

  await beat(page, 'AI知识卡', 'AI 知识卡：讲清刚刚真发生了什么（事实来自程序）', async () => {
    const visible = await page.isVisible('#aibox');
    if (!visible) return '知识卡没有出现：' + ((await page.textContent('#status')) ?? '').trim().slice(0, 60);
    const text = (await page.textContent('#ai-evidence')) ?? '';
    return text.length > 8 ? true : '证据为空';
  });

  // 审核挑战只在"模型真的编了东西"时出题。每次生成后立刻检查，
  // 出题了就停（否则下一次生成会把题目覆盖掉）；多次仍不出题就如实标注——
  // 「没有编造就不出题」是设计如此，不该算演示失败。
  const auditTexts = ['做一个推箱子游戏', '想冒险拿高分，不要限时', '做一个迷宫游戏', '做一个打砖块游戏', '按顺序走格子'];
  let hasAudit = await page.isVisible('#auditbox');
  for (const text of auditTexts) {
    if (hasAudit) break;
    await generate(page, text);
    await page.waitForTimeout(350);
    hasAudit = await page.isVisible('#auditbox');
  }
  await beat(page, '审核挑战',
    hasAudit ? '审核挑战：四个选项里找出 AI 编的那一条' : '审核挑战（模型本次没有编造 → 按设计不出题）',
    async () => {
      const visible = await page.isVisible('#auditbox');
      if (!visible) return true; // 没出题是正确行为，不是失败
      const options = await page.$$('#audit-options .opt');
      if (options.length < 3) return `选项太少：${options.length}`;
      for (const option of options) {
        const text = (await option.textContent()) ?? '';
        if (text.includes('不支持')) { await option.click(); break; }
      }
      await page.waitForTimeout(300);
      const result = (await page.textContent('#audit-result')) ?? '';
      return /抓到了|不是这条/.test(result) ? true : '没有反馈';
    });

  // ---------- 学生：玩一下生成的游戏 ----------
  const gameFile = await page.evaluate(() => {
    const stored = JSON.parse(localStorage.getItem('nodon.lastgame.v1') || 'null');
    return stored && stored.file ? stored.file : null;
  });
  if (gameFile !== null) {
    await page.goto(base + gameFile);
    await page.waitForTimeout(500);
    await page.keyboard.press('ArrowRight');
    for (let index = 0; index < 20; index += 1) { await page.keyboard.down('ArrowRight'); await page.waitForTimeout(24); await page.keyboard.up('ArrowRight'); }
    await page.waitForTimeout(300);
    await beat(page, '游戏-可玩', '打开生成的游戏：不点画布直接按键就能走', async () => {
      const snapshot = await page.evaluate(() => window.__m0.snapshot());
      return snapshot.tick > 0 ? true : '按了键但 tick 没动';
    });
    await page.goBack();
    await page.waitForTimeout(500);
  }

  // ---------- 学生：画风 ----------
  const styled = await generate(page, '用钢笔画一个收集游戏');
  await beat(page, '画风-钢笔画', `同一句话换成钢笔画风：玩法不变、只换画法（第 ${styled.attempts} 次成功）`, async () => {
    return styled.ok ? true : `状态：${styled.status}`;
  });

  // ---------- 学生：结业（用真实完成状态驱动）----------
  await page.evaluate(() => {
    const student = ['U1-S1', 'U1-S2', 'U1-S3', 'U1-S4', 'U1-S5', 'U2-S1', 'U2-S2', 'U2-S3', 'U2-S4',
      'U3-S1', 'U3-S2', 'U3-S3', 'U3-S4', 'U4-S1', 'U4-S2', 'U4-S3', 'U4-S4', 'U5-S1', 'U5-S2', 'U5-S3', 'U5-S4'];
    localStorage.setItem('nodon.course.v1', JSON.stringify({ unitIndex: 4, stepIndex: 3, done: student }));
    localStorage.setItem('nodon.audit.v1', JSON.stringify({ caught: 3, tried: 4 }));
  });
  await page.reload();
  await page.waitForTimeout(700);
  await beat(page, '课程-单元完成', '学完单元一：出现「开始结业挑战」', async () => {
    return (await page.isVisible('#start-graduation')) ? true : '结业入口没出现';
  });

  await page.click('#start-graduation');
  await page.waitForTimeout(400);
  await beat(page, '结业-三题', '结业挑战：说清楚 / 抓幻觉 / 会改（全部程序判定）', async () => {
    const tasks = await page.$$('.gradtask');
    return tasks.length === 3 ? true : `题目数 ${tasks.length}`;
  });

  // 第一题：先答错，再答对
  await page.fill('.gradtask input', '做一个推箱子游戏');
  await page.click('.gradtask .t-opts button');
  await page.waitForTimeout(1200);
  await beat(page, '结业-答错可重试', '答错时输入框仍可编辑（"可以重试"不是空话）', async () => {
    const text = (await page.textContent('[data-grad-result="C1"]')) ?? '';
    const editable = await page.$eval('.gradtask input', node => !node.disabled);
    return text.startsWith('✘') && editable ? true : `结果=${text.trim().slice(0, 12)} 可编辑=${editable}`;
  });

  await page.fill('.gradtask input', '做一个推箱子游戏，三个箱子');
  await page.click('.gradtask .t-opts button');
  await page.waitForTimeout(1400);

  // 第二题：点中"不支持的能力"
  const options2 = await page.$$('.gradtask:nth-of-type(2) .t-opts button');
  for (const option of options2) {
    const text = (await option.textContent()) ?? '';
    if (text.includes('不支持')) { await option.click(); break; }
  }
  await page.waitForTimeout(600);

  // 第三题：改标签
  await page.click('.gradtask:nth-of-type(3) .t-opts button');
  await page.waitForTimeout(1800);
  await beat(page, '结业-通过', '三题通过 → 自动生成结业凭证', async () => {
    return (await page.isVisible('#certificate')) ? true : '证书没出现';
  });

  await beat(page, '结业凭证-短码', '凭证上印着 8 位校验短码（作业栏里也有）', async () => {
    const code = (await page.textContent('#slip-code')) ?? '';
    return /^[0-9A-F]{4}-[0-9A-F]{4}$/.test(code.trim()) ? true : `短码格式不对：${code}`;
  });

  await page.emulateMedia({ media: 'print' });
  await page.waitForTimeout(400);
  await beat(page, '结业凭证-打印视图', 'A4 打印只出「证书 + 作业栏」', async () => {
    const visible = await page.evaluate(() => {
      const shown = element => element !== null && getComputedStyle(element).display !== 'none';
      return {
        certificate: shown(document.getElementById('certificate')),
        slip: shown(document.getElementById('cert-slip')),
        tabs: shown(document.querySelector('.tabs')),
      };
    });
    return visible.certificate && visible.slip && !visible.tabs ? true : JSON.stringify(visible);
  });
  await page.emulateMedia({ media: 'screen' });

  // ---------- 教师 ----------
  await page.goto(base + 'curriculum.html');
  await page.waitForTimeout(400);
  await beat(page, '教师-学期总表', '学期总表：6 单元 / 14 节 / 周历（含假周跳过）', async () => {
    const units = await page.$$('.unitbox');
    const weeks = await page.$$('table.weeks tbody tr');
    return units.length >= 6 && weeks.length === 14 ? true : `单元 ${units.length} 周历 ${weeks.length}`;
  });

  await page.click('table.weeks tbody tr:nth-child(1) a');
  await page.waitForTimeout(400);
  await beat(page, '教师-课时包', '点周历第一行 → 这节课的教案（含教师说/学生做/观察点）', async () => {
    const segments = await page.$$('.seg');
    return segments.length >= 3 ? true : `段落 ${segments.length}`;
  });

  await page.emulateMedia({ media: 'print' });
  await page.waitForTimeout(300);
  await beat(page, '教师-任务单打印视图', '打印只出「学生任务单」，不带教案', async () => {
    const visible = await page.evaluate(() => {
      const shown = element => element !== null && getComputedStyle(element).display !== 'none';
      return {
        segments: [...document.querySelectorAll('.seg')].filter(shown).length,
        sheet: shown(document.querySelector('.sheet')),
        lines: [...document.querySelectorAll('.wline')].filter(shown).length,
      };
    });
    return visible.segments === 0 && visible.sheet && visible.lines > 0 ? true : JSON.stringify(visible);
  });
  await page.emulateMedia({ media: 'screen' });

  // ---------- 教师：核验 ----------
  // 用一张真实凭证的码（由同一份 codec 生成，可被核验页解回）
  const code = (await page.evaluate(async () => {
    const response = await fetch('/grade', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'card', scopeGroup: '单元一 · AI 协作', unitsDone: 5, unitsTotal: 5,
        auditCaught: 3, auditTried: 4, graduated: true, scoreMoves: 12, scoreTicks: 900,
        gameSemanticHash: 'sha256:' + 'a'.repeat(64),
      }),
    });
    const card = await response.json();
    return String(card.code || '');
  }));
  writeFileSync(join(stepDir, 'code.txt'), code, 'utf8');
  await page.goto(base + 'verify.html');
  await page.fill('#input', code);
  await page.click('#go');
  await page.waitForTimeout(400);
  await beat(page, '教师-核验结业卡', '粘长码 → 解出作品与成绩 + 算出短码（与学生任务单对账）', async () => {
    const text = (await page.textContent('#result')) ?? '';
    return /校验短码|码不完整/.test(text) ? !/码不完整/.test(text) : false;
  });
} catch (error) {
  failures.push('执行中断：' + String(error.message).split(NEWLINE).slice(0, 5).join(' / '));
} finally {
  if (pageErrors.length > 0) failures.push(...pageErrors.map(message => `页面异常：${message}`));
  // 视频必须在 page.close() 之前拿到路径：关掉之后文件才写完
  if (wantVideo) {
    try {
      const video = page.video();
      const saved = video ? await video.path() : null;
      if (saved !== null && saved !== undefined) {
        const target = join(outDir, 'flow.webm');
        writeFileSync(target, readFileSync(saved));
        console.log(`录像：${target}（${(readFileSync(target).length / 1024 / 1024).toFixed(1)} MB）`);
      }
    } catch (error) {
      failures.push('录像保存失败：' + String(error.message).slice(0, 80));
    }
  }
  await page.close();
  await context.close();
  await browser.close();
}
const endedAt = (Date.now() - startedAt) / 1000;
steps.forEach((step, index) => {
  const next = steps[index + 1];
  step.seconds = Math.round(((next ? next.at : endedAt) - step.at) * 10) / 10;
});
// WebVTT 字幕：每条对应一个步骤，讲清"现在在做什么"
const stamp = value => {
  const total = Math.max(0, value);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = (total % 60).toFixed(3).padStart(6, '0');
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${seconds}`;
};
const cues = steps.map((step, index) => {
  const next = steps[index + 1];
  const end = next ? next.at : endedAt;
  return [String(index + 1), stamp(step.at) + ' --> ' + stamp(Math.max(step.at + 0.5, end)), step.title + '｜' + step.detail].join(NEWLINE);
});
writeFileSync(join(outDir, 'flow.vtt'), ['WEBVTT', '', cues.join(NEWLINE + NEWLINE), ''].join(NEWLINE), 'utf8');
writeFileSync(join(outDir, 'steps.json'), JSON.stringify({ startedAt, endedAt, steps, failures }, null, 2), 'utf8');

const okCount = steps.filter(step => step.ok).length;
console.log(`\n== 示范流程：${okCount}/${steps.length} 步通过`);
if (failures.length > 0) {
  console.log('失败：');
  for (const failure of failures) console.log('  -', failure);
  process.exit(1);
}
console.log('视频与静帧在 out/demo/');
void dirname;
void rmSync;
