import { useEffect, useRef, useState } from "react"
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom"
import { useSchedule, useStore, useViewer } from "../data/store"
import type { Node } from "../data/types"
import { PageHead } from "../components/Page"
import { Bts, BtsTr } from "../components/Bts"
import { useRail } from "../components/rail/RailContext"
import { FollowupPanel } from "../components/FollowupPanel"
import { daysBetween, fmtShort } from "../lib/dates"
import { inMyTasks, isInTaskHorizon } from "../data/myWork"
import { Avatar, Empty } from "../components/ui"
import { isOfficer } from "../data/permissions"
import { TaskTypeIcon } from "../components/TaskTypeIcon"
import type { NewTaskCreated } from "../components/rail/NewTaskDetail"
import { isClubTask, taskKind } from "../data/clubTasks"
import { inactiveEventIds, onInactiveEvent } from "../data/eventLifecycle"
import { UNDO_UNAVAILABLE } from "../data/changeReview"

import { planTaskPath, resolvePlanEntry } from "../reminders/planEntry"
import { useTaskAccess } from "../reminders/useTaskAccess"
import { useServerSession } from "../server/session"

/** The Tasks page is an action horizon, not the whole semester's project plan (src/data/myWork.ts). */
export { isInTaskHorizon }

export default function Tasks() {
  const { state, tryDispatch, serverBacked } = useStore()
  const assignmentMail = useServerSession()?.assignmentMail
  const promptForEmail = !serverBacked || (assignmentMail?.canQueueAssignmentEmail === true && state.org.settings.reminderMode !== "auto_email")
  const { person } = useViewer()
  const rail = useRail()
  const [params] = useSearchParams()
  const access = useTaskAccess(params.get("access") ?? "")
  const entry = resolvePlanEntry(state, params, access.grant, access.checking, "tasks")
  const location = useLocation()
  const [scope, setScope] = useState("mine")
  const [notice, setNotice] = useState("")
  // FB-5: the last task the page-head form created, so the notice can offer Undo (the same undo as the Ask form).
  const [undoId, setUndoId] = useState<string | null>(null)
  const [kind, setKind] = useState("all")
  // The task just given to someone else: ask once whether to email them (Juanxi, 2026-11-28).
  const [emailAsk, setEmailAsk] = useState<string | null>(null)
  const linked = params.get("node")
  useEffect(() => { if (!params.has("access") && linked && state.nodes.some(n => n.id === linked)) rail.show({ kind: "task", id: linked, reply: params.get("reply") }) }, [linked, params.get("reply"), location.key])
  useEffect(() => { if (!notice) return; const t = setTimeout(() => { setNotice(""); setUndoId(null) }, undoId ? 8000 : 3200); return () => clearTimeout(t) }, [notice, undoId])
  const say = (text: string) => { setUndoId(null); setNotice(text) }

  // "My tasks" is the same list the Plan badge counts (src/data/myWork.ts): mine, tasks a teammate is waiting on me for,
  // and, for the president or VP, open work with no owner yet.
  // A cancelled or archived event's tasks are off every list, Team tasks included (E4); "My tasks" already leaves them out.
  const inactive = inactiveEventIds(state)
  const visible = state.nodes.filter(n => scope === "team" ? isInTaskHorizon(n, state.today) && !onInactiveEvent(state, n, inactive) : inMyTasks(state, n, person.id)).filter(n => kind === "all" || taskKind(n) === kind)
  if (params.has("access")) {
    if (entry.checking) return <p role="status">Opening task…</p>
    if (entry.error || !entry.node) return <section className="card"><h1>Check your task link</h1><p role="alert">{entry.error ?? "This task is unavailable."}</p><Link to="/events">Open Plan</Link></section>
    return <Navigate to={planTaskPath(state.events.find(event => event.id === entry.node!.eventId)?.id, entry.node.id, params.get("access")!, entry.origin?.id)} replace />
  }
  return <>
    <PageHead path="/tasks" actions={<>
      <select className="select" aria-label="Task scope" value={scope} onChange={e => setScope(e.target.value)}><option value="mine">My tasks</option><option value="team">Team tasks</option></select>
      <select className="select" aria-label="Task type" value={kind} onChange={e => setKind(e.target.value)}><option value="all">All types</option><option value="club">Club tasks</option><option value="event">Event tasks</option></select>
      {/* S3 (2026-11-23): the Table is the only view; "+ New task" and Ask are the ways to create a task. */}
      <NewTask onCreated={(text, id, nodeId, ownerId) => {
        const forSomeoneElse = !!ownerId && ownerId !== state.viewerId
        // On the server, when no assignment email can be queued (sending off, a test club, or acting as someone), the notice says
        // plainly that none went out (2026-12-12).
        setNotice(forSomeoneElse && serverBacked && assignmentMail?.canQueueAssignmentEmail !== true ? `${text} No email was sent: email is off for this club.` : text)
        setUndoId(id)
        if (promptForEmail && forSomeoneElse) setEmailAsk(nodeId)
      }} />
    </>} />
    {emailAsk && <EmailAsk nodeId={emailAsk} onDone={sent => { setEmailAsk(null); if (sent) setNotice(text => `${text} ${sent}`.trim()) }} />}
    {notice && <p className="board-notice" role="status">{notice}{undoId && <button type="button" className="link" data-testid="new-task-undo" onClick={() => say(tryDispatch({ type: "undoAuto", id: undoId }) ? "Task removed." : UNDO_UNAVAILABLE)}>Undo</button>}</p>}
    <TaskTable nodes={visible} showOwner={scope === "team"} />
    <FollowupPanel />
  </>
}

