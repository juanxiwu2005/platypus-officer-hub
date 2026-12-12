import type { OrgSettings, ReminderRule, ReminderRuleAnchor } from "../data/types"
import { DEFAULT_REMINDER_TIMELINE, DEFAULT_REMINDERS_PER_TASK, REMINDER_STAGES, reminderTimelineOf, stagesFromCap } from "../data/settingsDefaults"
import { addDays, fromISO } from "../lib/dates"
import { onOrBefore, shiftWork } from "../engine/calendar"

export const MAX_REMINDER_RULES = 20
export const MAX_REMINDER_OFFSET = 30
export const MAX_PERSONAL_DELAY = 14

export const REMINDER_ANCHORS = {
  created: "When the task is created",
  latest_start: "Latest start",
  before_due: "Before the due date",
  due: "Due day if unfinished",
  overdue: "After the due date if unfinished",
} satisfies Record<ReminderRuleAnchor, string>

export const validPersonalDelay = (n: unknown): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= MAX_PERSONAL_DELAY

export const personalDelay = (n: unknown): number => validPersonalDelay(n) ? n : 0

export function reminderRulesProblem(value: unknown): string | null {
  if (!Array.isArray(value) || value.length > MAX_REMINDER_RULES) return "Choose up to 20 reminders."
  const ids = new Set<string>()
  const single = new Set<ReminderRuleAnchor>()
  for (const rule of value as ReminderRule[]) {
    if (!rule || typeof rule.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(rule.id) || ids.has(rule.id)
      || !Object.hasOwn(REMINDER_ANCHORS, rule.anchor)) return "Choose a valid reminder rule."
    const adjustable = rule.anchor === "before_due" || rule.anchor === "overdue"
    if (!Number.isInteger(rule.days) || (adjustable ? rule.days < 1 || rule.days > MAX_REMINDER_OFFSET : rule.days !== 0)) return "Choose a valid reminder offset."
    if (!adjustable && single.has(rule.anchor)) return "Add this reminder only once."
    ids.add(rule.id)
    single.add(rule.anchor)
  }
  return null
}

export function defaultReminderRules(count = DEFAULT_REMINDERS_PER_TASK): ReminderRule[] {
  const first: ReminderRule = { id: "created", anchor: "created", days: 0 }
  const start: ReminderRule = { id: "latest-start", anchor: "latest_start", days: 0 }
  const due: ReminderRule = { id: "due", anchor: "due", days: 0 }
  if (count === 1) return [first]
  return count === 2 ? [first, due] : [first, start, due]
}

/** Count backward from the saved deadline without moving it or changing the club plan. */
export function latestStartWithExtraDays(due: string, workDays: number, extraDays: number): string {
  return shiftWork(onOrBefore(due), -(Math.max(0, Math.ceil(workDays)) + extraDays))
}

export function reminderRulesOf(settings: Pick<OrgSettings, "reminderRules" | "reminderTimeline" | "maxRemindersPerTask">, server = false): ReminderRule[] {
  if (settings.reminderRules && !reminderRulesProblem(settings.reminderRules)) return settings.reminderRules
  const t = reminderTimelineOf(settings)
  const standard = DEFAULT_REMINDER_TIMELINE
  const legacyStages = settings.maxRemindersPerTask === DEFAULT_REMINDERS_PER_TASK ? standard.stages : stagesFromCap(settings.maxRemindersPerTask)
  if (server && t.nudgeDays === standard.nudgeDays && t.checkDays === standard.checkDays && t.overdueDays === standard.overdueDays
    && REMINDER_STAGES.every(stage => t.stages[stage] === legacyStages[stage])) return defaultReminderRules(settings.maxRemindersPerTask)
  const rules: ReminderRule[] = []
  if (t.stages.start) rules.push({ id: "latest-start", anchor: "latest_start", days: 0 })
  if (t.stages.nudge) rules.push({ id: "before-due", anchor: "before_due", days: t.nudgeDays })
  if (t.stages.club) rules.push({ id: "due", anchor: "due", days: 0 })
  if (t.stages.over) rules.push({ id: "overdue", anchor: "overdue", days: t.overdueDays })
  return rules
}

export interface ReminderDates { created: string | null; latestStart: string | null; due: string | null; delay: number }

export function latestStartReminder(dates: ReminderDates): string | null {
  const day = dates.latestStart && addDays(dates.latestStart, dates.delay)
  return day && (!dates.due || day <= dates.due) ? day : null
}

export function reminderDate(rule: ReminderRule, dates: ReminderDates): string | null {
  switch (rule.anchor) {
    case "created": return dates.created
    case "latest_start": return latestStartReminder(dates)
    case "due": return dates.due
    case "before_due": {
      const day = dates.due && addDays(dates.due, -rule.days)
      return day && (!dates.created || day >= dates.created) ? day : null
    }
    case "overdue": return dates.due && addDays(dates.due, rule.days)
  }
}

export function datedReminderRules(rules: readonly ReminderRule[], dates: ReminderDates) {
  return rules.flatMap(rule => {
    const day = reminderDate(rule, dates)
    return day ? [{ rule, day }] : []
  }).sort((a, b) => a.day.localeCompare(b.day) || a.rule.id.localeCompare(b.rule.id))
}

export const REMINDER_EXAMPLE = { created: "2026-10-12", latestStart: "2026-10-16", due: "2026-10-20", delay: 0 } satisfies ReminderDates
export const weekday = (date: string) => new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(fromISO(date))
