import { useSearchParams } from "react-router-dom"
import { useStore } from "../../data/store"
import { webLink, type ClubProfile } from "../../data/settings"
import type { WorkspaceConfig } from "../../data/types"
import { useManagedBy } from "./ManagedBy"
import { SettingsGroup, SettingsSection } from "./SettingsSection"
import { changedFields, useSectionSave } from "./useSectionSave"

/*
 * Settings › Club profile (Settings overhaul ⑥B, redesign DECISIONS.md §3): the club's name, school (read-only), mission and planning
 * notes, saved as a patch to the club profile (`saveClubProfile`). Goals are hidden (§3b): they stay in the store, a save never sends or
 * changes them, and Ask still reads them. "Start a new club" is not here (§3c): a fresh club is a test tool in the top bar (§10).
 */
type ProfileFields = Omit<ClubProfile, "goals">

export default function ClubSettings() {
  const { state, confirmSave } = useStore()
  const readOnly = useManagedBy("club.edit")
  const [params] = useSearchParams()
  const legacyEntry = params.get("tab") === "links"
  const materials = !readOnly && <LegacyMaterials workspace={state.org.workspace} showEmpty={legacyEntry} />
  const saved: ProfileFields = { name: state.org.name, mission: state.org.mission, planningNotes: state.org.workspace.planningNotes }
  const { value, set, status } = useSectionSave({
    saved, recoveryKey: !readOnly ? "club-profile" : undefined,
    save: (profile, before) => {
      const patch = changedFields(before, profile)
      const expected = changedFields(profile, before)
      return confirmSave({ type: "saveClubProfile", profile: patch, expected })
    },
  })

  return <SettingsSection title="Club profile" status={status} readOnly={readOnly} testId="club-settings">
    {legacyEntry && materials}
    <div className="form-grid">
      <label>Club name<input value={value.name} maxLength={80} onChange={e => set({ ...value, name: e.target.value })} /></label>
      <div className="st-static"><span className="st-label">School</span><p>{state.org.school}<span className="st-note">Set by your school</span></p></div>
    </div>
    <label>Club mission<textarea maxLength={300} rows={2} value={value.mission} onChange={e => set({ ...value, mission: e.target.value })} /></label>
    <label>Planning notes<textarea maxLength={2000} rows={3} value={value.planningNotes} onChange={e => set({ ...value, planningNotes: e.target.value })} /></label>
    {!legacyEntry && materials}
  </SettingsSection>
}

/** Leads can retrieve older club materials from here or the former Links & files bookmark. */
function LegacyMaterials({ workspace, showEmpty }: { workspace: WorkspaceConfig; showEmpty: boolean }) {
  // On the server these older materials are saved with the club, not in this browser (2026-12-12).
  const { serverBacked } = useStore()
  const links = [
    { label: "Calendar link", url: workspace.calendarUrl === "https://calendar.google.com/" ? "" : workspace.calendarUrl },
    { label: "Drive folder", url: workspace.driveLink },
  ].filter(link => webLink(link.url))
  const storedFiles = Array.isArray(workspace.files) ? workspace.files : []
  const files = storedFiles.flatMap(file => {
    if (!file?.name || typeof file.dataUrl !== "string") return []
    const bytes = /^data:[^,]*;base64,([A-Za-z0-9+/]+={0,2})$/.exec(file.dataUrl)?.[1]
    // Keep the original bytes and download as a file, regardless of the original MIME type.
    return bytes ? [{ id: file.id, name: file.name, url: `data:application/octet-stream;base64,${bytes}` }] : []
  })
  const empty = !links.length && !files.length
  if (empty && !showEmpty) return null
  return <SettingsGroup title="Saved links and files" testId="legacy-materials">
    {empty ? <p className="st-line">{serverBacked ? "No older club links or files are saved." : "No older club links or files are saved in this browser."}</p> : <>
      <p className="st-line">{serverBacked ? "Saved with the club." : "Stored in this browser."} Links open external sites.</p>
      {links.map(link => <div className="st-static" key={link.label}>
        <span className="st-label">{link.label}</span>
        <a className="wrap-link" href={link.url} target="_blank" rel="noreferrer" data-log-name={link.label} data-log-href="omit">{link.url}</a>
      </div>)}
      {files.map(file => <a className="wrap-link" key={file.id} href={file.url} download={file.name}>{file.name}</a>)}
    </>}
  </SettingsGroup>
}