/**
 * "+ New task" in the page head (FB-5). It opens the form in Details on the right (Juanxi, 2026-12-12), like "+ New event";
 * a second press while it is open puts focus back on the name. Incoming and former officers viewed as can read but not
 * create (store.tsx READ_ONLY_OK), so for them it is off and says why.
 */
function NewTask({ onCreated }: { onCreated: NewTaskCreated }) {
  const { state } = useStore()
  const rail = useRail()
  const presses = useRef(0)
  // Details keeps the press's handler; this hands it the page's current one (the viewer can change while the form is open).
  const latest = useRef(onCreated)
  latest.current = onCreated
  const readOnly = state.people.some(p => p.id === state.viewerId && !isOfficer(p))
  const open = rail.open && rail.tab === "details" && rail.detail?.kind === "newTask"
  return <span className="new-task">
    <button type="button" className="btn btn-primary" data-testid="new-task" aria-expanded={open} aria-controls={open ? "new-task-form" : undefined} disabled={readOnly} aria-describedby={readOnly ? "new-task-why" : undefined}
      onClick={() => { presses.current += 1; rail.show({ kind: "newTask", n: presses.current, onCreated: (...created) => latest.current(...created) }) }}>+ New task</button>
    {readOnly && <span className="small muted" id="new-task-why">Only current officers can add tasks.</span>}
  </span>
}

/**
 * The task table (Juanxi, 2026-12-02): Event tasks, one subgroup per event, then Club tasks, then a folded "Done (N)".
 * No Status column: an open task is in progress until it is submitted; a small chip marks the only states worth seeing
 * (waiting on someone, waiting on you, needs help, no owner). Fixed column widths, so nothing moves when a task changes,
 * and each group runs by due date. Owner and due are read-only here; a row opens Task Details, whose Edit changes them (S3).
 */
