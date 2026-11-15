/**
 * 生成教师核验页 out/verify.html。
 *
 * 做什么：教师把学生结业卡上的**长码**粘进来 → 解出「哪一份作品 / 成绩 / 是否通过」
 * 并算出**校验短码**，与学生抄在任务单上的 8 位对一眼，就知道有没有抄错。
 *
 * 关键取舍（必须在页面上说清）：
 *   没有后端，任何人都能编一串码。所以短码只**防抄错**，不防伪造。
 *   我们不在产品里假装有签名能力——那需要服务器，与"离线单文件"互斥。
 *
 * 解码用的是**同一份实现**：内联 dist-m0/src/runtime/save.js（去掉 export 关键词），
 * 不在页面里重写一遍 base64url 与 CRC32。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const source = readFileSync('dist-m0/src/runtime/save.js', 'utf8');
const inlined = source
  .split('\n')
  .filter(line => !/^import\s/.test(line))
  .map(line => line
    .replace(/^export\s+(const|let|function|class|async function)/, '$1')
    .replace(/^export\s+\{[^}]*\};?\s*$/, '')
    .replace(/^export\s+default\s+/, ''))
  .join('\n');
if (/^export\s/m.test(inlined) || /^import\s/m.test(inlined)) {
  console.error('save.js 仍有未处理的 import/export');
  process.exit(1);
}
// 短码规则与 src/m1/graduation.ts 的 shortCheckOf 一致
const shortCheckFn = `
function shortCheckOf(code) {
  const crc = crc32(String(code).trim());
  return (crc.slice(0, 4) + '-' + crc.slice(4, 8)).toUpperCase();
}
`;
// 一致性自检：用 Node 侧同一实现算一遍，页面里的规则必须与它一致
const { buildGraduationCard } = await import('../../dist-m0/src/m1/graduation.js');
const sample = buildGraduationCard({
  unitsDone: 5, unitsTotal: 5, auditCaught: 3, auditTried: 4, graduated: true,
  scoreMoves: 12, scoreTicks: 900, gameSemanticHash: `sha256:${'a'.repeat(64)}`,
});
const { crc32 } = await import('../../dist-m0/src/runtime/save.js');
const expected = `${crc32(sample.code).slice(0, 4)}-${crc32(sample.code).slice(4, 8)}`.toUpperCase();
if (expected !== sample.shortCheck) {
  console.error(`短码规则不一致：页面 ${expected} vs 生成侧 ${sample.shortCheck}`);
  process.exit(1);
}

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>结业卡核验 · Nodon</title>
<style>
  body{ margin:0; font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif; color:#1F2937; background:#F5F3EE; }
  main{ max-width:760px; margin:0 auto; padding:24px 18px 60px; }
  h1{ font-size:20px; margin:0 0 6px; }
  .lead{ font-size:13px; color:#5B4636; margin-bottom:16px; line-height:1.7; }
  textarea{ width:100%; box-sizing:border-box; min-height:96px; font-family:ui-monospace,SFMono-Regular,Menlo,monospace;
            font-size:12px; padding:10px; border:3px solid #3B2A1A; background:#fff; }
  button{ font:inherit; font-size:15px; font-weight:700; padding:10px 18px; border:4px solid #3B2A1A;
          background:#6BBF59; box-shadow:0 4px 0 #3B2A1A; cursor:pointer; margin-top:10px; }
  .result{ margin-top:16px; border:3px solid #3B2A1A; background:#fff; padding:14px 16px; display:none; }
  .result.on{ display:block; }
  .result .row{ display:grid; grid-template-columns:7em 1fr; gap:6px 12px; font-size:14px; }
  .result .k{ color:#8A5A36; }
  .big{ font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:24px; letter-spacing:2px; font-weight:700; color:#1F6E3A; }
  .bad{ background:#FEE2E2; border-color:#DC2626; }
  .note{ font-size:12px; color:#6B7280; margin-top:12px; line-height:1.7; }
  code{ background:#F3F4F6; padding:1px 4px; }
</style></head><body>
<main>
  <h1>结业卡核验</h1>
  <p class="lead">
    把学生结业卡上的那串 <code>NODON1...</code> 长码粘进来，页面会解出它绑定的作品与成绩，
    并算出 8 位校验短码。和学生抄在任务单上的短码对一眼，就知道有没有抄错。
  </p>
  <textarea id="input" placeholder="NODON1.……"></textarea>
  <button id="go" type="button">核验</button>
  <div class="result" id="result"></div>
  <p class="note">
    <b>它能做什么</b>：确认这串码没被抄错、能读出它绑定的作品与成绩。<br>
    <b>它不能做什么</b>：不能证明成绩没被伪造。没有服务器就没有签名，任何人编一串码都能通过格式检查。
    所以我们只把短码当"抄写校对"，不当"防伪"。要交给别人存档，请留下结业卡截图。
  </p>
</main>
<script>
${inlined}
${shortCheckFn}
function show(node, className) { node.className = 'result on' + (className ? ' ' + className : ''); }
function verify() {
  const node = document.getElementById('result');
  const raw = document.getElementById('input').value;
  node.textContent = '';
  if (String(raw).trim() === '') {
    node.innerHTML = '<div class="k">先粘一串码进来。</div>';
    show(node, 'bad');
    return;
  }
  let code;
  try {
    code = decodeSaveCode(raw);
  } catch (error) {
    const reason = error && error.code === 'E_CODE_CHECKSUM' ? '码不完整（可能抄漏了字符）'
      : error && error.code === 'E_CODE_VERSION' ? '这不是这一版的码'
        : error && error.code === 'E_CODE_SHAPE' ? '这看起来不是一串码'
          : '这串码读不出来';
    node.innerHTML = '<div class="k">' + reason + '</div>';
    show(node, 'bad');
    return;
  }
  const seconds = (code.score.ticks / 60).toFixed(1);
  node.innerHTML = [
    '<div class="row">',
    '  <span class="k">校验短码</span><span class="big">' + shortCheckOf(String(raw)) + '</span>',
    '  <span class="k">作品编号</span><span>' + code.game + '</span>',
    '  <span class="k">是否通关</span><span>' + (code.score.cleared ? '通关' : '未通关') + '</span>',
    '  <span class="k">成绩</span><span>' + code.score.moves + ' 步 · ' + seconds + ' 秒</span>',
    '  <span class="k">码的类型</span><span>' + (code.kind === 'challenge' ? '挑战码' : '存档码') + '</span>',
    '</div>',
  ].join('');
  show(node);
}
document.getElementById('go').addEventListener('click', verify);
</script>
</body></html>
`;

mkdirSync('out', { recursive: true });
writeFileSync('out/verify.html', html, 'utf8');
console.log(`已写出 out/verify.html（${Buffer.byteLength(html)} 字节）`);
