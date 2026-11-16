/**
 * 第二门课「用 AI 练一练」的课程包：out/curriculum2.html + out/t2-unit-N.html + out/t2-lesson-N-M.html。
 *
 * 与第一门课（AI 素养主线）的区别：
 *   - 第一门课的每一段引用**学生课程步骤**（courseRef），因为它跟课程地图的进度绑定；
 *   - 第二门课不进主线，引用的是**模板卡**（cardRef）——老师按需排，不推进课程进度。
 *
 * 硬规矩（写进断言 T51）：
 *   1. 单元 periods == 课节数；每节课各段分钟合计 == duration == 单元统一时长
 *   2. 每节课的 cardRef 必须存在，而且**那张卡的配方真的实现这节课声称练的能力**
 *      （否则"练什么"又是标签；这一条与 T49 的背书逻辑同源）
 *   3. 每节课至少 3 道任务单题，每题有标题、提示、≥2 书写行
 *   4. 打印只出任务单；零外链
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { SHARED_CSS } from './lesson-css.mjs';

const track = JSON.parse(readFileSync('config/curriculum2.json', 'utf8'));
const templates = JSON.parse(readFileSync('config/templates.json', 'utf8')).templates;
const skills = JSON.parse(readFileSync('config/skills.json', 'utf8'));
const skillById = new Map(skills.skills.map(skill => [skill.id, skill]));
const templateById = new Map(templates.map(template => [template.id, template]));

const problems = [];
const allLessons = [];
for (const entry of track.units) {
  const unit = entry.unit;
  if (unit.periods !== entry.lessons.length) problems.push(`${unit.id}：写 ${unit.periods} 课时，实际 ${entry.lessons.length} 节`);
  for (const lesson of entry.lessons) {
    allLessons.push({ unit, lesson });
    const total = lesson.segments.reduce((sum, segment) => sum + segment.minutes, 0);
    if (total !== lesson.duration) problems.push(`${lesson.id}：各段合计 ${total} 分钟 ≠ 本节 ${lesson.duration} 分钟`);
    if (lesson.duration !== unit.minutesEach) problems.push(`${lesson.id}：本节 ${lesson.duration} 分钟 ≠ 单元统一 ${unit.minutesEach} 分钟`);
    if (!Array.isArray(lesson.worksheet) || lesson.worksheet.length < 3) problems.push(`${lesson.id}：任务单至少 3 题`);
    for (const item of lesson.worksheet ?? []) {
      if (typeof item.title !== 'string' || item.title.trim() === '') problems.push(`${lesson.id}：任务单有一题没有标题`);
      if (typeof item.prompt !== 'string' || item.prompt.trim() === '') problems.push(`${lesson.id}：任务单「${item.title}」没有提示`);
      if (!(item.lines >= 2)) problems.push(`${lesson.id}：任务单「${item.title}」书写行太少`);
    }
    for (const segment of lesson.segments) {
      for (const field of ['teacherSays', 'studentDoes', 'observe']) {
        if (typeof segment[field] !== 'string' || segment[field].trim() === '') problems.push(`${lesson.id}「${segment.title}」缺少 ${field}`);
      }
    }
    // 卡片与能力：卡片存在 + 卡片配方真的实现这节课声称的能力
    const cards = [lesson.cardRef, ...(lesson.extraCards ?? [])];
    const backed = new Set();
    for (const cardId of cards) {
      const card = templateById.get(cardId);
      if (card === undefined) { problems.push(`${lesson.id}：卡片不存在 ${cardId}`); continue; }
      backed.add(card.trains);
    }
    for (const claim of lesson.trains ?? []) {
      if (!skillById.has(claim)) problems.push(`${lesson.id}：能力不存在 ${claim}`);
      if (!backed.has(claim)) problems.push(`${lesson.id}：声称练「${skillById.get(claim)?.name ?? claim}」，但 cardRef 里没有能练它的卡`);
    }
  }
}

if (problems.length > 0) {
  console.error('第二门课的配置有问题：');
  for (const problem of problems) console.error('  -', problem);
  process.exit(1);
}

const unitFile = index => `t2-unit-${index + 1}.html`;
const lessonFile = (unitIndex, lessonIndex) => `t2-lesson-${unitIndex + 1}-${lessonIndex + 1}.html`;
const trainChips = lesson => (lesson.trains ?? []).map(id => {
  const skill = skillById.get(id);
  return `<span class="chip">${skill === undefined ? id : skill.line}</span>`;
}).join('');

const segmentHtml = lesson => lesson.segments.map((segment, index) => `
  <div class="seg">
    <div class="seg-head"><span class="seg-index">${index + 1}</span><b>${segment.title}</b><span class="hint">${segment.minutes} 分钟</span></div>
    <p><b>教师说</b>：${segment.teacherSays}</p>
    <p><b>学生做</b>：${segment.studentDoes}</p>
    <p class="hint"><b>观察点</b>：${segment.observe}</p>
  </div>`).join('');

const worksheetHtml = lesson => lesson.worksheet.map((item, index) => `
  <div class="wline">
    <p class="wq"><b>${index + 1}. ${item.title}</b>　${item.prompt}</p>
    ${Array.from({ length: item.lines }).map(() => '<div class="rule"></div>').join('')}
  </div>`).join('');

const cardLine = lesson => {
  const card = templateById.get(lesson.cardRef);
  const extra = (lesson.extraCards ?? []).map(id => templateById.get(id));
  const all = [card, ...extra].filter(Boolean);
  return all.map(item => `<li><b>${item.name}</b>：${item.blurb}<br><span class="hint">卡片原话：${item.phrase}</span></li>`).join('');
};

track.units.forEach((entry, unitIndex) => {
  const unit = entry.unit;
  entry.lessons.forEach((lesson, lessonIndex) => {
    const others = entry.lessons.map((item, index) =>
      `<a class="btn" href="${lessonFile(unitIndex, index)}">第 ${index + 1} 节</a>`).join('');
    const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${lesson.title} · 课时包（第二门课）</title>
<style>${SHARED_CSS}</style></head><body>
<main>
  <h1>${lesson.title}</h1>
  <div class="meta">
    <span><b>课程</b> ${track.track.title}</span>
    <span><b>单元</b> ${unit.title}</span>
    <span><b>时长</b> ${lesson.duration} 分钟</span>
  </div>
  <div class="goal"><b>这节课的目标</b>：${lesson.goal}</div>
  <div class="meta"><span><b>练什么</b> ${trainChips(lesson) || '—'}</span></div>

  <div class="toolbar">
    <button type="button" onclick="window.print()">打印任务单</button>
    <a class="btn" href="curriculum2.html">← 第二门课总表</a>
    <a class="btn" href="${unitFile(unitIndex)}">← 本单元</a>
    ${others}
    <span class="hint">打印只输出下半部分的「学生任务单」。</span>
  </div>

  <h2>用的哪张卡</h2>
  <ul class="coverage">${cardLine(lesson)}</ul>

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
    writeFileSync(`out/${lessonFile(unitIndex, lessonIndex)}`, html, 'utf8');
  });

  const rows = entry.lessons.map((lesson, lessonIndex) => `
  <tr>
    <td class="num">${lessonIndex + 1}</td>
    <td><b><a href="${lessonFile(unitIndex, lessonIndex)}">${lesson.title}</a></b><div class="hint">${lesson.goal}</div></td>
    <td>${lesson.duration} 分钟</td>
    <td class="trains">${trainChips(lesson)}</td>
    <td>${templateById.get(lesson.cardRef)?.name ?? lesson.cardRef}</td>
  </tr>`).join('');
  const unitHtml = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${unit.title} · 单元排课（第二门课）</title>
<style>${SHARED_CSS}</style></head><body>
<main>
  <h1>${unit.title}</h1>
  <div class="unitbox">
    <div class="meta">
      <span><b>编号</b> ${unit.id}</span>
      <span><b>课时</b> ${entry.lessons.length} 节 × ${unit.minutesEach} 分钟 = ${entry.lessons.length * unit.minutesEach} 分钟</span>
      <span><b>年级</b> ${unit.grade}</span>
    </div>
    <p class="goal">${unit.summary}</p>
  </div>
  <h2>本单元练什么</h2>
  <ul class="coverage skills">${[...new Set(entry.lessons.flatMap(lesson => lesson.trains ?? []))].map(id => {
    const skill = skillById.get(id);
    return `<li><b>${skill?.name ?? id}</b> ${skill === undefined ? '' : '· ' + skill.line}</li>`;
  }).join('')}</ul>
  <h2>本单元排课</h2>
  <table class="schedule">
    <thead><tr><th>节次</th><th>这节课</th><th>时长</th><th>练什么</th><th>用的卡</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="toolbar"><a class="btn" href="curriculum2.html">← 第二门课总表</a></div>
</main>
</body></html>
`;
  writeFileSync(`out/${unitFile(unitIndex)}`, unitHtml, 'utf8');
});

const totalMinutes = track.units.reduce((sum, entry) => sum + entry.lessons.reduce((inner, lesson) => inner + lesson.duration, 0), 0);
const unitCards = track.units.map((entry, unitIndex) => {
  const minutes = entry.lessons.reduce((sum, lesson) => sum + lesson.duration, 0);
  return `
  <div class="unitbox">
    <h2><a href="${unitFile(unitIndex)}">${entry.unit.title}</a></h2>
    <div class="meta">
      <span><b>编号</b> ${entry.unit.id}</span>
      <span><b>课时</b> ${entry.lessons.length} 节 × ${entry.unit.minutesEach} 分钟 = ${minutes} 分钟</span>
      <span><b>年级</b> ${entry.unit.grade}</span>
    </div>
    <p class="goal">${entry.unit.summary}</p>
    <ul class="coverage">${[...new Set(entry.lessons.flatMap(lesson => lesson.trains ?? []))].map(id => {
      const skill = skillById.get(id);
      return `<li>${skill?.line ?? id}</li>`;
    }).join('')}</ul>
    <ol class="lessonlist">${entry.lessons.map((lesson, lessonIndex) =>
      `<li><a href="${lessonFile(unitIndex, lessonIndex)}">${lesson.title}</a></li>`).join('')}</ol>
  </div>`;
}).join('');

const curriculumHtml = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${track.track.title} · 课程总表</title>
<style>${SHARED_CSS}
  .lessonlist{ margin:6px 0 0; padding-left:22px; font-size:13.5px; line-height:1.9; }
</style></head><body>
<main>
  <h1>${track.track.title}</h1>
  <div class="meta">
    <span><b>单元</b> ${track.units.length} 个</span>
    <span><b>课节</b> ${allLessons.length} 节</span>
    <span><b>总时长</b> ${totalMinutes} 分钟（${(totalMinutes / 40).toFixed(0)} 课时）</span>
    <span><b>关系</b> 独立于 AI 素养主线，按需排</span>
  </div>
  <p class="goal">${track.track.summary}</p>
  <p class="hint">${track.track.note}</p>
  ${unitCards}
  <div class="toolbar">
    <a class="btn" href="curriculum.html">← AI 素养主线（第一门课）</a>
    <a class="btn" href="year-plan.html">学年排期（两门课合排）</a>
    <a class="btn" href="./">学生主页</a>
  </div>
</main>
</body></html>
`;
writeFileSync('out/curriculum2.html', curriculumHtml, 'utf8');
console.log(`已写出 out/curriculum2.html（${track.units.length} 单元 · ${allLessons.length} 节 · ${totalMinutes} 分钟）+ 单元页 ${track.units.length} 个 + 课时包 ${allLessons.length} 个`);
