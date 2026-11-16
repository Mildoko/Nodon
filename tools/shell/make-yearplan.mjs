/**
 * 学年排期页 out/year-plan.html：两门课合排，一屏看完一学年。
 *
 * 为什么值得单独一页：两门课各自有周历，但没人回答"这学期第 3 周两个班上什么"。
 * 合排之后，冲突（同一周排两次）、空档（排不满的周）都会自己冒出来。
 *
 * 三条硬规矩（T52 断言）：
 *   1. 每节课只出现一次（不重复排、不丢课）
 *   2. 每个学期的 1..termWeeks 周必须被"排课 / 放假 / 弹性"三类刚好铺满
 *   3. 每一行都能点进对应的课时包（链接必须真实存在）
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { SHARED_CSS } from './lesson-css.mjs';

const { buildYearPlan, termEndDate, weekBreakdown, yearLine } = await import('../../dist-m0/src/m1/yearplan.js');
const { lessonsFromCurriculum } = await import('../../dist-m0/src/m1/schedule.js');

const config = JSON.parse(readFileSync('config/year-plan.json', 'utf8'));
const courses = {
  curriculum: JSON.parse(readFileSync('config/curriculum.json', 'utf8')),
  curriculum2: JSON.parse(readFileSync('config/curriculum2.json', 'utf8')),
};
const plan = buildYearPlan(config, {
  curriculum: lessonsFromCurriculum(courses.curriculum),
  curriculum2: lessonsFromCurriculum(courses.curriculum2),
});
if (plan.problems.length > 0) {
  console.error('学年排期有问题：');
  for (const problem of plan.problems) console.error('  -', problem);
  process.exit(1);
}

/** 课时包文件名：两门课的前缀不同（第一门课 lesson-u1-l1，第二门课 t2-lesson-1-1） */
const lessonFileById = new Map();
for (const entry of courses.curriculum.units) {
  entry.lessons.forEach((lesson, lessonIndex) => {
    const unitIndex = courses.curriculum.units.indexOf(entry);
    // 第一门课的第一节课文件名是 lessonpack.html（历史原因），别想当然按编号拼
    lessonFileById.set(lesson.id, unitIndex === 0 && lessonIndex === 0
      ? 'lessonpack.html'
      : `lesson-u${unitIndex + 1}-l${lessonIndex + 1}.html`);
  });
}
courses.curriculum2.units.forEach((entry, unitIndex) => {
  entry.lessons.forEach((lesson, lessonIndex) => lessonFileById.set(lesson.id, `t2-lesson-${unitIndex + 1}-${lessonIndex + 1}.html`));
});

