/**
 * T47 模板卡片上的「这一关在训练什么」。
 *
 * 这一行字是产品优势，也是最容易变成广告词的地方。
 * 所以每条能力都必须能被**机器验证**：卡片指向哪个配方、那个配方里真的有这个机制。
 * 验证不了的能力宁可不写，不能写在卡片上骗孩子。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

interface Skill { readonly id: string; readonly group: string; readonly name: string; readonly line: string; readonly why: string }
const skills = JSON.parse(readFileSync('config/skills.json', 'utf8')) as { groups: Record<string, string>; skills: Skill[] };
const templates = JSON.parse(readFileSync('config/templates.json', 'utf8')) as {
  templates: { id: string; name: string; mode: string; trains?: string; recipeId?: string; phrase: string }[];
};
const catalogue = JSON.parse(readFileSync('config/recipe-catalogue.json', 'utf8')) as {
  recipes: { recipeId: string; runtimeVersion: string; defaults: Record<string, any> }[];
};
const recipeById = new Map(catalogue.recipes.map(recipe => [recipe.recipeId, recipe]));
const skillById = new Map(skills.skills.map(skill => [skill.id, skill]));

/** 玩法族：Brief.mode → 配方那边叫的 runtimeVersion */
const MODE_TO_RUNTIME: Record<string, string> = {
  collect: 'collect-chase@1', survive: 'survive@1', shooter: 'survive-shooter@1', parkour: 'parkour@1',
  defense: 'defense@1', sokoban: 'sokoban@1', breakout: 'breakout@1', maze: 'maze@1',
  sequence: 'sequence@1', typing: 'typing@1', jumpcount: 'jumpcount@1',
};

test('T47-01 能力词表本身合法：id 唯一、分组受控、话是给孩子看的', () => {
  const ids = skills.skills.map(skill => skill.id);
  assert.equal(new Set(ids).size, ids.length, '能力 id 重复');
  for (const skill of skills.skills) {
    assert.ok(skills.groups[skill.group] !== undefined, `${skill.id} 的分组不合法：${skill.group}`);
    assert.match(skill.line, /^练/, `${skill.id} 的话不是"练什么"的说法：${skill.line}`);
    assert.ok(skill.line.length <= 16, `${skill.id} 太长，卡片上放不下：${skill.line}`);
    assert.ok(skill.why.length >= 8, `${skill.id} 没有说清"为什么这关练这个"`);
    // 不能写成广告词
    assert.equal(/最好|最强|提升智力|变聪明|第一名/.test(`${skill.line}${skill.why}`), false, `${skill.id} 出现了广告词`);
  }
});

test('T47-02 每张卡都写了训练什么，且能对上配方', () => {
  assert.equal(templates.templates.length, 34);
  for (const template of templates.templates) {
    assert.ok(template.trains !== undefined, `${template.id} 没写 trains`);
    assert.ok(template.recipeId !== undefined, `${template.id} 没写 recipeId（训练什么就无法验证）`);
    const skill = skillById.get(template.trains as string);
    assert.ok(skill !== undefined, `${template.id} 的 trains 不存在：${template.trains}`);
    const recipe = recipeById.get(template.recipeId as string);
    assert.ok(recipe !== undefined, `${template.id} 指向不存在的配方：${template.recipeId}`);
    // 卡片写的玩法族与配方的族必须一致，否则"训练什么"挂在错的关上
    assert.equal(MODE_TO_RUNTIME[template.mode], recipe!.runtimeVersion,
      `${template.id} 的 mode=${template.mode} 与配方 ${recipe!.recipeId}（${recipe!.runtimeVersion}）不一致`);
  }
});

test('T47-03 没有孤儿能力：每条能力都至少有一张卡在用', () => {
  const used = new Set(templates.templates.map(template => template.trains));
  for (const skill of skills.skills) {
    assert.equal(used.has(skill.id), true, `能力「${skill.name}」没有任何卡片在用——写在词表里但孩子看不见`);
  }
});

