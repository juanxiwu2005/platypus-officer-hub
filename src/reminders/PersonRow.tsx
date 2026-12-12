import { lazy, Suspense, useEffect, useRef, useState } from "react"
import { serverBuild } from "../server/session"
import { useStore } from "../data/store"
import type { ReminderMode } from "../data/types"
import type { Forecast } from "../engine/forecast"
import { digestOutcome, firstName, reminderRecordLabel, type DigestPerson } from "./centre"
import { reminderTimeLabel, reminderTimeOf } from "./dailyEmail"
import { prepareReminderDigest, recordReminderDigests } from "./digest"
import type { ReminderDelivery } from "./contracts"
import { Mail, digestVia, usePreparedDigest } from "./DigestMail"
import { ReasonChip } from "./ReasonChip"
import { Icons } from "../components/icons"
import { loadedDraftModule, useRowDraft } from "./draftLoader"
import { gmailComposeUrl } from "./gmail"

// The compose box loads when a row first opens, so it adds nothing to the startup bundle.
const DraftEditor = lazy(() => import("./DraftEditor"))

/**
 * One person's row: their tasks, a disclosure with the full email, and the mode's one action. In the signed-in build, Send
 * approves the email and the server's reminder job sends it at the person's chosen time (docs/reminders/DAILY_EMAIL.md); the
 * local demo build cannot send, so there Send only records it.
 * Button rule: the summary card's action (Send all, or Choose how reminders go out) is the screen's one filled button, so
 * row actions are outlined. Only "I review, then I send" has no summary action; there Open in Gmail stays filled.
 * Row actions are disabled while Send all runs.
 *
 * Step 0 (2026-11-27): the name is an h3 holding the disclosure button. A recorded email is announced once through the page's
 * one polite status line (`onSent`), not on the row, so no stale "Sent to …" stays beside "Sent". Row errors stay on the row.
 * `reveal` (a counter) opens the row, scrolls it into view and focuses its toggle (History → Follow up).
 *
 * R-S0 (2026-11-27): in the review modes (and with no mode chosen) the open email is an editable draft (DraftEditor);
 * "Send automatically" and recorded emails keep the read-only preview.
 */
