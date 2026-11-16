/**
 * 学期周历：把课程排到具体周次与日期。
 *
 * 为什么必须由脚本算，而不是让教研组手填：
 *   14 节课、节节有假周，手排一次就会错一格；而且一改起始日期全表都要重排。
 *
 * 三条规则：
 *   1. 只用「起始日期 + 每周课次」推日期，**不做时区换算**（用 UTC，避免跨机器差一天）
 *   2. 放假/考试周整体跳过：内容不压缩，只往后推
 *   3. 排不进去就明确报错，不静默丢课
 */

export interface SkipWeek { readonly week: number; readonly reason: string }
export interface ScheduleConfig {
  readonly version: 'nodon-schedule@1';
  readonly term: string;
  /** 第一天上课的日期，YYYY-MM-DD */
  readonly startDate: string;
  /** 每周几上课：1=周一 … 7=周日 */
  readonly weekday: number;
  readonly lessonsPerWeek: number;
  /** 一个学期最多多少周（缺省 22）。排不进去就报错，不静默丢课 */
  readonly maxWeeks?: number;
  readonly skipWeeks?: readonly SkipWeek[];
}
export interface LessonRef { readonly unitId: string; readonly unitTitle: string; readonly lessonId: string; readonly title: string; readonly minutes: number }
export interface ScheduleEntry {
  readonly index: number;
  readonly week: number;
  readonly date: string;
  readonly weekday: number;
  readonly unitId: string;
  readonly lessonId: string;
  readonly title: string;
  readonly minutes: number;
}
export interface ScheduleResult {
  readonly term: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly weeks: number;
  readonly entries: readonly ScheduleEntry[];
  readonly skipped: readonly (SkipWeek & { readonly date: string })[];
  readonly problems: readonly string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** YYYY-MM-DD → UTC 时间戳（不做时区换算，纯日期算术） */
export function parseDate(text: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match === null) throw new Error(`E_SCHEDULE_DATE ${text}`);
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
  const stamp = Date.UTC(year, month - 1, day);
  const check = new Date(stamp);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new Error(`E_SCHEDULE_DATE ${text}`);
  }
  return stamp;
}
export function formatDate(stamp: number): string {
  const date = new Date(stamp);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}
/** 周几：1=周一 … 7=周日（UTC） */
export function weekdayOf(stamp: number): number {
  const day = new Date(stamp).getUTCDay();
  return day === 0 ? 7 : day;
}

export function buildSchedule(config: ScheduleConfig, lessons: readonly LessonRef[]): ScheduleResult {
  const problems: string[] = [];
  if (config.weekday < 1 || config.weekday > 7) problems.push(`weekday 必须是 1–7，实际 ${config.weekday}`);
  if (config.lessonsPerWeek < 1 || config.lessonsPerWeek > 5) problems.push(`lessonsPerWeek 必须是 1–5，实际 ${config.lessonsPerWeek}`);
  if (lessons.length === 0) problems.push('没有课要排');

  const start = parseDate(config.startDate);
  if (weekdayOf(start) !== config.weekday) {
    problems.push(`起始日期 ${config.startDate} 是周${weekdayOf(start)}，与配置的周${config.weekday} 不符`);
  }
  const skip = new Map<number, string>();
  for (const item of config.skipWeeks ?? []) skip.set(item.week, item.reason);

  const entries: ScheduleEntry[] = [];
  const skipped: (SkipWeek & { date: string })[] = [];
  let week = 1;
  let index = 0;
  // 上限：一个学期的现实周数（缺省 22 周）。
  // 之前用"课数 × 3"这种宽松上限，"排不下"永远触发不了，配置写错会静默少排。
  const maxWeeks = config.maxWeeks ?? 22;
  while (index < lessons.length && week <= maxWeeks) {
    const weekStart = start + (week - 1) * 7 * DAY_MS;
    const reason = skip.get(week);
    if (reason !== undefined) {
      skipped.push({ week, reason, date: formatDate(weekStart) });
      week += 1;
      continue;
    }
    for (let slot = 0; slot < config.lessonsPerWeek && index < lessons.length; slot += 1) {
      const lesson = lessons[index]!;
      const date = weekStart + slot * 2 * DAY_MS; // 同一周多节课：隔天，不排同一天
      entries.push({
        index: index + 1, week, date: formatDate(date), weekday: weekdayOf(date),
        unitId: lesson.unitId, lessonId: lesson.lessonId, title: lesson.title, minutes: lesson.minutes,
      });
      index += 1;
    }
    week += 1;
  }
  if (index < lessons.length) problems.push(`排不下：还有 ${lessons.length - index} 节课没排进去`);

  const last = entries[entries.length - 1];
  return {
    term: config.term, startDate: config.startDate,
    endDate: last === undefined ? config.startDate : last.date,
    weeks: entries.length === 0 ? 0 : last!.week,
    entries, skipped, problems,
  };
}

/** 从课程与课时包数据里抽出一份"要排的课"清单 */
export function lessonsFromCurriculum(curriculum: {
  readonly units: readonly { readonly unit: { readonly id: string; readonly title: string }; readonly lessons: readonly { readonly id: string; readonly title: string; readonly duration: number }[] }[];
}): LessonRef[] {
  const output: LessonRef[] = [];
  for (const entry of curriculum.units) {
    for (const lesson of entry.lessons) {
      output.push({ unitId: entry.unit.id, unitTitle: entry.unit.title, lessonId: lesson.id, title: lesson.title, minutes: lesson.duration });
    }
  }
  return output;
}

/** 教师看得懂的一行摘要 */
export function describeWeek(entry: ScheduleEntry): string {
  const weekdays = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  return `${entry.date}（${weekdays[entry.weekday] ?? ''}）第 ${entry.index} 节 · ${entry.title}`;
}
