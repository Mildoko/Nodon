/**
 * M0 默认作品构建：配方默认值 + 布局锚点 → 合法 Document。
 * 仅用默认值（不应用 modifier、不做 goal 补足、不做布局修复）。后者属 T3。
 */
import { assertDocument, type Document, type Entity, type EntityKind, type Scene } from '../domain/index.js';
import { layoutById, type Catalogue, type Recipe } from './catalogue.js';

export const PLACEHOLDER_HASH = `sha256:${'0'.repeat(64)}`;

export interface DefaultDocumentOptions {
  readonly projectId?: string;
  readonly title?: string;
  readonly instructions?: string;
  readonly presentation?: Catalogue['defaultPresentation'];
}

/** 逻辑槽 id：player→p，guard→g1..，high→h1..，normal→n1.. */
export function slotId(kind: EntityKind, index: number, pattern: Catalogue['entityIdPattern']): string {
  const template = pattern[kind];
  if (template === undefined) throw new Error(`E_SLOT_PATTERN ${kind}`);
  return template.replace('{n}', String(index + 1));
}

export function placeEntities(catalogue: Catalogue, layoutId: string, counts: Readonly<Record<EntityKind, number>>): Entity[] {
  const layout = layoutById(catalogue, layoutId);
  const entities: Entity[] = [];
  for (const kind of ['player', 'guard', 'high', 'normal'] as const) {
    const wanted = counts[kind];
    const anchors = layout.anchors[kind];
    if (anchors.length < wanted) {
      throw new Error(`E_ANCHOR_EXHAUSTED ${layoutId}/${kind}: need ${wanted}, have ${anchors.length}`);
    }
    for (let i = 0; i < wanted; i++) {
      const anchor = anchors[i];
      if (!anchor) throw new Error(`E_ANCHOR_MISSING ${layoutId}/${kind}[${i}]`);
      entities.push({ id: slotId(kind, i, catalogue.entityIdPattern), kind, x: anchor[0], y: anchor[1] });
    }
  }
  return entities;
}

export function buildDefaultDocument(catalogue: Catalogue, recipe: Recipe, options: DefaultDocumentOptions = {}): Document {
  const { counts, rules, layoutStrategyId } = recipe.defaults;
  const useOwnEntities = recipe.runtimeVersion === 'parkour@1' || recipe.runtimeVersion === 'defense@1'
    || recipe.runtimeVersion === 'sokoban@1' || recipe.runtimeVersion === 'breakout@1'
    || recipe.runtimeVersion === 'maze@1' || recipe.runtimeVersion === 'sequence@1' || recipe.runtimeVersion === 'typing@1' || recipe.runtimeVersion === 'jumpcount@1';
  const entities = useOwnEntities
    ? (recipe.defaults.entities.map(entity => ({ ...entity })) as Entity[])
    : placeEntities(catalogue, layoutStrategyId, counts);
  const scene = {
    worldId: catalogue.world.worldId,
    width: catalogue.world.width,
    height: catalogue.world.height,
    entities,
    ...(recipe.defaults.platforms === undefined ? {} : { platforms: recipe.defaults.platforms.map(platform => ({ ...platform })) }),
    ...(recipe.defaults.towers === undefined ? {} : { towers: recipe.defaults.towers.map(tower => ({ ...tower })) }),
    ...(recipe.defaults.sokoban === undefined ? {} : {
      grid: { ...recipe.defaults.sokoban.grid },
      walls: [...recipe.defaults.sokoban.walls].sort(),
      boxes: recipe.defaults.sokoban.boxes.map(box => ({ ...box })),
      goals: recipe.defaults.sokoban.goals.map(goal => ({ ...goal })),
    }),
    ...(recipe.defaults.bricks === undefined ? {} : { bricks: recipe.defaults.bricks.map(brick => ({ ...brick })) }),
    ...(recipe.defaults.sequence === undefined ? {} : {
      grid: { ...recipe.defaults.sequence.grid },
      walls: [...recipe.defaults.sequence.walls].sort(),
      items: recipe.defaults.sequence.items.map(item => ({ ...item })),
    }),
    ...(recipe.defaults.jumpcount === undefined ? {} : {
      line: { ...recipe.defaults.jumpcount.line },
      start: recipe.defaults.jumpcount.start,
      target: recipe.defaults.jumpcount.target,
      prompt: recipe.defaults.jumpcount.prompt,
    }),
    ...(recipe.defaults.typing === undefined ? {} : {
      items: recipe.defaults.typing.items.map(item => ({ ...item })),
    }),
    ...(recipe.defaults.maze === undefined ? {} : {
      grid: { ...recipe.defaults.maze.grid },
      walls: [...recipe.defaults.maze.walls].sort(),
      exitCell: { ...recipe.defaults.maze.exitCell },
      keys: recipe.defaults.maze.keys.map(key => ({ ...key })),
    }),
  };
  const draft = {
    formatVersion: catalogue.formatVersion,
    runtimeVersion: recipe.defaults.runtimeVersion,
    catalogVersion: catalogue.catalogVersion,
    project: {
      projectId: options.projectId ?? `m0-${recipe.recipeId.toLowerCase()}`,
      revision: 0,
      title: options.title ?? recipe.name,
      instructions: options.instructions ?? '收集奖励，达到目标分数。',
      authorNote: '',
      designIntent: null,
      sourceProject: null,
      scene,
      rules,
      presentation: options.presentation ?? catalogue.defaultPresentation,
      semanticHash: PLACEHOLDER_HASH,
    },
  };
  // assertDocument 会重算 semanticHash 并执行间距/数量/奖励序校验
  return assertDocument(draft);
}
