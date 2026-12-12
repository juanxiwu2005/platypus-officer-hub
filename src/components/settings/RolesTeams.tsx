import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { useStore } from "../../data/store"
import { useServerSession } from "../../server/session"
import type { Person, Role, WorkflowTeam } from "../../data/types"
import { MAX_DUTIES, dutiesOf } from "../../data/structure"
import { addRole, asuDigits, bossTitle, canAddRole, canRemoveRole, holderOf, patchRole, removeRole, reportsToChoices, type PersonPatch } from "../../data/roleEdits"
import { can } from "../../data/capabilities"
import { teamTaskOwner } from "../../data/teamTaskOwner"
import { roleInUse, type DirectoryEntry } from "../../data/settings"
import { canMoveRoleToTeam, deleteTeamProblem, MAX_WORKFLOW_TEAMS, newTeam, teamNameError, teamOfRole, teamSnapshot, teamWorkflowUse, withRoleTeam, type TeamSnapshot } from "../../data/workflowTeamSettings"
import { ADVISOR_GROUP, NOT_IN_TEAM, teamTone } from "../../engine/teamOrgChart"
import { isolateDialog, trapTabKey } from "../../lib/focus"
import { useRail } from "../rail/RailContext"
import { RolesTable } from "./RolesTable"
import { TeamOrgChart, type RolesSelection } from "./TeamOrgChart"
import "../workflowLibrary/workflowLibrary.css"

const detailId = (s: RolesSelection) => `${s.kind}:${s.id}`
/** A field the directory save refused, from `directoryProblem`: shown next to that field. */
export type FieldError = { personId: string | null; field: keyof Omit<DirectoryEntry, "id"> | null; message: string } | null
/** The team colours in `wfx-tone-N` order (src/styles/fb-10-team-tones.css), named for the colour buttons. */
export const TEAM_TONE_NAMES: readonly string[] = ["Teal", "Blue", "Amber", "Green", "Purple", "Red"]

export interface RolesTeamsProps {
  roles: Role[]; people: Person[]
  /** The teams and role → team map being edited (saved with the roles); the stored ones when not given. */
  teams?: WorkflowTeam[]; roleTeams?: Record<string, string>
  /** `now`: a choice (a select, add, remove) that saves at once; text waits for the pause. */
  onRoles: (roles: Role[], now?: boolean) => void
  onAddRole: (role: Role) => void
  onVicePresident?: (roleId: string, enabled: boolean) => void
  onPerson: (personId: string, patch: PersonPatch) => void
  /** Change the teams or the role → team map; same `now` rule as onRoles. Absent: teams are shown, not edited. */
  onTeams?: (next: TeamSnapshot, now?: boolean, moveMessage?: string) => void
  /** Delete a team, moving its roles to `rolesTo` ("" = no team) and its tasks to `tasksTo`. Returns why it could not, or null. */
  onDeleteTeam?: (teamId: string, rolesTo: string, tasksTo: string) => string | null
  /** Why a team cannot be deleted right now (an unsaved change that was refused), or null. */
  deleteBlocked?: string | null
  /** The viewer cannot change roles or the directory: everything shows as text, and the chart can still be explored. */
  readOnly: boolean
  fieldError?: FieldError
  roleTools?: (roleId: string) => ReactNode
  moveStatus?: ReactNode
}

/**
 * Settings › People & teams (DECISIONS §13): the chart, officer directory, and an editor for the selected role or team in the side panel's Details. Whoever may change roles (`roles.edit`) edits
 * teams here: "+ Team", a team's name, colour, lead and roles, the team menu on each role card, and Delete team, which asks where
 * the team's roles and tasks go. Roles, teams and officer contact fields are drafts saved by PeopleSettings.
 */
