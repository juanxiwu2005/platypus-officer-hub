import { useState, type CSSProperties } from "react"
import { Link } from "react-router-dom"
import { useStore, useViewer } from "../../data/store"
import { can, changesFromRecommended, isOfficer } from "../../data/capabilities"
import { effectiveReminderMode } from "../../data/settingsDefaults"
import { REMINDER_MODE_COPY } from "../../data/reminderMode"
import type { DemoState, Person } from "../../data/types"
import { publishedWorkflowTemplates } from "../../data/workflowTemplates"
import { calendarProvider } from "../../lib/calendarLink"
import { presidentHandoffReviews, type PresidentHandoffItem, type PresidentHandoffReview } from "../../data/presidentHandoff"
import { fmtShort } from "../../lib/dates"
import { useServerSession } from "../../server/session"
import "../../styles/st-04-handoff-review.css"
import { SettingsSection } from "./SettingsSection"
import { useSettingsNav, type SettingsTab } from "./settingsNav"

/** One card of the setup path: the tab it opens, where it stands in a few words, and whether it is done. */
export interface SetupStep { id: SettingsTab; title: string; meta: string; done: boolean; pill: string; personal?: boolean }

/**
 * The setup path (DECISIONS.md §2): the club-wide areas in order, then My preferences, set apart as "Just you" (§2c). Each step's state
 * comes from the club's own data, so nothing extra is stored. My preferences is done once the viewer's calendar is connected.
 * Event workflows is listed only for those who see its tab; My preferences only for a current officer, who can connect a calendar.
 */
export function setupSteps(s: DemoState, me: Person | undefined, showWorkflow: boolean): SetupStep[] {
  const steps: SetupStep[] = []
  const profileDone = !!s.org.name.trim() && !!s.org.mission.trim()
  steps.push({ id: "club", title: "Club profile", meta: "Name, school and mission", done: profileDone, pill: profileDone ? "Done" : "To do" })

  const open = s.roles.filter(r => !r.holderId)
  const filled = s.roles.length - open.length
  steps.push({
    id: "people", title: "People & teams", done: !open.length, pill: open.length ? "In progress" : "Done",
    meta: `${filled} of ${s.roles.length} seats filled${open.length === 1 ? ` · ${open[0].displayName} open` : open.length ? ` · ${open.length} open` : ""}`,
  })

  // The recommended permissions are a finished setup; changes from it are the president's choice, not something left to do.
  const changes = changesFromRecommended(s)
  steps.push({ id: "permissions", title: "Permissions", done: true, pill: changes ? "Changed" : "Recommended", meta: changes ? `${changes} ${changes === 1 ? "change" : "changes"} from recommended` : "Using the recommended setup" })

  if (showWorkflow) {
    const workflows = publishedWorkflowTemplates(s)
    const main = workflows.find(w => w.id === s.org.defaultWorkflowTemplateId) ?? workflows[0]
    steps.push({ id: "workflow", title: "Event workflows", done: !!main, pill: main ? "Ready" : "To do", meta: main ? `${main.name} · version ${main.version}` : "No saved workflow yet" })
  }

  const chosen = s.org.settings.reminderMode !== undefined
  steps.push({ id: "reminders", title: "Reminders", done: chosen, pill: chosen ? "On" : "To do", meta: chosen ? REMINDER_MODE_COPY.options[effectiveReminderMode(s.org.settings)].title : "Choose how reminders go out" })

  if (me && isOfficer(me)) {
    const provider = calendarProvider(me.calendarLink ?? "")
    steps.push({ id: "me", title: "My preferences", personal: true, done: !!provider, pill: provider ? "Calendar connected" : "Calendar not connected", meta: "Calendar sync, extra days and appearance" })
  }
  return steps
}

const Check = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12l5 5 9-10" /></svg>

/**
 * Settings › Start here (DECISIONS.md §2), where Settings opens: progress at the top, then the setup path, each card opening its tab.
 * The next step left to do has the primary button. No "Where did it go?" table, no "Also here" card (§2b, §2d).
 */
export default function StartHere() {
  const { state } = useStore()
  const server = useServerSession()
  const reviews = !server || server.test?.ownPersonId === state.viewerId ? presidentHandoffReviews(state) : []
  return reviews.length ? <HandoffReview reviews={reviews} /> : <SetupPath />
}

