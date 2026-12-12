import type { OrgSettings, ReminderRule, ReminderRuleAnchor } from "../data/types"
import { reminderTimelineOf } from "../data/settingsDefaults"
import { addDays, fromISO } from "../lib/dates"

export const MAX_REMINDER_RULES = 20
export const MAX_REMINDER_OFFSET = 30
/**
 * The former latest-start reminder delay (Person.latestStartReminderDelay). Saved data and the saveReminderDelay action still accept
 * it, but no reminder reads it any more (Juanxi 2026-12-12): a member's extra days move the latest start itself.
 */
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

/**
 * The club's default reminders (Juanxi 2026-12-12): three emails to the task's owner. (1) The day the task is created or assigned to
 * them; (2) on the latest start day, which the rule engine sets as the due date minus the days of work and the owner's extra days;
 * (3) on the due date, only if the task is unfinished (the engine never reminds about a finished task). Onboarding's "1, 2 or 3
 * reminders" writes the first one, two or three of these (defaultReminderRules).
 */
export const DEFAULT_REMINDER_RULES: readonly ReminderRule[] = [
  { id: "created", anchor: "created", days: 0 },
  { id: "latest-start", anchor: "latest_start", days: 0 },
  { id: "due", anchor: "due", days: 0 },
]
/** The first `count` default reminders (1 to 3), as onboarding saves them with saveClubRules. */
export const defaultReminderRules = (count: number): ReminderRule[] =>
  DEFAULT_REMINDER_RULES.slice(0, Math.max(1, Math.min(DEFAULT_REMINDER_RULES.length, Math.floor(count) || 1))).map(rule => ({ ...rule }))
/**
 * The default before 2026-12-12: latest start, three days before Due, Due day and three days overdue, which every club got from the
 * recommended timeline. A club whose reminders are still exactly this, saved or derived, reads the new default. Rules a president
 * adds get random ids, so a club that edited its reminders never matches, and the move happens once without rewriting saved data.
 */
export const LEGACY_DEFAULT_REMINDER_RULES: readonly ReminderRule[] = [
  { id: "latest-start", anchor: "latest_start", days: 0 },
  { id: "before-due", anchor: "before_due", days: 3 },
  { id: "due", anchor: "due", days: 0 },
  { id: "overdue", anchor: "overdue", days: 3 },
]
const sameRules = (a: readonly ReminderRule[], b: readonly ReminderRule[]) =>
  a.length === b.length && a.every((rule, i) => rule.id === b[i].id && rule.anchor === b[i].anchor && rule.days === b[i].days)
const current = (rules: ReminderRule[]): ReminderRule[] => sameRules(rules, LEGACY_DEFAULT_REMINDER_RULES) ? DEFAULT_REMINDER_RULES.map(rule => ({ ...rule })) : rules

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

/**
 * The club's reminder rules: the saved ones, or for a club that never saved any, the ones its stage switches meant. Either way, a
 * club still on the old default reads the new one (DEFAULT_REMINDER_RULES).
 */
export function reminderRulesOf(settings: Pick<OrgSettings, "reminderRules" | "reminderTimeline" | "maxRemindersPerTask">): ReminderRule[] {
  if (settings.reminderRules && !reminderRulesProblem(settings.reminderRules)) return current(settings.reminderRules)
  const t = reminderTimelineOf(settings)
  const rules: ReminderRule[] = []
  if (t.stages.start) rules.push({ id: "latest-start", anchor: "latest_start", days: 0 })
  if (t.stages.nudge) rules.push({ id: "before-due", anchor: "before_due", days: t.nudgeDays })
  if (t.stages.club) rules.push({ id: "due", anchor: "due", days: 0 })
  if (t.stages.over) rules.push({ id: "overdue", anchor: "overdue", days: t.overdueDays })
  return current(rules)
}

/** A task's dates for its reminders. `created` is the day it reached its current owner. */
export interface ReminderDates { created: string | null; latestStart: string | null; due: string | null }

/** The latest-start reminder goes out on the latest start day, unless that falls after the due date. */
export function latestStartReminder(dates: ReminderDates): string | null {
  const day = dates.latestStart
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

export const REMINDER_EXAMPLE = { created: "2026-10-12", latestStart: "2026-10-16", due: "2026-10-20" } satisfies ReminderDates
export const weekday = (date: string) => new Intl.DateTimeFormat("en-US", { weekday: "long" }).format(fromISO(date))
