import type { OrgSettings, ReminderStage, ReminderTimeline } from "../../data/types"
import type { ClubRules } from "../../data/settings"
import {
  CHECK_DAY_RANGE, CLUB_BUFFER_RANGE, DEFAULT_CLUB_BUFFER_DAYS, DEFAULT_REMINDER_TIMELINE, DEFAULT_TASK_DUE_DAYS, NUDGE_DAY_RANGE,
  OVERDUE_DAY_RANGE, RECOVERY_AFTER_OVERDUE_DAYS, REMINDER_STAGES, TASK_DUE_RANGE, clubTaskDueDays, reminderTimelineOf,
} from "../../data/settingsDefaults"
import { isBusinessDay, onOrBefore, shiftWork } from "../../engine/calendar"
import { addDays } from "../../lib/dates"

/*
 * The reminder timeline editor's state and date math (Settings redesign, DECISIONS §7b; prototype reminders/index.html, "tl-math").
 * Pure: no DOM, so it is tested on its own. One state drives both views, the diagram and the list below it. Every value is in its own
 * unit: `early` is working days before the ASU deadline (the club deadline, `clubBufferBusinessDays`), `start` and `nudge` are calendar
 * days before the club deadline (`start` is the task length, `taskDueDays`), `check` and `over` calendar days after it. The engine
 * reads the same settings (reminders/facts.ts reminderStagePlan, engine/followup.ts deadlineFollowupStages), so the dates shown are the
 * dates reminders use.
 */

export type TimelineKey = ReminderStage
export const TIMELINE_KEYS: readonly TimelineKey[] = REMINDER_STAGES
export interface TimelineValues { early: number; start: number; nudge: number; check: number; over: number; on: Record<TimelineKey, boolean> }
export type TimelineDates = Record<TimelineKey | "recovery", string>

/** The worked example (fictional, fixed dates, never the wall clock): an ASU deadline of Fri Jan 29 2027 (REVIEW §2). */
export const TIMELINE_EXAMPLE = { task: "Submit the room request", event: "Spring Speaker Night", owner: "Maya", seat: "Treasurer", asu: "2027-01-29" } as const

const clone = (v: TimelineValues): TimelineValues => ({ ...v, on: { ...v.on } })
export const RECOMMENDED_TIMELINE: TimelineValues = {
  early: DEFAULT_CLUB_BUFFER_DAYS, start: DEFAULT_TASK_DUE_DAYS, nudge: DEFAULT_REMINDER_TIMELINE.nudgeDays,
  check: DEFAULT_REMINDER_TIMELINE.checkDays, over: DEFAULT_REMINDER_TIMELINE.overdueDays, on: { ...DEFAULT_REMINDER_TIMELINE.stages },
}

/** The editor's values from the saved club rules. */
export function timelineFromSettings(s: Pick<OrgSettings, "clubBufferBusinessDays" | "taskDueDays" | "reminderTimeline" | "maxRemindersPerTask">): TimelineValues {
  const t = reminderTimelineOf(s)
  return { early: s.clubBufferBusinessDays, start: clubTaskDueDays(s), nudge: t.nudgeDays, check: t.checkDays, over: t.overdueDays, on: { ...t.stages } }
}
/** The club rules the editor saves. */
export function timelineRules(v: TimelineValues): Required<Pick<ClubRules, "clubBufferBusinessDays" | "taskDueDays">> & { reminderTimeline: ReminderTimeline } {
  return { clubBufferBusinessDays: v.early, taskDueDays: v.start, reminderTimeline: { nudgeDays: v.nudge, checkDays: v.check, overdueDays: v.over, stages: { ...v.on } } }
}

const field = (k: TimelineKey): "early" | "start" | "nudge" | "check" | "over" => k === "club" ? "early" : k
/** Stages before the club deadline count backwards from it. */
export const countsBack = (k: TimelineKey) => k === "start" || k === "nudge" || k === "club"
export const timelineValue = (v: TimelineValues, k: TimelineKey) => v[field(k)]

