/**
 * 生成教师课时包与排课表：
 *   out/curriculum.html   单元排课表（教研组看：3 节课怎么排、覆盖哪些 AI 概念、怎么收作业）
 *   out/lessonpack.html   第 1 节课（保持老文件名，之前的链接不会断）
 *   out/lessonpack-2.html 第 2 节课
 *   out/lessonpack-3.html 第 3 节课
 *
 * 为什么分成"排课表 + 每节课一个文件"：
 *   教研组要的是整单元视野；上课的老师只要自己那一节（打印任务单时不该带别人的教案）。
 *
 * 数据自检（不过就退出码 1）：
 *   - 每节课的时间段合计必须等于该节时长，且等于单元里的 minutesEach
 *   - 每段引用的课程步骤 id 必须真实存在
 *   - 单元 periods 必须等于课节数
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const curriculum = JSON.parse(readFileSync('config/curriculum.json', 'utf8'));
const course = JSON.parse(readFileSync('config/course.json', 'utf8'));
const aiLessons = JSON.parse(readFileSync('config/ai-lessons.json', 'utf8')).lessons;
const { buildSchedule, lessonsFromCurriculum } = await import('../../dist-m0/src/m1/schedule.js');
const { buildCoverage, coverageLine, unitCoverage } = await import('../../dist-m0/src/m1/coverage.js');
const skillBook = JSON.parse(readFileSync('config/skills.json', 'utf8'));
const skillById = new Map(skillBook.skills.map(skill => [skill.id, skill]));
/** 玩法能力矩阵与 AI 素养矩阵分开建：它们是两条轴，混在一张表里会看不清 */
const skillMatrix = buildCoverage(curriculum.units, skillBook.skills.map(skill => skill.id), 'trains');
const aiMatrix = buildCoverage(curriculum.units, aiLessons.map(lesson => lesson.id), 'aiPoints');
if (skillMatrix.unknownIds.length > 0 || aiMatrix.unknownIds.length > 0) {
  console.error('课程里标了不存在的能力：', [...skillMatrix.unknownIds, ...aiMatrix.unknownIds].join('、'));
  process.exit(1);
}
const scheduleConfig = JSON.parse(readFileSync('config/schedule.json', 'utf8'));
const schedule = buildSchedule(scheduleConfig, lessonsFromCurriculum(curriculum));
if (schedule.problems.length > 0) {
  console.error('学期周历有问题：');
  for (const problem of schedule.problems) console.error('  -', problem);
  process.exit(1);
}

const stepTitle = new Map();
for (const unit of course.units) for (const step of unit.steps) stepTitle.set(step.id, `${unit.title} · ${step.title ?? '动手'}`);
const stepIds = new Set(stepTitle.keys());
const aiIds = new Set(aiLessons.map(item => item.id));

const problems = [];
const allLessons = [];
for (const entry of curriculum.units) {
  const unit = entry.unit;
  if (unit.periods !== entry.lessons.length) problems.push(`${unit.id}：写 ${unit.periods} 课时，实际 ${entry.lessons.length} 节`);
  for (const id of unit.coverage ?? []) {
    if (!aiIds.has(id)) problems.push(`${unit.id}：覆盖了不存在的 AI 概念 ${id}`);
  }
  for (const lesson of entry.lessons) {
    allLessons.push({ unit, lesson });
    const total = lesson.segments.reduce((sum, segment) => sum + segment.minutes, 0);
    if (total !== lesson.duration) problems.push(`${lesson.id}：各段合计 ${total} 分钟 ≠ 本节 ${lesson.duration} 分钟`);
    if (lesson.duration !== unit.minutesEach) problems.push(`${lesson.id}：本节 ${lesson.duration} 分钟 ≠ 单元统一 ${unit.minutesEach} 分钟`);
    if (lesson.worksheet.length < 3) problems.push(`${lesson.id}：任务单至少 3 题`);
    for (const segment of lesson.segments) {
      if (!stepIds.has(segment.courseRef)) problems.push(`${lesson.id}：引用了不存在的课程步骤 ${segment.courseRef}`);
      for (const field of ['teacherSays', 'studentDoes', 'observe']) {
        if (!segment[field] || String(segment[field]).trim() === '') problems.push(`${lesson.id}/${segment.title}：缺少 ${field}`);
      }
    }
  }
}
if (problems.length > 0) {
  console.error('课时包数据有问题：');
  for (const problem of problems) console.error('  -', problem);
  process.exit(1);
}