/**
 * 证据检查：这些能力最容易变成空话，必须能在配方数据里找到那个机制。
 * 找不到就说明卡片在说谎。
 */
const EVIDENCE: Record<string, (defaults: Record<string, any>) => boolean> = {
  prime: defaults => defaults.rules?.breakout?.match === 'prime',
  'exact-sum': defaults => defaults.rules?.goal?.mode === 'exactly',
  condition: defaults => defaults.rules?.maze?.requireKeys === true,
  'food-chain': defaults => defaults.rules?.sequence?.strictness === 'fail',
  'mental-time': defaults => defaults.rules?.timer?.enabled === true,
  pinyin: defaults => (defaults.typing?.items ?? []).some((item: { display?: string }) => /[\u4e00-\u9fa5]/.test(item.display ?? '')),
  word: defaults => (defaults.typing?.items ?? []).some((item: { display?: string }) => /[a-zA-Z]/.test(item.display ?? '')),
  'num-add': defaults => defaults.rules?.jumpcount !== undefined,
  'num-div': defaults => (defaults.rules?.jumpcount?.timeLimitTicks ?? 0) > 0,
  // 窄道回退：比基础迷宫的墙更多（通道更窄），而不是"单向"——引擎没有单向机制
  direction: defaults => {
    const base = recipeById.get('RCP-MAZE')?.defaults.maze?.walls ?? [];
    const walls = defaults.maze?.walls ?? [];
    return Array.isArray(walls) && walls.length > base.length;
  },
  // 对称：每个箱子都有**同列**的目标（只差行数），也就是"翻一次就能推过去"
  symmetry: defaults => {
    const sokoban = defaults.sokoban ?? {};
    const boxes: { col: number }[] = sokoban.boxes ?? [];
    const goals: { col: number }[] = sokoban.goals ?? [];
    return boxes.length >= 2 && boxes.every(box => goals.some(goal => goal.col === box.col));
  },
  // 预判：关卡里**有内部墙体**（把通道路收窄），基础关内墙为 0，走错一步就堵死
  preplan: defaults => {
    const sokoban = defaults.sokoban ?? {};
    const grid = sokoban.grid ?? {};
    const walls: string[] = sokoban.walls ?? [];
    const inner = walls.filter(key => {
      const [col, row] = key.split(',').map(Number) as [number, number];
      return col > 0 && row > 0 && col < (grid.cols ?? 99) - 1 && row < (grid.rows ?? 99) - 1;
    });
    // 基础关内墙为 0，TIGHT 关里特意加了 4 段内墙把通道收窄
    return inner.length >= 3 && (sokoban.boxes ?? []).length >= 2;
  },
};

test('T47-04 训练什么不能说谎：卡片指向的配方里必须真的有那个机制', () => {
  let checked = 0;
  for (const template of templates.templates) {
    const check = EVIDENCE[template.trains as string];
    if (check === undefined) continue;
    const recipe = recipeById.get(template.recipeId as string)!;
    assert.equal(check(recipe.defaults), true, `卡片「${template.name}」说练「${skillById.get(template.trains as string)!.name}」，但配方 ${recipe.recipeId} 里找不到这个机制`);
    checked += 1;
  }
  assert.ok(checked >= 12, `只验证了 ${checked} 张卡，覆盖太少`);
});

test('T47-05 外壳真的把这一行渲染出来了，并且能按类别筛', () => {
  const shell = readFileSync('out/index.html', 'utf8');
  for (const skill of skills.skills) assert.ok(shell.includes(skill.line), `外壳缺少训练标签：${skill.line}`);
  assert.equal((shell.match(/class="tag train"/g) ?? []).length, 34, '训练标签数量与卡片数不符');
  assert.equal((shell.match(/class="chip-filter/g) ?? []).length, Object.keys(skills.groups).length + 1, '筛选按钮数量不对');
  assert.equal(/data-group="[a-z]+"/.test(shell), true, '卡片没有 data-group，筛选无法工作');
  assert.equal(/https?:\/\//.test(shell), false, '外壳仍零外链');
});
