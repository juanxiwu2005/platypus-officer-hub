import { MAX_EARLY_DAYS, earlyDays } from "../../lib/ownDates"
import { reminderTimeOf, type ReminderTime } from "../../reminders/dailyEmail"
import type { MyFields } from "./MyPreferencesForm"

/**
 * My preferences › Schedule (Juanxi 2026-12-12): two plain settings that save with the rest of My preferences.
 * - How many working days early to be reminded to start (Person.daysEarly). The number moves the latest start of this member's own
 *   tasks that many working days earlier, in every view; the due date stays as set when the task was created (src/lib/ownDates.ts).
 * - When the member's one daily reminder email arrives, morning or evening (Person.remindAt, the same field onboarding sets).
 */
export function MySchedule({ value, set, editable }: { value: MyFields; set: (patch: Partial<MyFields>) => void; editable: boolean }) {
  const days = earlyDays(value)
  const whole = (text: string) => Math.max(0, Math.min(MAX_EARLY_DAYS, Math.floor(Number(text)) || 0))
  return <fieldset className="my-group form-stack" disabled={!editable} aria-label="Schedule">
    <h3>Schedule</h3>
    <label data-testid="my-early-days">Remind me to start this many working days early
      <input type="number" inputMode="numeric" min={0} max={MAX_EARLY_DAYS} step={1} value={days} onChange={event => set({ daysEarly: whole(event.target.value) })} />
    </label>
    <p className="st-line">0 means on the last day you can still start.</p>
    <label data-testid="my-reminder-time">My daily reminder email arrives
      <select value={reminderTimeOf(value)} onChange={event => set({ remindAt: event.target.value as ReminderTime })}>
        <option value="morning">In the morning</option>
        <option value="evening">In the evening</option>
      </select>
    </label>
  </fieldset>
}