/** 文件名：第一节沿用 lessonpack.html（旧链接不断），其余用 lesson-u<U>-l<L>.html */
function lessonFile(unitIndex, lessonIndex) {
  if (unitIndex === 0 && lessonIndex === 0) return 'lessonpack.html';
  return `lesson-u${unitIndex + 1}-l${lessonIndex + 1}.html`;
}
function unitFile(unitIndex) { return `unit-${unitIndex + 1}.html`; }

const SHARED_CSS = `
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
  .toolbar{ display:flex; gap:10px; align-items:center; margin:16px 0; flex-wrap:wrap; }
  .toolbar button, .toolbar a.btn{ font:inherit; font-size:14px; padding:8px 14px; border:3px solid var(--line);
    background:#6BBF59; box-shadow:0 3px 0 var(--line); cursor:pointer; text-decoration:none; color:inherit; }
  .toolbar a.btn{ background:#fff; }
  .toolbar .hint{ font-size:12px; color:#6B7280; }
  table.schedule{ width:100%; border-collapse:collapse; background:#fff; font-size:13.5px; }
  table.schedule th, table.schedule td{ border:2px solid var(--line); padding:8px 10px; text-align:left; vertical-align:top; }
  table.schedule th{ background:#FDE68A; font-size:13px; }
  table.schedule td.num{ width:2.2em; text-align:center; font-weight:700; }
  .unitbox{ border:4px solid var(--line); background:var(--paper); box-shadow:0 4px 0 var(--line); padding:14px 16px; margin-bottom:16px; }
  .unitbox h2{ margin:0 0 8px; font-size:17px; text-transform:none; letter-spacing:0; }
  .coverage{ display:flex; flex-wrap:wrap; gap:6px; margin:6px 0 0; padding:0; list-style:none; }
  .coverage li{ font-size:12px; background:#DCFCE7; border:2px solid #16A34A; padding:2px 8px; }
  @media print{
    body{ background:#fff; }
    .toolbar, .seg, h2, .goal, .meta, h1, .unitbox, table.schedule { display:none !important; }
    main{ padding:0; max-width:none; }
    .sheet{ border:0; padding:0; }
    .wline{ border-bottom:1px solid #6B7280; }
  }
`;

