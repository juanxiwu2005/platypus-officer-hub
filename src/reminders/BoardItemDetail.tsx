import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { useStore, useViewer } from "../data/store"
import { isPresident } from "../data/permissions"
import { useRail } from "../components/rail/RailContext"
import { NudgeComposer } from "../components/NudgeComposer"
import { Avatar } from "../components/ui"
import { forecastFor } from "../engine/forecast"
import { fmtShort } from "../lib/dates"
import { TaskProgress } from "../taskDetails/TaskProgress"
import { digestCentre, firstName, reminderCentre, reminderRecordLabel, taskReminderSummary, type TaskReminderSummary } from "./centre"
import type { DemoState, Node } from "../data/types"
import { boardItems, isOpenItem, waitingPhrase, type BoardItem } from "./board"
import { PersonRow } from "./PersonRow"
import { planTaskPath } from "./planEntry"
import { isReminderRuntime } from "./runtime"
import { setSeen, useSeen } from "./seen"
import "./board.css"
import "./digest-centre.css"

const KIND: Record<BoardItem["kind"], string> = {
  mail: "Email", sent: "Email", going: "Email", held: "Email",
  no_owner: "No owner yet", overdue: "Overdue", behind: "Behind schedule", fix: "Needs a fix", waiting: "Waiting on someone", stuck: "Stuck",
}
const DOT = { red: "tb-l-red", amber: "tb-l-amber", green: "tb-l-green" } as const

/**
 * Details for one tile of the traffic-light board (z1 v4, 2026-12-02), in the layout of Task Details: a small line with the
 * event and the situation, the title, one line with the date and the owner, one or two buttons, then History, collapsed.
 * Previous / Next walk every item on the board. Nothing here sends without its own Send button.
 */
