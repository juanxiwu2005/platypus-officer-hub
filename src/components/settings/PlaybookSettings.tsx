import { useState } from "react"
import { useStore } from "../../data/store"
import { playbookRights, playbookSettings } from "../../data/playbook"
import type { PlaybookSettings as Settings } from "../../data/types"
import { MANAGER_WHO, playbookDispatch } from "../playbook/shared"
import "../../styles/pb-01-playbook.css"

/*
 * Settings › Playbook (design A, Juanxi 2026-12-02): the club chooses who manages club rules and whether officers edit their own
 * tips. The president and VP see it; only the president changes it (the model enforces both). A change saves at once, with one
 * Undo step, like the other Settings sections. Loaded on demand with Settings.
 */
const MANAGERS: { id: Settings["managers"]; label: string; hint: string }[] = [
  { id: "president", label: "President only", hint: "The VP can still add tips and delete or merge questions" },
  { id: "lead", label: "President and VP", hint: "Recommended · default" },
  { id: "officers", label: "Every current officer", hint: "Every officer can change what the club always does" },
]

export default function PlaybookSettings() {
  const { state, dispatch } = useStore()
  const now = playbookSettings(state)
  const locked = !playbookRights(state).president
  const [undo, setUndo] = useState<Settings | null>(null)
  const change = (patch: Partial<Settings>) => {
    setUndo(now)
    dispatch(playbookDispatch({ kind: "setSettings", ...patch }))
  }
  return <section className="form-stack pb-settings" data-testid="playbook-settings">
    <h2>Playbook</h2>
    <p className="small muted">Who can change answers in your club's Playbook. Changes save right away.</p>
    {locked && <p className="small muted" data-testid="playbook-settings-locked">Only the president can change these. You can see them.</p>}
    <fieldset disabled={locked} data-testid="playbook-managers">
      <legend>Who manages club rules?</legend>
      <p className="small muted">They add, edit and delete club rules, delete any tip and get the reports.</p>
      <div className="pb-opts">
        {MANAGERS.map(m => <label key={m.id}>
          <input type="radio" name="playbook-managers" value={m.id} checked={now.managers === m.id} onChange={() => change({ managers: m.id })} />
          <span>{m.label}<small>{m.hint}</small></span>
        </label>)}
      </div>
    </fieldset>
    <fieldset disabled={locked}>
      <legend>Tips</legend>
      <div className="pb-opts">
        <label>
          <input type="checkbox" data-testid="playbook-own-tips" checked={now.ownTips} onChange={e => change({ ownTips: e.target.checked })} />
          <span>Officers can edit their own tips<small>Off: only {MANAGER_WHO[now.managers]} can edit tips.</small></span>
        </label>
      </div>
    </fieldset>
    <div className="pb-fixed">
      <p className="small muted">Always the same</p>
      <dl>
        <dt>School rules</dt><dd>Nobody in the club edits them. Officers report mistakes to the Platypus team.</dd>
        <dt>Former officers</dt><dd>Read only.</dd>
        <dt>This page</dt><dd>Only the president can change it.</dd>
      </dl>
    </div>
    {undo && <p role="status" className="save-status ok">Saved<button type="button" className="link" onClick={() => { dispatch(playbookDispatch({ kind: "setSettings", ...undo })); setUndo(null) }}>Undo</button></p>}
  </section>
}
