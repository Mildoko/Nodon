/**
 * 能力覆盖：14 节课 × 23 条玩法能力 × 8 条 AI 素养点。
 *
 * 为什么值得单独写：课程设计最容易变成"我觉得排得挺好"。
 * 一张覆盖表能把这句话换成"这 16 条能力没有任何一节课练到"——能被反驳，才能被改进。
 *
 * 纯函数、无 IO：输入是课程配置 + 两份词表，输出矩阵与两个缺口清单。
 * 注意一个刻意的选择：**覆盖率为 0 不算错误**。它是一条设计信息，不是断言失败；
 * 是否要补课是人的决定，程序只负责把空格数清楚。
 */

export interface SkillDef {
  readonly id: string;
  readonly group: string;
  readonly name: string;
  readonly line: string;
  readonly why: string;
}

export interface LessonRef {
  readonly id: string;
  readonly title: string;
  /** 这节课练到的玩法能力（config/skills.json 的 id） */
  readonly trains?: readonly string[];
  /** 这节课真实用到的 AI 素养点（config/ai-lessons.json 的 id） */
  readonly aiPoints?: readonly string[];
}

export interface UnitRef {
  readonly unit: { readonly id: string; readonly title: string; readonly trains?: readonly string[]; readonly aiPoints?: readonly string[] };
  readonly lessons: readonly LessonRef[];
}

export interface CoverageRow {
  readonly lessonId: string;
  readonly title: string;
  readonly unitId: string;
  /** 行内命中的能力 id（玩法能力与 AI 素养点合并时按前缀区分不必要，分开建表） */
  readonly hits: readonly string[];
}

export interface CoverageMatrix {
  /** 列：能力 id（按传入顺序，保证表格稳定） */
  readonly columns: readonly string[];
  readonly rows: readonly CoverageRow[];
  /** 每列被几节课覆盖（0 = 没有被任何一节课练到） */
  readonly columnCounts: Readonly<Record<string, number>>;
  /** 没有任何一节课覆盖的能力 */
  readonly uncovered: readonly string[];
  /** 声明了但课程里没出现的 id（写错 / 词表过期） */
  readonly unknownIds: readonly string[];
  /** 一节课都没标能力的（说明课程配置漏填） */
  readonly emptyLessons: readonly string[];
}

export type CoverageKind = 'trains' | 'aiPoints';

/** 建覆盖矩阵。kind 决定读 lesson 的哪个字段。 */
export function buildCoverage(units: readonly UnitRef[], columns: readonly string[], kind: CoverageKind): CoverageMatrix {
  const known = new Set(columns);
  const unknownIds = new Set<string>();
  const rows: CoverageRow[] = [];
  const columnCounts: Record<string, number> = {};
  for (const column of columns) columnCounts[column] = 0;
  const emptyLessons: string[] = [];

  for (const unit of units) {
    for (const lesson of unit.lessons) {
      const declared = (kind === 'trains' ? lesson.trains : lesson.aiPoints) ?? [];
      const hits: string[] = [];
      for (const id of declared) {
        if (!known.has(id)) { unknownIds.add(id); continue; }
        if (!hits.includes(id)) hits.push(id);
      }
      if (hits.length === 0) emptyLessons.push(lesson.id);
      for (const id of hits) columnCounts[id] = (columnCounts[id] ?? 0) + 1;
      rows.push({ lessonId: lesson.id, title: lesson.title, unitId: unit.unit.id, hits });
    }
  }

  return {
    columns,
    rows,
    columnCounts,
    uncovered: columns.filter(column => (columnCounts[column] ?? 0) === 0),
    unknownIds: Array.from(unknownIds).sort(),
    emptyLessons,
  };
}

/** 一节课覆盖了几条能力（用于"这课太薄/太重"的观察） */
export function lessonWeight(matrix: CoverageMatrix, lessonId: string): number {
  return matrix.rows.find(row => row.lessonId === lessonId)?.hits.length ?? 0;
}

/** 单元汇总：把该单元所有课的能力并起来 */
export function unitCoverage(matrix: CoverageMatrix, unitId: string): readonly string[] {
  const set = new Set<string>();
  for (const row of matrix.rows) if (row.unitId === unitId) for (const hit of row.hits) set.add(hit);
  return matrix.columns.filter(column => set.has(column));
}

/** 给报告用的一句话结论：不说"很好"，只说数得清的事实 */
export function coverageLine(matrix: CoverageMatrix, label: string): string {
  const covered = matrix.columns.length - matrix.uncovered.length;
  const rate = matrix.columns.length === 0 ? 0 : Math.round((covered / matrix.columns.length) * 100);
  const parts = [`${label}：${covered}/${matrix.columns.length} 条被课程覆盖（${rate}%）`];
  if (matrix.uncovered.length > 0) parts.push(`未覆盖 ${matrix.uncovered.length} 条`);
  if (matrix.emptyLessons.length > 0) parts.push(`${matrix.emptyLessons.length} 节课没标能力`);
  if (matrix.unknownIds.length > 0) parts.push(`未知 id：${matrix.unknownIds.join('、')}`);
  return parts.join('　·　');
}
