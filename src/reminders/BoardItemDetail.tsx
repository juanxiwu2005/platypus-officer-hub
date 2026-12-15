import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { useStore, useViewer } from "../data/store"
import { useAutomaticReminderEmail } from "../server/session"
import { isPresident } from "../data/permissions"
import { useRail } from "../components/rail/RailContext"
import { NudgeComposer } from "../components/NudgeComposer"
import { Avatar } from "../components/ui"
import { forecastFor } from "../engine/forecast"
import { addDays, fmtShort } from "../lib/dates"
import { TaskProgress } from "../taskDetails/TaskProgress"
import { digestCentre, firstName, reminderCentre, reminderRecordLabel, taskReminderSummary, type TaskReminderSummary } from "./centre"
import type { DemoState, Node } from "../data/types"
import { boardItems, isOpenItem, waitingPhrase, type BoardItem } from "./board"
import { PersonRow } from "./PersonRow"
import { planTaskPath } from "./planEntry"
import { digestNodeIds } from "./digestContracts"
import { isReminderRuntime } from "./runtime"
import { hiddenAs, useBoardMarks } from "./seen"
import { ArchiveIcon, SnoozeIcon } from "./boardIcons"
import "./board.css"
import "./digest-centre.css"

const KIND: Record<BoardItem["kind"], string> = {
  mail: "Email", sent: "Email", going: "Email", held: "Email",
  no_owner: "No owner yet", overdue: "Overdue", behind: "Behind schedule", fix: "Needs a fix", waiting: "Waiting on someone", stuck: "Stuck",
}
const DOT = { red: "tb-l-red", amber: "tb-l-amber", green: "tb-l-green" } as const

/** Opening a task's Details for this long marks it read, as in an inbox (Juanxi, 2026-12-11). */
export const AUTO_READ_MS = 5000
const SNOOZES = [{ label: "Tomorrow", days: 1 }, { label: "In 3 days", days: 3 }, { label: "Next week", days: 7 }] as const
/** Arrow keys walk the board while focus is on the board, in these Details or nowhere, and never in a field. */
const arrowsWalk = (t: EventTarget | null) => !(t instanceof HTMLElement) || t === document.body
  || (!!t.closest('[data-testid="traffic-board"],[data-testid="board-detail"]') && !t.isContentEditable && !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))

/**
 * Details for one tile of the traffic-light board (z1 v4, 2026-12-02), in the layout of Task Details: a small line with the
 * event and the situation, the title, one line with the date and the owner, a row of inbox actions (read or unread, Archive,
 * Snooze; the task name links to the task since Dec 12; Juanxi 2026-12-11), the task's own action, then History, collapsed. Previous / Next and the arrow keys
 * walk the items on the board. Nothing here sends without its own Send button.
 */
