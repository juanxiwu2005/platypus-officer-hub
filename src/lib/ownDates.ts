import type { Person } from "../data/types"

/**
 * My preferences › Schedule (Juanxi 2026-12-12): "Remind me this many working days earlier than my latest start day."
 * A member's number moves the latest start of their own tasks earlier by that many working days, in every view (club plan, Tasks,
 * Task Details, reminders and forecast), because the rule engine dates it (src/engine/schedule.ts). The due date never moves: it
 * stays as set when the task was created. This replaces the earlier decision of the same day (commit 157d743) that moved a member's
 * own Due. Stored in Person.daysEarly; absent is 0, so the latest start is the due date minus the days of work.
 */
export const DEFAULT_EARLY_DAYS = 0
export const MAX_EARLY_DAYS = 10
export const validEarlyDays = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= MAX_EARLY_DAYS

/** Working days this person starts their own tasks earlier. */
export function earlyDays(person?: Pick<Person, "daysEarly"> | null): number {
  const days = person?.daysEarly
  return validEarlyDays(days) ? days : DEFAULT_EARLY_DAYS
}

/** When this person's one daily reminder email arrives (Person.reminderTime). Absent, or anything else, is the morning. */
export const REMINDER_TIMES = ["morning", "evening"] as const
export type ReminderTime = (typeof REMINDER_TIMES)[number]
export const reminderTimeOf = (person?: Pick<Person, "reminderTime"> | null): ReminderTime => person?.reminderTime === "evening" ? "evening" : "morning"
