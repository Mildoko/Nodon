/**
 * T49 覆盖声明必须有课程步骤背书。
 *
 * 上一轮出过一个真问题：`curriculum.json` 里写着"练质数判断"，但课程里没有任何一步
 * 做质数砖块。标签说练了、课上没做——这种假覆盖比不覆盖更坏，因为它让人以为缺口已经补上。
 *
 * 所以这里加一条硬规矩：**每条覆盖声明都要有一条课程步骤，那一步真的生成出这个配方**。
 * 而且整条链不跑模型：`parseBrief` 是确定性解析器，`select` 是纯函数。
 * （模型可能漂、可能被换掉；课程句子能不能得到那一关，不该由模型决定。）
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { parseBrief } from '../../src/m0/brief.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { select } from '../../src/m0/select.js';

interface Step { readonly id: string; readonly type: string; readonly action?: string; readonly text?: string; readonly recipeId?: string; readonly expectFailure?: boolean }
const course = JSON.parse(readFileSync('config/course.json', 'utf8')) as { units: { id: string; steps: Step[] }[] };
const curriculum = JSON.parse(readFileSync('config/curriculum.json', 'utf8')) as {
  units: { lessons: { id: string; trains: string[]; segments: { courseRef?: string }[] }[] }[];
};
const templates = JSON.parse(readFileSync('config/templates.json', 'utf8')) as {
  templates: { id: string; recipeId: string; trains: string; phrase: string }[];
};
const skills = JSON.parse(readFileSync('config/skills.json', 'utf8')) as { skills: { id: string; name: string }[] };
const catalogue = loadCatalogue('config/recipe-catalogue.json');

const generateSteps = course.units.flatMap(unit => unit.steps)
  .filter(step => step.type === 'do' && step.action === 'generate');
const recipeOf = new Map(catalogue.recipes.map(recipe => [recipe.recipeId, recipe]));
const skillsByRecipe = new Map<string, Set<string>>();
for (const template of templates.templates) {
  if (!skillsByRecipe.has(template.recipeId)) skillsByRecipe.set(template.recipeId, new Set());
  skillsByRecipe.get(template.recipeId)!.add(template.trains);
}
const skillName = (id: string): string => skills.skills.find(skill => skill.id === id)?.name ?? id;

test('T49-01 每个"让学生生成"的步骤都标了配方（除非它本来就该失败）', () => {
  for (const step of generateSteps) {
    if (step.expectFailure === true) continue;
    assert.ok(step.recipeId !== undefined, `${step.id} 没标 recipeId，覆盖就没法背书`);
    assert.ok(recipeOf.has(step.recipeId as string), `${step.id} 指向不存在的配方：${step.recipeId}`);
  }
});

test('T49-02 课程句子真的能得出那一步的配方（不跑模型）', () => {
  for (const step of generateSteps) {
    if (step.recipeId === undefined) continue;
    const decision = select(catalogue, parseBrief(step.text as string));
    assert.equal(decision.recipeId, step.recipeId,
      `${step.id}「${step.text}」实际得到 ${decision.recipeId ?? decision.action + '/' + decision.reasonCode}，标注是 ${step.recipeId}`);
  }
});

test('T49-03 该失败的步骤真的会失败（失败演示不能"假装"）', () => {
  const failing = generateSteps.filter(step => step.expectFailure === true);
  assert.ok(failing.length >= 2, `只有 ${failing.length} 个"该失败"的步骤`);
  for (const step of failing) {
    const decision = select(catalogue, parseBrief(step.text as string));
    assert.notEqual(decision.action, 'proceed', `${step.id}「${step.text}」本该失败，却生成成功`
      + (decision.recipeId === undefined ? '' : `（${decision.recipeId}）`));
    assert.ok(step.recipeId === undefined, `${step.id} 是失败步骤，不该标 recipeId（会把假关卡算进覆盖）`);
  }
});

test('T49-04 每条覆盖声明都有课程步骤背书（禁止"标签说练了、课上没做"）', () => {
  const backed = new Set<string>();
  for (const step of generateSteps) {
    if (step.recipeId === undefined) continue;
    for (const skill of skillsByRecipe.get(step.recipeId) ?? []) backed.add(skill);
  }
  const claims = curriculum.units.flatMap(unit => unit.lessons).flatMap(lesson => lesson.trains.map(id => ({ lesson: lesson.id, id })));
  for (const claim of claims) {
    assert.equal(backed.has(claim.id), true,
      `${claim.lesson} 声称练「${skillName(claim.id)}」，但课程里没有任何一步生成能练到它的关卡`);
  }
  // 反向也要看一眼：课程里有、但没被任何课时声明的（信息，不报错）
  const claimed = new Set(claims.map(claim => claim.id));
  const unclaimed = [...backed].filter(id => !claimed.has(id));
  assert.equal(unclaimed.length <= 6, true, `有 ${unclaimed.length} 条能力课程里做了却没写进课时：${unclaimed.map(skillName).join('、')}`);
});

test('T49-05 每张模板卡的句子真的能得到它标注的配方（不跑模型）', () => {
  for (const template of templates.templates) {
    const phrase = (template as unknown as { phrase: string }).phrase;
    const decision = select(catalogue, parseBrief(phrase));
    assert.equal(decision.recipeId, template.recipeId,
      `卡片 ${template.id}「${phrase}」实际得到 ${decision.recipeId ?? decision.action + '/' + decision.reasonCode}，标注是 ${template.recipeId}`);
  }
});

test('T49-06 配方→能力的映射是齐的（否则背书会悄悄失效）', () => {
  for (const step of generateSteps) {
    if (step.recipeId === undefined) continue;
    const mapped = skillsByRecipe.get(step.recipeId);
    assert.ok(mapped !== undefined && mapped.size > 0, `${step.recipeId} 没有任何模板/能力映射，背书等于空转`);
  }
  // 课程里出现过的配方，都必须至少有一张卡（否则孩子不知道这张卡存在）
  const usedRecipes = new Set(generateSteps.map(step => step.recipeId).filter((id): id is string => id !== undefined));
  for (const recipe of usedRecipes) {
    assert.ok(templates.templates.some(template => template.recipeId === recipe), `${recipe} 在课程里用到但没有对应卡片`);
  }
});
