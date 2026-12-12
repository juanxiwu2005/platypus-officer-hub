import { EARLY_CHOICES, earlyDays, earlyLabel } from "../../lib/ownDates"
import type { MyFields } from "./MyPreferencesForm"

/**
 * My preferences › Schedule, one plain question (Juanxi 2026-12-12). The answer moves this member's own Due and every reminder the
 * club's timeline sends them that many working days earlier; the president keeps the club date (src/lib/ownDates.ts). It saves with
 * the rest of My preferences.
 */
export function MySchedule({ value, set, editable }: { value: MyFields; set: (patch: Partial<MyFields>) => void; editable: boolean }) {
  const days = earlyDays(value)
  return <fieldset className="my-group form-stack" disabled={!editable} aria-label="Schedule">
    <h3>Schedule</h3>
    <label data-testid="my-early-days">If a task is due Friday, when do you want it on your own calendar?
      <select value={days} onChange={event => set({ daysEarly: Number(event.target.value) })}>
        {EARLY_CHOICES.map(choice => <option key={choice} value={choice}>{earlyLabel(choice)}</option>)}
      </select>
    </label>
    <p className="small muted">Your reminder emails move with it. Your president still sees the club's date.</p>
  </fieldset>
}
