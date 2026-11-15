/**
 * 生成教师课时包 out/lessonpack.html：一节课的节奏 + 可打印任务单。
 *
 * 为什么单独一个文件而不是塞进外壳：
 *   教师上课时只要这一个页面——上半是教案（教师看），下半是任务单（学生填、可打印）。
 *   单文件、零外链、零网络字体，机房/教室推过去就能用；打印时只留任务单。
 *
 * 用法：node tools/shell/make-lessonpack.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const lesson = JSON.parse(readFileSync('config/lessonpack.json', 'utf8')).lesson;
const course = JSON.parse(readFileSync('config/course.json', 'utf8'));

// 校验：时间段合计必须等于课时；courseRef 必须真的存在（否则教师按它讲会踩空）
const stepIds = new Set(course.units.flatMap(unit => unit.steps.map(step => step.id)));
const problems = [];
if (lesson.segments.reduce((sum, segment) => sum + segment.minutes, 0) !== lesson.duration) {
  problems.push(`时间段合计 ${lesson.segments.reduce((sum, segment) => sum + segment.minutes, 0)} 分钟 ≠ 课时 ${lesson.duration} 分钟`);
}
for (const segment of lesson.segments) {
  if (!stepIds.has(segment.courseRef)) problems.push(`第「${segment.title}」段引用了不存在的课程步骤 ${segment.courseRef}`);
  for (const field of ['teacherSays', 'studentDoes', 'observe']) {
    if (!segment[field] || String(segment[field]).trim() === '') problems.push(`第「${segment.title}」段缺少 ${field}`);
  }
}
if (lesson.worksheet.length < 3) problems.push('任务单至少 3 题');
if (problems.length > 0) {
  console.error('课时包数据有问题：');
  for (const problem of problems) console.error('  -', problem);
  process.exit(1);
}

const stepTitle = new Map();
for (const unit of course.units) for (const step of unit.steps) stepTitle.set(step.id, `${unit.title} · ${step.title ?? '动手'}`);

const segmentHtml = lesson.segments.map((segment, index) => `
  <section class="seg">
    <div class="seg-head">
      <span class="seg-index">${index + 1}</span>
      <span class="seg-title">${segment.title}</span>
      <span class="seg-time">${segment.minutes} 分钟</span>
    </div>
    <dl>
      <dt>教师说</dt><dd>${String(segment.teacherSays).replace(/\n/g, '<br>')}</dd>
      <dt>学生做</dt><dd>${segment.studentDoes}</dd>
      <dt>观察点</dt><dd>${segment.observe}</dd>
      <dt>对应课程步骤</dt><dd class="seg-ref">${segment.courseRef} · ${stepTitle.get(segment.courseRef) ?? ''}</dd>
    </dl>
  </section>`).join('');

const worksheetHtml = lesson.worksheet.map(item => `
  <div class="wq">
    <div class="wq-title">${item.title}</div>
    <div class="wq-prompt">${item.prompt}</div>
    ${Array.isArray(item.fields) && item.fields.length > 0
      ? `<div class="wfields">${item.fields.map(field => `<span class="wfield"><b>${field}</b> __________</span>`).join('')}</div>`
      : ''}
    ${Array.from({ length: item.lines }, () => '<div class="wline"></div>').join('')}
  </div>`).join('');

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${lesson.title} · 教师课时包</title>
<style>
  :root{ --ink:#1F2937; --line:#3B2A1A; --paper:#FFFDF6; }
  *{ box-sizing:border-box; }
  body{ margin:0; font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif; color:var(--ink); background:#F5F3EE; }
  main{ max-width:900px; margin:0 auto; padding:20px 18px 60px; }
  h1{ font-size:22px; margin:0 0 6px; }
  .meta{ display:flex; flex-wrap:wrap; gap:14px; font-size:13px; color:#5B4636; margin-bottom:6px; }
  .meta b{ color:var(--line); }
  .goal{ font-size:14px; background:#EAF6FF; border-left:4px solid #0EA5E9; padding:10px 12px; margin:12px 0 18px; }
  h2{ font-size:15px; letter-spacing:1px; text-transform:uppercase; color:var(--line); margin:24px 0 10px; }
  .seg{ border:3px solid var(--line); background:var(--paper); box-shadow:0 3px 0 var(--line); padding:12px 14px; margin-bottom:12px; }
  .seg-head{ display:flex; align-items:baseline; gap:10px; border-bottom:2px solid var(--line); padding-bottom:6px; margin-bottom:8px; }
  .seg-index{ background:var(--line); color:#fff; width:22px; height:22px; display:inline-flex; align-items:center; justify-content:center; font-size:13px; }
  .seg-title{ font-weight:700; font-size:15px; }
  .seg-time{ margin-left:auto; font-size:12px; background:#FDE68A; border:2px solid var(--line); padding:1px 7px; }
  dl{ margin:0; display:grid; grid-template-columns:6.5em 1fr; gap:6px 12px; font-size:13.5px; line-height:1.7; }
  dt{ color:#8A5A36; }
  dd{ margin:0; }
  .seg-ref{ font-family:ui-monospace,SFMono-Regular,Menlo,monospace; font-size:12px; color:#6B7280; }
  .sheet{ border:4px solid var(--line); background:#fff; padding:18px 20px; margin-top:8px; }
  .sheet h3{ margin:0 0 4px; font-size:18px; }
  .sheet .sheet-meta{ display:flex; gap:18px; font-size:13px; color:#5B4636; margin-bottom:14px; }
  .wq{ margin-bottom:16px; }
  .wq-title{ font-weight:700; font-size:14px; }
  .wq-prompt{ font-size:13px; color:#374151; margin:2px 0 6px; }
  .wline{ border-bottom:1.5px dashed #9CA3AF; height:24px; }
  .wfields{ display:flex; flex-wrap:wrap; gap:18px; font-size:13px; margin:4px 0 8px; }
  .wfield b{ font-weight:600; color:#374151; }
  .toolbar{ display:flex; gap:10px; align-items:center; margin:16px 0; }
  .toolbar button{ font:inherit; font-size:14px; padding:8px 14px; border:3px solid var(--line); background:#6BBF59; box-shadow:0 3px 0 var(--line); cursor:pointer; }
  .toolbar .hint{ font-size:12px; color:#6B7280; }
  @media print{
    body{ background:#fff; }
    .toolbar, .seg, h2, .goal, .meta, h1 { display:none !important; }
    main{ padding:0; max-width:none; }
    .sheet{ border:0; padding:0; }
    .wline{ border-bottom:1px solid #6B7280; }
  }
</style></head><body>
<main>
  <h1>${lesson.title}</h1>
  <div class="meta">
    <span><b>学科</b> ${lesson.subject}</span>
    <span><b>年级</b> ${lesson.grade}</span>
    <span><b>时长</b> ${lesson.duration} 分钟</span>
    <span><b>课时编号</b> ${lesson.id}</span>
  </div>
  <div class="meta"><span><b>前置要求</b> ${lesson.prerequisite}</span></div>
  <div class="goal"><b>这节课的目标</b>：${lesson.goal}</div>

  <div class="toolbar">
    <button type="button" onclick="window.print()">打印任务单</button>
    <span class="hint">打印时只会输出下半部分的「学生任务单」。学生用同一份 Nodon 主页，不需要账号。</span>
  </div>

  <h2>上课节奏</h2>
  ${segmentHtml}

  <h2>学生任务单（可打印）</h2>
  <div class="sheet">
    <h3>${lesson.title} · 学生任务单</h3>
    <div class="sheet-meta"><span>姓名：__________</span><span>班级：__________</span><span>日期：__________</span></div>
    ${worksheetHtml}
  </div>
</main>
</body></html>
`;

mkdirSync('out', { recursive: true });
writeFileSync('out/lessonpack.html', html, 'utf8');
console.log(`已写出 out/lessonpack.html（${Buffer.byteLength(html)} 字节）`);
console.log(`课时 ${lesson.duration} 分钟 / ${lesson.segments.length} 段 / 任务单 ${lesson.worksheet.length} 题（${lesson.worksheet.reduce((sum, item) => sum + item.lines, 0)} 行）`);
