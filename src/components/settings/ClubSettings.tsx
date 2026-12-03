import { useState } from "react"
import { useNavigate } from "react-router-dom"
import { useStore } from "../../data/store"
import type { ClubProfile } from "../../data/settings"
import type { Goal } from "../../data/types"
import { useManagedBy } from "./ManagedBy"
import { SettingsGroup, SettingsSection } from "./SettingsSection"
import { useSectionSave } from "./useSectionSave"

/*
 * Settings › Club (Settings overhaul ⑥B): the club's name, school (read-only), mission, up to three goals and planning notes,
 * saved together as the club profile (`saveClubProfile`). "Start a new club…" sits apart at the bottom and asks twice.
 */
const MAX_GOALS = 3
const num = (raw: string) => raw === "" ? Number.NaN : Number(raw)
const shown = (n: number) => Number.isFinite(n) ? n : ""

export default function ClubSettings() {
  const { state, trySave } = useStore()
  const readOnly = useManagedBy("club.edit")
  const saved: ClubProfile = { name: state.org.name, mission: state.org.mission, goals: state.org.goals, planningNotes: state.org.workspace.planningNotes }
  const { value, set, status, flush } = useSectionSave({ saved, save: profile => trySave({ type: "saveClubProfile", profile }) })
  const goal = (i: number, patch: Partial<Goal>) => set(v => ({ ...v, goals: v.goals.map((g, k) => k === i ? { ...g, ...patch } : g) }))
  const addGoal = () => set(v => ({ ...v, goals: [...v.goals, { id: `goal-${crypto.randomUUID().slice(0, 8)}`, label: "", current: 0, target: 1, unit: "events" }] }))
  const removeGoal = (i: number) => set(v => ({ ...v, goals: v.goals.filter((_, k) => k !== i) }), true)

  return <SettingsSection title="Club" status={status} readOnly={readOnly} testId="club-settings">
    <div className="form-grid">
      <label>Club name<input value={value.name} maxLength={80} onChange={e => set({ ...value, name: e.target.value })} /></label>
      <div className="st-static"><span className="st-label">School</span><p>{state.org.school}<span className="st-note">Set by your school</span></p></div>
    </div>
    <label>Club mission<textarea maxLength={300} rows={2} value={value.mission} onChange={e => set({ ...value, mission: e.target.value })} /></label>
    <SettingsGroup title="Goals" testId="club-goals">
      {value.goals.length > 0 && <ol className="st-goals">
        {value.goals.map((g, i) => <li key={g.id} className="st-goal">
          <input className="st-goal-name" aria-label={`Goal ${i + 1}`} value={g.label} maxLength={100} onChange={e => goal(i, { label: e.target.value })} />
          <span className="st-goal-count">
            <input type="number" className="st-num" aria-label={`Goal ${i + 1}: now`} min={0} value={shown(g.current)} onChange={e => goal(i, { current: num(e.target.value) })} />
            <span>of</span>
            <input type="number" className="st-num" aria-label={`Goal ${i + 1}: target`} min={1} value={shown(g.target)} onChange={e => goal(i, { target: num(e.target.value) })} />
            <input className="st-goal-unit" aria-label={`Goal ${i + 1}: unit`} value={g.unit} maxLength={20} onChange={e => goal(i, { unit: e.target.value })} />
          </span>
          {!readOnly && <button type="button" className="btn btn-quiet" aria-label={`Remove goal ${i + 1}`} data-log-name="Remove goal" onClick={() => removeGoal(i)}>Remove</button>}
        </li>)}
      </ol>}
      {!readOnly && value.goals.length < MAX_GOALS && <div className="action-row"><button type="button" className="btn" onClick={addGoal}>Add goal</button></div>}
    </SettingsGroup>
    <label>Planning notes<textarea maxLength={2000} rows={3} value={value.planningNotes} onChange={e => set({ ...value, planningNotes: e.target.value })} /></label>
    {!readOnly && <StartNewClub save={flush} />}
  </SettingsSection>
}

/** The former "Replay setup": set apart, with what it replaces, and a second step before it leaves. */
function StartNewClub({ save }: { save: () => boolean }) {
  const navigate = useNavigate()
  const [asking, setAsking] = useState(false)
  return <SettingsGroup title="Start over" className="st-danger" testId="start-new-club">
    <p className="st-line">Starting a new club replaces this club's events, tasks and Playbook.</p>
    {asking
      ? <div className="action-row" role="group" aria-label="Start a new club?">
        <button type="button" className="btn btn-danger" onClick={() => { if (save()) navigate("/welcome/setup") }}>Yes, start a new club</button>
        <button type="button" className="btn btn-quiet" autoFocus onClick={() => setAsking(false)}>Cancel</button>
      </div>
      : <div className="action-row"><button type="button" className="btn" onClick={() => setAsking(true)}>Start a new club…</button></div>}
  </SettingsGroup>
}
