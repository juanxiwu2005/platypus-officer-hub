import { latestStartWithExtraDays, weekday } from "../../reminders/timing"
import type { MyFields } from "./MyPreferencesForm"

const exampleDue = "2026-12-18"

export function MySchedule({ value, set, editable }: {
  value: MyFields; set: (patch: Partial<MyFields>) => void; editable: boolean
}) {
  const extra = value.latestStartExtraWorkdays ?? 0
  return <fieldset className="my-group form-stack" disabled={!editable} aria-label="Schedule">
    <h3>Schedule</h3>
    <label>How many extra workdays would you like before you need to start?
      <select value={extra} onChange={event => set({ latestStartExtraWorkdays: Number(event.target.value) })}>
        {Array.from({ length: 6 }, (_, days) => <option key={days} value={days}>{days} extra {days === 1 ? "day" : "days"}</option>)}
      </select>
    </label>
    <p className="small" data-testid="my-reminder-date">For a one-day task due Friday, your start reminder would be {weekday(latestStartWithExtraDays(exampleDue, 1, extra))}. The task is still due Friday.</p>
  </fieldset>
}
