import { useCallback, useRef, useState } from "react"
import { useStore } from "../../data/store"
import { can, isOfficer } from "../../data/capabilities"
import { directoryProblem, type DirectoryEntry } from "../../data/settings"
import type { DemoState, Role, WorkflowTeam } from "../../data/types"
import { deleteTeamProblem, teamNameError, teamOfRole, type TeamSnapshot } from "../../data/workflowTeamSettings"
import { sameJson } from "../../lib/sameJson"
import { patchRole, type PersonPatch } from "../../data/roleEdits"
import { ClosedRoles, ROLE_TOOLS_ENABLED, RoleTools } from "../../pages/HandoffRoleChanges"
import { InviteLink } from "./InviteLink"
import { onboardingCopy } from "../../onboarding/copy"
import { useServerSession } from "../../server/session"
import { useManagedBy } from "./ManagedBy"
import { PeopleChart } from "./RolesTeams"
import { SettingsSection } from "./SettingsSection"
import { changedFields, useSectionSave, type SaveState } from "./useSectionSave"

const inviteCopy = onboardingCopy.founder.invite

/** The officer directory: the contact fields of everyone who holds a role now. */
export const directoryOf = (s: Pick<DemoState, "people" | "roles">): DirectoryEntry[] =>
  s.people.filter(p => isOfficer(p) && s.roles.some(r => r.holderId === p.id)).map(p => ({ id: p.id, name: p.name, email: p.email, phone: p.phone, asuId: p.asuId ?? "" }))

const directoryEdits = (before: DirectoryEntry[], next: DirectoryEntry[]): DirectoryEntry[] => {
  const old = new Map(before.map(entry => [entry.id, entry]))
  return next.flatMap(entry => {
    const was = old.get(entry.id)
    if (!was) return []
    const patch = changedFields(was, entry)
    return Object.keys(patch).length ? [{ ...patch, id: entry.id }] : []
  })
}
const rebaseDirectory = (draft: DirectoryEntry[], base: DirectoryEntry[], saved: DirectoryEntry[]): DirectoryEntry[] => {
  const edits = new Map(directoryEdits(base, draft).map(entry => [entry.id, entry]))
  return saved.map(entry => ({ ...entry, ...edits.get(entry.id) }))
}

const trouble = (s: SaveState) => s.kind === "refused" || s.kind === "failed" || s.kind === "recovered"
/** One save line for two saves: the most recent one, unless the other is still refused or failed (that stays visible until fixed). */
export const combinedStatus = (last: SaveState, other: SaveState): SaveState => trouble(last) || !trouble(other) ? last : other

/** What saveRoles saves: the roles, the teams and which team each role is in (stored as org.workflowTeams / org.workflowRoleTeams). */
export interface Structure { roles: Role[]; teams: WorkflowTeam[]; roleTeams: Record<string, string> }
export const structureOf = (s: Pick<DemoState, "roles" | "org">): Structure => ({ roles: s.roles, teams: s.org.workflowTeams ?? [], roleTeams: s.org.workflowRoleTeams ?? {} })

/**
 * The saveRoles action for a draft. Teams go with it only when they changed, so a save of roles alone places new roles in their
 * default team. Map entries of roles that are gone or are advisors are left out: they would be refused.
 */
export function saveRolesAction(saved: Pick<DemoState, "roles" | "org">, draft: Structure) {
  const members = new Set(draft.roles.filter(r => r.fn !== "advisor").map(r => r.id))
  const roleTeams = Object.fromEntries(Object.entries(draft.roleTeams).filter(([id]) => members.has(id)))
  const now = structureOf(saved)
  const teamsChanged = !sameJson(draft.teams, now.teams) || !sameJson(roleTeams, Object.fromEntries(Object.entries(now.roleTeams).filter(([id]) => members.has(id))))
  return { type: "saveRoles" as const, roles: draft.roles, ...(teamsChanged ? { teams: draft.teams, roleTeams } : {}) }
}

