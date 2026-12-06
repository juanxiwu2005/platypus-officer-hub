import { useState } from "react"
import { Link } from "react-router-dom"
import { SAVE_MESSAGES, useStore } from "../../data/store"
import { can } from "../../data/capabilities"
import { playbookReviewItems, playbookSettings } from "../../data/playbook"
import type { PlaybookSettings as Settings } from "../../data/types"
import { managerWho, playbookDispatch, REASON_LABEL } from "../playbook/shared"
import { Empty } from "../ui"
import { Switch } from "../ui/Switch"
import { useManagedBy } from "./ManagedBy"
import { SettingsGroup, SettingsSection } from "./SettingsSection"
import type { SaveState } from "./useSectionSave"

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
    readOnly={blocked && <span data-testid="playbook-settings-locked">{blocked}</span>} keepBodyInteractive>
    <div className="st-playbook-layout">
      {can(state, "reports.review") ? <ReportedAnswers /> : <div />}
      <fieldset className="st-options st-playbook-tips" disabled={!!blocked}>
        <legend>Tips</legend>
        <Switch label="Officers can edit their own tips" hint={<>Off: only {managerWho(state)} can edit tips.</>}
          checked={now.ownTips} onChange={ownTips => change({ ownTips })} testId="playbook-own-tips" />
        <p className="st-line" data-testid="playbook-managers">Managed by {managerWho(state)}. <Link to="/settings?tab=permissions">Change in Permissions</Link></p>
      </fieldset>
    </div>
  </SettingsSection>
}

function ReportedAnswers() {
  const { state, confirmDispatch } = useStore()
  const [error, setError] = useState<string | null>(null)
  const [reviewing, setReviewing] = useState(false)
  const items = playbookReviewItems(state)
  const mark = async (id: string, ask = false) => {
    if (reviewing) return
    setReviewing(true)
    setError(null)
    const action = ask ? { type: "resolveReport" as const, id } : playbookDispatch({ kind: "reviewReport", reportId: id })
    if (!await confirmDispatch(action)) setError("Could not mark the report reviewed. Try again.")
    setReviewing(false)
  }
  const pendingFirst = [...items].sort((a, b) => Number(!!a.report.reviewedOn) - Number(!!b.report.reviewedOn))
  return <div className="form-stack" data-testid="reported-answers">
    <SettingsGroup title="Reported answers" className="st-open-group">
      {pendingFirst.length ? <ul className="inbox-list">{pendingFirst.map(({ report, answer }) => {
        const school = (answer?.kind ?? report.removedKind) === "rule"
        return <li key={report.id}>
          <div className="st-report-copy">
            {answer ? <><Link to={`/playbook?answer=${encodeURIComponent(answer.id)}`}>Open answer</Link>
              <span className="small">{answer.text.slice(0, 160)}</span></> : <span className="small">Answer removed</span>}
            <span className="small muted">{REASON_LABEL[report.reason]}{report.note ? ` · ${report.note}` : ""}</span>
          </div>
          <div className="action-row">
            <span className="tag">{school ? "School · recorded here" : report.reviewedOn ? "Reviewed" : "Needs review"}</span>
            {!report.reviewedOn && !school && <button type="button" className="btn small" disabled={reviewing} onClick={() => void mark(report.id)}>Mark reviewed</button>}
          </div>
        </li>
      })}</ul> : <Empty>No Playbook reports yet.</Empty>}
      {error && <p role="alert" className="small late-text">{error}</p>}
    </SettingsGroup>
    {state.feedback.length > 0 && <SettingsGroup title="Ask feedback" className="st-open-group">
      <ul className="inbox-list">{state.feedback.map(f => <li key={f.id}>
        <span className="small">{f.text.slice(0, 160)}</span>
        <span className="action-row"><span className="tag">{f.resolved ? "Reviewed" : "Needs review"}</span>
          {!f.resolved && <button type="button" className="btn small" disabled={reviewing} onClick={() => void mark(f.id, true)}>Mark reviewed</button>}</span>
      </li>)}</ul>
    </SettingsGroup>}
  </div>
}