const segmentHtml = (lesson) => lesson.segments.map((segment, index) => `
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

const worksheetHtml = (lesson) => lesson.worksheet.map(item => `
  <div class="wq">
    <div class="wq-title">${item.title}</div>
    <div class="wq-prompt">${item.prompt}</div>
    ${Array.isArray(item.fields) && item.fields.length > 0
      ? `<div class="wfields">${item.fields.map(field => `<span class="wfield"><b>${field}</b> __________</span>`).join('')}</div>`
      : ''}
    ${Array.from({ length: item.lines }, () => '<div class="wline"></div>').join('')}
  </div>`).join('');

mkdirSync('out', { recursive: true });

curriculum.units.forEach((entry, unitIndex) => {
  const unit = entry.unit;
  entry.lessons.forEach((lesson, lessonIndex) => {
    const fileName = lessonFile(unitIndex, lessonIndex);
    const unitLinks = entry.lessons
      .map((item, position) => position === lessonIndex ? ''
        : `<a class="btn" href="${lessonFile(unitIndex, position)}">第 ${position + 1} 节</a>`)
      .join('');
    const otherUnits = curriculum.units
      .map((other, position) => position === unitIndex ? ''
        : `<a class="btn" href="${unitFile(position)}">${other.unit.title.split('·')[0].trim()}</a>`)
      .join('');
    const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${lesson.title} · 教师课时包</title>
<style>${SHARED_CSS}</style></head><body>
<main>
  <h1>${lesson.title}</h1>
  <div class="meta">
    <span><b>单元</b> ${unit.title}</span>
    <span><b>第几节</b> ${lessonIndex + 1} / ${entry.lessons.length}</span>
    <span><b>学科</b> ${unit.subject}</span>
    <span><b>年级</b> ${unit.grade}</span>
    <span><b>时长</b> ${lesson.duration} 分钟</span>
  </div>
  <div class="goal"><b>这节课的目标</b>：${lesson.goal}</div>
  <div class="meta">
    <span><b>练什么</b> ${(lesson.trains ?? []).map(id => skillById.get(id)?.line ?? id).join('　') || '（不练玩法能力：这节课练的是 AI 素养）'}</span>
    <span><b>AI 素养点</b> ${(lesson.aiPoints ?? []).map(id => id).join(' ') || '—'}</span>
  </div>

  <div class="toolbar">
    <button type="button" onclick="window.print()">打印任务单</button>
    <a class="btn" href="curriculum.html">← 学期总表</a>
    <a class="btn" href="${unitFile(unitIndex)}">← 本单元</a>
    ${unitLinks}
    ${otherUnits}
    <span class="hint">打印只输出下半部分的「学生任务单」。学生用同一份 Nodon 主页，不需要账号。</span>
  </div>

  <h2>上课节奏</h2>
  ${segmentHtml(lesson)}

  <h2>学生任务单（可打印）</h2>
  <div class="sheet">
    <h3>${lesson.title} · 学生任务单</h3>
    <div class="sheet-meta"><span>姓名：__________</span><span>班级：__________</span><span>日期：__________</span></div>
    ${worksheetHtml(lesson)}
  </div>
</main>
</body></html>
`;
    writeFileSync(`out/${fileName}`, html, 'utf8');
    console.log(`已写出 out/${fileName}（${unit.id} 第 ${lessonIndex + 1} 节 · ${lesson.duration} 分钟 · 任务单 ${lesson.worksheet.length} 题）`);
  });

  const rows = entry.lessons.map((lesson, lessonIndex) => `
  <tr>
    <td class="num">${lessonIndex + 1}</td>
    <td><b><a href="${lessonFile(unitIndex, lessonIndex)}">${lesson.title}</a></b>
        <div class="hint">${lesson.goal}</div></td>
    <td>${lesson.duration} 分钟</td>
    <td class="trains">${(lesson.trains ?? []).map(id => skillById.get(id)?.line ?? id).join('<br>') || '—'}</td>
    <td>${lesson.segments.map(segment => segment.courseRef).filter((id, position, all) => all.indexOf(id) === position).join('、')}</td>
    <td>${lesson.worksheet.length} 题 · ${lesson.worksheet.reduce((sum, item) => sum + item.lines, 0)} 行</td>
  </tr>`).join('');
  const unitHtml = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${unit.title} · 单元排课</title>
<style>${SHARED_CSS}</style></head><body>
<main>
  <h1>${unit.title}</h1>
  <div class="unitbox">
    <h2>单元概览</h2>
    <div class="meta">
      <span><b>编号</b> ${unit.id}</span>
      <span><b>学科</b> ${unit.subject}</span>
      <span><b>年级</b> ${unit.grade}</span>
      <span><b>课时</b> ${unit.periods} 节 × ${unit.minutesEach} 分钟 = ${unit.periods * unit.minutesEach} 分钟</span>
    </div>
    <p class="goal">${unit.summary}</p>
    <div><b>这单元覆盖的 AI 概念</b>
      <ul class="coverage">${(unit.coverage ?? []).map(id => {
        const found = aiLessons.find(item => item.id === id);
        return `<li>${id} ${found ? found.title : ''}</li>`;
      }).join('')}</ul>
    </div>
    <p class="hint"><b>怎么收作业</b>：${unit.assessment}</p>
  </div>
  <h2>本单元练什么</h2>
  <ul class="coverage skills">${unitCoverage(skillMatrix, unit.id).map(id => {
    const skill = skillById.get(id);
    return `<li><b>${skill === undefined ? id : skill.name}</b> ${skill === undefined ? '' : '· ' + skill.line}</li>`;
  }).join('') || '<li>这个单元不练玩法能力（练的是 AI 素养：会说清、会检查、会改）</li>'}</ul>
  <p class="hint">${coverageLine(skillMatrix, '整学期玩法能力')}</p>

  <h2>本单元排课</h2>
  <table class="schedule">
    <thead><tr><th>节次</th><th>这节课</th><th>时长</th><th>练什么</th><th>用到的课程步骤</th><th>任务单</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="toolbar"><a class="btn" href="curriculum.html">← 学期总表</a></div>
