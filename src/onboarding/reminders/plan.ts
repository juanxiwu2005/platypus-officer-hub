import type { ClubRules } from "../../data/settings"
import type { ReminderEmailConsent, ReminderRule } from "../../data/types"
import { PRIVACY_POLICY_VERSION } from "../../server/client/consent"

/**
 * What the president's Reminders step saves (Juanxi, 2026-12-12; the shape agreed with the Reminders work). Choosing N reminders per task
 * keeps the first N of these, in this order: when the task is assigned, on the last day to start, and on the due day if it is unfinished.
 */
export const SETUP_REMINDER_RULES: readonly ReminderRule[] = [
  { id: "created", anchor: "created", days: 0 },
  { id: "latest-start", anchor: "latest_start", days: 0 },
  { id: "due", anchor: "due", days: 0 },
]
export type ReminderCount = 1 | 2 | 3
export const REMINDER_COUNTS: readonly ReminderCount[] = [1, 2, 3]
export const DEFAULT_REMINDER_COUNT: ReminderCount = 3

export const rulesFor = (count: ReminderCount): ReminderRule[] => SETUP_REMINDER_RULES.slice(0, count).map(rule => ({ ...rule }))
/** The club rules the step saves in one saveClubRules: reminders sent automatically, by email, with the chosen rules. */
export const setupClubRules = (count: ReminderCount): Partial<ClubRules> => ({ reminderMode: "auto_email", reminderRules: rulesFor(count) })
/** The choice a club's saved rules match exactly, or null when they were set some other way (for example in Settings). */
export function countOf(rules: readonly ReminderRule[] | undefined): ReminderCount | null {
  if (!rules) return null
  return REMINDER_COUNTS.find(n => JSON.stringify(rules) === JSON.stringify(rulesFor(n))) ?? null
}
/** The reminder-email consent ticked at `at`, under the current Privacy Policy (the same record the officer's Done step saves). */
export const reminderEmailConsent = (at: string): ReminderEmailConsent => ({ at, policyVersion: PRIVACY_POLICY_VERSION })