export function PeopleChart({ roles, people, teams: teamsIn, roleTeams: roleTeamsIn, onRoles, onAddRole, onVicePresident, onPerson, onTeams, onDeleteTeam, deleteBlocked = null, readOnly, fieldError = null, roleTools, moveStatus }: RolesTeamsProps) {
  const { state } = useStore()
  const rail = useRail()
  const [picked, setPicked] = useState<RolesSelection | null>(null)
  const stored = teamSnapshot(state)
  const teams = teamsIn ?? stored.teams, roleTeams = roleTeamsIn ?? stored.roleTeams
  const snapshot: TeamSnapshot = { teams, roleTeams }
  const editTeams = readOnly ? undefined : onTeams
  // Each role's team as it will be saved: its choice, else the default team for a role nobody placed yet.
  const placed: Record<string, string> = Object.fromEntries(roles.filter(r => r.fn !== "advisor").map(r => [r.id, teamOfRole(state, snapshot, r)]))
  const valid = !!picked && (picked.kind === "role" ? roles.some(r => r.id === picked.id) : teams.some(t => t.id === picked.id))
  // The picked role or team opens in the side panel's Details, as a workflow step does; no second column beside the chart
  // (Juanxi, 2026-12-02). Details shows this page's editor only while it holds our selection; closing Details deselects the chart.
  const ours = !!picked && rail.detail?.kind === "roles" && rail.detail.id === detailId(picked)
  const selected: RolesSelection | null = ours && valid ? picked : null
  const select = (next: RolesSelection) => {
    // The new editor mounts one render later; clear the previous one now so a fast edit can never land on the wrong role or team.
    if (!picked || detailId(next) !== detailId(picked)) rail.setWorkflowDetail(null)
    setPicked(next); rail.show({ kind: "roles", id: detailId(next) })
  }
  const close = () => { setPicked(null); rail.closeDetail() }
  const teamTag = (roleId: string) => { const id = placed[roleId], team = teams.find(t => t.id === id); return team ? { name: team.name, tone: teamTone(teams, team.id)! } : null }
  const plusRole = () => { const { role } = addRole(roles); onAddRole(role); select({ kind: "role", id: role.id }) }
  const addTeam = useRef<HTMLButtonElement>(null)
  const plusTeam = () => {
    if (!editTeams) return
    const team = newTeam(teams, `team-${crypto.randomUUID()}`)
    editTeams({ teams: [...teams, team], roleTeams }, true)
    select({ kind: "team", id: team.id })
  }
  const moveRole = (roleId: string, teamId: string) => {
    const role = roles.find(r => r.id === roleId)
    if (!editTeams || !role || !canMoveRoleToTeam(role) || teamId === (placed[roleId] ?? "")) return
    const next = withRoleTeam(snapshot, roles, roleId, teamId)
    if (!next) return
    const title = role.displayName.trim() || "Untitled role"
    const team = teams.find(t => t.id === teamId)
    editTeams(next, true, team ? `Moved ${title} to ${team.name}.` : `Removed ${title} from its team.`)
  }
  const deleteTeam = onDeleteTeam && ((teamId: string, rolesTo: string, tasksTo: string) => {
    const why = onDeleteTeam(teamId, rolesTo, tasksTo)
    // The team's editor goes with it: focus moves to "+ Team", next to where it was.
    if (!why) { close(); setTimeout(() => addTeam.current?.focus(), 0) }
    return why
  })

  // The editor in Details, refreshed whenever what it shows changes and taken out when the selection goes.
  useEffect(() => {
    if (!selected) return
    rail.setWorkflowDetail(<section className="rt-inspector form-stack" aria-labelledby="rt-inspector-title" data-testid="roles-inspector">
      {selected.kind === "role"
        ? <RoleInspector key={selected.id} role={roles.find(r => r.id === selected.id)!} roles={roles} people={people} teams={teams} teamId={placed[selected.id] ?? ""} onRoles={onRoles} onVicePresident={onVicePresident} onPerson={onPerson} onTeam={editTeams && (teamId => moveRole(selected.id, teamId))} readOnly={readOnly} fieldError={fieldError} onRemoved={close} tools={roleTools} />
        : editTeams && deleteTeam
          ? <TeamEditor key={selected.id} team={teams.find(t => t.id === selected.id)!} roles={roles} people={people} snapshot={snapshot} placed={placed} onTeams={editTeams} onDelete={deleteTeam} deleteBlocked={deleteBlocked} onSelectRole={id => select({ kind: "role", id })} />
          : <TeamInspector key={selected.id} team={teams.find(t => t.id === selected.id)!} teams={teams} roles={roles} people={people} placed={placed} onSelectRole={id => select({ kind: "role", id })} />}
    </section>)
    return () => rail.setWorkflowDetail(null)
  }, [selected?.kind, selected?.id, roles, people, teams, roleTeams, state, readOnly, fieldError, deleteBlocked, onRoles, onPerson, onTeams, onDeleteTeam, onVicePresident, roleTools])
  // A role or team closed or removed elsewhere (or a new one taken back by Undo) leaves nothing to show: close Details, not an empty editor.
  useEffect(() => { if (ours && !valid) close() }, [ours, valid])
  // Leaving People & teams for another Settings tab takes its editor out of Details.
  const detailNow = useRef(rail.detail)
  detailNow.current = rail.detail
  const closeDetail = rail.closeDetail
  useEffect(() => () => { if (detailNow.current?.kind === "roles") closeDetail() }, [closeDetail])

  return <div className="rt-wrap">
    <div className="rt-toolbar action-row">
      {!readOnly && <button type="button" className="btn small" disabled={!canAddRole(roles)} onClick={plusRole}>+ Role</button>}
      {editTeams && <button type="button" ref={addTeam} className="btn small" disabled={teams.length >= MAX_WORKFLOW_TEAMS} onClick={plusTeam}>+ Team</button>}
    </div>
    <div className="rt-main">
      <TeamOrgChart roles={roles} people={people} teams={teams} roleTeams={placed} selected={selected} onSelect={select} onRoleTeam={editTeams && moveRole} />
      {moveStatus}
      <RolesTable roles={roles} people={people} teamOf={teamTag} selected={selected?.kind === "role" ? selected.id : null} onSelect={id => select({ kind: "role", id })} />
    </div>
  </div>
}

