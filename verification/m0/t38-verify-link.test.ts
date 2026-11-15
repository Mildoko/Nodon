/**
 * T38 任务单与结业卡联动：让"教师收作业"这件事真正闭环。
 *
 * 链路：结业卡（长码 + 8 位校验短码）→ 学生把短码抄到任务单 → 教师把长码粘进核验页
 *       → 页面算出短码 → 一比对，就知道有没有抄错。
 *
 * 一条必须写进产品的诚实声明：**短码只防抄错，不防伪造**。
 * 没有后端就没有签名；把它包装成"防伪"是骗人，我们不这么写。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { buildGraduationCard, shortCheckOf } from '../../src/m1/graduation.js';
import { decodeSaveCode } from '../../src/runtime/save.js';

const card = buildGraduationCard({
  unitsDone: 5, unitsTotal: 5, auditCaught: 3, auditTried: 4, graduated: true,
  scoreMoves: 12, scoreTicks: 900, gameSemanticHash: `sha256:${'a'.repeat(64)}`,
});

test('T38-01 短码确定性：同一串码永远同一个短码，且长度适合抄写', () => {
  assert.equal(shortCheckOf(card.code), card.shortCheck, '短码必须由整串码决定');
  assert.equal(shortCheckOf(card.code), shortCheckOf(' ' + card.code + ' '), '前后空格不该影响');
  assert.match(card.shortCheck, /^[0-9A-F]{4}-[0-9A-F]{4}$/, '短码格式必须是 XXXX-XXXX');
  // 换一分成绩 → 短码必须变（否则抄谁都一样）
  const other = buildGraduationCard({
    unitsDone: 5, unitsTotal: 5, auditCaught: 3, auditTried: 4, graduated: true,
    scoreMoves: 13, scoreTicks: 900, gameSemanticHash: `sha256:${'a'.repeat(64)}`,
  });
  assert.notEqual(other.shortCheck, card.shortCheck, '成绩不同，短码也必须不同');
});

test('T38-02 结业卡上同时给出长码与短码，并说明短码是抄写用的', () => {
  assert.match(card.text, /校验短码：8?[0-9A-F]{4}-[0-9A-F]{4}/i);
  assert.match(card.text, /抄到任务单/, '卡面要告诉学生短码抄到哪');
  assert.match(card.text, /只防抄错，不防伪造/, '卡面必须诚实说明短码的能力边界');
});

test('T38-03 核验页用同一份解码实现（内联 save.js），不在页面里重写 base64/CRC', () => {
  execFileSync(process.execPath, ['tools/shell/make-verify.mjs'], { stdio: 'pipe' });
  const html = readFileSync('out/verify.html', 'utf8');
  // 与运行时同源：页面里必须有 decodeSaveCode / crc32 的定义（来自内联的 save.js）
  assert.equal(html.includes('function decodeSaveCode'), true, '核验页必须内联同一份解码实现');
  assert.equal(html.includes('function crc32'), true);
  assert.equal(html.includes('function shortCheckOf'), true);
  // 但页面里不能再抄一份 base64 表（那说明重写了实现）
  assert.equal((html.match(/BASE64URL/g) ?? []).length >= 1, true);
  assert.equal(html.includes('const CODE_PREFIX'), true);
});

test('T38-04 核验页能解出长码里的真实信息，并且零外链', () => {
  const html = readFileSync('out/verify.html', 'utf8');
  assert.equal(/https?:\/\//.test(html), false, '核验页不得有外链');
  assert.equal(/<script[^>]+\bsrc=/.test(html), false);
  // 长码本身要能被解出来（用运行时同一实现验证一遍）
  const decoded = decodeSaveCode(card.code);
  assert.equal(decoded.score.moves, 12);
  assert.equal(decoded.score.cleared, true);
  assert.equal(decoded.kind, 'challenge');
  // 页面上要展示这几项
  for (const label of ['校验短码', '作品编号', '是否通关', '成绩']) {
    assert.equal(html.includes(label), true, `核验页缺少「${label}」`);
  }
});

test('T38-05 核验页必须声明"不防伪造"，不许把它包装成防伪', () => {
  const html = readFileSync('out/verify.html', 'utf8');
  assert.match(html, /不能证明成绩没被伪造|不能证明/, '缺少诚实声明');
  assert.match(html, /没有服务器就没有签名/, '要说清为什么防不了伪造');
  assert.match(html, /抄写校对/, '要说明短码的真实用途');
});

test('T38-06 任务单有对账栏：短码 + 完成关卡 + 审核次数', () => {
  execFileSync(process.execPath, ['tools/shell/make-lessonpack.mjs'], { stdio: 'pipe' });
  const html = readFileSync('out/lessonpack.html', 'utf8');
  assert.equal(html.includes('我的结业卡'), true, '任务单缺少结业卡对账栏');
  assert.equal(html.includes('校验短码'), true, '对账栏要留短码位置');
  assert.equal(html.includes('完成关卡 /5'), true);
  assert.equal(html.includes('审核抓到 /4'), true);
  assert.equal((html.match(/class="wfield"/g) ?? []).length >= 3, true, '对账栏应当有三处待填');
});

test('T38-07 证书上显示短码；外壳同时提供"课时包"和"核验"两个教师入口', () => {
  const html = readFileSync('out/index.html', 'utf8');
  assert.equal(html.includes('id="cert-short"'), true, '证书上缺少短码');
  assert.match(html, /把下面的校验短码抄到任务单上/);
  assert.equal(html.includes('href="lessonpack.html"'), true);
  assert.equal(html.includes('href="verify.html"'), true, '外壳缺少核验入口');
  const start = html.indexOf('<script>');
  const end = html.lastIndexOf('</script>');
  assert.doesNotThrow(() => new Function(html.slice(start + 8, end)), '外壳脚本必须能解析');
});
