import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { useStore } from "../../data/store"
import type { Person, Role, RoleFunction, WorkflowTeam } from "../../data/types"
import { MAX_DUTIES, dutiesOf } from "../../data/structure"
import { addRole, asuDigits, bossTitle, canAddRole, canRemoveRole, holderOf, patchRole, removeRole, reportsToChoices, type PersonPatch } from "../../data/roleEdits"
import { blockedReason, can, PRIVILEGED_FUNCTIONS } from "../../data/capabilities"
import { ROLE_FUNCTIONS, roleInUse, type DirectoryEntry } from "../../data/settings"
import { MAX_WORKFLOW_TEAMS, newTeam, teamNameError, teamOfRole, teamSnapshot, teamStepCounts, teamWorkflowUse, withRoleTeam, type TeamSnapshot } from "../../data/workflowTeamSettings"
import { NOT_IN_TEAM, teamTone } from "../../engine/teamOrgChart"
import { isolateDialog, trapTabKey } from "../../lib/focus"
import { useRail } from "../rail/RailContext"
import { RolesTable } from "./RolesTable"
import { TeamOrgChart, type RolesSelection } from "./TeamOrgChart"
import "../workflowLibrary/workflowLibrary.css"

const detailId = (s: RolesSelection) => `${s.kind}:${s.id}`
const steps = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`
/** A field the directory save refused, from `directoryProblem`: shown next to that field. */
export type FieldError = { personId: string | null; field: keyof Omit<DirectoryEntry, "id"> | null; message: string } | null
export const fnLabel = (fn: RoleFunction) => ROLE_FUNCTIONS.find(f => f.value === fn)?.label ?? fn
/** What a privileged function carries, for the one-line confirm when a saved role moves into or out of it. */
const ACCESS: Partial<Record<RoleFunction, string>> = {
  president: "every right in Platypus",
  vice_president: "lead rights (club settings, roles, workflows, onboarding and events)",
  finance: "the right to move funding requests forward",
}
const privileged = (fn: RoleFunction | undefined) => !!fn && PRIVILEGED_FUNCTIONS.includes(fn)
/** "Treasurer loses the right to move funding requests forward and gains lead rights (…)." or null when nothing changes. */
export function accessChange(title: string, from: RoleFunction, to: RoleFunction): string | null {
  const parts = [privileged(from) && from !== to ? `loses ${ACCESS[from]}` : "", privileged(to) && from !== to ? `gains ${ACCESS[to]}` : ""].filter(Boolean)
  return parts.length ? `${title.trim() || "This role"} ${parts.join(" and ")}.` : null
}

/** The team colours in `wfx-tone-N` order (src/styles/fb-10-team-tones.css), named for the colour buttons. */
export const TEAM_TONE_NAMES: readonly string[] = ["Teal", "Blue", "Amber", "Green", "Purple", "Red"]

/** The views of People & teams (DECISIONS §4, §8): the Chart (main), the Contact list, and New officers (onboarding). */
export type PeopleView = "chart" | "list" | "officers"
export const PEOPLE_VIEWS: readonly { id: PeopleView; label: string }[] = [
  { id: "chart", label: "Chart" }, { id: "list", label: "Contact list" }, { id: "officers", label: "New officers" },
]

export interface RolesTeamsProps {
  /** The open view, when the caller keeps it (Settings keeps it in `?view=`); otherwise the Chart, kept here. */
  view?: PeopleView
  onView?: (view: PeopleView) => void
  /** What the New officers view shows. Absent: that view is not offered. */
  officers?: ReactNode
  roles: Role[]; people: Person[]
  /** The teams and role → team map being edited (saved with the roles); the stored ones when not given. */
  teams?: WorkflowTeam[]; roleTeams?: Record<string, string>
  /** `now`: a choice (a select, add, remove) that saves at once; text waits for the pause. */
  onRoles: (roles: Role[], now?: boolean) => void
  onPerson: (personId: string, patch: PersonPatch) => void
  /** Change the teams or the role → team map; same `now` rule as onRoles. Absent: teams are shown, not edited. */
  onTeams?: (next: TeamSnapshot, now?: boolean) => void
  /** Delete a team, moving its roles to `rolesTo` ("" = no team) and its tasks to `tasksTo`. Returns why it could not, or null. */
  onDeleteTeam?: (teamId: string, rolesTo: string, tasksTo: string) => string | null
  /** Why a team cannot be deleted right now (an unsaved change that was refused), or null. */
  deleteBlocked?: string | null
  /** The viewer cannot change roles or the directory: everything shows as text, and the chart can still be explored. */
  readOnly: boolean
  fieldError?: FieldError
  roleTools?: (roleId: string) => ReactNode
}

/**
 * Settings › People & teams (DECISIONS §4; REVIEW §3): the Chart, the main view, with teams as coloured areas, or the Contact
 * list, and an editor for the selected role or team in the side panel's Details. Whoever may change roles (`roles.edit`) edits
 * teams here: "+ Team", a team's name, colour, lead and roles, the team menu on each role card, and Delete team, which asks where
 * the team's roles and tasks go. Roles, teams and officer contact fields are drafts saved by PeopleSettings.
 */
export function PeopleChart({ view: viewIn, onView, officers, roles, people, teams: teamsIn, roleTeams: roleTeamsIn, onRoles, onPerson, onTeams, onDeleteTeam, deleteBlocked = null, readOnly, fieldError = null, roleTools }: RolesTeamsProps) {
  const { state } = useStore()
  const rail = useRail()
  const [ownView, setOwnView] = useState<PeopleView>("chart")
  const asked = viewIn ?? ownView
  const view: PeopleView = asked === "officers" && !officers ? "chart" : asked
  const setView = (next: PeopleView) => { if (onView) onView(next); else setOwnView(next) }
  const [picked, setPicked] = useState<RolesSelection | null>(null)
  const stored = teamSnapshot(state)
  const teams = teamsIn ?? stored.teams, roleTeams = roleTeamsIn ?? stored.roleTeams
  const snapshot: TeamSnapshot = { teams, roleTeams }
  const editTeams = readOnly ? undefined : onTeams
  // Each role's team as it will be saved: its choice, else the default team for a role nobody placed yet.
  const placed: Record<string, string> = Object.fromEntries(roles.filter(r => r.fn !== "advisor").map(r => [r.id, teamOfRole(state, snapshot, r)]))
  const { templateName, counts } = teamStepCounts(state)
  const valid = !!picked && (picked.kind === "role" ? roles.some(r => r.id === picked.id) : teams.some(t => t.id === picked.id))
  // The picked role or team opens in the side panel's Details, as a workflow step does; no second column beside the chart
  // (Juanxi, 2026-12-02). Details shows this page's editor only while it holds our selection; closing Details deselects the chart.
  const ours = !!picked && rail.detail?.kind === "roles" && rail.detail.id === detailId(picked)
  const selected: RolesSelection | null = ours && valid && view === "chart" ? picked : null
  const select = (next: RolesSelection) => {
    // The new editor mounts one render later; clear the previous one now so a fast edit can never land on the wrong role or team.
    if (!picked || detailId(next) !== detailId(picked)) rail.setWorkflowDetail(null)
    setPicked(next); setView("chart"); rail.show({ kind: "roles", id: detailId(next) })
  }
  const close = () => { setPicked(null); rail.closeDetail() }
  const showView = (next: PeopleView) => { setView(next); if (next !== "chart" && ours) close() }
  const teamTag = (roleId: string) => { const id = placed[roleId], team = teams.find(t => t.id === id); return team ? { name: team.name, tone: teamTone(teams, team.id)! } : null }
  const plusRole = () => { const next = addRole(roles); onRoles(next.roles, true); select({ kind: "role", id: next.role.id }) }
  const addTeam = useRef<HTMLButtonElement>(null)
  const plusTeam = () => {
    if (!editTeams) return
    const team = newTeam(teams, `team-${crypto.randomUUID()}`)
    editTeams({ teams: [...teams, team], roleTeams }, true)
    select({ kind: "team", id: team.id })
  }
  const moveRole = (roleId: string, teamId: string) => { const next = editTeams && withRoleTeam(snapshot, roles, roleId, teamId); if (next) editTeams!(next, true) }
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
        ? <RoleInspector key={selected.id} role={roles.find(r => r.id === selected.id)!} roles={roles} people={people} teams={teams} teamId={placed[selected.id] ?? ""} counts={counts} templateName={templateName} onRoles={onRoles} onPerson={onPerson} onTeam={editTeams && (teamId => moveRole(selected.id, teamId))} readOnly={readOnly} fieldError={fieldError} onRemoved={close} tools={roleTools} />
        : editTeams && deleteTeam
          ? <TeamEditor key={selected.id} team={teams.find(t => t.id === selected.id)!} roles={roles} people={people} snapshot={snapshot} placed={placed} counts={counts} templateName={templateName} onTeams={editTeams} onDelete={deleteTeam} deleteBlocked={deleteBlocked} onSelectRole={id => select({ kind: "role", id })} />
          : <TeamInspector key={selected.id} team={teams.find(t => t.id === selected.id)!} teams={teams} roles={roles} people={people} placed={placed} counts={counts} templateName={templateName} onSelectRole={id => select({ kind: "role", id })} />}
    </section>)
    return () => rail.setWorkflowDetail(null)
  }, [selected?.kind, selected?.id, roles, people, teams, roleTeams, state, readOnly, fieldError, deleteBlocked, onRoles, onPerson, onTeams, onDeleteTeam, roleTools])
  // A role or team closed or removed elsewhere (or a new one taken back by Undo) leaves nothing to show: close Details, not an empty editor.
  useEffect(() => { if (ours && !valid) close() }, [ours, valid])
  // Leaving People & teams for another Settings tab takes its editor out of Details.
  const detailNow = useRef(rail.detail)
  detailNow.current = rail.detail
  const closeDetail = rail.closeDetail
  useEffect(() => () => { if (detailNow.current?.kind === "roles") closeDetail() }, [closeDetail])

  return <div className="rt-wrap">
    <div className="rt-toolbar action-row">
      <div className="seg" role="group" aria-label="Roles view">{PEOPLE_VIEWS.filter(v => v.id !== "officers" || officers).map(v =>
        <button key={v.id} type="button" aria-pressed={view === v.id} onClick={() => showView(v.id)}>{v.label}</button>)}</div>
      {!readOnly && view !== "officers" && <button type="button" className="btn small" disabled={!canAddRole(roles)} onClick={plusRole}>+ Role</button>}
      {editTeams && view !== "officers" && <button type="button" ref={addTeam} className="btn small" disabled={teams.length >= MAX_WORKFLOW_TEAMS} onClick={plusTeam}>+ Team</button>}
    </div>
    <div className="rt-main">
      {view === "officers" ? officers : view === "chart"
        ? <TeamOrgChart roles={roles} people={people} teams={teams} roleTeams={placed} stepCounts={counts} selected={selected} onSelect={select} onRoleTeam={editTeams && moveRole} />
        : <RolesTable roles={roles} people={people} teamOf={teamTag} teamChoice={editTeams && { teams, teamIdOf: id => placed[id] ?? "", onTeam: moveRole }} onRoles={onRoles} onPerson={onPerson} readOnly={readOnly} fieldError={fieldError} />}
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
export function FieldMessage({ fieldError, personId, field }: { fieldError: FieldError; personId: string | undefined; field: string }) {
  const { on } = errorProps(fieldError, personId, field)
  return on ? <p className="small rt-field-error" id={`rt-err-${personId}-${field}`} data-testid="directory-field-error">{fieldError!.message}</p> : null
}

function RoleInspector({ role, roles, people, teams, teamId, counts, templateName, onRoles, onPerson, onTeam, readOnly, fieldError, onRemoved, tools }: {
  role: Role; roles: Role[]; people: Person[]; teams: readonly WorkflowTeam[]; teamId: string; counts: Record<string, number>; templateName: string
  onRoles: (roles: Role[], now?: boolean) => void; onPerson: (personId: string, patch: PersonPatch) => void; onTeam?: (teamId: string) => void
  readOnly: boolean; fieldError: FieldError; onRemoved: () => void; tools?: (roleId: string) => ReactNode
}) {
  const { state } = useStore()
  const [confirm, setConfirm] = useState<RoleFunction | null>(null)
  const person = holderOf(people, role)
  const saved = state.roles.find(r => r.id === role.id)
  const team = teams.find(t => t.id === teamId)
  const lead = !!team && team.leadRoleId === role.id
  const teamLine = role.fn === "advisor" ? "Advisors are not in a team." : team ? <>{team.name}{lead ? " (team lead)" : ""} · owns {steps(counts[team.id] ?? 0)} in {templateName}.</> : `${NOT_IN_TEAM}.`
  const president = can(state, "roles.setFunction")
  const fnBlocked = role.fn === "president" ? "The club has one president." : !president && privileged(saved?.fn ?? role.fn) ? blockedReason(state, "roles.setFunction") : null
  // A rename never changes a saved role's function; a new role's title still suggests one, but never a privileged one the viewer may not give.
  const rename = (displayName: string) => {
    let next = patchRole(roles, role.id, { displayName }, !saved)
    if (!saved && !president) next = next.map(r => r.id === role.id && privileged(r.fn) ? { ...r, fn: role.fn } : r)
    onRoles(next)
  }
  const chooseFn = (fn: RoleFunction) => {
    if (saved && (privileged(saved.fn) || privileged(fn)) && fn !== saved.fn) { setConfirm(fn); return }
    setConfirm(null)
    onRoles(patchRole(roles, role.id, { fn }), true)
  }
  const used = saved ? roleInUse(state, saved, roles.filter(r => r.id !== role.id)) : null
  const removable = canRemoveRole(role, people) && !used
  const errorOf = (field: string) => errorProps(fieldError, person?.id, field).props
  const title = role.displayName.trim() || "Untitled role"

  if (readOnly) return <>
    <h3 id="rt-inspector-title" className="rt-inspector-title">{title}</h3>
    <Field label="Function">{fnLabel(role.fn)}</Field>
    <Field label="Officer">{person?.name || "Open position"}</Field>
    <Field label="Reports to">{bossTitle(roles, role)}</Field>
    <Field label="Team">{teamLine}</Field>
    {person && <Field label="Email">{person.email || "—"}</Field>}
    {person?.phone && <Field label="Phone">{person.phone}</Field>}
    <Field label="Duties">{dutiesOf(role)}</Field>
  </>
  return <>
    <h3 id="rt-inspector-title" className="rt-inspector-title">{title}</h3>
    <label>Title<input type="text" value={role.displayName} maxLength={60} onChange={e => rename(e.target.value)} /></label>
    <div className="form-stack tight">
      <label>Function<select aria-label="Function" value={confirm ?? role.fn} disabled={!!fnBlocked} aria-describedby={fnBlocked ? "rt-fn-note" : undefined} onChange={e => chooseFn(e.target.value as RoleFunction)}>
        {ROLE_FUNCTIONS.map(f => <option key={f.value} value={f.value} disabled={f.value !== role.fn && (f.value === "president" || (!president && privileged(f.value)))}>{f.label}</option>)}
      </select></label>
      {fnBlocked && <p className="small muted" id="rt-fn-note">{fnBlocked}</p>}
      {confirm && saved && <div className="rt-confirm" role="group" aria-label="Confirm the function change" data-testid="function-confirm">
        <p className="small">{accessChange(role.displayName, saved.fn, confirm)}</p>
        <div className="action-row">
          <button type="button" className="btn small btn-primary" onClick={() => { onRoles(patchRole(roles, role.id, { fn: confirm }), true); setConfirm(null) }}>Make it {fnLabel(confirm)}</button>
          <button type="button" className="btn small" onClick={() => setConfirm(null)}>Cancel</button>
        </div>
      </div>}
    </div>
    {person
      ? <><label>Officer name<input type="text" value={person.name} maxLength={80} {...errorOf("name")} onChange={e => onPerson(person.id, { name: e.target.value })} /></label><FieldMessage fieldError={fieldError} personId={person.id} field="name" /></>
      : <Field label="Officer">Open position</Field>}
    <label>Reports to<select aria-label="Reports to" value={role.reportsToId ?? ""} onChange={e => onRoles(patchRole(roles, role.id, { reportsToId: e.target.value || null }), true)}><option value="">Nobody (top)</option>{reportsToChoices(roles, role.id).map(x => <option key={x.id} value={x.id}>{x.displayName}</option>)}</select></label>
    {onTeam && role.fn !== "advisor"
      ? <div className="form-stack tight" data-testid="role-team">
        <label>Team<select aria-label="Team" value={teamId} onChange={e => onTeam(e.target.value)}>{teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}<option value="">{NOT_IN_TEAM}</option></select></label>
        {team && <p className="small muted">{lead ? "Team lead · " : ""}{team.name} owns {steps(counts[team.id] ?? 0)} in {templateName}.</p>}
      </div>
      : <div className="rt-field" data-testid="role-team"><span className="cap">Team</span><p>{teamLine}</p></div>}
    {person && <>
      <label>Email<input type="email" value={person.email} maxLength={120} {...errorOf("email")} onChange={e => onPerson(person.id, { email: e.target.value })} /></label>
      <FieldMessage fieldError={fieldError} personId={person.id} field="email" />
      <div className="rt-pair">
        <label>Phone<input type="tel" value={person.phone} maxLength={18} {...errorOf("phone")} onChange={e => onPerson(person.id, { phone: e.target.value })} /></label>
        <label>ASU ID<input type="text" inputMode="numeric" maxLength={10} value={person.asuId ?? ""} {...errorOf("asuId")} onChange={e => onPerson(person.id, { asuId: asuDigits(e.target.value) })} /></label>
      </div>
      <FieldMessage fieldError={fieldError} personId={person.id} field="phone" />
      <FieldMessage fieldError={fieldError} personId={person.id} field="asuId" />
    </>}
    <label>Duties<textarea aria-label="Duties" rows={4} maxLength={MAX_DUTIES} value={role.duties ?? ""} onChange={e => onRoles(patchRole(roles, role.id, { duties: e.target.value }))} /></label>
    {saved && tools?.(role.id)}
    {removable
      ? <div className="action-row"><button type="button" className="btn small btn-quiet" aria-label={`Remove ${role.displayName}`} onClick={() => { onRoles(removeRole(roles, role.id), true); onRemoved() }}>Remove role</button></div>
      : saved && role.fn !== "president" && <p className="small muted" data-testid="remove-role-note">{used && used !== "an officer" ? `Used by ${used}. ` : ""}To remove it, use Close role under Change this role.</p>}
  </>
}

/** The roles of a team as they will be saved, in chart order. */
const membersOf = (roles: Role[], placed: Record<string, string>, teamId: string) => roles.filter(r => r.fn !== "advisor" && placed[r.id] === teamId)
const who = (people: Person[], role: Role) => `${role.displayName.trim() || "Untitled role"} · ${holderOf(people, role)?.name || "Open position"}`

/** A team for someone who cannot change teams: its colour, lead, roles and how much of the workflow it owns. */
function TeamInspector({ team, teams, roles, people, placed, counts, templateName, onSelectRole }: {
  team: WorkflowTeam; teams: readonly WorkflowTeam[]; roles: Role[]; people: Person[]; placed: Record<string, string>; counts: Record<string, number>; templateName: string
  onSelectRole: (id: string) => void
}) {
  const members = membersOf(roles, placed, team.id)
  const lead = members.find(r => r.id === team.leadRoleId)
  return <>
    <h3 id="rt-inspector-title" className="rt-inspector-title">{team.name}</h3>
    <Field label="Colour">{TEAM_TONE_NAMES[teamTone(teams, team.id)!]}</Field>
    <Field label="Team lead">{lead ? who(people, lead) : "No lead"}</Field>
    <div className="form-stack tight">
      <span className="cap" id="rt-team-roles">Roles</span>
      {members.length
        ? <ul className="rt-team-roles" aria-labelledby="rt-team-roles">{members.map(r => <li key={r.id}><button type="button" className="link" onClick={() => onSelectRole(r.id)}>{who(people, r)}</button></li>)}</ul>
        : <p className="small muted">No roles in this team.</p>}
    </div>
    <p className="small muted">{steps(counts[team.id] ?? 0)} in {templateName}.</p>
  </>
}

/**
 * The team editor (DECISIONS §4): name, colour, team lead (the role whose officer leads the team in new events), its roles (remove
 * one, add another), and Delete team, which asks where the roles and tasks go. Every choice saves at once; the name after a pause.
 */
function TeamEditor({ team, roles, people, snapshot, placed, counts, templateName, onTeams, onDelete, deleteBlocked, onSelectRole }: {
  team: WorkflowTeam; roles: Role[]; people: Person[]; snapshot: TeamSnapshot; placed: Record<string, string>; counts: Record<string, number>; templateName: string
  onTeams: (next: TeamSnapshot, now?: boolean) => void; onDelete: (teamId: string, rolesTo: string, tasksTo: string) => string | null
  deleteBlocked: string | null; onSelectRole: (id: string) => void
}) {
  const { teams } = snapshot
  const [deleting, setDeleting] = useState(false)
  const members = membersOf(roles, placed, team.id)
  const others = roles.filter(r => r.fn !== "advisor" && placed[r.id] !== team.id)
  const tone = teamTone(teams, team.id)!
  const nameError = teamNameError(teams, team.id, team.name)
  const patch = (change: Partial<WorkflowTeam>, now: boolean) => onTeams({ ...snapshot, teams: teams.map(t => t.id === team.id ? { ...t, ...change } : t) }, now)
  const setLead = (roleId: string) => onTeams({ ...snapshot, teams: teams.map(t => { if (t.id !== team.id) return t; const { leadRoleId: _old, ...rest } = t; void _old; return roleId ? { ...rest, leadRoleId: roleId } : rest }) }, true)
  const move = (roleId: string, teamId: string) => { const next = withRoleTeam(snapshot, roles, roleId, teamId); if (next) onTeams(next, true) }
  const lead = members.some(r => r.id === team.leadRoleId) ? team.leadRoleId! : ""
  const nameOf = (teamId: string) => teams.find(t => t.id === teamId)?.name ?? NOT_IN_TEAM
  const deleteNote = deleteBlocked ?? (teams.length <= 1 ? "Keep at least one team." : null)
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
      <p className="small muted" id="rt-team-lead-note">{members.length ? "In a new event, the officer in this role leads the team's tasks." : "Add a role first."}</p>
    </div>
    <div className="form-stack tight">
      <span className="cap" id="rt-team-roles">Roles</span>
      {members.length
        ? <ul className="rt-team-roles" aria-labelledby="rt-team-roles">{members.map(r => <li key={r.id} className="rt-team-role">
          <button type="button" className="link" onClick={() => onSelectRole(r.id)}>{who(people, r)}</button>
          <button type="button" className="btn small btn-quiet" aria-label={`Remove ${r.displayName.trim() || "Untitled role"} from ${team.name}`} onClick={() => move(r.id, "")}>Remove</button>
        </li>)}</ul>
        : <p className="small muted">No roles in this team.</p>}
      {others.length > 0 && <label>Add a role<select aria-label="Add a role" value="" onChange={e => { if (e.target.value) move(e.target.value, team.id) }}>
        <option value="">Choose a role</option>{others.map(r => <option key={r.id} value={r.id}>{r.displayName.trim() || "Untitled role"} (now {nameOf(placed[r.id] ?? "")})</option>)}
      </select></label>}
    </div>
    <p className="small muted" data-testid="team-steps">{steps(counts[team.id] ?? 0)} in {templateName}.</p>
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
