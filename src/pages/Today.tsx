import { useEffect, useId, useMemo, useRef, useState } from "react"
import { Link, useLocation, useSearchParams } from "react-router-dom"
import { useStore, useViewer } from "../data/store"
import { PageHead } from "../components/Page"
import { Bts, BtsRow } from "../components/Bts"
import { useRail } from "../components/rail/RailContext"
import { digestCentre, PERSON_PARAM, reminderCentre, sendAllFeedback, type ReminderCentre as Centre } from "../reminders/centre"
import { sendReminderDigests } from "../reminders/digest"
import { loadedDraftModule, useSendAllBlocker } from "../reminders/draftLoader"
import { draftTitleOf } from "../reminders/draftLinks"
import type { PreparedDigest } from "../reminders/digestContracts"
import { bands, boardItems } from "../reminders/board"
import { hiddenAs, useBoardMarks } from "../reminders/seen"
import { TrafficBoard } from "../reminders/TrafficBoard"
import { serverBuild } from "../server/session"
import { REMINDER_MODE_COPY } from "../data/reminderMode"
import { YourReminders } from "../reminders/YourReminders"
import { WeeklyLine } from "../components/cheers/WeeklyLine"
import { HandoverHomeEntry } from "./handover/HandoverHomeEntry"
import "../reminders/centre.css"
import "../reminders/digest-centre.css"

export default function Today() {
  const { state } = useStore()
  const { canNudge } = useViewer()
  const q = useMemo(() => reminderCentre(state), [state])
  return <><PageHead path="/" /><HandoverHomeEntry />{canNudge ? <ReminderCentre q={q} /> : <YourReminders q={q} />}</>
}

/**
 * Traffic-light board (Juanxi approved z1 v4, 2026-12-02): three lights, all collapsed until pressed. Red "Needs you now"
 * (emails to approve or send, tasks with no owner, tasks behind schedule, reminders that need a fix), amber "Keep an eye on"
 * (waiting or stuck) and green "Platypus is on it" (today's emails). A tile opens its Details in the right rail
 * (BoardItemDetail): one email or one task, its one or two actions, and its history. The sending mode is still chosen
 * only in Settings; the page names the current one. Send N emails keeps the one-email-per-person batch (concept F).
 */
