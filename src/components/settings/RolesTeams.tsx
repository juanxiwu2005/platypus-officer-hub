import { useEffect, useRef, useState, type ReactNode } from "react"
import { useStore } from "../../data/store"
import type { Person, Role, WorkflowTeam } from "../../data/types"
import { MAX_DUTIES } from "../../data/structure"
import { addRole, asuDigits, canAddRole, canRemoveRole, holderOf, patchPerson, patchRole, removeRole, reportsToChoices, type PersonPatch } from "../../data/roleEdits"
import { MAX_WORKFLOW_TEAMS, nextTeamName, savableRoleTeams, teamDeleteBlock, teamNameError, teamSnapshot, teamStepCounts, withRoleTeam, type TeamSnapshot } from "../../data/workflowTeamSettings"
import { TEAM_TONES } from "../../engine/teamOrgChart"
import { useRail } from "../rail/RailContext"
import { RolesTable } from "./RolesTable"
import { TeamOrgChart, type RolesSelection } from "./TeamOrgChart"
import { useSettingsNav } from "./settingsNav"

const steps = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`
type TeamStatus = { text: string; undo?: TeamSnapshot; failed?: boolean } | null
const detailId = (s: RolesSelection) => `${s.kind}:${s.id}`

/**
 * Settings → Roles & teams (concept C, docs/feedback-fix/ROLES_TEAMS_CONCEPTS_2026-11-19.md): the organization chart with workflow
 * teams as coloured areas. The selected role or team opens in the side panel's Details tab, as a workflow step does; the page no
 * longer draws a second inspector column beside the chart (Juanxi, 2026-12-02). Roles and people are the ClubSettings draft
 * (`onChange`, saved by its autosave with Undo; `status` is that save line). Teams are the organization's workflow teams, the same
 * ones the Settings → Workflow canvas uses; they save at once with saveWorkflowTeams, with their own Undo. `roleTools` adds the
 * page's own tools under a saved role in its editor (Settings passes "Change this role").
 */
export function RolesTeams({ roles, people, onChange, status, roleTools }: { roles: Role[]; people: Person[]; onChange: (roles: Role[], people?: Person[]) => void; status: ReactNode; roleTools?: (roleId: string) => ReactNode }) {
  const { state, tryDispatch } = useStore()
  const rail = useRail()
  const go = useSettingsNav()
  const [view, setView] = useState<"chart" | "list">("chart")
  const [picked, setPicked] = useState<RolesSelection | null>(null)
  const [teamStatus, setTeamStatus] = useState<TeamStatus>(null)
  const [rev, setRev] = useState(0)
  const { teams, roleTeams } = teamSnapshot(state)
  const { templateName, counts } = teamStepCounts(state)
  const valid = !!picked && (picked.kind === "role" ? roles.some(r => r.id === picked.id) : teams.some(t => t.id === picked.id))
  // Details shows this page's editor only while it holds our selection; closing Details (✕ or Escape) deselects the chart.
  const ours = !!picked && rail.detail?.kind === "roles" && rail.detail.id === detailId(picked)
  const selected: RolesSelection | null = ours && valid && view === "chart" ? picked : null
  const select = (next: RolesSelection) => {
    // The new editor mounts one render later; clear the previous one now so a fast edit can never land on the wrong role or team.
    if (!picked || detailId(next) !== detailId(picked)) rail.setWorkflowDetail(null)
    setPicked(next); setView("chart"); rail.show({ kind: "roles", id: detailId(next) })
  }
  const close = () => { setPicked(null); rail.closeDetail() }
  const teamTag = (roleId: string) => { const i = teams.findIndex(t => t.id === roleTeams[roleId]); return i < 0 || state.roles.find(r => r.id === roleId)?.fn === "advisor" ? null : { name: teams[i].name, tone: i % TEAM_TONES } }

  /** Every team change saves at once; Undo puts back the teams and role map from before it. */
  const saveTeams = (next: TeamSnapshot, text: string, before: TeamSnapshot = teamSnapshot(state)): boolean => {
    if (!tryDispatch({ type: "saveWorkflowTeams", teams: next.teams, roleTeams: savableRoleTeams(state, next.teams, next.roleTeams) })) { setTeamStatus({ text: "Could not save the team change.", failed: true }); return false }
    setTeamStatus({ text, undo: before }); return true
  }
  const undoTeams = (before: TeamSnapshot) => {
    if (!tryDispatch({ type: "saveWorkflowTeams", teams: before.teams, roleTeams: savableRoleTeams(state, before.teams, before.roleTeams) })) { setTeamStatus({ text: "Could not undo: the teams changed in Workflow since.", failed: true }); return }
    setTeamStatus(null); setRev(n => n + 1)
  }
  const plusRole = () => { const next = addRole(roles); onChange(next.roles); select({ kind: "role", id: next.role.id }) }
  const plusTeam = () => {
    const team: WorkflowTeam = { id: crypto.randomUUID(), name: nextTeamName(teams) }
    if (saveTeams({ teams: [...teams, team], roleTeams }, `Added ${team.name}.`)) select({ kind: "team", id: team.id })
  }
  const showView = (next: "chart" | "list") => { setView(next); if (next === "list" && ours) close() }
  const teamLine = teamStatus && <p role="status" data-testid="team-save-status" className={`save-status ${teamStatus.failed ? "err" : "ok"}`}>{teamStatus.text}{teamStatus.undo && <button type="button" className="link" onClick={() => undoTeams(teamStatus.undo!)}>Undo</button>}</p>
  // The save lines sit with the editor while Details shows it, and under the chart or list otherwise (never both).
  const linesInDetails = !!selected && rail.open && rail.tab === "details"

  // The editor in Details, refreshed whenever what it shows changes and taken out when the selection goes.
  useEffect(() => {
    if (!selected) return
    rail.setWorkflowDetail(<section className="form-stack rt-inspector" aria-labelledby="rt-inspector-title" data-testid="roles-inspector">
      {selected.kind === "role"
        ? <RoleInspector key={selected.id} role={roles.find(r => r.id === selected.id)!} roles={roles} people={people} onChange={onChange} teams={teams} counts={counts} templateName={templateName} onTeam={(roleId, teamId) => { const next = withRoleTeam(state, roleId, teamId); if (next) saveTeams(next, `Team saved for ${roles.find(r => r.id === roleId)?.displayName ?? "the role"}.`) }} onRemoved={close} onWorkflow={() => go("workflow")} tools={roleTools} />
        : <TeamInspector key={`${selected.id}-${rev}`} team={teams.find(t => t.id === selected.id)!} roles={roles} people={people} counts={counts} templateName={templateName} onSelectRole={id => select({ kind: "role", id })} onWorkflow={() => go("workflow")} onSave={saveTeams} onDeleted={close} />}
      {linesInDetails && <>{status}{teamLine}</>}
    </section>)
    return () => rail.setWorkflowDetail(null)
  }, [selected?.kind, selected?.id, roles, people, state, status, teamStatus, rev, onChange, roleTools, linesInDetails])
  // A role closed or removed elsewhere (or a new one taken back by Undo) leaves nothing to show: close Details, not an empty editor.
  useEffect(() => { if (ours && !valid) close() }, [ours, valid])
  // Leaving People & roles for another Settings tab takes its editor out of Details.
  const detailNow = useRef(rail.detail)
  detailNow.current = rail.detail
  const closeDetail = rail.closeDetail
  useEffect(() => () => { if (detailNow.current?.kind === "roles") closeDetail() }, [closeDetail])

  return <section className="card form-stack rt-main" aria-labelledby="rt-title">
    <header className="rt-head">
      <div><h2 id="rt-title">Roles & teams</h2></div>
      <div className="action-row">
        <div className="seg" role="group" aria-label="Roles view"><button type="button" aria-pressed={view === "chart"} onClick={() => showView("chart")}>Chart</button><button type="button" aria-pressed={view === "list"} onClick={() => showView("list")}>Contact list</button></div>
        <button type="button" className="btn small" disabled={!canAddRole(roles)} onClick={plusRole}>+ Role</button>
        <button type="button" className="btn small" disabled={teams.length >= MAX_WORKFLOW_TEAMS} title={teams.length >= MAX_WORKFLOW_TEAMS ? `Up to ${MAX_WORKFLOW_TEAMS} teams.` : undefined} onClick={plusTeam}>+ Team</button>
      </div>
    </header>
    {view === "chart"
      ? <TeamOrgChart roles={roles} people={people} teams={teams} roleTeams={roleTeams} stepCounts={counts} selected={selected} onSelect={select} />
      : <RolesTable roles={roles} people={people} teamOf={teamTag} onChange={onChange} />}
    {!linesInDetails && <>{status}{teamLine}</>}
  </section>
}

function RoleInspector({ role, roles, people, teams, counts, templateName, onChange, onTeam, onRemoved, onWorkflow, tools }: {
  role: Role; roles: Role[]; people: Person[]; teams: readonly WorkflowTeam[]; counts: Record<string, number>; templateName: string
  onChange: (roles: Role[], people?: Person[]) => void; onTeam: (roleId: string, teamId: string) => void; onRemoved: () => void; onWorkflow: () => void
  tools?: (roleId: string) => ReactNode
}) {
  const { state } = useStore()
  const person = holderOf(people, role)
  const changePerson = (patch: PersonPatch) => { if (person) onChange(roles, patchPerson(people, person.id, patch)) }
  const saved = state.roles.find(r => r.id === role.id)
  const teamId = saved ? state.org.workflowRoleTeams?.[role.id] ?? "" : ""
  const team = teams.find(t => t.id === teamId)
  const teamNote = role.fn === "advisor" ? "Advisors are not part of workflow teams." : !saved ? "Choose a team once the new role is saved." : !teams.length ? "Add a team first." : null
  return <>
    <h2 id="rt-inspector-title" className="rt-inspector-title">{role.displayName.trim() || "Untitled role"}</h2>
    <label>Title<input type="text" value={role.displayName} maxLength={60} onChange={e => onChange(patchRole(roles, role.id, { displayName: e.target.value }, !saved))} /></label>
    {person
      ? <label>Officer name<input type="text" value={person.name} maxLength={80} onChange={e => changePerson({ name: e.target.value })} /></label>
      : <div className="form-stack tight"><span className="cap">Officer</span><p className="small muted">Open position</p></div>}
    <label>Reports to<select aria-label="Reports to" value={role.reportsToId ?? ""} onChange={e => onChange(patchRole(roles, role.id, { reportsToId: e.target.value || null }))}><option value="">Nobody (top)</option>{reportsToChoices(roles, role.id).map(x => <option key={x.id} value={x.id}>{x.displayName}</option>)}</select></label>
    <div className="form-stack tight">
      <label>Team<select aria-label="Team" value={team ? team.id : ""} disabled={!!teamNote} aria-describedby="rt-team-note" onChange={e => onTeam(role.id, e.target.value)}>{teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}<option value="">Not in a team</option></select></label>
      <p className="small muted" id="rt-team-note">{teamNote ?? (team ? <>Owns {steps(counts[team.id] ?? 0)} in {templateName}. <button type="button" className="link" onClick={onWorkflow}>Open in Workflow →</button></> : "Not in a team")}</p>
    </div>
    {person && <>
      <label>Email<input type="email" value={person.email} maxLength={120} onChange={e => changePerson({ email: e.target.value })} /></label>
      <div className="rt-pair">
        <label>Phone<input type="tel" value={person.phone} maxLength={18} onChange={e => changePerson({ phone: e.target.value })} /></label>
        <label>ASU ID<input type="text" inputMode="numeric" maxLength={10} value={person.asuId ?? ""} onChange={e => changePerson({ asuId: asuDigits(e.target.value) })} /></label>
      </div>
    </>}
    <label>Duties<textarea aria-label="Duties" rows={4} maxLength={MAX_DUTIES} value={role.duties ?? ""} onChange={e => onChange(patchRole(roles, role.id, { duties: e.target.value }))} /></label>
    {saved && tools?.(role.id)}
    {canRemoveRole(role, people) && <div className="action-row"><button type="button" className="btn small btn-quiet" aria-label={`Remove ${role.displayName}`} onClick={() => { onChange(removeRole(roles, role.id)); onRemoved() }}>Remove role</button></div>}
  </>
}

function TeamInspector({ team, roles, people, counts, templateName, onSelectRole, onWorkflow, onSave, onDeleted }: {
  team: WorkflowTeam; roles: Role[]; people: Person[]; counts: Record<string, number>; templateName: string
  onSelectRole: (id: string) => void; onWorkflow: () => void; onSave: (next: TeamSnapshot, text: string, before?: TeamSnapshot) => boolean; onDeleted: () => void
}) {
  const { state } = useStore()
  const { teams, roleTeams } = teamSnapshot(state)
  const [name, setName] = useState(team.name)
  const before = useRef<TeamSnapshot | null>(null)
  const error = teamNameError(teams, team.id, name)
  const members = roles.filter(r => r.fn !== "advisor" && state.roles.some(s => s.id === r.id) && roleTeams[r.id] === team.id)
  const block = teamDeleteBlock(state, team.id)
  const rename = (value: string) => {
    setName(value)
    if (teamNameError(teams, team.id, value) || value.trim() === team.name) return
    onSave({ teams: teams.map(t => t.id === team.id ? { ...t, name: value } : t), roleTeams }, "Team renamed.", before.current ?? undefined)
  }
  return <>
    <h2 id="rt-inspector-title" className="rt-inspector-title">{team.name}</h2>
    <label>Team name<input type="text" value={name} maxLength={80} aria-invalid={!!error} aria-describedby={error ? "rt-team-name-error" : undefined} onFocus={() => { before.current = teamSnapshot(state) }} onChange={e => rename(e.target.value)} /></label>
    {error && <p className="small" role="alert" id="rt-team-name-error">{error}</p>}
    <div className="form-stack tight">
      <span className="cap" id="rt-team-roles">Roles</span>
      {members.length
        ? <ul className="rt-team-roles" aria-labelledby="rt-team-roles">{members.map(r => <li key={r.id}><button type="button" className="link" onClick={() => onSelectRole(r.id)}>{r.displayName} · {holderOf(people, r)?.name || "Open position"}</button></li>)}</ul>
        : <p className="small muted">No roles yet. Choose this team on a role.</p>}
    </div>
    <p className="small muted">{steps(counts[team.id] ?? 0)} in {templateName}. <button type="button" className="link" onClick={onWorkflow}>Open in Workflow →</button></p>
    <div className="form-stack tight">
      <div className="action-row"><button type="button" className="btn small" disabled={!!block} aria-describedby={block ? "rt-team-delete-reason" : undefined} onClick={() => { if (onSave({ teams: teams.filter(t => t.id !== team.id), roleTeams }, `Deleted ${team.name}.`)) onDeleted() }}>Delete team</button></div>
      {block && <p className="small muted" id="rt-team-delete-reason">{block}</p>}
    </div>
  </>
}
