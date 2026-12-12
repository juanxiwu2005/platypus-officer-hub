import { seedDemo } from "../data/seed"
import { reducer } from "../data/store"
import type { DemoState, ReminderMode, ReminderRule } from "../data/types"

/**
 * A club that kept the four older reminders (latest start, 3 days before due, due, 3 days overdue) as its own, edited rules, so they
 * are not read as the old default (Juanxi 2026-12-12: new clubs get created / latest start / due). The seed's Speaker Night tasks
 * are assigned on the demo day, so under the new default every owner gets a long "new task" email; these suites test how emails
 * are drafted, edited and recorded, so they keep the small plan of the older reminders: Maya 1 task, Jordan 3, Priya 1.
 */
export const OLDER_REMINDER_RULES: ReminderRule[] = [
  { id: "start-day", anchor: "latest_start", days: 0 },
  { id: "three-before", anchor: "before_due", days: 3 },
  { id: "due-day", anchor: "due", days: 0 },
  { id: "three-after", anchor: "overdue", days: 3 },
]

/** The seed club on its demo day (Sat Oct 31) with the older reminders, after "Enable updated reminders". */
export function olderRemindersClub(mode: ReminderMode | null = "review_then_auto"): DemoState {
  const s = seedDemo(undefined, "v2")
  return reducer({ ...s, org: { ...s.org, settings: { ...s.org.settings, reminderMode: mode ?? undefined, reminderRules: OLDER_REMINDER_RULES.map(rule => ({ ...rule })) } } }, { type: "upgradeReminderPlan" })
}
