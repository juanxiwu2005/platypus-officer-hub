import { useState } from "react"
import { useStore } from "../../data/store"
import { can, isOfficer } from "../../data/capabilities"
import { directoryProblem, type DirectoryEntry } from "../../data/settings"
import type { DemoState, Role } from "../../data/types"
import type { PersonPatch } from "../../data/roleEdits"
import { ClosedRoles, RoleTools } from "../../pages/HandoffRoleChanges"
import { InviteLink } from "./InviteLink"
import { useManagedBy } from "./ManagedBy"
import { PeopleChart } from "./RolesTeams"
import { SettingsSection } from "./SettingsSection"
import { useSectionSave, type SaveState } from "./useSectionSave"

/** The officer directory: the contact fields of everyone who holds a role now. */
export const directoryOf = (s: Pick<DemoState, "people" | "roles">): DirectoryEntry[] =>
  s.people.filter(p => isOfficer(p) && s.roles.some(r => r.holderId === p.id)).map(p => ({ id: p.id, name: p.name, email: p.email, phone: p.phone, asuId: p.asuId ?? "" }))

const trouble = (s: SaveState) => s.kind === "refused" || s.kind === "failed"
/** One save line for two saves: the most recent one, unless the other is still refused or failed (that stays visible until fixed). */
export const combinedStatus = (last: SaveState, other: SaveState): SaveState => trouble(last) || !trouble(other) ? last : other

/**
 * Settings › People & roles (Settings overhaul ②B/③B): the chart or contact list with its inspector, closed roles, and the invite link.
 * Roles save with saveRoles and officers' contact fields with saveDirectory, each through useSectionSave; the section shows one save line.
 * Everyone can explore it; only the president and VP change it. The read-only line is drawn here rather than through SettingsSection's
 * `readOnly`, whose disabled fieldset would also switch off the chart, the view switch and the inspector's Close.
 * "Change this role" (move work, close the role) saves at once, so a pending rename is saved first: closing a role just renamed closes it
 * under its new title.
 */
export default function PeopleSettings() {
  const { state, trySave } = useStore()
  const managedBy = useManagedBy("roles.edit")
  const readOnly = !!managedBy
  const roles = useSectionSave<Role[]>({ saved: state.roles, save: next => trySave({ type: "saveRoles", roles: next }) })
  const directory = useSectionSave<DirectoryEntry[]>({ saved: directoryOf(state), save: entries => trySave({ type: "saveDirectory", entries }) })
  const [last, setLast] = useState<"roles" | "directory">("roles")
  const status = last === "roles" ? combinedStatus(roles.status, directory.status) : combinedStatus(directory.status, roles.status)
  const people = state.people.map(p => { const e = directory.value.find(x => x.id === p.id); return e ? { ...p, ...e } : p })
  const problem = directoryProblem(state, directory.value)
  const onRoles = (next: Role[], now = false) => { setLast("roles"); roles.set(next, now) }
  const onPerson = (personId: string, patch: PersonPatch) => { setLast("directory"); directory.set(entries => entries.map(e => e.id === personId ? { ...e, ...patch } : e)) }
  const invite = can(state, "invite") && <details className="rt-invite" data-testid="invite-officers"><summary className="btn small">Invite officers</summary><div className="rt-invite-panel"><InviteLink code={state.org.inviteCode} /></div></details>

  return <SettingsSection title="People & roles" testId="people-settings" status={readOnly ? undefined : status} actions={invite || undefined}>
    {managedBy && <p className="st-readonly" data-testid="settings-read-only">{managedBy}</p>}
    <div className="pp-body">
      <PeopleChart roles={roles.value} people={people} onRoles={onRoles} onPerson={onPerson} readOnly={readOnly} fieldError={problem} roleTools={roleId => <div className="form-stack" onClickCapture={roles.flush}><RoleTools roleId={roleId} /></div>} />
      <ClosedRoles />
    </div>
  </SettingsSection>
}