export default function BoardItemDetail({ id }: { id: string }) {
  const { state, tryDispatch, getState, persistenceFailed } = useStore()
  const { person } = useViewer()
  const rail = useRail()
  const marks = useBoardMarks()
  const { update } = marks
  const seen = marks.seen
  const q = useMemo(() => reminderCentre(state), [state])
  const dc = useMemo(() => digestCentre(state, q), [state, q])
  const forecast = useMemo(() => forecastFor(state), [state])
  const all = useMemo(() => boardItems(state, q, dc, seen), [state, q, dc, seen])
  // Archived and snoozed items are off the board; the one open here stays reachable so it can be moved back.
  const items = useMemo(() => all.filter(x => x.id === id || !hiddenAs(x.seenKey, marks, state.today)), [all, id, marks, state.today])
  // An email that was just sent moves to green; its Details follow it.
  const live = items.find(x => x.id === id) ?? (id.startsWith("mail:") ? items.find(x => x.id === `sent:${id.slice(5)}`) : undefined)
  const last = useRef<BoardItem | undefined>(live)
  if (live) last.current = live
  const item = live ?? last.current
  const index = item ? items.findIndex(x => x.id === item.id) : -1
  const lastIndex = useRef(index)
  if (index >= 0) lastIndex.current = index
  const automaticEmail = useAutomaticReminderEmail()
  const [composing, setComposing] = useState(false)
  const [note, setNote] = useState("")
  const [acted, setActed] = useState(false)
  const [snoozeOpen, setSnoozeOpen] = useState(false)
  useEffect(() => { setComposing(false); setNote(""); setActed(false); setSnoozeOpen(false) }, [id])
  // Read after five seconds open, unless "Mark as unread" was pressed during this visit.
  const keptUnread = useRef(new Set<string>())
  const autoKey = item?.seenKey && !seen.has(item.seenKey) && !keptUnread.current.has(item.seenKey) ? item.seenKey : null
  useEffect(() => {
    if (!autoKey) return
    const timer = window.setTimeout(() => update({ kind: "seen", key: autoKey, on: true }), AUTO_READ_MS)
    return () => window.clearTimeout(timer)
  }, [autoKey, update])
  const navRef = useRef<(step: number) => void>(() => {})
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || !arrowsWalk(e.target)) return
      const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0
      if (!step) return
      e.preventDefault()
      navRef.current(step)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  if (!item) return <div className="bd"><p className="muted">This item is no longer on the board.</p></div>
  const node = item.nodeId ? state.nodes.find(n => n.id === item.nodeId) : undefined
  const event = node?.eventId ? state.events.find(e => e.id === node.eventId) : undefined
  const owner = node?.ownerId ? state.people.find(p => p.id === node.ownerId) ?? null : null
  const recipient = item.recipientId ? dc.people.find(p => p.recipientId === item.recipientId) : undefined
  const mail = !node
  const go = (to: number) => { const next = items[to]; if (next) rail.show({ kind: "reminderItem", id: next.id }) }
  const at = index >= 0 ? index : lastIndex.current
  navRef.current = step => { const to = index >= 0 ? at + step : step > 0 ? Math.min(at, items.length - 1) : at - 1; if (to >= 0 && to < items.length) go(to) }
  const seenNow = !!item.seenKey && !isOpenItem(item, seen)
  const hidden = hiddenAs(item.seenKey, marks, state.today)
  const markSeen = (on: boolean) => {
    if (!item.seenKey) return
    if (!on) keptUnread.current.add(item.seenKey)
    update({ kind: "seen", key: item.seenKey, on })
  }
  // Archive and Snooze take the item off the board and open the next one, as an inbox does.
  const leave = (apply: () => void) => {
    const rest = items.filter(x => x.id !== item.id)
    const next = rest[Math.min(at, rest.length - 1)]
    apply()
    if (next) rail.show({ kind: "reminderItem", id: next.id }); else rail.closeDetail()
  }
  const archive = () => item.seenKey && leave(() => update({ kind: "archive", key: item.seenKey!, on: true }))
  const snooze = (days: number) => item.seenKey && leave(() => update({ kind: "snooze", key: item.seenKey!, until: addDays(state.today, days) }))
  const moveBack = () => {
    if (item.seenKey) update(hidden?.kind === "snoozed"
      ? { kind: "snooze", key: item.seenKey, until: null }
      : { kind: "archive", key: item.seenKey, on: false })
  }
  const planPath = node ? node.eventId ? planTaskPath(node.eventId, node.id) : `/tasks?node=${encodeURIComponent(node.id)}` : null
  const summary = node ? taskReminderSummary(state, node.id) : null
  // The owner's email for today, when this task is already in it (one email per person per day).
  const ownerPerson = node?.ownerId ? dc.people.find(p => p.recipientId === node.ownerId) : undefined
  const inToday = !!ownerPerson?.group?.candidates.some(c => c.nodeId === node!.id)
  const sentToday = !!ownerPerson?.sent?.nodeIds.includes(node?.id ?? "")
  const canRemind = q.mode !== "auto_email" && (inToday || (!state.memberSnapshot && !!summary?.canPrepare))
  const first = owner ? firstName(owner.name) : ""
  const recordedReminder = ownerPerson?.sent?.providerId ? `Platypus emailed ${first} today.`
    : ownerPerson?.sent?.via === "manual" ? `You reported sending a reminder to ${first} today.`
    : state.memberSnapshot ? `A reminder for ${first} was recorded today but not emailed.` : `A reminder for ${first} was recorded today. This demo does not send email.`
  // F-01: in automatic mode on a site whose reminder worker does not email this club, nothing is planned and nothing goes out.
  const remindNote: ReactNode = sentToday ? recordedReminder
    : q.mode === "auto_email" && !automaticEmail ? <>Automatic email is off on this site, so no reminder goes out. To send reminders yourself, change the sending mode in <Link to="/settings?reminders=1">Settings › Reminders</Link>.</>
    : inToday && q.mode === "auto_email" ? state.memberSnapshot ? `A reminder for ${first} is planned today.` : `A reminder for ${first} is planned today. This demo does not send email.`
    : !canRemind ? summary?.explanation ?? "" : ""
  const canChooseWaiting = isPresident(state) || node?.ownerId === state.viewerId
  const reviewLegacy = () => {
    if (!node) return
    const saved = tryDispatch({ type: "reviewLegacyReminder", nodeId: node.id })
    const runtime = getState().reminderRuntime
    setNote(saved && isReminderRuntime(runtime) && !runtime.legacyUnresolvedNodeIds?.includes(node.id)
      ? "Reminders on again."
      : "This review was not saved. Check the current assignment and browser saving.")
  }
  const remindButton = (primary: boolean) => <button type="button" className={`btn small${primary ? " btn-primary" : " btn-quiet"}`} data-testid="board-remind" onClick={() => setComposing(true)}>Remind {first} now</button>
  // Juanxi 2026-12-12: the task's name is the link to it (no separate Open in Plan button); Mark as read is a checkbox that
  // stands apart from the other actions; Archive and Snooze are Gmail-style icon buttons with their names on hover.
  const tools = node && item.seenKey && <div className="bd-tools" role="group" aria-label="Item actions" data-testid="board-tools">
    <label className={`bd-read${seenNow ? " is-read" : ""}`}>
      <input type="checkbox" data-testid="board-read" checked={seenNow} onChange={event => markSeen(event.target.checked)} />
      <span>{seenNow ? "Read" : "Mark as read"}</span>
    </label>
    {!hidden && <button type="button" className="btn small bd-tool bd-icon" data-testid="board-archive" aria-label="Archive" title="Archive" onClick={archive}><ArchiveIcon /></button>}
    {!hidden && <span className="bd-snooze">
      <button type="button" className="btn small bd-tool bd-icon" data-testid="board-snooze" aria-label="Snooze" title="Snooze" aria-expanded={snoozeOpen} aria-controls="bd-snooze-menu" onClick={() => setSnoozeOpen(o => !o)}><SnoozeIcon /></button>
      {snoozeOpen && <span id="bd-snooze-menu" className="bd-snooze-menu" role="group" aria-label="Snooze until">
        {SNOOZES.map(o => <button key={o.days} type="button" className="btn small bd-tool" data-testid={`board-snooze-${o.days}`} onClick={() => snooze(o.days)}>{o.label} <span className="muted">{fmtShort(addDays(state.today, o.days))}</span></button>)}
      </span>}
    </span>}
  </div>
  const composer = composing && node && <div className="bd-nudge" data-testid="board-composer">
    {inToday && ownerPerson
      ? <><p className="small muted">In {first}'s reminder draft today.</p>
        <ul className="dg-list"><PersonRow p={ownerPerson} mode={q.mode} forecast={forecast} sendingAll={false} standalone onSent={text => { setNote(text); setActed(true); setComposing(false) }} /></ul>
        <button type="button" className="btn btn-quiet small" onClick={() => setComposing(false)}>Cancel</button></>
      : <NudgeComposer nodeId={node.id} onClose={() => setComposing(false)} />}
  </div>
  let control: ReactNode = null
  if (mail && recipient) control = <ul className="dg-list"><PersonRow p={recipient} mode={q.mode} forecast={forecast} sendingAll={false} standalone onSent={text => { setNote(text); setActed(true) }} /></ul>
  else if (node && item.kind === "no_owner") control = <div className="bd-ctl"><TaskProgress key={`${node.id}:${node.ownerVersion ?? 0}`} node={node} actorId={person.id} /></div>
  else if (node && (item.kind === "overdue" || item.kind === "behind")) control = <div className="bd-ctl">
    {composer || <>{canRemind && remindButton(true)}{remindNote && <p className="small muted" data-testid="board-remind-note">{remindNote}</p>}</>}
  </div>
  else if (node && (item.kind === "waiting" || item.kind === "stuck")) control = (composer || canRemind || (item.blockedReason === "unresolved_waiting" && canChooseWaiting)) && <div className="bd-ctl">
    {composer || <div className="bd-links">
      {canRemind && remindButton(true)}
      {item.blockedReason === "unresolved_waiting" && canChooseWaiting && <button type="button" className="btn small" onClick={() => rail.show({ kind: "task", id: node.id, reply: "waiting" })}>Choose who it waits on</button>}
    </div>}
  </div>
  else if (node && item.kind === "fix") control = <div className="bd-ctl">
    <p className="small">{q.blocked.find(b => b.nodeId === node.id)?.explanation ?? "Review this task."}</p>
    {item.blockedReason === "legacy_history"
      ? <button type="button" className="btn btn-primary small" disabled={persistenceFailed} onClick={reviewLegacy}>I checked · allow future reminders</button>
      : <button type="button" className="btn btn-primary small" onClick={() => rail.show({ kind: "node", id: node.id })}>Open task</button>}
  </div>
  const history = historyOf(state, item, summary)
  const lastSent = history.find(h => h.sent)?.on
  return <div className="bd" data-testid="board-detail" data-item={item.id}>
    <div className="bd-main">
      <p className="bd-eyebrow"><i className={DOT[item.band]} aria-hidden="true" />{mail ? `${KIND[item.kind]} · ${item.group}` : `${event?.name ?? "Club task"} · ${KIND[item.kind]}`}</p>
      <h2 className="bd-title">{mail ? `Email to ${item.title}` : planPath
        ? <Link className="bd-title-link" to={planPath} title="Open in Task" data-testid="board-open-task">{item.title}</Link>
        : item.title}</h2>
      <div className="bd-meta">
        {node && <MetaDate item={item} node={node} state={state} />}
        {mail && recipient && <span>{recipient.tasks.length} task{recipient.tasks.length === 1 ? "" : "s"}</span>}
        <span className="who"><Avatar name={mail ? item.title : owner?.name ?? null} size="sm" />{mail ? item.title : owner?.name ?? "No owner yet"}</span>
      </div>
      {hidden && <p className="bd-hidden small" data-testid="board-hidden">{hidden.kind === "archived" ? "Archived. It comes back when the task changes." : `Snoozed until ${fmtShort(hidden.until)}.`}{" "}
        <button type="button" className="btn small" data-testid="board-move-back" onClick={moveBack}>Move back to the board</button></p>}
      {tools}
      {control}
      <p className="small good-text" role="status">{note}</p>
      <details className="bd-hist" data-testid="board-history">
        <summary>History ({history.length}){lastSent && <span className="muted"> · last reminder {fmtShort(lastSent)}</span>}</summary>
        {history.length ? <ol>{history.map((h, i) => <li key={`${h.on}:${i}`}><span>{fmtShort(h.on)}</span>{h.text}</li>)}</ol> : <p className="small muted">No reminders yet.</p>}
      </details>
    </div>
    <div className="bd-foot">
      <button type="button" className="btn small" aria-label="Previous item" disabled={at <= 0} onClick={() => go(at - 1)}>‹</button>
      <span>{index >= 0 ? `${index + 1} of ${items.length}` : `${items.length} on the board`}<small className="bd-keys" aria-hidden="true">Arrow keys move</small></span>
      <button type="button" className={`btn small${acted ? " btn-primary" : ""}`} data-testid="board-next" disabled={at >= items.length - 1 && index >= 0} onClick={() => go(index >= 0 ? at + 1 : Math.min(at, items.length - 1))}>Next ›</button>
    </div>
  </div>
}

