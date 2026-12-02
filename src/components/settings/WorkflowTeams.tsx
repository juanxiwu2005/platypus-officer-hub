import { useRef, useState } from "react"
import { useStore } from "../../data/store"
import type { WorkflowTeam } from "../../data/types"
import { holderOf } from "../../data/roleEdits"
import { MAX_WORKFLOW_TEAMS, nextTeamName, savableRoleTeams, teamDeleteBlock, teamNameError, teamSnapshot, teamStepCounts, withRoleTeam, type TeamSnapshot } from "../../data/workflowTeamSettings"
import { TEAM_TONES } from "../../engine/teamOrgChart"
import { SettingsSection } from "./SettingsSection"
import { useManagedBy } from "./ManagedBy"
import type { SaveState } from "./useSectionSave"

const steps = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`

/**
 * Settings › Workflow › Teams (Settings overhaul, "Tabs": teams are edited only in Workflow). The organization's workflow teams, the
 * same ones the Workflow canvas and the People & roles chart show: add, rename and delete a team, and choose each role's team.
 * Every change saves at once with saveWorkflowTeams; Undo puts back the teams and role map from before it. Mounted in the Workflow tab.
 */
export default function WorkflowTeams() {
  const { state, tryDispatch } = useStore()
  const readOnly = useManagedBy("workflow.edit")
  const [status, setStatus] = useState<SaveState>({ kind: "idle" })
  const [rev, setRev] = useState(0)
  const { teams, roleTeams } = teamSnapshot(state)
  const { templateName, counts } = teamStepCounts(state)
  const roles = state.roles.filter(r => r.fn !== "advisor")

  const write = (next: TeamSnapshot) => tryDispatch({ type: "saveWorkflowTeams", teams: next.teams, roleTeams: savableRoleTeams(state, next.teams, next.roleTeams) })
  /** Save one change; Undo returns to `before` (by default the teams as they are now). */
  const save = (next: TeamSnapshot, before: TeamSnapshot = teamSnapshot(state)): boolean => {
    if (!write(next)) { setStatus({ kind: "refused", message: "Could not save the team change." }); return false }
    setStatus({ kind: "saved", undo: () => { if (write(before)) { setStatus({ kind: "idle" }); setRev(n => n + 1) } else setStatus({ kind: "refused", message: "Could not undo: the teams changed since." }) } })
    return true
  }
  const add = () => save({ teams: [...teams, { id: crypto.randomUUID(), name: nextTeamName(teams) }], roleTeams })
  const plus = !readOnly && <button type="button" className="btn small" disabled={teams.length >= MAX_WORKFLOW_TEAMS} title={teams.length >= MAX_WORKFLOW_TEAMS ? `Up to ${MAX_WORKFLOW_TEAMS} teams.` : undefined} onClick={add}>+ Team</button>

  return <SettingsSection title="Teams" testId="workflow-teams" status={status} readOnly={readOnly} actions={plus || undefined}>
    <ul className="wt-list" aria-label="Teams">
      {teams.map((team, i) => <TeamRow key={`${team.id}-${rev}`} team={team} tone={i % TEAM_TONES} members={roles.filter(r => roleTeams[r.id] === team.id).map(r => r.displayName)} stepsLine={`${steps(counts[team.id] ?? 0)} in ${templateName}`} onSave={save} />)}
    </ul>
    <h3>Each role's team</h3>
    <div className="wt-roles">
      {roles.map(r => <label key={r.id} className="wt-role"><span>{r.displayName} <span className="muted">· {holderOf(state.people, r)?.name || "Open position"}</span></span>
        <select aria-label={`Team for ${r.displayName}`} value={teams.some(t => t.id === roleTeams[r.id]) ? roleTeams[r.id] : ""} onChange={e => { const next = withRoleTeam(state, r.id, e.target.value); if (next) save(next) }}>
          {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}<option value="">Not in a team</option>
        </select>
      </label>)}
    </div>
  </SettingsSection>
}

function TeamRow({ team, tone, members, stepsLine, onSave }: { team: WorkflowTeam; tone: number; members: string[]; stepsLine: string; onSave: (next: TeamSnapshot, before?: TeamSnapshot) => boolean }) {
  const { state } = useStore()
  const { teams, roleTeams } = teamSnapshot(state)
  const [name, setName] = useState(team.name)
  const before = useRef<TeamSnapshot | null>(null)
  const error = teamNameError(teams, team.id, name)
  const block = teamDeleteBlock(state, team.id)
  const id = `wt-${team.id}`
  const rename = (value: string) => {
    setName(value)
    if (teamNameError(teams, team.id, value) || value.trim() === team.name) return
    onSave({ teams: teams.map(t => t.id === team.id ? { ...t, name: value } : t), roleTeams }, before.current ?? undefined)
  }
  return <li className={`wt-team wfx-tone-${tone}`} data-testid="workflow-team" data-team-id={team.id}>
    <label>Team name<input type="text" value={name} maxLength={80} aria-invalid={!!error} aria-describedby={error ? `${id}-error` : `${id}-meta`} onFocus={() => { before.current = teamSnapshot(state) }} onChange={e => rename(e.target.value)} /></label>
    {error && <p className="small rt-field-error" role="alert" id={`${id}-error`}>{error}</p>}
    <p className="small muted" id={`${id}-meta`}>{members.length ? members.join(", ") : "No roles yet"} · {stepsLine}</p>
    <div className="action-row">
      <button type="button" className="btn small" disabled={!!block} aria-label={`Delete ${team.name}`} aria-describedby={block ? `${id}-block` : undefined} onClick={() => onSave({ teams: teams.filter(t => t.id !== team.id), roleTeams })}>Delete team</button>
      {block && <span className="small muted" id={`${id}-block`}>{block}</span>}
    </div>
  </li>
}
