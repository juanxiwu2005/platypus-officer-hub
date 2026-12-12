import { useStore, useViewer } from "../../data/store"
import { blockedReason, can } from "../../data/capabilities"
import { profilePatch } from "../../data/settings"
import { useServerSession } from "../../server/session"
import { RoleCard } from "../SettingsForms"
import { AppearanceSetting } from "./AppearanceSetting"
import { ProfileFields, myFields, type MyFields } from "./MyPreferencesForm"
import { MySchedule } from "./MySchedule"
import { SettingsSection } from "./SettingsSection"
import { changedFields, useSectionSave } from "./useSectionSave"

/**
 * Which parts of My preferences a person sees, and whether they can change them (Settings overhaul ③B, "Tabs"). The schedule is
 * for current officers, and extra days are unavailable to advisors.
 */
export function myView(person: { incomingFor?: string; leftOn?: string | null }, fn: string | undefined) {
  const former = !!person.leftOn, incoming = !former && !!person.incomingFor
  return { former, incoming, schedule: !former && !incoming, buffer: !former && !incoming && fn !== "advisor", appearance: !former }
}
export const AFTER_HANDOVER = "You can change these after your handover."

/**
 * Settings › My preferences: About Me, Schedule, Appearance and Data. Profile and
 * Schedule save with saveProfile through useSectionSave.
 * Removed on 2026-12-05 and kept as stored: "Messages from officers reach me by" (§9a), Busy weeks (§9b, §11.4) and the reminder time
 * (§11.19). Only the parts that apply are shown: an incoming officer reads Profile (the reducer refuses their changes until the handover),
 * a former officer sees Profile and Data, an advisor has no extra days.
 */
export default function MySettings() {
  const { person } = useViewer()
  return <MyPreferences key={person.id} />
}

function MyPreferences() {
  const { state, confirmSave, exportData } = useStore()
  const { person, role } = useViewer()
  const server = useServerSession()
  const exportAllowed = !server?.test?.actingAs
  // On the server the email is the account's own: the signed-in email for their own seat, the stored one while viewing as someone else.
  const signInEmail = server ? (server.test?.actingAs ? person.email : server.email?.trim() || person.email) : null
  const view = myView(person, role?.fn)
  const editable = can(state, "profile.editOwn")
  const { value, set, status } = useSectionSave<MyFields>({
    saved: myFields(profilePatch(person)), recoveryKey: editable ? "about-me" : undefined,
    save: (fields, before) => confirmSave({ type: "saveProfile", personId: person.id, patch: changedFields(before, fields), fieldsOnly: true }),
  })
  const change = (patch: Partial<MyFields>) => set(v => ({ ...v, ...patch }))
  const props = { value, set: change }
  const note = view.incoming ? AFTER_HANDOVER : editable ? null : blockedReason(state, "profile.editOwn")
  return <SettingsSection title="My preferences" testId="my-settings" status={editable ? status : undefined}>
    {note && <p className="st-readonly" data-testid="my-read-only">{note}</p>}
    <fieldset className="my-group form-stack" disabled={!editable} aria-label="About Me">
      <h3>About Me</h3>
      <RoleCard state={state} personId={person.id} />
      <ProfileFields {...props} signInEmail={signInEmail} />
    </fieldset>
    {view.schedule && <MySchedule {...props} editable={editable} showBuffer={view.buffer} />}
    {view.appearance && <div className="my-group form-stack"><AppearanceSetting /></div>}
    <div className="my-group form-stack">
      <h3>Data</h3>
      <div className="action-row"><button type="button" className="btn" data-testid="export-data" disabled={!exportAllowed} onClick={exportData}>Export my data</button></div>
    </div>
  </SettingsSection>
}