const REVIEW_ITEMS: readonly { id: PresidentHandoffItem; title: string; tab?: SettingsTab }[] = [
  { id: "club", title: "Review the club profile", tab: "club" },
  { id: "handoff", title: "Verify outgoing and incoming roles" },
  { id: "teams", title: "Confirm team leads", tab: "people" },
  { id: "permissions", title: "Review permissions", tab: "permissions" },
  { id: "workflow", title: "Review the event workflow", tab: "workflow" },
  { id: "reminders", title: "Check reminder settings", tab: "reminders" },
]

function HandoffReview({ reviews }: { reviews: PresidentHandoffReview[] }) {
  const { tryDispatch, saveProblem } = useStore()
  const go = useSettingsNav()
  const [roundId, chooseRound] = useState<string>()
  const [failed, setFailed] = useState(false)
  const review = reviews.find(entry => entry.roundId === roundId) ?? reviews[reviews.length - 1]
  const tick = (item: PresidentHandoffItem, done: boolean) => {
    const saved = tryDispatch({ type: "tickPresidentHandoff", roundId: review.roundId, item, done })
    setFailed(!saved && !!saveProblem())
  }
  return <SettingsSection title="Start here" testId="start-here">
    <section className="sh-review" aria-labelledby="sh-review-title" data-testid="president-handoff-review" data-ui-log="skip">
      <div className="sh-review-head">
        <div>
          <h3 className="st-subhead" id="sh-review-title">Post-handover checklist</h3>
          <p className="st-line">
            {reviews.length === 1 && <><time dateTime={review.completedOn}>{fmtShort(review.completedOn)}</time> · </>}
            {review.checked.length} of {REVIEW_ITEMS.length} reviewed
          </p>
        </div>
        {reviews.length > 1 && <label className="sh-round">
          Handover round
          <select value={review.roundId} onChange={e => { chooseRound(e.currentTarget.value); setFailed(false) }}>
            {reviews.map((entry, i) => <option key={entry.roundId} value={entry.roundId}>{fmtShort(entry.completedOn)} · Round {i + 1}</option>)}
          </select>
        </label>}
      </div>
      <ul className="sh-review-list">
        {REVIEW_ITEMS.map(({ id, title, tab }) => <li key={id}>
          <label className="check-label"><input type="checkbox" checked={review.checked.includes(id)} onChange={e => tick(id, e.currentTarget.checked)} />{title}</label>
          {tab
            ? <button type="button" className="link" aria-label={`Open: ${title}`} onClick={() => go(tab)}>Open</button>
            : <Link to="/handoff" className="link" aria-label="Open Handoff">Open</Link>}
        </li>)}
      </ul>
      {failed && <p role="status" className="st-line">Could not save this change. Try again.</p>}
    </section>
  </SettingsSection>
}

function SetupPath() {
  const { state } = useStore()
  const { person } = useViewer()
  const go = useSettingsNav()
  const steps = setupSteps(state, person, can(state, "workflow.edit"))
  const done = steps.filter(s => s.done).length
  const next = steps.find(s => !s.done)
  return <SettingsSection title="Start here" intro="Set these up in order. Each step changes what officers see." testId="start-here">
    <div className="sh-progress">
      <p className="st-line" id="sh-progress-label"><b>{done === steps.length ? `All ${done} done` : `${done} of ${steps.length} done`}</b>{next && ` · Next: ${next.title}`}</p>
      <div className="sh-bar" role="progressbar" aria-labelledby="sh-progress-label" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}>
        <i style={{ "--sh-done": steps.length ? done / steps.length : 0 } as CSSProperties} />
      </div>
    </div>
    <ol className="sh-path">
      {steps.map((s, i) => <li key={s.id} className={`sh-step${s.done ? " done" : ""}${s.personal ? " personal" : ""}`} data-testid={`start-${s.id}`} data-done={s.done ? "true" : "false"}>
        <span className="sh-num" aria-hidden="true">{s.done ? <Check /> : i + 1}</span>
        <div className="sh-card">
          <div className="sh-top">
            <h3 className="st-subhead">{s.title}</h3>
            {s.personal && <span className="sh-scope">Just you</span>}
            <span className={`st-state ${s.done ? "ok" : "warn"}`}>{s.pill}</span>
          </div>
          <div className="sh-foot">
            <p className="st-line">{s.meta}</p>
            <button type="button" className={`btn${s === next ? " btn-primary" : ""}`} aria-label={`Open ${s.title}`} onClick={() => go(s.id)}>Open</button>
          </div>
        </div>
      </li>)}
    </ol>
  </SettingsSection>
}
