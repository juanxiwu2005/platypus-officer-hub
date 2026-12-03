import { Suspense, lazy, useState } from "react"
import { Link } from "react-router-dom"
import { useStore, useViewer } from "../../data/store"
import { blockedReason, can } from "../../data/capabilities"
import { profilePatch } from "../../data/settings"
import { effectiveReminderMode, PERSON_WEEKLY_EMAIL_LIMIT } from "../../data/settingsDefaults"
import { REMINDER_MODE_COPY } from "../../data/reminderMode"
import { personalBuffer } from "../../engine/schedule"
import { RoleCard } from "../SettingsForms"
import { Info } from "../ui"
import { AppearanceSetting } from "./AppearanceSetting"
import { BusyWeeks, ExtraDaysFields, NotificationFields, ProfileFields, myFields, type MyFields } from "./MyPreferencesForm"
import { SettingsSection } from "./SettingsSection"
import { useSectionSave } from "./useSectionSave"

// Calendar sync (calendar option C, 2026-12-02): its own chunk, loaded when its group opens.
const CalendarSync = lazy(() => import("./CalendarSync"))

/** Which parts of My preferences a person sees, and whether they can change them (Settings overhaul ③B, "Tabs"). */
export function myView(person: { incomingFor?: string; leftOn?: string | null }, fn: string | undefined) {
  const former = !!person.leftOn, incoming = !former && !!person.incomingFor
  return { former, incoming, notifications: !former, schedule: !former && !incoming, buffer: !former && !incoming && fn !== "advisor", appearance: !former }
}
export const AFTER_HANDOVER = "You can change these after your handover."

/**
 * Settings › My preferences: Profile, Notifications, Schedule, Appearance and Data, saved with saveProfile through useSectionSave.
 * Only the parts that apply are shown: an incoming officer reads Profile and Notifications (the reducer refuses their changes until the
 * handover), a former officer sees Profile and Data, an advisor has no extra days or busy weeks.
 */
export default function MySettings() {
  const { person } = useViewer()
  return <MyPreferences key={person.id} />
}

function MyPreferences() {
  const { state, trySave, tryDispatch, exportData } = useStore()
  const { person, role } = useViewer()
  const view = myView(person, role?.fn)
  const editable = can(state, "profile.editOwn")
  const { value, set, status } = useSectionSave<MyFields>({
    saved: myFields(profilePatch(person)),
    // Only these fields change; everything else in the profile (free times, notes) is taken as saved right now.
    save: fields => trySave({ type: "saveProfile", personId: person.id, patch: { ...profilePatch(state.people.find(p => p.id === person.id) ?? person), ...fields } }),
  })
  const change = (patch: Partial<MyFields>) => set(v => ({ ...v, ...patch }))
  const props = { value, set: change }
  const note = view.incoming ? AFTER_HANDOVER : editable ? null : blockedReason(state, "profile.editOwn")
  const [keepFailed, setKeepFailed] = useState(false)
  const bufferDays = personalBuffer(state, person).days   // the engine's number; only this officer sees it
  const mode = REMINDER_MODE_COPY.options[effectiveReminderMode(state.org.settings)].title

  return <SettingsSection title="My preferences" testId="my-settings" status={editable ? status : undefined}>
    {note && <p className="st-readonly" data-testid="my-read-only">{note}</p>}
    <fieldset className="my-group form-stack" disabled={!editable} aria-label="Profile">
      <h3>Profile</h3>
      <RoleCard state={state} personId={person.id} />
      <ProfileFields {...props} />
    </fieldset>
    {view.notifications && <fieldset className="my-group form-stack" disabled={!editable} aria-label="Notifications">
      <h3>Notifications <Info label="About quiet hours">Quiet hours are 10 pm to 8 am, Arizona time. This demo records reminders locally.</Info></h3>
      <NotificationFields {...props} />
      <p className="small muted" data-testid="my-club-reminders">Club reminders: {mode} · at most {PERSON_WEEKLY_EMAIL_LIMIT} a week per person.</p>
    </fieldset>}
    {view.schedule && <fieldset className="my-group form-stack" disabled={!editable} aria-label="Schedule">
      <h3>Schedule</h3>
      {view.buffer && <>
        <h4>Busy weeks</h4>
        <BusyWeeks {...props} />
        <div className="form-stack tight" data-testid="my-extra-days">
          <h4>Extra days <Info label="About extra days">Private planning time added before your own tasks. Only you see it; it never counts against you.</Info></h4>
          <ExtraDaysFields {...props} />
          <p className="small" data-testid="my-buffer">Private: {bufferDays} extra {bufferDays === 1 ? "day" : "days"}.</p>
          <label className="check-label"><input type="checkbox" checked={person.retainBufferAtHandoff ?? false} onChange={e => setKeepFailed(!tryDispatch({ type: "handoffAction", action: { kind: "retainBuffer", keep: e.target.checked } }))} />Keep my extra days when I hand off ({role?.displayName})</label>
          {keepFailed && <p role="status" className="save-status err">Could not save this choice.</p>}
        </div>
      </>}
      <p className="small">Free weekly times: <Link to="/team" data-testid="my-free-times">set them in Team › Meeting time</Link></p>
      <details className="more"><summary>Calendar sync</summary>
        <Suspense fallback={<p>Loading calendar sync…</p>}><CalendarSync /></Suspense>
      </details>
    </fieldset>}
    {view.appearance && <div className="my-group form-stack"><AppearanceSetting /></div>}
    <div className="my-group form-stack">
      <h3>Data</h3>
      <div className="action-row"><button type="button" className="btn" data-testid="export-data" onClick={exportData}>Export my data</button></div>
    </div>
  </SettingsSection>
}