/** Save the organization chart and directory edits, with a shared status and Undo. */
export default function PeopleSettings() {
  const { state, confirmSave, tryDispatch, getState } = useStore()
  const server = !!useServerSession()
  const managedBy = useManagedBy("roles.edit")
  const readOnly = !!managedBy
  const structure = useSectionSave<Structure>({ saved: structureOf(state), save: next => confirmSave(saveRolesAction(getState(), next)) })
  const directory = useSectionSave<DirectoryEntry[]>({ saved: directoryOf(state), rebase: rebaseDirectory, recoveryKey: !readOnly ? "officer-directory" : undefined, save: (entries, before) => confirmSave({ type: "saveDirectory", entries: directoryEdits(before, entries) }) })
  const [last, setLast] = useState<"roles" | "directory" | "delete">("roles")
  const [moveMessage, setMoveMessage] = useState<string | null>(null)
  const [deleted, setDeleted] = useState<{ teamId: string; name: string; failed?: boolean } | null>(null)
  const status = last === "roles" ? combinedStatus(structure.status, directory.status) : combinedStatus(directory.status, structure.status)
  const people = state.people.map(p => { const e = directory.value.find(x => x.id === p.id); return e ? { ...p, ...e } : p })
  const problem = directoryProblem(state, directoryEdits(directoryOf(state), directory.value))
  const { set: setStructure, flush: flushStructure } = structure
  const draft = useRef(structure.value)
  draft.current = structure.value
  const startStructureEdit = useCallback((message: string | null = null) => { setLast("roles"); setDeleted(null); setMoveMessage(message) }, [])
  const onRoles = useCallback((next: Role[], now = false) => { startStructureEdit(); setStructure(v => ({ ...v, roles: next }), now) }, [setStructure, startStructureEdit])
  const onAddRole = useCallback((role: Role) => {
    startStructureEdit()
    setStructure(v => ({ ...v, roles: [...v.roles, role], roleTeams: { ...v.roleTeams, [role.id]: "" } }), true)
  }, [setStructure, startStructureEdit])
  const designate = useCallback((roleId: string, enabled: boolean) => {
    const current = getState()
    if (!can(current, "roles.setFunction")) return
    const role = draft.current.roles.find(r => r.id === roleId)
    if (!role || (enabled ? ["president", "finance", "advisor", "vice_president"].includes(role.fn) : role.fn !== "vice_president")) return
    startStructureEdit()
    setStructure(v => ({
      ...v,
      roles: patchRole(v.roles, roleId, { fn: enabled ? "vice_president" : "programs" }),
      roleTeams: { ...v.roleTeams, [role.id]: teamOfRole(current, v, role) },
    }), true)
  }, [getState, setStructure, startStructureEdit])
  const onTeams = useCallback((next: TeamSnapshot, now = false, message?: string) => {
    startStructureEdit(message)
    setStructure(v => ({ ...v, teams: next.teams, roleTeams: next.roleTeams }), now)
  }, [setStructure, startStructureEdit])
  const onPerson = (personId: string, patch: PersonPatch) => { setLast("directory"); setDeleted(null); setMoveMessage(null); directory.set(entries => entries.map(e => e.id === personId ? { ...e, ...patch } : e)) }
  // A change that was refused or not stored must be fixed first: deleting a team next to it could bring the team back on its next save.
  const deleteBlocked = structure.status.kind === "refused" || structure.status.kind === "failed" ? "Fix or undo the change above first." : null
  const onDeleteTeam = useCallback((teamId: string, rolesTo: string, tasksTo: string): string | null => {
    if (draft.current.teams.some(t => teamNameError(draft.current.teams, t.id, t.name))) return "Fix the team name first."
    flushStructure()
    const saved = getState()
    const name = saved.org.workflowTeams?.find(t => t.id === teamId)?.name
    // A team added and not saved yet: nothing in a workflow uses it, so it simply leaves the draft and its roles move.
    if (!name) {
      setStructure(v => ({ ...v, teams: v.teams.filter(t => t.id !== teamId), roleTeams: Object.fromEntries(Object.entries(v.roleTeams).map(([role, team]) => [role, team === teamId ? rolesTo : team])) }), true)
      return null
    }
    const why = deleteTeamProblem(saved, teamId, rolesTo, tasksTo)
    if (why) return why
    if (!tryDispatch({ type: "deleteTeam", teamId, rolesTo, tasksTo })) return "The team could not be deleted. Try again."
    setLast("delete"); setMoveMessage(null); setDeleted({ teamId, name })
    return null
  }, [flushStructure, getState, setStructure, tryDispatch])
  const undoDelete = () => {
    if (!deleted) return
    if (tryDispatch({ type: "undoDeleteTeam", teamId: deleted.teamId })) setDeleted(null)
    else setDeleted({ ...deleted, failed: true })
  }
  const deleteLine = last === "delete" && deleted && <p role="status" className={`save-line ${deleted.failed ? "err" : "ok"}`} data-testid="team-deleted">
    {deleted.failed ? `${deleted.name} cannot come back: another team has its name, or there are already 30 teams.` : <>{deleted.name} deleted<span aria-hidden="true">·</span><button type="button" className="link" onClick={undoDelete}>Undo</button></>}
  </p>
  const invite = can(state, "invite") && <details className="rt-invite" data-testid="invite-officers"><summary className="btn small">{server ? inviteCopy.serverSettingsSummary : inviteCopy.settingsSummary}</summary><div className="rt-invite-panel"><InviteLink code={state.org.inviteCode} club={state.org.name} /></div></details>
  const roleTools = useCallback((roleId: string) => <div className="form-stack" onClickCapture={flushStructure}><RoleTools roleId={roleId} /></div>, [flushStructure])

  const moved = last === "roles" && moveMessage && structure.status.kind === "saved" ? structure.status : null
  const moveStatus = <div className="rt-move-status" role="status" data-testid="role-move-status">
    {moved && <>{moveMessage} <button type="button" className="link" onClick={moved.undo}>Undo</button></>}
  </div>
  return <SettingsSection title="People & teams" testId="people-settings" status={readOnly || deleteLine || moved ? undefined : status} actions={(invite || deleteLine) ? <>{deleteLine}{invite}</> : undefined} readOnly={managedBy} keepBodyInteractive>
    <div className="pp-body">
      <PeopleChart roles={structure.value.roles} teams={structure.value.teams} roleTeams={structure.value.roleTeams} people={people} onRoles={onRoles} onAddRole={onAddRole} onVicePresident={designate} onTeams={onTeams} onDeleteTeam={onDeleteTeam} deleteBlocked={deleteBlocked} onPerson={onPerson} readOnly={readOnly} fieldError={problem} roleTools={ROLE_TOOLS_ENABLED ? roleTools : undefined} moveStatus={moveStatus} />
      <ClosedRoles />
    </div>
  </SettingsSection>
}
