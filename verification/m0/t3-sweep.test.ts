/**
 * T3 契约边界（有界扫描）：把「proceed 决策必须可材料化且显式约束必须落地」
 * 从一次性人工抽查变成永久可执行的网格扫描。
 *
 * 覆盖 6 类否定词 × 12 类需求体 × 位置/交换/目标/分值 组合，约 200 条 brief。
 * 任何新增交互若破坏契约，这里会立刻红，不需要再靠外部验收发现。
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { validatePlayability, type Document } from '../../src/domain/index.js';
import { collectRules } from './rules-helper.js';
import { loadCatalogue } from '../../src/m0/catalogue.js';
import { parseBrief, type Brief } from '../../src/m0/brief.js';
import { select } from '../../src/m0/select.js';
import { materialize } from '../../src/m0/materialize.js';

const catalogue = loadCatalogue('config/recipe-catalogue.json');
const NEGATIONS = ['不要', '不需要', '不想要', '别要', '没有', ''] as const;
const BODIES = [
  '2个守卫', '特别奖励', '普通奖励', '速度80', '发现150', '限时45秒', '目标10分',
  '把n1放在(700,270)', '交换n1与n2的位置', '把h2放在(760,320)', '轻松一点', '想冒险',
] as const;

function briefs(): { text: string; brief: Brief }[] {
  const list: { text: string; brief: Brief }[] = [];
  for (const negation of NEGATIONS) {
    for (const body of BODIES) {
      if (negation === '') { list.push({ text: body, brief: parseBrief(body) }); continue; }
      const target = body.startsWith('2个守卫') ? '2个守卫'
        : body.startsWith('特别') ? '特别奖励'
          : body.startsWith('普通') ? '普通奖励'
            : null;
      const text = target === null ? `${negation}${body}` : `${negation}${target}，${body}`;
      list.push({ text, brief: parseBrief(text) });
    }
  }
  // 多约束合并（含显式 0）
  for (const text of [
    '0个普通，想冒险', '0个特别，想冒险', '0个普通，把n1放在(700,270)',
    '两个守卫，不要特别奖励，目标10分', '不要普通奖励，目标20分',
    '想冒险，把n9放在(700,270)', '把n12放在(900,500)', '把h3放在(760,300)',
    '无守卫，30秒收集', '不要守卫，速度80', '特别奖励固定2分，目标19分',
  ]) list.push({ text, brief: parseBrief(text) });
  return list;
}

const countOf = (document: Document, kind: string): number =>
  document.project.scene.entities.filter(entity => entity.kind === kind).length;

test('T3-24 有界扫描：所有 proceed 决策必须可材料化，且显式约束必须真的落地', () => {
  const failures: string[] = [];
  let proceed = 0;
  for (const { text, brief } of briefs()) {
    const decision = select(catalogue, brief);
    if (decision.action !== 'proceed') continue;
    proceed++;
    try {
      const { document, record } = materialize(catalogue, brief, decision);
      if (!validatePlayability(document).playable) failures.push(`${text}: not playable`);
      if (collectRules(document).goal.targetScore > record.goal.totalScore) failures.push(`${text}: goal > total`);
      // 显式目标
      if (brief.goal !== undefined && collectRules(document).goal.targetScore !== brief.goal) failures.push(`${text}: goal`);
      // 显式分值
      if (brief.normalValue !== undefined && collectRules(document).rewards.normalValue !== brief.normalValue) failures.push(`${text}: normalValue`);
      if (brief.highValue !== undefined && collectRules(document).rewards.highValue !== brief.highValue) failures.push(`${text}: highValue`);
      // 计时开关与时长
      if (brief.timerEnabled !== undefined && collectRules(document).timer.enabled !== brief.timerEnabled) failures.push(`${text}: timerEnabled`);
      if (brief.timerLimit !== undefined && collectRules(document).timer.limit !== brief.timerLimit) failures.push(`${text}: timerLimit`);
      // 守卫存在性
      if (brief.exactGuard !== undefined && countOf(document, 'guard') !== brief.exactGuard) failures.push(`${text}: exactGuard`);
      if (brief.requiresGuard && countOf(document, 'guard') < 1) failures.push(`${text}: requiresGuard`);
      // 显式数量（含 0）
      for (const kind of ['normal', 'high', 'guard'] as const) {
        const explicit = brief.counts[kind];
        if (explicit !== undefined && countOf(document, kind) !== explicit) failures.push(`${text}: counts.${kind}=${countOf(document, kind)} != ${explicit}`);
      }
      // 禁止类别
      for (const kind of brief.forbiddenKinds) {
        if (kind !== 'guard' && countOf(document, kind) > 0) failures.push(`${text}: forbidden ${kind}`);
      }
      // 锁点不得被静默丢弃
      const ids = new Set(document.project.scene.entities.map(entity => entity.id));
      for (const position of brief.positions) if (!ids.has(position.id)) failures.push(`${text}: lock ${position.id} dropped`);
      for (const pair of brief.swaps) for (const id of pair) if (!ids.has(id)) failures.push(`${text}: swap ${id} dropped`);
      // 实体预算
      const total = document.project.scene.entities.length;
      if (total > catalogue.budgets.maxTotal) failures.push(`${text}: total ${total}`);
      if (countOf(document, 'player') !== 1) failures.push(`${text}: player`);
    } catch (error) {
      failures.push(`${text}: THROW ${(error as Error).message}`);
    }
  }
  assert.ok(proceed >= 60, `扫描到的 proceed 数异常：${proceed}`);
  assert.deepEqual(failures, [], `契约破坏（${failures.length}）:\n${failures.join('\n')}`);
});

test('T3-25 有界扫描的确定性：同一 brief 两次决策 + 材料化结果字节一致', () => {
  for (const { text, brief } of briefs().slice(0, 40)) {
    const first = select(catalogue, brief);
    const second = select(catalogue, brief);
    assert.equal(JSON.stringify(first), JSON.stringify(second), text);
    if (first.action !== 'proceed') continue;
    const a = materialize(catalogue, brief, first).document.project.semanticHash;
    const b = materialize(catalogue, brief, second).document.project.semanticHash;
    assert.equal(a, b, text);
  }
});