/** [min, max] of a stage in its own unit, given the others, so the handles never cross. */
export function timelineLimits(v: TimelineValues, k: TimelineKey): [number, number] {
  if (k === "club") return [CLUB_BUFFER_RANGE.min, CLUB_BUFFER_RANGE.max]
  if (k === "start") return [Math.max(TASK_DUE_RANGE.min, v.nudge + 1), TASK_DUE_RANGE.max]
  if (k === "nudge") return [NUDGE_DAY_RANGE.min, Math.min(NUDGE_DAY_RANGE.max, v.start - 1)]
  if (k === "check") return [CHECK_DAY_RANGE.min, Math.min(CHECK_DAY_RANGE.max, v.over - 1)]
  return [Math.max(OVERDUE_DAY_RANGE.min, v.check + 1), OVERDUE_DAY_RANGE.max]
}

/** Set a stage's value, kept within its limits (a whole number). */
export function setTimeline(v: TimelineValues, k: TimelineKey, n: number): TimelineValues {
  const [min, max] = timelineLimits(v, k)
  const next = clone(v)
  next[field(k)] = Math.min(max, Math.max(min, Math.round(n)))
  return next
}

/** The club deadline counts back from the ASU deadline in working days; start and nudge count back from it, check-in and overdue forward. */
export function timelineDates(v: TimelineValues, asu: string = TIMELINE_EXAMPLE.asu): TimelineDates {
  const club = shiftWork(asu, -v.early), over = addDays(club, v.over)
  return { start: addDays(club, -v.start), nudge: addDays(club, -v.nudge), club, check: addDays(club, v.check), over, recovery: addDays(over, RECOVERY_AFTER_OVERDUE_DAYS) }
}

/** Working days in (a, b]: the inverse of shiftWork(b, -n). */
export function workDaysBetween(a: string, b: string): number {
  let n = 0
  for (let x = addDays(a, 1); x <= b; x = addDays(x, 1)) if (isBusinessDay(x)) n++
  return n
}

/** Drop a stage on a day. The club deadline snaps to the working day on or before it, and never after the ASU deadline. */
export function moveTimelineTo(v: TimelineValues, k: TimelineKey, day: string, asu: string = TIMELINE_EXAMPLE.asu): TimelineValues {
  if (k === "club") return setTimeline(v, k, day >= asu ? 0 : workDaysBetween(onOrBefore(day), asu))
  const club = timelineDates(v, asu).club
  let offset = 0
  for (let x = club; x < day; x = addDays(x, 1)) offset++
  for (let x = club; x > day; x = addDays(x, -1)) offset--
  return setTimeline(v, k, countsBack(k) ? -offset : offset)
}

/** One step earlier (dir -1) or later (dir 1): a calendar day, or a working day for the club deadline. */
export function stepTimeline(v: TimelineValues, k: TimelineKey, dir: -1 | 1): TimelineValues {
  const now = timelineValue(v, k)
  return setTimeline(v, k, countsBack(k) ? now - dir : now + dir)
}

export const toggleStage = (v: TimelineValues, k: TimelineKey): TimelineValues => ({ ...clone(v), on: { ...v.on, [k]: !v.on[k] } })

/** How many settings differ from the recommended ones: each offset and each switch counts once. */
export function timelineChanges(v: TimelineValues): number {
  const offsets = (["early", "start", "nudge", "check", "over"] as const).filter(f => v[f] !== RECOMMENDED_TIMELINE[f]).length
  return offsets + TIMELINE_KEYS.filter(k => v.on[k] !== RECOMMENDED_TIMELINE.on[k]).length
}
/** Back to the recommended timeline. */
export const recommendedTimeline = (): TimelineValues => clone(RECOMMENDED_TIMELINE)

/** Greedy rows so labels never overlap: each item is an interval [a, b] in any unit; returns each item's row and the row count. */
export function packRows(items: readonly { a: number; b: number }[], gap = 0): { rows: number[]; count: number } {
  const ends: number[] = [], rows = new Array<number>(items.length)
  items.map((it, i) => ({ ...it, i })).sort((p, q) => p.a - q.a || p.i - q.i).forEach(it => {
    let r = ends.findIndex(e => e + gap <= it.a)
    if (r < 0) { r = ends.length; ends.push(it.b) }
    ends[r] = it.b
    rows[it.i] = r
  })
  return { rows, count: Math.max(1, ends.length) }
}