/** A read-only field: label and value, the way every read-only field in People & teams looks. */
function Field({ label, children }: { label: string; children: ReactNode }) {
  return <div className="rt-field"><span className="cap">{label}</span><p>{children}</p></div>
}

/** The field's input with its refusal beside it: `aria-invalid`, and the message under the field. */
function errorProps(fieldError: FieldError, personId: string | undefined, field: string) {
  const on = !!fieldError && !!personId && fieldError.personId === personId && fieldError.field === field
  return { on, props: on ? { "aria-invalid": true as const, "aria-describedby": `rt-err-${personId}-${field}` } : {} }
}
function FieldMessage({ fieldError, personId, field }: { fieldError: FieldError; personId: string | undefined; field: string }) {
  const { on } = errorProps(fieldError, personId, field)
  return on ? <p className="small rt-field-error" id={`rt-err-${personId}-${field}`} data-testid="directory-field-error">{fieldError!.message}</p> : null
}

function RoleInspector({ role, roles, people, teams, teamId, onRoles, onVicePresident, onPerson, onTeam, readOnly, fieldError, onRemoved, tools }: {
  role: Role; roles: Role[]; people: Person[]; teams: readonly WorkflowTeam[]; teamId: string
  onRoles: (roles: Role[], now?: boolean) => void; onVicePresident?: (roleId: string, enabled: boolean) => void; onPerson: (personId: string, patch: PersonPatch) => void; onTeam?: (teamId: string) => void
  readOnly: boolean; fieldError: FieldError; onRemoved: () => void; tools?: (roleId: string) => ReactNode
}) {
  const { state } = useStore()
  const server = useServerSession()
  const [confirmVicePresident, setConfirmVicePresident] = useState(false)
  const vicePresidentButton = useRef<HTMLButtonElement>(null)
  const cancelDesignation = useRef<HTMLButtonElement>(null)
  const person = holderOf(people, role)
  const saved = state.roles.find(r => r.id === role.id)
  const team = teams.find(t => t.id === teamId)
  const lead = !!team && team.leadRoleId === role.id
  const teamLine = role.fn === "advisor" ? ADVISOR_GROUP : team ? <>{team.name}{lead ? " (team lead)" : ""}</> : NOT_IN_TEAM
  const designation = role.fn === "vice_president" ? <span className="rt-designation">Vice president</span> : null
  const isVicePresident = role.fn === "vice_president"
  const canDesignate = !!saved && !!onVicePresident && can(state, "roles.setFunction") && !readOnly
    && role.fn !== "president" && role.fn !== "finance" && role.fn !== "advisor"
  useEffect(() => { if (confirmVicePresident) cancelDesignation.current?.focus({ preventScroll: true }) }, [confirmVicePresident])
  const closeDesignation = () => { setConfirmVicePresident(false); vicePresidentButton.current?.focus({ preventScroll: true }) }
  const used = saved ? roleInUse(state, saved, roles.filter(r => r.id !== role.id)) : null
  const removable = canRemoveRole(role, people) && !used
  const errorOf = (field: string) => errorProps(fieldError, person?.id, field).props
  const title = role.displayName.trim() || "Untitled role"
  // On the server an officer who has joined has their sign-in email here (src/server/core.ts withAccountEmail): not edited by others.
  const signInEmail = !!server && !!person && !!state.people.find(p => p.id === person.id)?.setupCompletedOn

  if (readOnly) return <>
    <h3 id="rt-inspector-title" className="rt-inspector-title">{title}</h3>
    {designation}
    <Field label="Officer">{person?.name || "Open position"}</Field>
    <Field label="Team">{teamLine}</Field>
    <Field label="Reports to">{bossTitle(roles, role)}</Field>
    {person && <Field label="Email">{person.email || "—"}</Field>}
    {person?.phone && <Field label="Phone">{person.phone}</Field>}
    <Field label="Duties">{dutiesOf(role)}</Field>
  </>
  return <>
    <h3 id="rt-inspector-title" className="rt-inspector-title">{title}</h3>
    {designation}
    <label>Title<textarea aria-label="Title" className="rt-text" rows={1} value={role.displayName} maxLength={60} onChange={e => onRoles(patchRole(roles, role.id, { displayName: e.target.value.replace(/\n/g, " ") }))} /></label>
    {person
      ? <><label>Officer name<textarea aria-label="Officer name" className="rt-text" rows={1} value={person.name} maxLength={80} {...errorOf("name")} onChange={e => onPerson(person.id, { name: e.target.value.replace(/\n/g, " ") })} /></label><FieldMessage fieldError={fieldError} personId={person.id} field="name" /></>
      : <Field label="Officer">Open position</Field>}
    {onTeam && canMoveRoleToTeam(role)
      ? <div className="form-stack tight" data-testid="role-team">
        <label>Team<select aria-label="Team" value={teamId} onChange={e => onTeam(e.target.value)}>{teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}<option value="">{NOT_IN_TEAM}</option></select></label>
        {lead && <p className="small muted">Team lead</p>}
      </div>
      : <div className="rt-field" data-testid="role-team"><span className="cap">Team</span><p>{teamLine}</p></div>}
    <label>Reports to<select aria-label="Reports to" value={role.reportsToId ?? ""} onChange={e => onRoles(patchRole(roles, role.id, { reportsToId: e.target.value || null }), true)}><option value="">Nobody (top)</option>{reportsToChoices(roles, role.id).map(x => <option key={x.id} value={x.id}>{x.displayName}</option>)}</select></label>
    {person && <>
      {signInEmail
        ? <Field label="Sign-in email">{person.email || "—"}</Field>
        : <><label>Email<input type="email" value={person.email} maxLength={120} {...errorOf("email")} onChange={e => onPerson(person.id, { email: e.target.value })} /></label>
          <FieldMessage fieldError={fieldError} personId={person.id} field="email" /></>}
      <div className="rt-pair">
        <label>Phone<input type="tel" value={person.phone} maxLength={18} {...errorOf("phone")} onChange={e => onPerson(person.id, { phone: e.target.value })} /></label>
        <label>ASU ID<input type="text" inputMode="numeric" maxLength={10} value={person.asuId ?? ""} {...errorOf("asuId")} onChange={e => onPerson(person.id, { asuId: asuDigits(e.target.value) })} /></label>
      </div>
      <FieldMessage fieldError={fieldError} personId={person.id} field="phone" />
      <FieldMessage fieldError={fieldError} personId={person.id} field="asuId" />
    </>}
    <label>Duties<textarea aria-label="Duties" rows={4} maxLength={MAX_DUTIES} value={role.duties ?? ""} onChange={e => onRoles(patchRole(roles, role.id, { duties: e.target.value }))} /></label>
    {canDesignate ? <div className="form-stack tight">
      <button type="button" className="btn small" ref={vicePresidentButton} aria-expanded={confirmVicePresident} onClick={() => setConfirmVicePresident(current => !current)}>{isVicePresident ? "Remove vice president designation" : "Designate as vice president"}</button>
      {confirmVicePresident && <div className="rt-confirm" role="group" aria-label="Confirm vice president designation" onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeDesignation() } }}>
        <p className="small">{isVicePresident ? "This role loses its default vice president permissions." : "This role gains the default vice president permissions."} Custom permissions still apply.</p>
        <div className="action-row">
          <button type="button" className="btn small btn-primary" onClick={() => { onVicePresident?.(role.id, !isVicePresident); closeDesignation() }}>{isVicePresident ? "Remove designation" : "Confirm designation"}</button>
          <button type="button" className="btn small" ref={cancelDesignation} onClick={closeDesignation}>Cancel</button>
        </div>
      </div>}
    </div> : null}
    {saved && tools?.(role.id)}
    {removable
      ? <div className="action-row"><button type="button" className="btn small btn-quiet" aria-label={`Remove ${role.displayName}`} onClick={() => { onRoles(removeRole(roles, role.id), true); onRemoved() }}>Remove role</button></div>
      : saved && role.fn !== "president" && <p className="small muted" data-testid="remove-role-note">This role has an officer or tasks. Move them to another role first.</p>}
  </>
}

