import { useState } from "react"
import { SAVE_MESSAGES, useStore } from "../../data/store"
import { can } from "../../data/capabilities"
import { playbookSettings } from "../../data/playbook"
import type { PlaybookSettings as Settings } from "../../data/types"
import { MANAGER_WHO, playbookDispatch } from "../playbook/shared"
import { Empty, Info } from "../ui"
import { useManagedBy } from "./ManagedBy"
import { OptionCards, SettingsGroup, SettingsSection } from "./SettingsSection"
import type { SaveState } from "./useSectionSave"

/*
 * Settings › Playbook (design A, Juanxi 2026-12-02): who manages club rules and whether officers edit their own tips, and below
 * them the reported answers (the former Admin tab). Every current officer sees the settings; only the president changes them
 * (the model enforces it). A change saves at once, with one Undo step. Reported answers show to those who review them
 * (`reports.review`), and stay usable for the VP while the settings above are read-only. Loaded on demand with Settings.
 */
const MANAGERS: { value: Settings["managers"]; label: string; hint: string }[] = [
  { value: "president", label: "President only", hint: "The VP can still add tips and delete or merge questions" },
  { value: "lead", label: "President and VP", hint: "Recommended · default" },
  { value: "officers", label: "Every current officer", hint: "Every officer can change what the club always does" },
]

export default function PlaybookSettings() {
  const { state, tryDispatch, saveProblem } = useStore()
  const now = playbookSettings(state)
  const blocked = useManagedBy("playbook.settings")
  const [status, setStatus] = useState<SaveState>({ kind: "idle" })
  const apply = (patch: Partial<Settings>, before: Settings) => {
    if (tryDispatch(playbookDispatch({ kind: "setSettings", ...patch }))) {
      setStatus({ kind: "saved", undo: () => { if (tryDispatch(playbookDispatch({ kind: "setSettings", ...before }))) setStatus({ kind: "idle" }) } })
    } else if (saveProblem()) {
      setStatus({ kind: "failed", message: SAVE_MESSAGES.storage, retry: () => apply(patch, before) })
    } else {
      setStatus({ kind: "refused", message: "Only the president can change Playbook settings." })
    }
  }
  const change = (patch: Partial<Settings>) => apply(patch, now)
  return <SettingsSection title="Playbook" status={status} testId="playbook-settings"
    intro={<>Who can change answers in your club's Playbook. <Info label="What never changes">School rules: nobody in the club edits them; officers report mistakes to the Platypus team. Former officers: read only.</Info></>}
    readOnly={blocked && <span data-testid="playbook-settings-locked">{blocked}</span>}
    openGroups={can(state, "reports.review") && <ReportedAnswers />}>
    <OptionCards<Settings["managers"]> testId="playbook-managers" name="playbook-managers" value={now.managers} options={MANAGERS} disabled={!!blocked} onChange={managers => change({ managers })}
      legend={<>Who manages club rules?<Info label="What managers do">They add, edit and delete club rules, delete any tip and get the reports.</Info></>} />
    <fieldset className="st-options" disabled={!!blocked}>
      <legend>Tips</legend>
      <label className="st-option">
        <input type="checkbox" data-testid="playbook-own-tips" checked={now.ownTips} onChange={e => change({ ownTips: e.target.checked })} />
        <span>Officers can edit their own tips<small>Off: only {MANAGER_WHO[now.managers]} can edit tips.</small></span>
      </label>
    </fieldset>
  </SettingsSection>
}

/** Answers people reported as wrong (the former Settings › Admin). */
function ReportedAnswers() {
  const { state, dispatch } = useStore()
  return <SettingsGroup title="Reported answers" className="st-open-group" testId="reported-answers">
    {state.feedback.length ? <ul className="inbox-list">{state.feedback.map(f => <li key={f.id}><span className="small">{f.text.slice(0, 160)}</span><span className="action-row"><span className="tag">{f.resolved ? "Reviewed" : "Needs review"}</span>{!f.resolved && <button type="button" className="btn small" onClick={() => dispatch({ type: "resolveReport", id: f.id })}>Mark reviewed</button>}</span></li>)}</ul> : <Empty>No reports yet.</Empty>}
  </SettingsGroup>
}
