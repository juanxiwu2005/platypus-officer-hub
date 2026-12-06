import { useStore, useViewer } from "../../data/store"
import { blockedReason, can } from "../../data/capabilities"
import { profilePatch } from "../../data/settings"
import { RoleCard } from "../SettingsForms"
import { AppearanceSetting } from "./AppearanceSetting"
import CalendarSync from "./CalendarSync"
import { ProfileFields, myFields, type MyFields } from "./MyPreferencesForm"
import { MySchedule } from "./MySchedule"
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
 * Settings › My preferences: About Me, Schedule, Calendar sync, Appearance and Data. Profile and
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
  const { state, trySave, exportData } = useStore()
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
  return <SettingsSection title="My preferences" testId="my-settings" status={editable ? status : undefined}>
    {note && <p className="st-readonly" data-testid="my-read-only">{note}</p>}
    <fieldset className="my-group form-stack" disabled={!editable} aria-label="About Me">
      <h3>About Me</h3>
      <RoleCard state={state} personId={person.id} />
      <ProfileFields {...props} />
    </fieldset>
    {view.schedule && <MySchedule {...props} editable={editable} showBuffer={view.buffer} />}
    {view.schedule && <CalendarSync disabled={!editable} />}
    {view.appearance && <div className="my-group form-stack"><AppearanceSetting /></div>}
    <div className="my-group form-stack">
      <h3>Data</h3>
      <div className="action-row"><button type="button" className="btn" data-testid="export-data" onClick={exportData}>Export my data</button></div>
    </div>
  </SettingsSection>
}