/** The roles of a team as they will be saved, in chart order. */
const membersOf = (roles: Role[], placed: Record<string, string>, teamId: string) => roles.filter(r => r.fn !== "advisor" && placed[r.id] === teamId)
const who = (people: Person[], role: Role) => `${role.displayName.trim() || "Untitled role"} · ${holderOf(people, role)?.name || "Open position"}`

/** A team for someone who cannot change teams: its colour, lead and roles. */
function TeamInspector({ team, teams, roles, people, placed, onSelectRole }: {
  team: WorkflowTeam; teams: readonly WorkflowTeam[]; roles: Role[]; people: Person[]; placed: Record<string, string>
  onSelectRole: (id: string) => void
}) {
  const members = membersOf(roles, placed, team.id)
  const lead = members.find(r => r.id === team.leadRoleId)
  return <>
    <h3 id="rt-inspector-title" className="rt-inspector-title">{team.name}</h3>
    <Field label="Colour">{TEAM_TONE_NAMES[teamTone(teams, team.id)!]}</Field>
    <Field label="Team lead">{lead ? who(people, lead) : "No lead"}</Field>
    <div className="form-stack tight only-covered">
      <span className="cap" id="rt-team-roles">Roles</span>
      {members.length
        ? <ul className="rt-team-roles" aria-labelledby="rt-team-roles">{members.map(r => <li key={r.id}><button type="button" className="link" onClick={() => onSelectRole(r.id)}>{who(people, r)}</button></li>)}</ul>
        : <p className="small muted">No roles in this team.</p>}
    </div>
  </>
}

