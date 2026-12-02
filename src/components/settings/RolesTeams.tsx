import { useState, type KeyboardEvent, type ReactNode } from "react"
import { useStore } from "../../data/store"
import type { Person, Role, RoleFunction, WorkflowTeam } from "../../data/types"
import { MAX_DUTIES, dutiesOf } from "../../data/structure"
import { addRole, asuDigits, bossTitle, canAddRole, canRemoveRole, holderOf, patchPerson, patchRole, removeRole, reportsToChoices, type PersonPatch } from "../../data/roleEdits"
import { blockedReason, can, PRIVILEGED_FUNCTIONS } from "../../data/capabilities"
import { ROLE_FUNCTIONS, roleInUse, type DirectoryEntry } from "../../data/settings"
import { teamSnapshot, teamStepCounts } from "../../data/workflowTeamSettings"
import { TEAM_TONES } from "../../engine/teamOrgChart"
import { RolesTable } from "./RolesTable"
import { TeamOrgChart, type RolesSelection } from "./TeamOrgChart"
import { useSettingsNav } from "./settingsNav"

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

export interface RolesTeamsProps {
  roles: Role[]; people: Person[]
  /** `now`: a choice (a select, add, remove) that saves at once; text waits for the pause. */
  onRoles: (roles: Role[], now?: boolean) => void
  onPerson: (personId: string, patch: PersonPatch) => void
  /** The viewer cannot change roles or the directory: everything shows as text, and the chart can still be explored. */
  readOnly: boolean
  fieldError?: FieldError
  roleTools?: (roleId: string) => ReactNode
}

/**
 * Settings › People & roles (concept C, docs/feedback-fix/ROLES_TEAMS_CONCEPTS_2026-11-19.md; Settings overhaul ②B/③B): the organization
 * chart with workflow teams as coloured areas, or the contact list, and an inspector for the selected role or team. Roles and officer
 * contact fields are drafts saved by PeopleSettings. Teams are only shown here; they are edited in Settings › Workflow.
 */
export function PeopleChart({ roles, people, onRoles, onPerson, readOnly, fieldError = null, roleTools }: RolesTeamsProps) {
  const { state } = useStore()
  const [view, setView] = useState<"chart" | "list">("chart")
  const presidentId = roles.find(r => r.fn === "president")?.id ?? roles[0]?.id ?? ""
  const [picked, setPicked] = useState<RolesSelection>({ kind: "role", id: presidentId })
  const { teams, roleTeams } = teamSnapshot(state)
  const { templateName, counts } = teamStepCounts(state)
  const valid = picked.kind === "role" ? roles.some(r => r.id === picked.id) : teams.some(t => t.id === picked.id)
  const selected: RolesSelection = valid ? picked : { kind: "role", id: presidentId }
  const select = (next: RolesSelection) => { setPicked(next); setView("chart") }
  const reset = () => setPicked({ kind: "role", id: presidentId })
  const teamTag = (roleId: string) => { const i = teams.findIndex(t => t.id === roleTeams[roleId]); return i < 0 || state.roles.find(r => r.id === roleId)?.fn === "advisor" ? null : { name: teams[i].name, tone: i % TEAM_TONES } }
  const plusRole = () => { const next = addRole(roles); onRoles(next.roles, true); select({ kind: "role", id: next.role.id }) }
  const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !(selected.kind === "role" && selected.id === presidentId)) { e.stopPropagation(); reset() } }

  return <div className="rt-wrap" onKeyDown={onKey}>
    <div className="rt-toolbar action-row">
      <div className="seg" role="group" aria-label="Roles view"><button type="button" aria-pressed={view === "chart"} onClick={() => setView("chart")}>Chart</button><button type="button" aria-pressed={view === "list"} onClick={() => setView("list")}>Contact list</button></div>
      {!readOnly && <button type="button" className="btn small" disabled={!canAddRole(roles)} onClick={plusRole}>+ Role</button>}
    </div>
    <div className={`rt-layout${view === "list" ? " is-list" : ""}`}>
      <div className="rt-main">
        {view === "chart"
          ? <TeamOrgChart roles={roles} people={people} teams={teams} roleTeams={roleTeams} stepCounts={counts} selected={selected} onSelect={select} />
          : <RolesTable roles={roles} people={people} teamOf={teamTag} onRoles={onRoles} onPerson={onPerson} readOnly={readOnly} fieldError={fieldError} />}
      </div>
      {view === "chart" && <aside className="rt-inspector form-stack" aria-labelledby="rt-inspector-title" data-testid="roles-inspector">
        {selected.kind === "role"
          ? <RoleInspector key={selected.id} role={roles.find(r => r.id === selected.id)!} roles={roles} people={people} teams={teams} counts={counts} templateName={templateName} onRoles={onRoles} onPerson={onPerson} readOnly={readOnly} fieldError={fieldError} onClose={reset} onRemoved={reset} tools={roleTools} />
          : <TeamInspector key={selected.id} team={teams.find(t => t.id === selected.id)!} roles={roles} people={people} counts={counts} templateName={templateName} onClose={reset} onSelectRole={id => select({ kind: "role", id })} />}
      </aside>}
    </div>
  </div>
}