function ReminderCentre({ q }: { q: Centre }) {
  const { state, tryDispatch, getState, persistenceFailed, automaticReminders, exportData } = useStore()
  const rail = useRail()
  const dc = useMemo(() => digestCentre(state, q), [state, q])
  const marks = useBoardMarks()
  const seen = marks.seen
  const [showHidden, setShowHidden] = useState(false)
  const all = useMemo(() => boardItems(state, q, dc, seen), [state, q, dc, seen])
  const selectedId = rail.open && rail.tab === "details" && rail.detail?.kind === "reminderItem" ? rail.detail.id : null
  // Archived and snoozed tiles are off the board, like an inbox (Juanxi, 2026-12-11); "Show" brings them back into view.
  const hiddenCount = all.filter(x => hiddenAs(x.seenKey, marks, state.today)).length
  const items = useMemo(() => showHidden ? all : all.filter(x => x.id === selectedId || !hiddenAs(x.seenKey, marks, state.today)), [all, showHidden, selectedId, marks, state.today])
  // "Keep an eye on" shows only while some task is waiting or stuck (Juanxi, 2026-12-11: the band was empty and confusing).
  const lights = useMemo(() => bands(state, q, dc, items, seen).filter(b => b.band !== "amber" || all.some(x => x.band === "amber")), [state, q, dc, items, seen, all])
  const draftBlocker = useSendAllBlocker(dc.groups, state.today)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState("")
  const summary = useRef<HTMLButtonElement>(null)
  const statusId = useId()
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  // History → Follow up (`?person=`): open that person's email in Details, then drop the parameter so a reload does not reopen it.
  const [params, setParams] = useSearchParams()
  const location = useLocation()
  const wanted = params.get(PERSON_PARAM)
  useEffect(() => {
    if (!wanted) return
    const target = items.find(x => x.recipientId === wanted && x.band === "red") ?? items.find(x => x.recipientId === wanted)
    if (target) rail.show({ kind: "reminderItem", id: target.id })
    setParams(p => { p.delete(PERSON_PARAM); return p }, { replace: true })
  }, [wanted, location.key, setParams])
  const sendAll = async () => {
    if (busy || persistenceFailed || !dc.groups.length) return
    const earlier = dc.people.filter(p => p.sent && !p.group).length
    // R-S0: Send all is disabled while a draft cannot go out (sendBlocker); this click-time check is only a guard.
    const stop = loadedDraftModule()?.sendAllBlocker(dc.groups, state.today)
    if (stop) { setFeedback(stop); return }
    setBusy(true); setFeedback("")
    // Each person's current draft is resolved against the email just prepared for them, never against an older one.
    const resolve = (prepared: PreparedDigest[]) => loadedDraftModule()?.resolveDrafts(prepared, draftTitleOf(getState())) ?? { edits: {}, blocker: null }
    try {
      const result = await sendReminderDigests({ getState, tryDispatch }, dc.groups.map(g => g.id), window.location.origin, "platypus", () => alive.current, resolve)
      loadedDraftModule()?.dropDrafts(result.recordedGroupIds)
      if (alive.current) setFeedback(sendAllFeedback(result.recordedGroupIds.length, earlier, result.error))
    } catch { if (alive.current) setFeedback("These emails were not saved. Please try again.") }
    finally {
      if (alive.current) { setBusy(false); summary.current?.focus() }   // Send all may disappear: focus never falls to the page body
    }
  }
  const ready = q.runtimeState === "active"
  const n = dc.groups.length
  const history = q.sent.length + q.replies.length + q.noReply.length > 0
  const auto = q.mode === "auto_email"
  const notSent = auto && automaticReminders.error ? dc.people.filter(p => p.group).map(p => p.name) : []
  // R-S0 §4: Send all is disabled while a draft has a missing link, a limit or an edit waiting for review, and says why here.
  const sendBlocker = q.mode === "review_then_auto" && n > 0 && !busy ? draftBlocker : null
  const said = feedback && feedback !== sendBlocker ? [feedback, sendBlocker].filter(Boolean).join(" ") : sendBlocker ?? feedback
  const status = <p role="status" id={statusId} className="dg-top-note dg-feedback" data-testid="rq-feedback">{automaticReminders.busy ? "Preparing automatic reminders…" : said}</p>
  // A club without a saved sending choice reviews its reminders (DECISIONS §7a), so there is always a mode here.
  // Send approves the emails; signed in, the server's reminder job sends each at its person's chosen time (DAILY_EMAIL.md).
  const action = !ready ? null
    : q.mode === "review_then_auto" && n > 0 ? <button type="button" className="btn btn-primary small" data-testid="send-all-digests" disabled={busy || persistenceFailed || !!sendBlocker} aria-describedby={sendBlocker ? statusId : undefined} onClick={sendAll}>{busy ? "Saving…" : `Send ${n} email${n === 1 ? "" : "s"}`}</button>
    : null
  const selected = selectedId
  return <div className="rq dg tb" data-testid="reminder-centre" data-mode={q.mode} data-busy={busy || automaticReminders.busy}>
    <BtsRow><Bts label="Rule engine">Checks follow the club's reminder timeline in Settings › Reminders. One email per person per day.</Bts></BtsRow>
    {q.runtimeState === "invalid" && <section className="card rc-plan" data-testid="reminder-plan-status" aria-label="Reminder plan">
      <h2>Reminder plan needs review</h2>
      <p>The saved reminder plan can't be read, so no reminders run. It is kept unchanged for recovery.</p>
      <button type="button" className="btn small" onClick={exportData}>Download saved data</button>
      {status}
    </section>}
    {q.runtimeState === "legacy" && <section className="card rc-plan" data-testid="reminder-plan-status" aria-label="Reminder plan">
      <h2>Reminders are paused</h2>
      <p>This saved data still uses an older reminder plan. Reloading updates it and keeps all history.</p>
      <button type="button" className="btn small" onClick={() => window.location.reload()}>Reload</button>
      {status}
    </section>}
    {automaticReminders.error && <div className="rc-save-error" role="alert"><p>{automaticReminders.error}</p><button type="button" className="btn small" disabled={automaticReminders.busy} onClick={automaticReminders.retry}>Retry automatic reminders</button></div>}
    {persistenceFailed && <p role="alert" className="rq-note">Can't save in this browser.</p>}
    {/* Cheers (R1, F7): president and VP, Monday to Wednesday. */}
    <WeeklyLine />
    {ready && <>
      <p className="tb-mode small muted" data-testid="rq-mode">{serverBuild() ? (auto ? "Platypus emails each person at their chosen time. " : "You review, then Platypus emails each person at their chosen time. ") : q.mode ? <>Demo emails: {REMINDER_MODE_COPY.options[q.mode].title}. This demo does not send email. </> : null}<Link to="/settings?reminders=1">{q.mode ? "Change" : "Choose a reminder mode"}</Link></p>
      <TrafficBoard bands={lights} seen={seen} selected={selected} onPick={id => { setFeedback(""); rail.show({ kind: "reminderItem", id }) }} action={action} summaryRef={summary} />
      {hiddenCount > 0 && <p className="tb-hidden-note small muted" data-testid="rq-hidden">{hiddenCount} archived or snoozed{" "}
        <button type="button" className="btn btn-quiet small" data-testid="rq-hidden-toggle" aria-pressed={showHidden} onClick={() => setShowHidden(v => !v)}>{showHidden ? "Hide them" : "Show them"}</button></p>}
      {notSent.length > 0 && <p className="dg-top-note" data-testid="rq-auto-failed">Automatic reminders not recorded: {notSent.join(", ")}</p>}
      {status}
    </>}
    {history && <p className="dg-history-link" data-testid="rq-history">
      <button type="button" className="btn btn-quiet small" data-testid="open-history" onClick={() => rail.show({ kind: "reminderHistory" })}>History</button>
    </p>}
  </div>
}