export function PersonRow({ p, mode, forecast, sendingAll, reveal = 0, onAction, onSent, standalone = false }: { p: DigestPerson; mode: ReminderMode | null; forecast: Forecast; sendingAll: boolean
  reveal?: number; onAction?: () => void; onSent?: (text: string) => void
  /** In the rail's Details (traffic-light board, 2026-12-02): the email is always shown and the name is not a toggle. */
  standalone?: boolean }) {
  const { state, getState, tryDispatch, persistenceFailed } = useStore()
  const [open, setOpen] = useState(standalone)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [note, setNote] = useState("")
  const toggle = useRef<HTMLButtonElement>(null)
  // "I review, then Platypus sends" (and no mode yet, DECISIONS §7a): the lead records the email Platypus sends.
  const via = digestVia(mode)
  const editable = mode !== "auto_email"
  const { prepared, problem, retry } = usePreparedDigest(open ? p.group : null, p.recipientId, via)
  useEffect(() => {
    if (!reveal || !(p.group || p.sent)) return
    setOpen(true)
    // After this render and after the rail returned focus to its own trigger (closeDetail does that on a timer).
    const t = setTimeout(() => { toggle.current?.scrollIntoView?.({ block: "center" }); toggle.current?.focus() }, 0)
    return () => clearTimeout(t)
  }, [reveal])
  // "held": no email today, only tasks that wait for this person's next email.
  const status = p.group ? "next" : p.sent ? "sent" : "held"
  const today = state.today
  const { drafts, draft } = useRowDraft(editable && open && !!p.group, editable ? p.group?.id : null, p.recipientId, today)
  // A freshly prepared email makes (or updates) this person's draft; the draft outlives the row being collapsed.
  useEffect(() => {
    if (!editable || !prepared || !drafts) return
    drafts.openDraft(drafts.draftBase(prepared), drafts.draftTitleOf(getState()))
  }, [editable, prepared, drafts, getState])
  const blocker = drafts && draft && p.group ? drafts.draftBlocker(draft, { nodeIds: p.group.candidates.map(c => c.nodeId), day: today }) : null
  const first = firstName(p.name)
  const region = `dg-email-${p.recipientId.replace(/[^\w-]/g, "_")}`
  /** One recordReminderDigests action for this person's email (the same path as Send all, for one group). */
  const record = async (how: ReminderDelivery["via"], clicks: number) => {
    if (busy || sendingAll || persistenceFailed || !p.group || clicks > 1) return
    setBusy(true); setNote(""); onAction?.()
    try {
      const ready = prepared ?? await prepareReminderDigest({ getState, tryDispatch }, p.group.id, window.location.origin, how)
      if ("error" in ready) { setNote(ready.error); return }
      if (!ready.digest.intendedEmail) { setNote("Add a valid email address for this person."); return }
      // The person's current draft, checked against the email just prepared (the same stale rule as an open row, also for a
      // collapsed row); one that cannot go out stops here and says why.
      const loadedDrafts = editable ? loadedDraftModule() : null
      const resolved = loadedDrafts?.resolveDraft(ready, loadedDrafts.draftTitleOf(getState()))
      if (resolved?.blocker) { setNote(resolved.blocker); return }
      const edit = resolved?.edit
      const result = recordReminderDigests({ getState, tryDispatch }, [ready], how, edit ? { [ready.groupId]: edit } : undefined)
      if (!result.recordedGroupIds.includes(ready.groupId)) { setNote(result.error ?? "This email changed. Review the new version, then try again."); retry(); return }
      loadedDrafts?.dropDrafts([ready.groupId])
      onSent?.(how === "manual" ? `Marked as sent to ${first}.` : serverBuild()
        ? `Approved. Platypus emails ${first} at ${reminderTimeLabel(reminderTimeOf(state.people.find(x => x.id === p.recipientId)))}, or within 15 minutes if that time has passed.`
        : `Recorded for ${first}. This demo does not send email.`)
      toggle.current?.focus()
    } catch { setNote("This reminder was not recorded. Please try again.") }
    finally { setBusy(false) }
  }
  const shown = open ? [note, problem].filter(Boolean).join(" ") : note || (blocker ?? "")
  const editing = editable && !!prepared && !!drafts && draft?.base.groupId === prepared.groupId ? draft : null
  const draftText = prepared && editable && !blocker ? ((editing && drafts?.draftEditFor(editing, prepared.digest)) || prepared.digest) : null
  const draftBody = draftText ? `${draftText.subject}\n\n${draftText.body}` : null
  const address = prepared?.digest.intendedEmail
  const draftUrl = address && draftText ? gmailComposeUrl(address, draftText.subject, draftText.body) : null
  const preparing = !problem && !persistenceFailed && <p className="small muted" role="status">Preparing the email…</p>
  return <li className={`dg-person${standalone ? " dg-person-standalone" : ""}`} data-testid="rq-person" data-recipient={p.recipientId} data-state={status} data-open={open || undefined}>
    <div className="dg-person-head">
      <h3 className="dg-person-h">{status === "held" || standalone
        ? <span className="dg-person-toggle dg-person-static"><span className="avatar dg-av" aria-hidden="true">{p.initials}</span><span className="dg-name">{p.name}</span></span>
        : <button ref={toggle} type="button" className="dg-person-toggle" aria-expanded={open} aria-controls={region} data-testid="rq-person-toggle" onClick={() => setOpen(o => !o)}>
          <span className="avatar dg-av" aria-hidden="true">{p.initials}</span>
          <span className="dg-name"><span className="sr-only">Email to</span>{" "}{p.name}</span>
          <span className="dg-caret" aria-hidden="true" />
        </button>}
      </h3>
      {p.held > 0 && <span className="dg-state" data-testid="rq-person-held">+{p.held} in the next email</span>}
      {status === "sent" ? <span className="dg-state sent">{Icons.check}{reminderRecordLabel(p.sent?.via, p.sent ? digestOutcome(state, p.sent).outcome : undefined)}</span>
        : status === "next" && mode === "review_then_auto"
          ? <button type="button" className="btn small" data-testid="rq-person-send" aria-label={`Send email to ${first}`}
              disabled={busy || sendingAll || persistenceFailed || !!blocker} onClick={event => record("platypus", event.detail)}>{busy ? "Saving…" : "Send"}</button>
          : null}
    </div>
    {/* R-S0 W2: the full title wraps (never cut); "At risk" is plain text read after it, not a red mark or a tab stop. */}
    <ul className="dg-tasks">{p.tasks.map(t => <li key={t.id} className="dg-task" data-testid="rq-person-task" data-node={t.nodeId}>
      <span className="dg-task-title">{t.title}{t.risk && forecast.nodes[t.nodeId] && <>{" "}<span className="dg-risk" data-testid="rq-at-risk"><span aria-hidden="true">· </span>At risk</span></>}</span>
      {t.chip && <ReasonChip label={t.chip} />}
    </li>)}</ul>
    <div id={region} className="dg-inline" data-testid="rq-person-email" hidden={!open}>
      {open && (p.group ? editable
        ? editing ? <>
          <Suspense fallback={preparing}><DraftEditor draft={editing} name={p.name} /></Suspense>
          <div className="action-row">
            {/* The email opens in Gmail's compose window in a new tab, not the device's default mail app. */}
            {draftUrl && <a className="btn btn-quiet small" href={draftUrl} target="_blank" rel="noopener noreferrer" data-testid="rq-open-gmail">Open in Gmail</a>}
            {draftBody && navigator.clipboard && <button className="btn btn-quiet small" type="button" onClick={() => {
              void navigator.clipboard.writeText(draftBody).then(() => setCopied(draftBody), () => setNote("Could not copy the draft."))
            }}>{copied === draftBody ? "Copied" : "Copy draft"}</button>}
            <button type="button" className="btn btn-quiet small" data-testid="rq-mark-sent" disabled={busy || sendingAll || persistenceFailed || !address || !draftText}
              onClick={event => record("manual", event.detail)}>{busy ? "Recording…" : "Mark as sent"}</button>
          </div>
        </> : preparing
        : <>
          {prepared ? <Mail label={`Email to ${p.name}`} to={prepared.digest.intendedEmail} subject={prepared.digest.subject} body={prepared.digest.body} /> : preparing}
        </> : p.sent && <Mail label={`Email to ${p.name}`} to={p.sent.intendedEmail} subject={p.sent.subject} body={p.sent.body} />)}
    </div>
    {/* A problem with this row's email, beside its action. Success is announced by the page's one status line instead. */}
    <p className="small dg-row-note" role={shown ? "alert" : undefined}>{shown}</p>
  </li>
}
