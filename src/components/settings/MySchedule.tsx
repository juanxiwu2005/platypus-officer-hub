import { Link } from "react-router-dom"
import { useStore, useViewer } from "../../data/store"
import { personalBuffer } from "../../engine/schedule"
import { MAX_PERSONAL_DELAY, latestStartReminder, personalDelay, REMINDER_EXAMPLE, weekday } from "../../reminders/timing"
import { fmtLong } from "../../lib/dates"
import { SaveLine } from "./SettingsSection"
import { useSectionSave } from "./useSectionSave"
import { Info } from "../ui"
import { ExtraDaysFields, type MyFields } from "./MyPreferencesForm"

export function MySchedule({ value, set, editable, showBuffer }: {
  value: MyFields; set: (patch: Partial<MyFields>) => void; editable: boolean; showBuffer: boolean
}) {
  const { state, confirmSave } = useStore()
  const { person } = useViewer()
  const { value: delay, set: setDelay, status } = useSectionSave({
    saved: personalDelay(person.latestStartReminderDelay), recoveryKey: editable ? "reminder-delay" : undefined,
    save: days => confirmSave({ type: "saveReminderDelay", personId: person.id, days }),
  })
  const tasks = state.nodes.filter(node => node.ownerId === person.id && node.status !== "done" && node.latestStart && node.latestStart >= state.today)
    .sort((a, b) => a.latestStart!.localeCompare(b.latestStart!))
  const task = tasks[0]
  const dates = task ? { created: task.createdOn ?? null, latestStart: task.latestStart, due: task.clubDeadline, delay }
    : { ...REMINDER_EXAMPLE, delay }
  const reminder = latestStartReminder(dates)
  const bufferDays = personalBuffer(state, person).days
  return <fieldset className="my-group form-stack" disabled={!editable} aria-label="Schedule">
    <h3>Schedule</h3>
    {showBuffer && <div className="form-stack tight" data-testid="my-extra-days">
      <h4>Personal planning margin <Info label="About personal planning margin">Private planning time added before your own tasks. Only you see it; it never counts against you.</Info></h4>
      <ExtraDaysFields value={value} set={set} />
      <p className="small" data-testid="my-buffer">Private: {bufferDays} extra {bufferDays === 1 ? "day" : "days"}.</p>
    </div>}
    <label>Latest-start reminder delay <select value={delay} onChange={event => setDelay(Number(event.target.value), true)}>
      {Array.from({ length: MAX_PERSONAL_DELAY + 1 }, (_, days) => <option key={days} value={days}>{days} calendar {days === 1 ? "day" : "days"}</option>)}
    </select></label>
    <p className="small" data-testid="my-reminder-date">{task ? <>{task.title} · {reminder ? fmtLong(reminder) : "Delay passes the due date"}</> :
      <>Example · {reminder ? `${weekday(dates.latestStart!)} to ${weekday(reminder)}` : "Delay passes the due date"}</>} · <Link to="/settings?tab=reminders">Reminder timeline</Link></p>
    <SaveLine status={status} />
    <p className="small">Free weekly times: <Link to="/team" data-testid="my-free-times">set them in Team › Meeting time</Link></p>
  </fieldset>
}