export default function BoardItemDetail({ id }: { id: string }) {
  const { state, tryDispatch, getState, persistenceFailed } = useStore()
  const { person } = useViewer()
  const rail = useRail()
  const seen = useSeen()
  const q = useMemo(() => reminderCentre(state), [state])
  const dc = useMemo(() => digestCentre(state, q), [state, q])
  const forecast = useMemo(() => forecastFor(state), [state])
  const items = useMemo(() => boardItems(state, q, dc, seen), [state, q, dc, seen])
  // An email that was just sent moves to green; its Details follow it.
  const live = items.find(x => x.id === id) ?? (id.startsWith("mail:") ? items.find(x => x.id === `sent:${id.slice(5)}`) : undefined)
  const last = useRef<BoardItem | undefined>(live)
  if (live) last.current = live
  const item = live ?? last.current
  const index = item ? items.findIndex(x => x.id === item.id) : -1
  const lastIndex = useRef(index)
  if (index >= 0) lastIndex.current = index
  const [composing, setComposing] = useState(false)
  const [note, setNote] = useState("")
  const [acted, setActed] = useState(false)
  useEffect(() => { setComposing(false); setNote(""); setActed(false) }, [id])
  if (!item) return <div className="bd"><p className="muted">This item is no longer on the board.</p></div>
  const node = item.nodeId ? state.nodes.find(n => n.id === item.nodeId) : undefined
  const event = node?.eventId ? state.events.find(e => e.id === node.eventId) : undefined
  const owner = node?.ownerId ? state.people.find(p => p.id === node.ownerId) ?? null : null
  const recipient = item.recipientId ? dc.people.find(p => p.recipientId === item.recipientId) : undefined
  const mail = !node
  const go = (to: number) => { const next = items[to]; if (next) rail.show({ kind: "reminderItem", id: next.id }) }
  const at = index >= 0 ? index : lastIndex.current
  const seenNow = !!item.seenKey && !isOpenItem(item, seen)
  const markSeen = (on: boolean) => { if (item.seenKey) { setSeen(item.seenKey, on); setActed(on) } }
  const planPath = node ? node.eventId ? planTaskPath(node.eventId, node.id) : `/tasks?node=${encodeURIComponent(node.id)}` : null
  const summary = node ? taskReminderSummary(state, node.id) : null
  // The owner's email for today, when this task is already in it (one email per person per day).
  const ownerPerson = node?.ownerId ? dc.people.find(p => p.recipientId === node.ownerId) : undefined
  const inToday = !!ownerPerson?.group?.candidates.some(c => c.nodeId === node!.id)
  const sentToday = !!ownerPerson?.sent?.nodeIds.includes(node?.id ?? "")
  const canRemind = q.mode !== "auto_email" && (inToday || !!summary?.canPrepare)
  const first = owner ? firstName(owner.name) : ""
  const recordedReminder = ownerPerson?.sent?.via === "manual"
    ? `You reported sending a reminder to ${first} today.` : `A simulated reminder for ${first} was recorded today.`
  const remindNote = sentToday ? recordedReminder
    : inToday && q.mode === "auto_email" ? `A simulated reminder for ${first} is queued today.`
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
  const seenLink = (primary: boolean) => <button type="button" className={`btn small${primary ? " btn-primary" : " btn-quiet"}`} data-testid="board-seen" onClick={() => markSeen(true)}>Mark as seen</button>
  const planLink = planPath && <Link className="btn btn-quiet small" to={planPath}>Open in Plan</Link>
  const composer = composing && node && <div className="bd-nudge" data-testid="board-composer">
    {inToday && ownerPerson
      ? <><p className="small muted">In {first}'s reminder draft today.</p>
        <ul className="dg-list"><PersonRow p={ownerPerson} mode={q.mode} forecast={forecast} sendingAll={false} standalone onSent={text => { setNote(text); setActed(true); setComposing(false) }} /></ul>
        <button type="button" className="btn btn-quiet small" onClick={() => setComposing(false)}>Cancel</button></>
      : <NudgeComposer nodeId={node.id} onClose={() => setComposing(false)} />}
  </div>
  let control: ReactNode = null
  if (mail && recipient) control = <ul className="dg-list"><PersonRow p={recipient} mode={q.mode} forecast={forecast} sendingAll={false} standalone onSent={text => { setNote(text); setActed(true) }} /></ul>
  else if (node && seenNow) control = <div className="bd-ctl"><p className="bd-ok">✓ Marked as seen.</p><div className="bd-links"><button type="button" className="btn btn-quiet small" onClick={() => markSeen(false)}>Undo</button>{planLink}</div></div>
  else if (node && item.kind === "no_owner") control = <div className="bd-ctl"><TaskProgress key={`${node.id}:${node.ownerVersion ?? 0}`} node={node} actorId={person.id} /><div className="bd-links">{planLink}</div></div>
  else if (node && (item.kind === "overdue" || item.kind === "behind")) control = <div className="bd-ctl">
    {composer || <>{canRemind && remindButton(true)}{remindNote && <p className="small muted" data-testid="board-remind-note">{remindNote}</p>}</>}
    <div className="bd-links">{seenLink(false)}{planLink}</div>
  </div>
  else if (node && (item.kind === "waiting" || item.kind === "stuck")) control = <div className="bd-ctl">
    {composer || seenLink(true)}
    <div className="bd-links">
      {!composing && canRemind && remindButton(false)}
      {item.blockedReason === "unresolved_waiting" && canChooseWaiting && <button type="button" className="btn btn-quiet small" onClick={() => rail.show({ kind: "task", id: node.id, reply: "waiting" })}>Choose who it waits on</button>}
      {planLink}
    </div>
  </div>
  else if (node && item.kind === "fix") control = <div className="bd-ctl">
    <p className="small">{q.blocked.find(b => b.nodeId === node.id)?.explanation ?? "Review this task."}</p>
    {item.blockedReason === "legacy_history"
      ? <button type="button" className="btn btn-primary small" disabled={persistenceFailed} onClick={reviewLegacy}>I checked · allow future reminders</button>
      : <button type="button" className="btn btn-primary small" onClick={() => rail.show({ kind: "node", id: node.id })}>Open task</button>}
    <div className="bd-links">{planLink}</div>
  </div>
  const history = historyOf(state, item, summary)
  const lastSent = history.find(h => h.sent)?.on
  return <div className="bd" data-testid="board-detail" data-item={item.id}>
    <div className="bd-main">
      <p className="bd-eyebrow"><i className={DOT[item.band]} aria-hidden="true" />{mail ? `${KIND[item.kind]} · ${item.group}` : `${event?.name ?? "Club task"} · ${KIND[item.kind]}`}</p>
      <h2 className="bd-title">{mail ? `Email to ${item.title}` : item.title}</h2>
      <div className="bd-meta">
        {node && <MetaDate item={item} node={node} state={state} />}
        {mail && recipient && <span>{recipient.tasks.length} task{recipient.tasks.length === 1 ? "" : "s"}</span>}
        <span className="who"><Avatar name={mail ? item.title : owner?.name ?? null} size="sm" />{mail ? item.title : owner?.name ?? "No owner yet"}</span>
      </div>
      {control}
      <p className="small good-text" role="status">{note}</p>
      <details className="bd-hist" data-testid="board-history">
        <summary>History ({history.length}){lastSent && <span className="muted"> · last reminder {fmtShort(lastSent)}</span>}</summary>
        {history.length ? <ol>{history.map((h, i) => <li key={`${h.on}:${i}`}><span>{fmtShort(h.on)}</span>{h.text}</li>)}</ol> : <p className="small muted">No reminders yet.</p>}
      </details>
    </div>
    <div className="bd-foot">
      <button type="button" className="btn small" aria-label="Previous item" disabled={at <= 0} onClick={() => go(at - 1)}>‹</button>
      <span>{index >= 0 ? `${index + 1} of ${items.length}` : `${items.length} on the board`}</span>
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
  if (item.nodeId && summary) {
    for (const r of summary.history) if (r.sentOn) lines.push({ on: r.sentOn, sent: true, text: `${reminderRecordLabel(r.via)} reminder for ${r.recipientName ?? "an earlier recipient"}` })
  } else if (item.recipientId && isReminderRuntime(state.reminderRuntime)) {
    for (const d of state.reminderRuntime.digests ?? []) if (d.recipientId === item.recipientId) lines.push({ on: d.sentOn, sent: true, text: `${reminderRecordLabel(d.via)} reminder with ${d.nodeIds.length} task${d.nodeIds.length === 1 ? "" : "s"}` })
  }
  return lines.sort((a, b) => b.on.localeCompare(a.on)).slice(0, 12)
}