const weekdays = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const missing = [];
const termBlocks = plan.terms.map(term => {
  const breakdown = weekBreakdown(term);
  if (!breakdown.complete) missing.push(`${term.spec.id} 的周次没有铺满`);
  const ofCourse = term.spec.courseId === 'curriculum2' ? courses.curriculum2 : courses.curriculum;
  const unitTitle = new Map(ofCourse.units.map(entry => [entry.unit.id, entry.unit.title]));
  const rows = [];
  for (let week = 1; week <= term.spec.termWeeks; week += 1) {
    const entry = term.schedule.entries.find(item => item.week === week);
    // 放假/考试周按配置判定（课程提前上完时，学期后段的假期也要照实标）
    const holiday = term.holidayWeeks.find(item => item.week === week);
    const date = entry?.date ?? dateOfWeek(term.spec, week);
    if (entry !== undefined) {
      const file = lessonFileById.get(entry.lessonId);
      rows.push(`<tr>
        <td class="num">第 ${week} 周</td>
        <td>${date}（${weekdays[entry.weekday]}）</td>
        <td class="num">${entry.index}</td>
        <td>${file === undefined ? entry.title : `<a href="${file}">${entry.title}</a>`}</td>
        <td>${unitTitle.get(entry.unitId) ?? entry.unitId}</td>
      </tr>`);
    } else if (holiday !== undefined) {
      rows.push(`<tr class="holiday"><td class="num">第 ${week} 周</td><td>${date}（${weekdays[term.spec.weekday]}）</td><td colspan="3">不上课 · ${holiday.reason}</td></tr>`);
    } else {
      rows.push(`<tr class="flex"><td class="num">第 ${week} 周</td><td>${date}（${weekdays[term.spec.weekday]}）</td><td colspan="3">弹性周（未排课：复习 / 项目 / 补课，由教研组自定）</td></tr>`);
    }
  }
  return `
  <h2>${term.spec.title}</h2>
  <div class="meta">
    <span><b>课程</b> ${ofCourse.units.length} 单元 / ${term.lessons} 节 / ${term.minutes} 分钟</span>
    <span><b>起止</b> ${term.schedule.startDate} → ${term.schedule.endDate}</span>
    <span><b>学期周数</b> ${term.spec.termWeeks} 周（有课 ${term.schedule.weeks} 周 · 弹性 ${breakdown.flex.length} 周）</span>
    <span><b>放假/考试周</b> ${term.holidayWeeks.map(item => '第 ' + item.week + ' 周（' + item.reason + '）').join('、') || '无'}</span>
  </div>
  <table class="schedule years">
    <thead><tr><th>周次</th><th>日期</th><th>节次</th><th>这节课</th><th>所属单元</th></tr></thead>
    <tbody>${rows.join('')}</tbody>
  </table>`;
}).join('');

function dateOfWeek(spec, week) {
  const start = new Date(`${spec.startDate}T00:00:00Z`).getTime();
  return new Date(start + (week - 1) * 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${plan.year} · 学年排期</title>
<style>${SHARED_CSS}
  table.years td, table.years th{ font-size:12.5px; }
  tr.holiday td{ background:#FDECEC; color:#7A2E2E; }
  tr.flex td{ background:#F4F6F8; color:#4B5563; }
</style></head><body>
<main>
  <h1>${plan.year} · 学年排期</h1>
  <div class="meta">
    <span><b>学期</b> ${plan.terms.length} 个</span>
    <span><b>课节</b> ${plan.lessons} 节（两门课）</span>
    <span><b>总时长</b> ${plan.minutes} 分钟</span>
    <span><b>周次</b> ${plan.scheduledWeeks} 周有课 · ${plan.flexWeeks} 周弹性</span>
  </div>
  <p class="goal">${yearLine(plan)}</p>
  <p class="hint">每学期只排一门课：跨学期切分单元会破坏「单元」这个教学单位。排不满的周标成<b>弹性周</b>——
  空着就是空着，不假装有内容。放假与考试周单独标红，也不计入弹性周。</p>
  ${termBlocks}
  <div class="toolbar">
    <a class="btn" href="curriculum.html">AI 素养主线（第一门课）</a>
    <a class="btn" href="curriculum2.html">用 AI 练一练（第二门课）</a>
    <a class="btn" href="./">学生主页</a>
  </div>
  <p class="hint">配置在 <code>config/year-plan.json</code>（起始日、周几、学期周数、放假周）与两份课程配置。
  改一处，整张表重排；排不下会直接报错，不会静默少排。</p>
</main>
</body></html>
`;

for (const term of plan.terms) {
  for (const entry of term.schedule.entries) {
    const file = lessonFileById.get(entry.lessonId);
    if (file !== undefined && !existsSync(`out/${file}`)) missing.push(`缺少课时包 ${file}（${entry.lessonId}）`);
  }
}
if (missing.length > 0) {
  console.error('学年排期页有问题：');
  for (const item of missing) console.error('  -', item);
  process.exit(1);
}

writeFileSync('out/year-plan.html', html, 'utf8');
console.log(`已写出 out/year-plan.html（${plan.terms.length} 学期 · ${plan.lessons} 节 · ${plan.minutes} 分钟 · ${plan.scheduledWeeks} 周有课 · ${plan.flexWeeks} 周弹性）`);
void termEndDate;