/**
 * The team editor (DECISIONS §4): name, colour, team lead (the role whose officer leads the team in new events), its roles (remove
 * one, add another), and Delete team, which asks where the roles and tasks go. Every choice saves at once; the name after a pause.
 */
function TeamEditor({ team, roles, people, snapshot, placed, onTeams, onDelete, deleteBlocked, onSelectRole }: {
  team: WorkflowTeam; roles: Role[]; people: Person[]; snapshot: TeamSnapshot; placed: Record<string, string>
  onTeams: (next: TeamSnapshot, now?: boolean) => void; onDelete: (teamId: string, rolesTo: string, tasksTo: string) => string | null
  deleteBlocked: string | null; onSelectRole: (id: string) => void
}) {
  const { teams } = snapshot
  const { state } = useStore()
  const [deleting, setDeleting] = useState(false)
  const members = membersOf(roles, placed, team.id)
  const others = roles.filter(r => canMoveRoleToTeam(r) && placed[r.id] !== team.id)
  const tone = teamTone(teams, team.id)!
  const nameError = teamNameError(teams, team.id, team.name)
  const patch = (change: Partial<WorkflowTeam>, now: boolean) => onTeams({ ...snapshot, teams: teams.map(t => t.id === team.id ? { ...t, ...change } : t) }, now)
  const setLead = (roleId: string) => onTeams({ ...snapshot, teams: teams.map(t => { if (t.id !== team.id) return t; const { leadRoleId: _old, ...rest } = t; void _old; return roleId ? { ...rest, leadRoleId: roleId } : rest }) }, true)
  const move = (roleId: string, teamId: string) => { const next = withRoleTeam(snapshot, roles, roleId, teamId); if (next) onTeams(next, true) }
  const lead = members.some(r => r.id === team.leadRoleId) ? team.leadRoleId! : ""
  const resolvedLead = teamTaskOwner(state, team.id)
  const nameOf = (teamId: string) => teams.find(t => t.id === teamId)?.name ?? NOT_IN_TEAM
  const presidentHere = members.some(r => r.fn === "president")
  const deleteNote = deleteBlocked ?? (presidentHere ? deleteTeamProblem(state, team.id, "", "") : teams.length <= 1 ? "Keep at least one team." : null)
  return <>
    <h3 id="rt-inspector-title" className="rt-inspector-title">{team.name.trim() || "Team"}</h3>
    <div className="form-stack tight">
      <label>Name<input type="text" value={team.name} maxLength={80} aria-invalid={nameError ? true : undefined} aria-describedby={nameError ? "rt-team-name-error" : undefined} onChange={e => patch({ name: e.target.value }, false)} /></label>
      {nameError && <p className="small rt-field-error" id="rt-team-name-error">{nameError}</p>}
    </div>
    <div className="form-stack tight" role="group" aria-labelledby="rt-team-colour">
      <span className="cap" id="rt-team-colour">Colour</span>
      <div className="rt-swatches">{TEAM_TONE_NAMES.map((name, i) => <button key={name} type="button" className={`rt-swatch wfx-tone-${i}`} aria-pressed={tone === i} aria-label={name} title={name} onClick={() => { if (tone !== i) patch({ tone: i }, true) }} />)}</div>
    </div>
    <div className="form-stack tight">
      <label>Team lead<select aria-label="Team lead" value={lead} disabled={!members.length} aria-describedby="rt-team-lead-note" onChange={e => setLead(e.target.value)}>
        {members.map(r => <option key={r.id} value={r.id}>{who(people, r)}</option>)}<option value="">No lead</option>
      </select></label>
      <p className="small muted" id="rt-team-lead-note">{!members.length ? "Add a role first." : !lead ? "New tasks use the first eligible officer in this team, if available." : resolvedLead.source !== "club" ? "This lead is unavailable. New tasks use an eligible officer in this team, if available." : "New tasks use this officer when they follow the team lead."}</p>
    </div>
    <div className="form-stack tight only-covered">
      <span className="cap" id="rt-team-roles">Roles</span>
      {members.length
        ? <ul className="rt-team-roles" aria-labelledby="rt-team-roles">{members.map(r => <li key={r.id} className="rt-team-role">
          <button type="button" className="link" onClick={() => onSelectRole(r.id)}>{who(people, r)}</button>
          {canMoveRoleToTeam(r) && <button type="button" className="btn small btn-quiet" aria-label={`Remove ${r.displayName.trim() || "Untitled role"} from ${team.name}`} onClick={() => move(r.id, "")}>Remove</button>}
        </li>)}</ul>
        : <p className="small muted">No roles in this team.</p>}
      {others.length > 0 && <label>Add a role<select aria-label="Add a role" value="" onChange={e => { if (e.target.value) move(e.target.value, team.id) }}>
        <option value="">Choose a role</option>{others.map(r => <option key={r.id} value={r.id}>{r.displayName.trim() || "Untitled role"} (now {nameOf(placed[r.id] ?? "")})</option>)}
      </select></label>}
    </div>
    <div className="action-row">
      <button type="button" className="btn small btn-quiet" disabled={!!deleteNote} aria-describedby={deleteNote ? "rt-team-delete-note" : undefined} onClick={() => setDeleting(true)}>Delete team</button>
    </div>
    {deleteNote && <p className="small muted" id="rt-team-delete-note">{deleteNote}</p>}
    {deleting && <DeleteTeamDialog team={team} teams={teams} roleCount={members.length} onDelete={(rolesTo, tasksTo) => onDelete(team.id, rolesTo, tasksTo)} onCancel={() => setDeleting(false)} />}
  </>
}