</main>
</body></html>
`;
  writeFileSync(`out/${unitFile(unitIndex)}`, unitHtml, 'utf8');
  console.log(`已写出 out/${unitFile(unitIndex)}（${unit.id} · ${unit.periods} 课时）`);
});

const lessonFileById = new Map();
curriculum.units.forEach((entry, unitIndex) => entry.lessons.forEach((lesson, lessonIndex) => {
  lessonFileById.set(lesson.id, lessonFile(unitIndex, lessonIndex));
}));
const unitTitleById = new Map(curriculum.units.map(entry => [entry.unit.id, entry.unit.title]));
function lessonLinkFor(lessonId) { return lessonFileById.get(lessonId) ?? 'curriculum.html'; }
function unitTitleOf(unitId) { return unitTitleById.get(unitId) ?? unitId; }

const unitCards = curriculum.units.map((entry, unitIndex) => {
  const unit = entry.unit;
  const minutes = entry.lessons.reduce((sum, lesson) => sum + lesson.duration, 0);
  return `
  <div class="unitbox">
    <h2><a href="${unitFile(unitIndex)}">${unit.title}</a></h2>
    <div class="meta">
      <span><b>编号</b> ${unit.id}</span>
      <span><b>课时</b> ${entry.lessons.length} 节 × ${unit.minutesEach} 分钟 = ${minutes} 分钟</span>
      <span><b>年级</b> ${unit.grade}</span>
    </div>
    <p class="goal">${unit.summary}</p>
    <ul class="coverage">${(unit.coverage ?? []).map(id => {
      const found = aiLessons.find(item => item.id === id);
      return `<li>${id} ${found ? found.title : ''}</li>`;
    }).join('')}</ul>
    <ol class="lessonlist">${entry.lessons.map((lesson, lessonIndex) =>
      `<li><a href="${lessonFile(unitIndex, lessonIndex)}">${lesson.title}</a></li>`).join('')}</ol>
  </div>`;
}).join('');

/** 覆盖矩阵：行=课，列=能力；● = 这节课练到 */
function matrixTable(matrix, kind) {
  const label = id => {
    if (kind === 'trains') return skillById.get(id)?.name ?? id;
    return id;
  };
  const head = matrix.columns.map(id => `<th title="${label(id)}">${label(id)}</th>`).join('');
  const body = curriculum.units.map(entry => entry.lessons.map((lesson, lessonIndex) => {
    const row = matrix.rows.find(item => item.lessonId === lesson.id);
    const cells = matrix.columns.map(id => (row?.hits.includes(id) === true ? '<td class="on">●</td>' : '<td></td>')).join('');
    return `<tr>
      <td class="rownum"><a href="${lessonFile(curriculum.units.indexOf(entry), lessonIndex)}">${lesson.title.replace(/^.*?·\s*/, '')}</a></td>
      ${cells}
    </tr>`;
  }).join('')).join('');
  const totals = matrix.columns.map(id => `<td class="num${(matrix.columnCounts[id] ?? 0) === 0 ? ' gap' : ''}">${matrix.columnCounts[id] ?? 0}</td>`).join('');
  return `<table class="matrix">
    <thead><tr><th>这节课</th>${head}</tr></thead>
    <tbody>${body}<tr class="total"><td>覆盖课次</td>${totals}</tr></tbody>
  </table>`;
}

const totalMinutes = curriculum.units.reduce((sum, entry) => sum + entry.lessons.reduce((inner, lesson) => inner + lesson.duration, 0), 0);
const curriculumHtml = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AI 素养 · 学期总表</title>
<style>${SHARED_CSS}
  .lessonlist{ margin:6px 0 0; padding-left:22px; font-size:13.5px; line-height:1.9; }
  table.matrix{ border-collapse:collapse; font-size:11px; margin:6px 0 8px; }
  table.matrix th, table.matrix td{ border:1px solid #C9B79B; padding:2px 4px; text-align:center; }
  table.matrix th{ background:#F3EAD8; font-weight:600; }
  table.matrix td.rownum{ text-align:left; white-space:nowrap; font-size:12px; }
  table.matrix td.on{ color:#166534; font-weight:700; }
  table.matrix tr.total td{ background:#FFF7E8; font-weight:700; }
  table.matrix td.gap{ background:#FEE2E2; color:#991B1B; }
</style></head><body>
<main>
  <h1>AI 素养 · 学期总表</h1>
  <div class="meta">
    <span><b>单元</b> ${curriculum.units.length} 个</span>
    <span><b>课节</b> ${allLessons.length} 节</span>
    <span><b>总时长</b> ${totalMinutes} 分钟（约 ${(totalMinutes / 40).toFixed(0)} 课时）</span>
  </div>
  ${unitCards}
  <h2>能力覆盖表 · 玩法能力（14 节 × ${skillMatrix.columns.length} 条）</h2>
  ${matrixTable(skillMatrix, 'trains')}
  <p class="hint">${coverageLine(skillMatrix, '玩法能力')}。空格不是错误，是设计信息：读到「未覆盖」的条目，就知道下一版该补哪一课。</p>

  <h2>能力覆盖表 · AI 素养点（14 节 × ${aiMatrix.columns.length} 条）</h2>
  ${matrixTable(aiMatrix, 'aiPoints')}
  <p class="hint">${coverageLine(aiMatrix, 'AI 素养点')}</p>

  <h2>学期周历（每周一节，放假周与考试周跳过）</h2>
  <table class="schedule weeks">
    <thead><tr><th>周次</th><th>日期</th><th>节次</th><th>这节课</th><th>所属单元</th></tr></thead>
    <tbody>${schedule.entries.map(entry => `
      <tr>
        <td class="num">第 ${entry.week} 周</td>
        <td>${entry.date}（${['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'][entry.weekday]}）</td>
        <td class="num">${entry.index}</td>
        <td><a href="${lessonLinkFor(entry.lessonId)}">${entry.title}</a></td>
        <td>${unitTitleOf(entry.unitId)}</td>
      </tr>`).join('')}
    </tbody>
  </table>
  <p class="hint">
    ${schedule.term}：${schedule.startDate} 开始，${schedule.endDate} 结束，共 ${schedule.weeks} 周 / ${schedule.entries.length} 节课。
    跳过：${schedule.skipped.map(item => '第 ' + item.week + ' 周（' + item.reason + '）').join('、') || '无'}。
    起始日期、周几、放假周都写在 <code>config/schedule.json</code>，改一处整表重排。
  </p>

  <div class="toolbar">
    <a class="btn" href="./">打开学生主页（同一份，不需要账号）</a>
    <a class="btn" href="verify.html">核验结业卡</a>
  </div>
  <p class="hint">单元一结束时学生做结业挑战并拿到结业卡；教师用核验页对一眼任务单上的 8 位短码，就知道有没有抄错。</p>
</main>
</body></html>
`;
writeFileSync('out/curriculum.html', curriculumHtml, 'utf8');
console.log(`已写出 out/curriculum.html（${curriculum.units.length} 单元 · ${allLessons.length} 节 · ${totalMinutes} 分钟）`);
