/**
 * M0 端到端：一句话 → 决策 → Document → 单文件 HTML。
 * CLI（tools/m0/demo.mjs）与 T5 验收共用这一条路径，避免"演示能跑、验收跑另一条路"。
 */
import type { Document } from '../domain/index.js';
import { loadCatalogue, type Catalogue } from './catalogue.js';
import { parseBrief, type Brief } from './brief.js';
import { select, type Decision } from './select.js';
import { materialize, type MaterializeResult } from './materialize.js';
import { buildBrowserBundle, bundleHash, type BrowserBundle } from './bundle.js';
import { preparePlayableRun, renderHtml } from './render.js';

export interface DemoResult {
  readonly text: string;
  readonly brief: Brief;
  readonly decision: Decision;
  readonly document: Document;
  readonly record: MaterializeResult['record'];
  readonly html: string;
  readonly bundleHash: string;
  /** 面向人的解释：你说了什么 → 采用什么 → 平台补了什么。 */
  readonly summary: readonly string[];
}

export class DemoRefused extends Error {
  readonly decision: Decision;
  constructor(text: string, decision: Decision) {
    super(`${text} → ${decision.action}${decision.reasonCode === undefined ? '' : `/${decision.reasonCode}`}`);
    this.name = 'DemoRefused';
    this.decision = decision;
  }
}

export function runDemo(text: string, options: {
  readonly catalogue?: Catalogue;
  readonly bundle?: BrowserBundle;
} = {}): DemoResult {
  const catalogue = options.catalogue ?? loadCatalogue('config/recipe-catalogue.json');
  const brief = parseBrief(text);
  const decision = select(catalogue, brief);
  if (decision.action !== 'proceed' || decision.recipeId === undefined) throw new DemoRefused(text, decision);
  const { document, record } = materialize(catalogue, brief, decision);
  // 按文档裁剪：一个游戏只需要它自己那个引擎（8 个全内联是 196KB，裁剪后 ~100KB）
  const bundle = options.bundle ?? buildBrowserBundle({ runtimeVersion: document.runtimeVersion });
  const html = renderHtml({ document, bundle, playable: preparePlayableRun(document, bundle) });

  const recipe = catalogue.recipes.find(item => item.recipeId === decision.recipeId);
  const summary: string[] = [];
  summary.push(`你的要求：${text}`);
  summary.push(`采用配方：${decision.recipeId}（${recipe?.name ?? '?'}）`);
  if (brief.softTags.length > 0) summary.push(`识别到的偏好：${brief.softTags.join('、')}`);
  if ((decision.modifiers ?? []).length > 0) {
    summary.push(`显式改动：${(decision.modifiers ?? []).join('、')}`);
  }
  for (const modifierId of decision.modifiers ?? []) {
    const paths = decision.writeSet?.[modifierId] ?? [];
    if (paths.length > 0) summary.push(`  · ${modifierId} 实际写：${paths.join('、')}`);
  }
  if (record.goal.changedCounts || record.goal.changedValues) {
    summary.push(`平台补全（为了达到目标分）：${record.goal.steps.join('；')}`);
  }
  const repaired = record.layout.filter(item => item.reason === 'grid_search');
  for (const item of repaired) {
    summary.push(`布局让位：${item.entityId} 从锚点 (${item.slotAnchor.join(',')}) 退到 (${item.placed.join(',')})`);
  }
  if ((decision.unsatisfied ?? []).length > 0) summary.push(`未满足的偏好：${(decision.unsatisfied ?? []).join('、')}`);
  const counts = { player: 0, guard: 0, normal: 0, high: 0 } as Record<string, number>;
  for (const entity of document.project.scene.entities) counts[entity.kind] = (counts[entity.kind] ?? 0) + 1;
  if (document.runtimeVersion === 'defense@1') {
    const towers = (document.project.scene as { towers?: unknown[] }).towers ?? [];
    const rules = document.project.rules.defend;
    summary.push(`成品：${towers.length} 座炮塔 · 目标：活过 ${rules.waves} 波（每波 ${rules.enemiesPerWave} 个）`);
  } else if (document.runtimeVersion === 'parkour@1') {
    const platforms = (document.project.scene as { platforms?: unknown[] }).platforms ?? [];
    summary.push();
  } else if (document.runtimeVersion === 'jumpcount@1') {
    const scene = document.project.scene as { start: number; target: number; prompt: string };
    const rules = document.project.rules.jumpcount;
    summary.push(`成品：数轴跳跃 · ${scene.prompt}（最多 ${rules.maxJumps} 次跳跃）`);
  } else if (document.runtimeVersion === 'sequence@1') {
    const scene = document.project.scene as { items: unknown[] };
    const rules = document.project.rules.sequence;
    summary.push(`成品：按 1→${scene.items.length} 的顺序踩格子` +
      (rules.strictness === 'fail' ? '（踩错就重来不了）' : '（踩错会清空重来）') +
      `，${rules.moveLimit === 0 ? '步数不限' : `最多 ${rules.moveLimit} 步`}`);
  } else if (document.runtimeVersion === 'typing@1') {
    const rules = document.project.rules.typing;
    const scene = document.project.scene as { items: unknown[] };
    summary.push(`成品：打字游戏，打对 ${rules.targetCount} 条通关（共 ${scene.items.length} 条题目）` +
      (rules.timeLimitTicks > 0 ? `，限时 ${Math.round(rules.timeLimitTicks / 60)} 秒` : '，不限时'));
  } else if (document.runtimeVersion === 'breakout@1') {
    const scene = document.project.scene as { bricks: unknown[] };
    const rules = document.project.rules.breakout;
    summary.push(`成品：${scene.bricks.length} 块砖 · 球速 ${rules.ballSpeed}px/s · ${rules.lives} 条命，把砖打完`);
  } else if (document.runtimeVersion === 'maze@1') {
    const scene = document.project.scene as { keys: unknown[] };
    const rules = document.project.rules.maze;
    summary.push(`成品：走出迷宫到出口` + (scene.keys.length > 0 ? `（先拿 ${scene.keys.length} 把钥匙）` : '') +
      `，${rules.moveLimit === 0 ? '步数不限' : `最多 ${rules.moveLimit} 步`}`);
  } else if (document.runtimeVersion === 'sokoban@1') {
    const scene = document.project.scene as { boxes: unknown[]; goals: unknown[] };
    const limit = document.project.rules.sokoban.moveLimit;
    summary.push(`成品：${scene.boxes.length} 个箱子 / ${scene.goals.length} 个目标点，` +
      `把箱子全部推上目标点（${limit === 0 ? '步数不限' : `最多 ${limit} 步`}）`);
  } else if (document.runtimeVersion === 'survive@1' || document.runtimeVersion === 'survive-shooter@1') {
    summary.push(`成品：${counts.guard ?? 0} 守卫 · 目标：坚持 ${document.project.rules.survive.seconds} 秒不被抓` +
      (document.runtimeVersion === 'survive-shooter@1' ? ` · 守卫会开枪（每 ${document.project.rules.bullets.intervalTicks} tick 一发）` : ''));
  } else {
    summary.push(`成品：${counts.normal ?? 0} 普通 / ${counts.high ?? 0} 特别 / ${counts.guard ?? 0} 守卫，` +
      `目标 ${document.project.rules.goal.targetScore} 分，` +
      `计时 ${document.project.rules.timer.enabled ? `${document.project.rules.timer.limit} 秒` : '关闭'}`);
  }
  return { text, brief, decision, document, record, html, bundleHash: bundleHash(bundle), summary };
}