/**
 * Delete a team (DECISIONS §4, §11.6, §11.17): where its roles go (another team or none) and where its tasks in the current
 * workflows go (another team). Older workflow versions and events already made keep their own copy, and Undo brings it back.
 */
function DeleteTeamDialog({ team, teams, roleCount, onDelete, onCancel }: {
  team: WorkflowTeam; teams: readonly WorkflowTeam[]; roleCount: number
  onDelete: (rolesTo: string, tasksTo: string) => string | null; onCancel: () => void
}) {
  const { state } = useStore()
  const id = useId()
  const box = useRef<HTMLDivElement>(null), first = useRef<HTMLElement | null>(null)
  const others = teams.filter(t => t.id !== team.id)
  const saved = (state.org.workflowTeams ?? []).some(t => t.id === team.id)
  const use = saved ? teamWorkflowUse(state, team.id) : { tasks: 0, workflows: 0 }
  const [rolesTo, setRolesTo] = useState(others[0]?.id ?? "")
  const [tasksTo, setTasksTo] = useState(others[0]?.id ?? "")
  const [error, setError] = useState<string | null>(null)
  const cancel = useRef(onCancel)
  useEffect(() => { cancel.current = onCancel }, [onCancel])
  useEffect(() => {
    const dialog = box.current
    if (!dialog) return
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const restore = isolateDialog(dialog)
    ;(dialog.querySelector<HTMLElement>("select") ?? first.current)?.focus()
    const keys = (event: KeyboardEvent) => {
      trapTabKey(event, dialog)
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); cancel.current() }
    }
    document.addEventListener("keydown", keys, true)
    return () => { document.removeEventListener("keydown", keys, true); restore(); if (opener?.isConnected) opener.focus() }
  }, [])
  const roles = `${roleCount} ${roleCount === 1 ? "role moves" : "roles move"} to`
  const tasks = `${use.tasks} ${use.tasks === 1 ? "step" : "steps"} in ${use.workflows} ${use.workflows === 1 ? "workflow move" : "workflows move"} to`
  const confirm = () => { const why = onDelete(roleCount ? rolesTo : "", use.workflows ? tasksTo : ""); if (why) setError(why) }
  // Portalled to <body> so no transformed ancestor can trap the fixed backdrop.
  return createPortal(<div className="wfl-dialog-backdrop" onClick={event => { if (event.currentTarget === event.target) onCancel() }}>
    <div className="wfl-dialog card form-stack" ref={box} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-text`} data-testid="delete-team-dialog">
      <h3 id={`${id}-title`}>Delete {team.name.trim() || "this team"}?</h3>
      {roleCount > 0 && <label>{roles}<select value={rolesTo} onChange={e => setRolesTo(e.target.value)}>{others.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}<option value="">{NOT_IN_TEAM}</option></select></label>}
      {use.workflows > 0 && <label>{tasks}<select value={tasksTo} onChange={e => setTasksTo(e.target.value)}>{others.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>}
      <p id={`${id}-text`} className="small muted">{use.workflows ? "Each workflow saves a new version with the steps moved, so you can undo this. " : ""}Events already made keep their own copy.</p>
      {error && <p className="small rt-field-error" role="alert">{error}</p>}
      <div className="action-row wfl-dialog-actions">
        <button type="button" className="btn btn-primary" onClick={confirm}>Delete team</button>
        <button type="button" className="btn" ref={el => { first.current = el }} onClick={onCancel}>Cancel</button>
      </div>
    </div>
  </div>, document.body)
}