function TaskTable({ nodes, showOwner }: { nodes: Node[]; showOwner: boolean }) {
  const { state } = useStore()
  const sched = useSchedule()
  const rail = useRail()
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  const [doneOpen, setDoneOpen] = useState(false)
  const byDue = (a: Node, b: Node) => (a.clubDeadline ?? "9999").localeCompare(b.clubDeadline ?? "9999") || (a.latestStart ?? "9999").localeCompare(b.latestStart ?? "9999") || a.id.localeCompare(b.id)
  const open = nodes.filter(n => n.status !== "done").sort(byDue)
  const done = nodes.filter(n => n.status === "done").sort((a, b) => (b.completedOn ?? b.lastUpdate ?? "").localeCompare(a.completedOn ?? a.lastUpdate ?? "") || a.id.localeCompare(b.id))
  const inactive = inactiveEventIds(state)
  const eventGroups = state.events.filter(e => !inactive.has(e.id)).map(e => ({ id: e.id, name: e.name, rows: open.filter(n => n.eventId === e.id && !isClubTask(n)) })).filter(g => g.rows.length)
  const clubGroup = { id: "", name: "Club tasks", rows: open.filter(n => isClubTask(n)) }
  // Groups whose work is all more than three weeks away start folded, like monday's collapsed groups.
  const folded = (g: { id: string; rows: Node[] }) => toggled[g.id] ?? g.rows.every(n => n.latestStart && daysBetween(state.today, n.latestStart) > 21)
  const cols = showOwner ? 3 : 2
  const row = (n: Node, nested = false) => {
    const late = n.status !== "done" && n.clubDeadline && n.clubDeadline < state.today
    const chip = taskChip(state, n)
    return [<tr key={n.id} data-testid="task-card" className={nested ? "task-row-nested" : undefined}>
      <td><button type="button" className="row-btn task-title" onClick={() => rail.show({ kind: "task", id: n.id })}><TaskTypeIcon node={n} /><span>{n.title}</span></button>{n.clubTask && n.eventId && <span className="task-link-tag small muted">{state.events.find(e => e.id === n.eventId)?.name}</span>}
        {chip && <span className={`task-chip task-chip-${chip.tone}`} data-testid="task-chip">{chip.text}</span>}</td>
      {showOwner && <td><span className="who"><Avatar name={state.people.find(p => p.id === n.ownerId)?.name} size="sm" />{state.people.find(p => p.id === n.ownerId)?.name.split(" ")[0] ?? ""}</span></td>}
      <td className={late ? "late-text" : ""}><span className="small nowrap">{n.clubDeadline ? fmtShort(n.clubDeadline) : ""}</span></td>
    </tr>,
    <BtsTr key={`${n.id}-bts`} cols={cols}>
      <Bts label="Rule engine">{sched.nodes[n.id]?.explain.club}</Bts>
    </BtsTr>]
  }
  const group = (g: { id: string; name: string; rows: Node[] }, nested: boolean) => [
    <tr key={`g-${g.id}`} className={`group${nested ? " group-nested" : " group-section"}`}><td colSpan={cols}><button type="button" className="group-btn" aria-expanded={!folded(g)} onClick={() => setToggled({ ...toggled, [g.id]: folded(g) ? false : true })}><span className="caret" aria-hidden="true">{folded(g) ? "▸" : "▾"}</span>{g.name}<span className="count">{g.rows.length}</span></button></td></tr>,
    ...(folded(g) ? [] : g.rows).flatMap(n => row(n, nested)),
  ]
  return <section className="card tbl-wrap" data-testid="my-tasks">
    <table className="tbl task-tbl">
      <colgroup><col />{showOwner && <col className="task-col-owner" />}<col className="task-col-due" /></colgroup>
      <thead><tr><th>Task</th>{showOwner && <th>Owner</th>}<th>Due</th></tr></thead>
      {eventGroups.length > 0 && <tbody data-testid="event-tasks">
        <tr className="task-section"><th scope="rowgroup" colSpan={cols}>Event tasks</th></tr>
        {eventGroups.flatMap(g => group(g, true))}
      </tbody>}
      {clubGroup.rows.length > 0 && <tbody data-testid="club-tasks">{group(clubGroup, false)}</tbody>}
      {done.length > 0 && <tbody data-testid="done-tasks">
        <tr className="group"><td colSpan={cols}><button type="button" className="group-btn" data-testid="done-group" aria-expanded={doneOpen} onClick={() => setDoneOpen(!doneOpen)}><span className="caret" aria-hidden="true">{doneOpen ? "▾" : "▸"}</span>Done ({done.length})</button></td></tr>
        {doneOpen && done.flatMap(n => row(n))}
      </tbody>}
    </table>
    {!open.length && <Empty>Nothing open.</Empty>}
  </section>
}

