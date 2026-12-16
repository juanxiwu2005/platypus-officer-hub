import { useState } from "react"
import { downloadText, useStore, useViewer } from "../../data/store"
import { blockedReason, can, isPresidentAs } from "../../data/capabilities"
import { profilePatch } from "../../data/settings"
import { useServerSession } from "../../server/session"
import { PRIVACY_POLICY_VERSION } from "../../server/client/consent"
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
 * Removed on 2026-12-05 and kept as stored: "Messages from officers reach me by" (§9a) and Busy weeks (§9b, §11.4). Only the parts that apply are shown: an incoming officer reads Profile (the reducer refuses their changes until the handover),
 * a former officer sees Profile and Data, an advisor has no extra days.
 */
export default function MySettings() {
  const { person } = useViewer()
  return <MyPreferences key={person.id} />
}

function MyPreferences() {
  const { state, confirmSave, confirmDispatch, exportData, serverBacked } = useStore()
  const { person, role } = useViewer()
  const server = useServerSession()
  const exportAllowed = !server?.test?.actingAs
  const backup = server?.clubBackup
  // The President's "Export my data" also downloads the whole club (Codex's /api/club/backup), beside the personal file.
  const clubBackup = useClubBackup(exportAllowed && backup && isPresidentAs(state) ? () => backup.prepareClubBackup() : null)
  const exportAll = () => {
    exportData()
    clubBackup?.download()
  }
  const view = myView(person, role?.fn)
  const editable = can(state, "profile.editOwn")
  const { value, set, status } = useSectionSave<MyFields>({
    saved: myFields(profilePatch(person)), recoveryKey: editable ? "about-me" : undefined,
    save: (fields, before) => confirmSave({ type: "saveProfile", personId: person.id, patch: changedFields(before, fields), fieldsOnly: true }),
  })
  const change = (patch: Partial<MyFields>) => set(v => ({ ...v, ...patch }))
  const props = { value, set: change }
  const [savingConsent, setSavingConsent] = useState(false)
  const [consentError, setConsentError] = useState(false)
  const updateConsent = async (allowed: boolean) => {
    setSavingConsent(true)
    setConsentError(false)
    try { setConsentError(!await confirmDispatch({ type: "setReminderEmailConsent", allowed })) }
    catch { setConsentError(true) }
    finally { setSavingConsent(false) }
  }
  const note = view.incoming ? AFTER_HANDOVER : editable ? null : blockedReason(state, "profile.editOwn")
  return <SettingsSection title="My preferences" testId="my-settings" status={editable ? status : undefined}>
    {note && <p className="st-readonly" data-testid="my-read-only">{note}</p>}
    <fieldset className="my-group form-stack" disabled={!editable} aria-label="About Me">
      <h3>About Me</h3>
      <RoleCard state={state} personId={person.id} />
      <ProfileFields {...props} />
    </fieldset>
    {view.buffer && <MySchedule {...props} editable={editable} />}
    {view.schedule && <fieldset className="my-group form-stack" disabled={!editable} aria-label="Reminder email">
      <h3>Reminder email</h3>
      <label>When would you like to receive reminders?
        <select value={value.remindAt} onChange={event => change({ remindAt: event.target.value === "evening" ? "evening" : "morning" })}>
          <option value="morning">Morning</option>
          <option value="evening">Evening</option>
        </select>
      </label>
      {serverBacked && <>
        <label className="check-label">
          <input type="checkbox" checked={person.reminderEmailConsent?.policyVersion === PRIVACY_POLICY_VERSION}
            disabled={savingConsent || !exportAllowed} onChange={event => void updateConsent(event.target.checked)} />
          Allow Platypus to send task reminders to my verified email address
        </label>
        <a href="/privacy/" target="_blank" rel="noreferrer">Privacy Policy</a>
        {consentError && <p role="alert">Could not save your email preference. Try again.</p>}
      </>}
    </fieldset>}
    {view.appearance && <div className="my-group form-stack"><AppearanceSetting /></div>}
    <div className="my-group form-stack">
      <h3>Data</h3>
      <div className="action-row"><button type="button" className="btn" data-testid="export-data" disabled={!exportAllowed} onClick={exportAll}>Export my data</button></div>
      {clubBackup && <ClubBackupStatus {...clubBackup} />}
    </div>
  </SettingsSection>
}

type ClubBackupRun = { loading: boolean; error: string; download: () => void }

function useClubBackup(prepare: (() => Promise<object>) | null): ClubBackupRun | null {
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  if (!prepare) return null
  const download = () => {
    if (loading) return
    setLoading(true)
    setError("")
    void prepare().then(backup => {
      downloadText(`platypus-club-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(backup, null, 2))
    }, (failure: unknown) => {
      setError(failure instanceof Error ? failure.message : "The club backup could not be downloaded.")
    }).finally(() => setLoading(false))
  }
  return { loading, error, download }
}

function ClubBackupStatus({ loading, error, download }: ClubBackupRun) {
  return <>
    <p className="small muted" data-testid="export-club-hint">Also downloads a club backup: directory, settings, events, tasks, Playbook and change history. It contains club contact details.</p>
    {loading && <p className="small muted" role="status">Preparing the club backup…</p>}
    {error && <p className="small late-text" role="alert">{error} <button type="button" className="btn small" onClick={download}>Retry club backup</button></p>}
  </>
}
