import { useState } from "react"
import { Link } from "react-router-dom"
import { useStore, useViewer } from "../../data/store"
import { blockedReason, can } from "../../data/capabilities"
import { profilePatch } from "../../data/settings"
import { personalBuffer } from "../../engine/schedule"
import { RoleCard } from "../SettingsForms"
import { Info } from "../ui"
import { AppearanceSetting } from "./AppearanceSetting"
import CalendarSync from "./CalendarSync"
import { ExtraDaysFields, ProfileFields, myFields, type MyFields } from "./MyPreferencesForm"
import { SettingsSection } from "./SettingsSection"
import { useSectionSave } from "./useSectionSave"

/**
 * Which parts of My preferences a person sees, and whether they can change them (Settings overhaul ③B, "Tabs"). Calendar sync and the
 * schedule are for current officers; extra days not for an advisor.
 */
export function myView(person: { incomingFor?: string; leftOn?: string | null }, fn: string | undefined) {
  const former = !!person.leftOn, incoming = !former && !!person.incomingFor
  return { former, incoming, schedule: !former && !incoming, buffer: !former && !incoming && fn !== "advisor", appearance: !former }
}
export const AFTER_HANDOVER = "You can change these after your handover."

/**
 * Settings › My preferences: Calendar sync (open, near the top: DECISIONS.md §9c), Profile, Schedule, Appearance and Data. Profile and
 * Schedule save with saveProfile through useSectionSave; the calendar link saves on its own (saveCalendarLink).
 * Removed on 2026-12-05 and kept as stored: "Messages from officers reach me by" (§9a), Busy weeks (§9b, §11.4) and the reminder time
 * (§11.19). Only the parts that apply are shown: an incoming officer reads Profile (the reducer refuses their changes until the handover),
 * a former officer sees Profile and Data, an advisor has no extra days.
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
    // Only these fields change; everything else in the profile (channels, reminder time, busy weeks, free times, notes) is taken as saved right now.
    save: fields => trySave({ type: "saveProfile", personId: person.id, patch: { ...profilePatch(state.people.find(p => p.id === person.id) ?? person), ...fields } }),
  })
  const change = (patch: Partial<MyFields>) => set(v => ({ ...v, ...patch }))
  const props = { value, set: change }
  const note = view.incoming ? AFTER_HANDOVER : editable ? null : blockedReason(state, "profile.editOwn")
  const [keepFailed, setKeepFailed] = useState(false)
  const bufferDays = personalBuffer(state, person).days   // the engine's number; only this officer sees it

  return <SettingsSection title="My preferences" testId="my-settings" status={editable ? status : undefined}>
    {note && <p className="st-readonly" data-testid="my-read-only">{note}</p>}
    {view.schedule && <CalendarSync disabled={!editable} />}
    <fieldset className="my-group form-stack" disabled={!editable} aria-label="Profile">
      <h3>Profile</h3>
      <RoleCard state={state} personId={person.id} />
      <ProfileFields {...props} />
    </fieldset>
    {view.schedule && <fieldset className="my-group form-stack" disabled={!editable} aria-label="Schedule">
      <h3>Schedule</h3>
      {view.buffer && <div className="form-stack tight" data-testid="my-extra-days">
        <h4>Extra days <Info label="About extra days">Private planning time added before your own tasks. Only you see it; it never counts against you.</Info></h4>
        <ExtraDaysFields {...props} />
        <p className="small" data-testid="my-buffer">Private: {bufferDays} extra {bufferDays === 1 ? "day" : "days"}.</p>
        <label className="check-label"><input type="checkbox" checked={person.retainBufferAtHandoff ?? false} onChange={e => setKeepFailed(!tryDispatch({ type: "handoffAction", action: { kind: "retainBuffer", keep: e.target.checked } }))} />Keep my extra days when I hand off ({role?.displayName})</label>
        {keepFailed && <p role="status" className="save-status err">Could not save this choice.</p>}
      </div>}
      <p className="small">Free weekly times: <Link to="/team" data-testid="my-free-times">set them in Team › Meeting time</Link></p>
    </fieldset>}
    {view.appearance && <div className="my-group form-stack"><AppearanceSetting /></div>}
    <div className="my-group form-stack">
      <h3>Data</h3>
      <div className="action-row"><button type="button" className="btn" data-testid="export-data" onClick={exportData}>Export my data</button></div>
    </div>
  </SettingsSection>
}
