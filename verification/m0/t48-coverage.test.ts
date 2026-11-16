/**
 * T48 能力覆盖表：14 节课 × 23 条玩法能力 × 8 条 AI 素养点。
 *
 * 这张表的价值在于**能反驳**：它把"我觉得课程排得挺好"变成
 * "这 16 条能力没有任何一节课练到"。所以测试的重点不是"覆盖率高"，而是：
 *   - 表算得对（列和行自洽，不重复计数）
 *   - 缺口是真的缺口（不是配置漏填造成的假空缺）
 *   - 覆盖率低**不算失败**（那是设计信息，人要决定补不补）
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { buildCoverage, coverageLine, lessonWeight, unitCoverage, type UnitRef } from '../../src/m1/coverage.js';

const curriculum = JSON.parse(readFileSync('config/curriculum.json', 'utf8')) as { units: (UnitRef & { lessons: { id: string; title: string; trains?: string[]; aiPoints?: string[] }[] })[] };
const skillBook = JSON.parse(readFileSync('config/skills.json', 'utf8')) as { skills: { id: string; name: string; line: string }[] };
const aiLessons = JSON.parse(readFileSync('config/ai-lessons.json', 'utf8')) as { lessons: { id: string }[] };

const skillMatrix = buildCoverage(curriculum.units, skillBook.skills.map(skill => skill.id), 'trains');
const aiMatrix = buildCoverage(curriculum.units, aiLessons.lessons.map(lesson => lesson.id), 'aiPoints');

test('T48-01 每节课都标了能力，且 id 都真实存在（没有拼错的假覆盖）', () => {
  assert.deepEqual(skillMatrix.unknownIds, [], `课程里标了不存在的能力：${skillMatrix.unknownIds.join('、')}`);
  assert.deepEqual(aiMatrix.unknownIds, [], `课程里标了不存在的 AI 点：${aiMatrix.unknownIds.join('、')}`);
  // 玩法能力可以故意为空（有的课练的是 AI 素养），但 AI 点不应为空
  assert.deepEqual(aiMatrix.emptyLessons, [], `这些课没标 AI 素养点：${aiMatrix.emptyLessons.join('、')}`);
  // 空着也要是"有意空着"：每节课必须有 trains 字段（哪怕是 []）
  for (const unit of curriculum.units) {
    for (const lesson of unit.lessons) {
      assert.ok(Array.isArray(lesson.trains), `${lesson.id} 没写 trains 字段`);
    }
  }
});

test('T48-02 矩阵自洽：每行命中数 = 该课声明数，列合计 = 命中该列的课数', () => {
  const lessonCount = curriculum.units.reduce((sum, unit) => sum + unit.lessons.length, 0);
  assert.equal(skillMatrix.rows.length, lessonCount, `行数 ${skillMatrix.rows.length} ≠ 课节 ${lessonCount}`);
  assert.equal(aiMatrix.rows.length, lessonCount);
  const sumByColumn: Record<string, number> = {};
  for (const row of skillMatrix.rows) {
    const declared = curriculum.units.flatMap(unit => unit.lessons).find(lesson => lesson.id === row.lessonId)!.trains ?? [];
    assert.equal(row.hits.length, new Set(declared).size, `${row.lessonId} 命中数与声明数不符`);
    assert.equal(new Set(row.hits).size, row.hits.length, `${row.lessonId} 有重复命中`);
    for (const hit of row.hits) sumByColumn[hit] = (sumByColumn[hit] ?? 0) + 1;
  }
  for (const column of skillMatrix.columns) {
    assert.equal(skillMatrix.columnCounts[column], sumByColumn[column] ?? 0, `${column} 列合计不对`);
  }
  // 未覆盖清单必须真的等于"计数为 0 的列"
  const zero = skillMatrix.columns.filter(column => (skillMatrix.columnCounts[column] ?? 0) === 0);
  assert.deepEqual([...skillMatrix.uncovered].sort(), [...zero].sort());
});

test('T48-03 缺口是真的缺口：未覆盖的能力在课程里一次都没出现', () => {
  const allTrains = new Set(curriculum.units.flatMap(unit => unit.lessons).flatMap(lesson => lesson.trains ?? []));
  for (const skill of skillMatrix.uncovered) {
    assert.equal(allTrains.has(skill), false, `${skill} 已出现在某节课，却被算成未覆盖`);
  }
  // 反过来：被覆盖的一定出现在某节课
  for (const column of skillMatrix.columns) {
    if (skillMatrix.uncovered.includes(column)) continue;
    assert.equal(allTrains.has(column), true, `${column} 被算成已覆盖，但课程里没有`);
  }
});

test('T48-04 单课与单元的汇总对得上', () => {
  const first = curriculum.units[0]!;
  const union = new Set<string>();
  for (const lesson of first.lessons) for (const id of lesson.trains ?? []) union.add(id);
  assert.deepEqual([...unitCoverage(skillMatrix, first.unit.id)].sort(), [...union].sort(), '单元汇总与逐课并集不一致');
  for (const lesson of first.lessons) {
    assert.ok(lessonWeight(skillMatrix, lesson.id) <= 3, `${lesson.id} 一节课标了太多能力，可能虚标`);
  }
});

test('T48-05 覆盖率低不算失败：结论句只说事实，不粉饰', () => {
  const line = coverageLine(skillMatrix, '玩法能力');
  assert.match(line, /玩法能力：\d+\/23 条被课程覆盖（\d+%）/, line);
  if (skillMatrix.uncovered.length > 0) assert.match(line, /未覆盖 \d+ 条/);
  // 不允许出现评语式措辞
  assert.equal(/良好|优秀|基本达标|全面提升/.test(line), false, '结论句里出现了评语');
});

test('T48-06 课程包真的把两张表和单元小结渲染出来了', () => {
  execFileSync(process.execPath, ['tools/shell/make-lessonpack.mjs'], { stdio: 'pipe' });
  const curriculumHtml = readFileSync('out/curriculum.html', 'utf8');
  assert.equal((curriculumHtml.match(/table class="matrix"/g) ?? []).length, 2, '总表里应当有两张覆盖矩阵');
  assert.equal(curriculumHtml.includes('能力覆盖表 · 玩法能力'), true);
  assert.equal(curriculumHtml.includes('能力覆盖表 · AI 素养点'), true);
  // 未覆盖的列必须有醒目的空标记（红底），否则老师看不见
  const gaps = (curriculumHtml.match(/class="num gap"/g) ?? []).length;
  assert.equal(gaps, skillMatrix.uncovered.length, `空格标记 ${gaps} 个，未覆盖 ${skillMatrix.uncovered.length} 条`);
  assert.equal(/https?:\/\//.test(curriculumHtml), false, '总表仍零外链');

  const unitHtml = readFileSync('out/unit-1.html', 'utf8');
  assert.equal(unitHtml.includes('本单元练什么'), true, '单元页缺少"本单元练什么"');
  for (const id of unitCoverage(skillMatrix, curriculum.units[0]!.unit.id)) {
    const skill = skillBook.skills.find(item => item.id === id)!;
    assert.ok(unitHtml.includes(skill.line), `单元页缺少能力「${skill.name}」`);
  }
  // 每节课页要写"练什么"，否则老师翻到某一课就断线了
  const lessonHtml = readFileSync('out/lesson-u1-l2.html', 'utf8');
  assert.equal(lessonHtml.includes('练什么'), true, '课时包缺少"练什么"');
  assert.equal(lessonHtml.includes('AI 素养点'), true, '课时包缺少 AI 素养点');
});
