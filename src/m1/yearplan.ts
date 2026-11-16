/**
 * 学年排期：把两门课排进一学年。
 *
 * 为什么需要单独一层（而不是各自算各自的周历）：
 *   - 两门课各自的周历只回答"这门课第几周上第几节"，
 *     教研组真正要回答的是"这学期第 3 周，两个班到底上什么"；
 *   - 而且两门课共享同一批周次，**冲突只会在合排时暴露**（同一周被排两次课）。
 *
 * 设计取舍：
 *   - 一节课只排一次，不跨学期切分单元（切开会破坏"单元"这个教学单位）；
 *   - 学期里排不满的周不假装有内容，明确标成「弹性周」——排满才是不诚实的做法；
 *   - 全部纯函数、只做日期算术（与 schedule.ts 同一套 UTC 规则）。
 */
import { buildSchedule, parseDate, type LessonRef, type ScheduleConfig, type ScheduleEntry, type ScheduleResult } from './schedule.js';

export interface TermSpec {
  readonly id: string;
  readonly title: string;
  /** 这门课在配置里的键（curriculum / curriculum2） */
  readonly courseId: string;
  readonly startDate: string;
  readonly weekday: number;
  readonly lessonsPerWeek: number;
  /** 学期总周数（含放假周）。用来算"还剩几周没排" */
  readonly termWeeks: number;
  readonly maxWeeks?: number;
  readonly skipWeeks?: readonly { readonly week: number; readonly reason: string }[];
}

export interface YearPlanConfig {
  readonly version: 'nodon-year-plan@1';
  readonly year: string;
  readonly terms: readonly TermSpec[];
}

export interface TermPlan {
  readonly spec: TermSpec;
  readonly schedule: ScheduleResult;
  /** 排完之后空着的周（按学期总周数算，且不含放假周） */
  readonly flexWeeks: readonly number[];
  /** 放假/考试周：**按配置**算，不只是"排课时碰到的"。
   *  课程提前上完时，学期后面那几周的假期也要照实标出来，否则会被误读成"还有空"。 */
  readonly holidayWeeks: readonly { readonly week: number; readonly reason: string }[];
  readonly lessons: number;
  readonly minutes: number;
}

export interface YearPlan {
  readonly year: string;
  readonly terms: readonly TermPlan[];
  readonly lessons: number;
  readonly minutes: number;
  /** 两头都排课的总周数（不含弹性周） */
  readonly scheduledWeeks: number;
  readonly flexWeeks: number;
  readonly problems: readonly string[];
}

const dayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getTime();

/** 学期最后一天：第 termWeeks 周的那一天（同一 weekday） */
export function termEndDate(spec: TermSpec): string {
  const start = dayOf(spec.startDate);
  const last = start + (spec.termWeeks - 1) * 7 * 24 * 60 * 60 * 1000;
  return new Date(last).toISOString().slice(0, 10);
}

/**
 * 合排一学年。
 *
 * lessonsByCourse 的键与 TermSpec.courseId 对应；同一门课被两个学期引用会报错
 * （"排两次"是最典型的错法：看起来每周都满，实际内容重复）。
 */