/** The one chip a table row may carry (Juanxi, 2026-12-02). Stored statuses are unchanged; To do and Working on it show nothing. */
export function taskChip(state: { people: { id: string; name: string }[]; viewerId: string }, n: Node): { text: string; tone: "wait" | "you" | "help" | "open" } | null {
  const first = (id: string | null | undefined) => state.people.find(p => p.id === id)?.name.split(" ")[0]
  if (n.status === "unclaimed") return n.ownerId ? null : { text: "No owner", tone: "open" }
  if (n.status === "blocked") return { text: "Needs help", tone: "help" }
  if (n.status !== "waiting") return null
  if (n.waitingOnPersonId && n.waitingOnPersonId === state.viewerId && n.ownerId !== state.viewerId) return { text: `${first(n.ownerId) ?? "A teammate"} is waiting on you`, tone: "you" }
  const on = first(n.waitingOnPersonId)
  return { text: on ? `Waiting on ${on}` : "Waiting on someone", tone: "wait" }
}

/**
 * Right after a task is given to someone else, offer an assignment email. Signed in, it is queued for a real email; the local
 * demo records it in this browser and says that no email is sent.
 */
function EmailAsk({ nodeId, onDone }: { nodeId: string; onDone: (sent: string | null) => void }) {
  const { state, tryDispatch, confirmDispatch, serverBacked } = useStore()
  const delivery = useServerSession()?.assignmentMail?.canQueueAssignmentEmail === true
  const node = state.nodes.find(n => n.id === nodeId)
  const to = state.people.find(p => p.id === node?.ownerId)
  const send = useRef<HTMLButtonElement | null>(null)
  const [error, setError] = useState(false)
  const [saving, setSaving] = useState(false)
  // After the form hands focus back to "+ New task" (its own timeout), so the question gets it.
  useEffect(() => { const t = setTimeout(() => send.current?.focus(), 0); return () => clearTimeout(t) }, [])
  if (!node || !to) return null
  const close = (sent: string | null) => { onDone(sent); setTimeout(() => document.querySelector<HTMLElement>("[data-testid=new-task]")?.focus(), 0) }
  const first = to.name.split(" ")[0]
  const record = () => {
    const action = { type: "sendTaskEmail" as const, nodeId, ...(delivery ? { delivery: { ownerId: to.id, ownerVersion: node.ownerVersion ?? 0 } } : {}) }
    const finish = (accepted: boolean) => {
      setSaving(false)
      if (accepted) close(delivery ? `Assignment email queued for ${first}.` : `Email recorded for ${first}. This demo does not send email.`)
      else setError(true)
    }
    if (serverBacked) {
      setSaving(true)
      setError(false)
      void confirmDispatch(action).then(finish, () => finish(false))
    } else finish(tryDispatch(action))
  }
  return <div className="email-ask-backdrop">
    <div className="card email-ask" role="alertdialog" aria-modal="true" aria-labelledby="email-ask-title" aria-describedby="email-ask-text" data-testid="email-ask"
      onKeyDown={e => { if (e.key === "Escape" && !saving) { e.preventDefault(); e.stopPropagation(); close(null) } }}>
      <h2 id="email-ask-title">{`Email ${first} about this task?`}</h2>
      <p id="email-ask-text" className="small">{delivery ? `Queues an assignment email about “${node.title}” for the officer's verified account.` : `Records a demo email about “${node.title}” in this browser. No email is sent.`}</p>
      {error && <p role="alert" className="small late-text">{delivery ? "Could not queue the email. Try again." : "Could not record the email. Check browser saving and try again."}</p>}
      <div className="email-ask-buttons ctl-row">
        <button ref={send} type="button" className="btn btn-primary" disabled={saving} onClick={record}>
          {saving ? "Saving…" : delivery ? "Queue email" : "Record email"}
        </button>
        <button type="button" className="btn" disabled={saving} onClick={() => close(null)}>Not now</button>
      </div>
    </div>
  </div>
}
