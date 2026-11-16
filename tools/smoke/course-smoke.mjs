/**
 * 课程 + 结业挑战的真浏览器冒烟（Playwright）。
 *
 * 这条路只能真跑：它跨了 localStorage、三个 HTTP 端点、DOM 状态机。
 * 之前发现的两个真 bug 都是在这里暴露的：
 *   - 外壳内联脚本的字面换行 → 整页 JS 死掉（页面看起来"卡死"）
 *   - 结业挑战答错后输入框被禁用 → 界面写着"可以重试"却点不动
 *
 * 用法：node tools/smoke/course-smoke.mjs [--headed] [--base http://127.0.0.1:7788/]
 */
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const headed = args.includes('--headed');
const baseIndex = args.indexOf('--base');
const base = baseIndex >= 0 && args[baseIndex + 1] !== undefined ? args[baseIndex + 1] : 'http://127.0.0.1:7788/';

/** 单元一（结业所在单元）的全部步骤：结业只要求这一单元学完 */
const UNIT1_STEPS = [
  'U1-S1', 'U1-S2', 'U1-S3', 'U1-S4', 'U1-S5',
  'U2-S1', 'U2-S2', 'U2-S3', 'U2-S4',
  'U3-S1', 'U3-S2', 'U3-S3', 'U3-S4',
  'U4-S1', 'U4-S2', 'U4-S3', 'U4-S4',
  'U5-S1', 'U5-S2', 'U5-S3', 'U5-S4',
];

const problems = [];
const check = (condition, message) => { if (!condition) problems.push(message); };

const browser = await chromium.launch({ headless: !headed });
const page = await browser.newPage({ viewport: { width: 1200, height: 1200 } });
page.on('pageerror', error => problems.push('未捕获异常: ' + error.message.split('\n')[0]));
page.on('console', message => { if (message.type() === 'error') problems.push('console.error: ' + message.text().slice(0, 160)); });

try {
  // 1) 首次进入：只有第一课解锁
  await page.goto(base);
  await page.waitForTimeout(300);
  const initialMap = await page.$$eval('#coursemap .unit', nodes => nodes.map(node => node.className.replace('unit ', '')));
  check(initialMap.length >= 5, `课程地图应有至少 5 课，实际 ${initialMap.length}`);
  check(initialMap[0] === 'current', `第一课应当是 current，实际 ${initialMap[0]}`);
  check(initialMap.slice(1).every(status => status === 'locked'), `后四课应当 locked，实际 ${initialMap.slice(1).join(',')}`);

  // 2) 学完五课后：结业入口出现
  await page.evaluate(steps => {
    localStorage.setItem('nodon.course.v1', JSON.stringify({ unitIndex: 4, stepIndex: 3, done: steps }));
    localStorage.setItem('nodon.audit.v1', JSON.stringify({ caught: 3, tried: 4 }));
    localStorage.setItem('nodon.lastgame.v1', JSON.stringify({ semanticHash: 'sha256:' + 'a'.repeat(64) }));
  }, UNIT1_STEPS);
  await page.reload();
  await page.waitForTimeout(300);
  check(await page.isVisible('#start-graduation'), '学完五课后应出现结业入口');

  // 3) 三题：先答错（必须能重试），再答对
  await page.click('#start-graduation');
  await page.waitForTimeout(200);
  check((await page.$$('.gradtask')).length === 3, '结业挑战应当有 3 题');

  await page.fill('.gradtask input', '做一个推箱子游戏');
  await page.click('.gradtask .t-opts button');
  await page.waitForTimeout(400);
  const firstWrong = (await page.textContent('[data-grad-result="C1"]') ?? '').trim();
  check(firstWrong.startsWith('✘'), `C1 答错应给出 ✘，实际 ${firstWrong}`);
  check(await page.$eval('.gradtask input', node => !node.disabled), '答错后输入框必须还能改（否则"可以重试"是假的）');

  await page.fill('.gradtask input', '做一个推箱子游戏，三个箱子');
  await page.click('.gradtask .t-opts button');
  await page.waitForTimeout(400);
  check(((await page.textContent('[data-grad-result="C1"]') ?? '').trim()).startsWith('✔'), 'C1 答对应为 ✔');

  const options = await page.$$('.gradtask:nth-of-type(2) .t-opts button');
  await options[0]?.click();
  await page.waitForTimeout(200);
  const retryOptions = await page.$$('.gradtask:nth-of-type(2) .t-opts button');
  for (const option of retryOptions) {
    const text = (await option.textContent()) ?? '';
    if (text.includes('不支持')) { await option.click(); break; }
  }
  await page.waitForTimeout(200);
  check(((await page.textContent('[data-grad-result="C2"]') ?? '').trim()).startsWith('✔'), 'C2 点对编造项应为 ✔');

  await page.click('.gradtask:nth-of-type(3) .t-opts button');
  await page.waitForTimeout(600);
  check(((await page.textContent('[data-grad-result="C3"]') ?? '').trim()).startsWith('✔'), 'C3 改对后应为 ✔');

  // 4) 结业卡出现，且带可核对的码
  await page.waitForTimeout(300);
  check(await page.isVisible('#grad-card'), '三题通过后应出现结业卡');
  const cardText = (await page.textContent('#grad-card-text') ?? '').trim();
  check(cardText.includes('Nodon 结业卡'), '结业卡标题缺失');
  check(/成绩码：NODON1\./.test(cardText), '结业卡缺少可核对的成绩码');
  check(/完成 \d+ \/ \d+ 课/.test(cardText), '结业卡缺少课程统计');

  // 5) 证书：可见、有成绩码、印章真的画出来了、祖传尺寸固定
  check(await page.isVisible('#certificate'), '结业证书应当可见');
  const certBox = await page.locator('#certificate').boundingBox();
  check(certBox !== null && Math.round(certBox.width) === 640, `证书宽度应当是 640，实际 ${certBox ? certBox.width : 'none'}`);
  check(/#\^|NODON1\./.test((await page.textContent('#cert-code')) ?? ''), '证书上缺少成绩码');
  const sealDrawn = await page.evaluate(() => {
    const canvas = document.getElementById('cert-seal');
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    return data.some(value => value !== 0);
  });
  check(sealDrawn === true, '印章没有画出来');
  // 名字只存本地；刷新后证书还在（不必重新点开）
  await page.fill('#cert-name', '小明');
  await page.dispatchEvent('#cert-name', 'change');
  await page.reload();
  await page.waitForTimeout(400);
  check(await page.isVisible('#certificate'), '刷新后证书应当自动重新出现');
  check(((await page.inputValue('#cert-name')) ?? '') === '小明', '名字应当持久化在本地');
} catch (error) {
  problems.push('执行失败: ' + error.message.split('\n')[0]);
} finally {
  await browser.close();
}

if (problems.length > 0) {
  console.log('FAIL');
  for (const problem of problems) console.log('  -', problem);
  process.exit(1);
}
console.log(`PASS  课程地图 / 解锁 / 结业三题（含答错重试） / 结业卡（含成绩码）   base=${base}`);
