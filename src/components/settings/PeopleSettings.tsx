import { Suspense, lazy, useCallback, useRef, useState } from "react"
import { useStore } from "../../data/store"
import { can, isOfficer } from "../../data/capabilities"
import { directoryProblem, type DirectoryEntry } from "../../data/settings"
import type { DemoState, Role, WorkflowTeam } from "../../data/types"
import { deleteTeamProblem, teamNameError, type TeamSnapshot } from "../../data/workflowTeamSettings"
import { sameJson } from "../../lib/sameJson"
import type { PersonPatch } from "../../data/roleEdits"
import { ClosedRoles, RoleTools } from "../../pages/HandoffRoleChanges"
import { InviteLink } from "./InviteLink"
import { useManagedBy } from "./ManagedBy"
import { PeopleChart, type PeopleView } from "./RolesTeams"
import { SettingsSection } from "./SettingsSection"
import { useSectionSave, type SaveState } from "./useSectionSave"

const NewOfficers = lazy(() => import("./NewOfficers"))

/** The officer directory: the contact fields of everyone who holds a role now. */
export const directoryOf = (s: Pick<DemoState, "people" | "roles">): DirectoryEntry[] =>
  s.people.filter(p => isOfficer(p) && s.roles.some(r => r.holderId === p.id)).map(p => ({ id: p.id, name: p.name, email: p.email, phone: p.phone, asuId: p.asuId ?? "" }))

const trouble = (s: SaveState) => s.kind === "refused" || s.kind === "failed"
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

/**
 * Settings › People & teams (DECISIONS §4; Settings overhaul ②B/③B): the chart or contact list with its editor, closed roles, and
 * the invite link. Roles and teams save together with saveRoles, officers' contact fields with saveDirectory, each through
 * useSectionSave; the section shows one save line. Deleting a team saves at once (deleteTeam) and offers Undo (undoDeleteTeam).
 * Everyone can explore it. Whoever may change roles (`roles.edit`) can change it.
 * "Change this role" (move work, close the role) saves at once, so a pending rename is saved first: closing a role just renamed closes it
 * under its new title. Deleting a team saves pending changes first, the same way.
 * Its third view, New officers (DECISIONS §8), holds the handover readings and the onboarding checklist, which save themselves and
 * follow `onboarding.edit`; the section's save line and read-only line belong to the Chart and Contact list. Settings keeps the
 * open view in `?view=` (`view`, `onView`); without them the view is kept here.
 */
export default function PeopleSettings({ view: viewIn, onView }: { view?: PeopleView; onView?: (view: PeopleView) => void } = {}) {
  const { state, trySave, tryDispatch, getState } = useStore()
  const [ownView, setOwnView] = useState<PeopleView>("chart")
  const view = viewIn ?? ownView
  const showView = useCallback((next: PeopleView) => { if (onView) onView(next); else setOwnView(next) }, [onView])
  const officers = view === "officers"
  const managedBy = useManagedBy("roles.edit")
  const readOnly = !!managedBy
  const structure = useSectionSave<Structure>({ saved: structureOf(state), save: next => trySave(saveRolesAction(getState(), next)) })
  const directory = useSectionSave<DirectoryEntry[]>({ saved: directoryOf(state), save: entries => trySave({ type: "saveDirectory", entries }) })
  const [last, setLast] = useState<"roles" | "directory" | "delete">("roles")
  const [deleted, setDeleted] = useState<{ teamId: string; name: string; failed?: boolean } | null>(null)
  const status = last === "roles" ? combinedStatus(structure.status, directory.status) : combinedStatus(directory.status, structure.status)
  const people = state.people.map(p => { const e = directory.value.find(x => x.id === p.id); return e ? { ...p, ...e } : p })
  const problem = directoryProblem(state, directory.value)
  const { set: setStructure, flush: flushStructure } = structure
  const draft = useRef(structure.value)
  draft.current = structure.value
  const onRoles = useCallback((next: Role[], now = false) => { setLast("roles"); setDeleted(null); setStructure(v => ({ ...v, roles: next }), now) }, [setStructure])
  const onTeams = useCallback((next: TeamSnapshot, now = false) => { setLast("roles"); setDeleted(null); setStructure(v => ({ ...v, teams: next.teams, roleTeams: next.roleTeams }), now) }, [setStructure])
  const onPerson = (personId: string, patch: PersonPatch) => { setLast("directory"); setDeleted(null); directory.set(entries => entries.map(e => e.id === personId ? { ...e, ...patch } : e)) }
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
    setLast("delete"); setDeleted({ teamId, name })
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
  const invite = can(state, "invite") && <details className="rt-invite" data-testid="invite-officers"><summary className="btn small">Officer setup preview</summary><div className="rt-invite-panel"><InviteLink code={state.org.inviteCode} /></div></details>
  const roleTools = useCallback((roleId: string) => <div className="form-stack" onClickCapture={flushStructure}><RoleTools roleId={roleId} /></div>, [flushStructure])

  return <SettingsSection title="People & teams" testId="people-settings" status={readOnly || deleteLine || officers ? undefined : status} actions={(invite || deleteLine) ? <>{deleteLine}{invite}</> : undefined} readOnly={officers ? null : managedBy} keepBodyInteractive>
    <div className="pp-body">
      <PeopleChart view={view} onView={showView} officers={<Suspense fallback={<p className="st-loading">Loading checklist…</p>}><NewOfficers /></Suspense>} roles={structure.value.roles} teams={structure.value.teams} roleTeams={structure.value.roleTeams} people={people} onRoles={onRoles} onTeams={onTeams} onDeleteTeam={onDeleteTeam} deleteBlocked={deleteBlocked} onPerson={onPerson} readOnly={readOnly} fieldError={problem} roleTools={roleTools} />
      {!officers && <ClosedRoles />}
    </div>
  </SettingsSection>
}