function MetaDate({ item, node, state }: { item: BoardItem; node: Node; state: DemoState }) {
  if (item.kind === "behind" && node.latestStart) return <span>Start by <b>{fmtShort(node.latestStart)}</b></span>
  if (item.kind === "waiting") {
    const on = node.waitingOnPersonId ? state.people.find(p => p.id === node.waitingOnPersonId)?.name : waitingPhrase(node.waitingOn)
    return <span>Waiting on <b>{on || "someone not named yet"}</b></span>
  }
  if (item.kind === "stuck") return <span>Asked for help{node.clubDeadline && <> · due <b>{fmtShort(node.clubDeadline)}</b></>}</span>
  return node.clubDeadline ? <span>Due <b>{fmtShort(node.clubDeadline)}</b></span> : <span>No due date</span>
}

interface HistoryLine { on: string; text: string; sent: boolean }
/** Reminders recorded for this task, or this person's emails; newest first. */
function historyOf(state: DemoState, item: BoardItem, summary: TaskReminderSummary | null): HistoryLine[] {
  const lines: HistoryLine[] = []
  // Signed in, an earlier simulated record reads "Not emailed (earlier record)"; it is kept, never hidden.
  const real = state.memberSnapshot === true
  if (item.nodeId && summary) {
    for (const r of summary.history) if (r.sentOn) lines.push({ on: r.sentOn, sent: true, text: `Reminder for ${r.recipientName ?? "an earlier recipient"} · ${reminderRecordLabel(r.via, r.outcome === "accepted", real)}` })
  } else if (item.recipientId && isReminderRuntime(state.reminderRuntime)) {
    for (const d of state.reminderRuntime.digests ?? []) {
      if (d.recipientId !== item.recipientId) continue
      const count = digestNodeIds(d).length
      lines.push({ on: d.sentOn, sent: true, text: `Reminder with ${count} task${count === 1 ? "" : "s"} · ${reminderRecordLabel(d.via, !!d.providerId, real)}` })
    }
  }
  return lines.sort((a, b) => b.on.localeCompare(a.on)).slice(0, 12)
}