export function buildYearPlan(config: YearPlanConfig, lessonsByCourse: Readonly<Record<string, readonly LessonRef[]>>): YearPlan {
  const problems: string[] = [];
  const usedCourses = new Map<string, string>();
  const terms: TermPlan[] = [];

  for (const spec of config.terms) {
    const lessons = lessonsByCourse[spec.courseId];
    if (lessons === undefined) { problems.push(`${spec.id}：找不到课程 ${spec.courseId}`); continue; }
    const previous = usedCourses.get(spec.courseId);
    if (previous !== undefined) problems.push(`${spec.courseId} 被 ${previous} 和 ${spec.id} 重复引用（同一门课不能排两次）`);
    usedCourses.set(spec.courseId, spec.id);

    if (spec.termWeeks < 1) { problems.push(`${spec.id}：学期周数必须 ≥1`); continue; }
    const scheduleConfig: ScheduleConfig = {
      version: 'nodon-schedule@1',
      term: `${config.year} · ${spec.title}`,
      startDate: spec.startDate,
      weekday: spec.weekday,
      lessonsPerWeek: spec.lessonsPerWeek,
      // 上限不能超过学期本身，否则"排不下"永远触发不了
      maxWeeks: Math.min(spec.maxWeeks ?? spec.termWeeks, spec.termWeeks),
      ...(spec.skipWeeks === undefined ? {} : { skipWeeks: spec.skipWeeks }),
    };
    const schedule = buildSchedule(scheduleConfig, lessons);
    for (const problem of schedule.problems) problems.push(`${spec.id}：${problem}`);

    const used = new Set(schedule.entries.map(entry => entry.week));
    // 放假/考试周以配置为准：课程提前上完时，学期后面那几周的假期仍然存在。
    // 只按"排课时碰到的"算，会把期中考/期末周误标成弹性周——那是粉饰。
    const holidayWeeks = (spec.skipWeeks ?? [])
      .filter(item => item.week >= 1 && item.week <= spec.termWeeks)
      .map(item => ({ week: item.week, reason: item.reason }))
      .sort((a, b) => a.week - b.week);
    const holiday = new Set(holidayWeeks.map(item => item.week));
    const flexWeeks = Array.from({ length: spec.termWeeks }, (_, index) => index + 1)
      .filter(week => !used.has(week) && !holiday.has(week));
    terms.push({
      spec,
      schedule,
      flexWeeks,
      holidayWeeks,
      lessons: schedule.entries.length,
      minutes: schedule.entries.reduce((sum, entry) => sum + entry.minutes, 0),
    });
  }

  // 学期之间不能重叠（秋季的最后一周不能晚于春季的第一周）
  const ordered = [...terms].sort((a, b) => dayOf(a.spec.startDate) - dayOf(b.spec.startDate));
  for (let index = 1; index < ordered.length; index += 1) {
    const before = ordered[index - 1]!;
    const after = ordered[index]!;
    const beforeEnd = dayOf(termEndDate(before.spec));
    if (dayOf(after.spec.startDate) <= beforeEnd) {
      problems.push(`${before.spec.id} 与 ${after.spec.id} 日期重叠：${after.spec.startDate} 早于 ${termEndDate(before.spec)}`);
    }
    if (parseDate(after.spec.startDate) <= parseDate(before.spec.startDate)) problems.push(`${after.spec.id} 的开始日期必须晚于 ${before.spec.id}`);
  }

  return {
    year: config.year,
    terms: ordered,
    lessons: terms.reduce((sum, term) => sum + term.lessons, 0),
    minutes: terms.reduce((sum, term) => sum + term.minutes, 0),
    scheduledWeeks: terms.reduce((sum, term) => sum + term.schedule.weeks, 0),
    flexWeeks: terms.reduce((sum, term) => sum + term.flexWeeks.length, 0),
    problems,
  };
}

/** 某一周两个学期各上什么（按"学年内第几周"可以看出来冲突） */
export function weekLookup(plan: YearPlan, termId: string, week: number): ScheduleEntry | undefined {
  return plan.terms.find(term => term.spec.id === termId)?.schedule.entries.find(entry => entry.week === week);
}

/** 某个学期的周次分布：排课 / 放假 / 弹性 三类必须刚好铺满 1..termWeeks */
export function weekBreakdown(term: TermPlan): { used: number[]; holiday: number[]; flex: number[]; complete: boolean } {
  const used = term.schedule.entries.map(entry => entry.week);
  const holiday = term.holidayWeeks.map(item => item.week);
  const flex = [...term.flexWeeks];
  const all = [...used, ...holiday, ...flex].sort((a, b) => a - b);
  const expected = Array.from({ length: term.spec.termWeeks }, (_, index) => index + 1);
  return { used, holiday, flex, complete: JSON.stringify(all) === JSON.stringify(expected) };
}

/** 一句话总结：只说数得清的事实，不评价排得好不好 */
export function yearLine(plan: YearPlan): string {
  const parts = [`${plan.year}：${plan.terms.length} 个学期 · ${plan.lessons} 节课 · ${plan.minutes} 分钟`];
  parts.push(`${plan.scheduledWeeks} 周有课，${plan.flexWeeks} 周弹性`);
  if (plan.problems.length > 0) parts.push(`问题 ${plan.problems.length} 条`);
  return parts.join('　·　');
}