/**
 * The pre-overhaul props, for Settings.tsx until the wave 2 shell renders PeopleSettings: one draft of roles and people and a save line.
 * Remove at integration, together with ClubSettings' roles tab.
 */
export function RolesTeams({ roles, people, onChange, status, roleTools }: { roles: Role[]; people: Person[]; onChange: (roles: Role[], people?: Person[]) => void; status: ReactNode; roleTools?: (roleId: string) => ReactNode }) {
  return <><PeopleChart roles={roles} people={people} onRoles={next => onChange(next, people)} onPerson={(id, patch) => onChange(roles, patchPerson(people, id, patch))} readOnly={false} roleTools={roleTools} />{status}</>
}

function Close({ onClose }: { onClose: () => void }) {
  return <button type="button" className="icon-btn rt-close" aria-label="Close details" title="Back to the president" onClick={onClose}>×</button>
}

/** "Change in Workflow", for those who may open Workflow (the tab is hidden from everyone else). */
function WorkflowLink() {
  const { state } = useStore()
  const go = useSettingsNav()
  return can(state, "workflow.edit") ? <> <button type="button" className="link" onClick={() => go("workflow")}>Change in Workflow</button></> : null
}

/** A read-only field: label and value, the way every read-only field in People & roles looks. */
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

function RoleInspector({ role, roles, people, teams, counts, templateName, onRoles, onPerson, readOnly, fieldError, onClose, onRemoved, tools }: {
  role: Role; roles: Role[]; people: Person[]; teams: readonly WorkflowTeam[]; counts: Record<string, number>; templateName: string
  onRoles: (roles: Role[], now?: boolean) => void; onPerson: (personId: string, patch: PersonPatch) => void; readOnly: boolean; fieldError: FieldError
  onClose: () => void; onRemoved: () => void; tools?: (roleId: string) => ReactNode
}) {
  const { state } = useStore()
  const [confirm, setConfirm] = useState<RoleFunction | null>(null)
  const person = holderOf(people, role)
  const saved = state.roles.find(r => r.id === role.id)
  const teamId = saved ? state.org.workflowRoleTeams?.[role.id] ?? "" : ""
  const team = teams.find(t => t.id === teamId)
  const teamLine = role.fn === "advisor" ? "Advisors are not part of workflow teams." : !saved ? "Choose its team in Workflow once the role is saved."
    : team ? <>{team.name} · owns {steps(counts[team.id] ?? 0)} in {templateName}.</> : "Not in a team."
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
    <header className="rt-inspector-head"><h3 id="rt-inspector-title">{title}</h3><Close onClose={onClose} /></header>
    <Field label="Function">{fnLabel(role.fn)}</Field>
    <Field label="Officer">{person?.name || "Open position"}</Field>
    <Field label="Reports to">{bossTitle(roles, role)}</Field>
    <Field label="Team">{teamLine}</Field>
    {person && <Field label="Email">{person.email || "—"}</Field>}
    {person?.phone && <Field label="Phone">{person.phone}</Field>}
    <Field label="Duties">{dutiesOf(role)}</Field>
  </>
  return <>
    <header className="rt-inspector-head"><h3 id="rt-inspector-title">{title}</h3><Close onClose={onClose} /></header>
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
    <div className="rt-field" data-testid="role-team"><span className="cap">Team</span><p>{teamLine}{saved && role.fn !== "advisor" && <WorkflowLink />}</p></div>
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

function TeamInspector({ team, roles, people, counts, templateName, onClose, onSelectRole }: {
  team: WorkflowTeam; roles: Role[]; people: Person[]; counts: Record<string, number>; templateName: string
  onClose: () => void; onSelectRole: (id: string) => void
}) {
  const { state } = useStore()
  const { roleTeams } = teamSnapshot(state)
  const members = roles.filter(r => r.fn !== "advisor" && state.roles.some(s => s.id === r.id) && roleTeams[r.id] === team.id)
  return <>
    <header className="rt-inspector-head"><h3 id="rt-inspector-title">{team.name}</h3><Close onClose={onClose} /></header>
    <div className="form-stack tight">
      <span className="cap" id="rt-team-roles">Roles</span>
      {members.length
        ? <ul className="rt-team-roles" aria-labelledby="rt-team-roles">{members.map(r => <li key={r.id}><button type="button" className="link" onClick={() => onSelectRole(r.id)}>{r.displayName} · {holderOf(people, r)?.name || "Open position"}</button></li>)}</ul>
        : <p className="small muted">No roles in this team.</p>}
    </div>
    <p className="small muted">{steps(counts[team.id] ?? 0)} in {templateName}.<WorkflowLink /></p>
  </>
}
