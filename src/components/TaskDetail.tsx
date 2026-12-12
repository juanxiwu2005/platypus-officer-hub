import { useCallback, useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { useSchedule, useStore } from "../data/store"
import type { Node } from "../data/types"
import { fmtShort } from "../lib/dates"
import { Avatar } from "./ui"
import { canLead, isOfficer } from "../data/permissions"
import { can } from "../data/capabilities"
import { teamLeadOf } from "../data/teamLeads"
import { dueOf, isLate } from "../lib/taskDue"
import { buildReminderFacts, taskDescription } from "../reminders/facts"
import { isReminderRuntime } from "../reminders/runtime"
import { taskLinks } from "../taskDetails/links"
import { TaskSubmission } from "../taskDetails/TaskSubmission"
import { TaskProgress } from "../taskDetails/TaskProgress"
import { TaskEditPanel } from "../taskDetails/TaskEditPanel"
import type { TaskAuthorization } from "../taskDetails/contracts"
import { ThankPrompt } from "./cheers/ThankPrompt"
import "../taskDetails/detail.css"

/** One task surface for every real node and email entry; templates never render this component. */
export function TaskDetail({ node, actorId, token, accessToken, standalone = false, initialReply, readOnly = false, eventLink = true }: { node: Node; actorId: string; token?: string; accessToken?: string; standalone?: boolean; initialReply?: string | null; readOnly?: boolean; /** False where the panel already has its own way back to the event (Plan task panel). */ eventLink?: boolean }) {
  const { state } = useStore()
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [node.id])
  const [editing, setEditing] = useState(false)
  const closeEditor = useCallback(() => setEditing(false), [])
  const schedule = useSchedule().nodes[node.id], due = dueOf(node, schedule)
  const event = state.events.find(e => e.id === node.eventId), owner = state.people.find(p => p.id === node.ownerId)
  const authorization: TaskAuthorization | undefined = accessToken ? { kind: "access", token: accessToken } : token ? { kind: "legacy", token } : undefined
  const canManage = !readOnly && !authorization && actorId === state.viewerId && state.people.some(p => p.id === actorId && isOfficer(p))
  const editDefinition = canManage && canLead(state)
  const canEdit = editDefinition || (canManage && node.status !== "done" && teamLeadOf(state, node) === actorId)
  const facts = buildReminderFacts(state, node.id), links = taskLinks(state, node)
  const isClubTask = !node.eventId || node.clubTask
  const description = isClubTask && node.instructions !== undefined ? node.instructions.trim()
    : isClubTask && node.why === "Supports our club's plan." ? "" : facts ? taskDescription(state, node) : node.instructions ?? node.title
  const runtime = isReminderRuntime(state.reminderRuntime) ? state.reminderRuntime : null
  const reminderHistory = (runtime?.deliveries ?? []).filter(delivery => delivery.nodeId === node.id && delivery.outcome === "accepted").reverse()
  const issues = (schedule?.issues ?? []).filter(i => i.severity !== "info" && i.code !== "start_passed" && i.code !== "club_passed")
  const schoolDeadlineWarnings = issues.filter(i => i.code === "official_missed" || i.code === "official_passed")
  const otherIssues = issues.filter(i => !schoolDeadlineWarnings.includes(i))
  const title = standalone ? <h1 id="single-task-heading" ref={heading} tabIndex={-1}>{node.title}</h1> : <h2 ref={heading} tabIndex={-1}>{node.title}</h2>
  return <section className={`task-detail task-detail-universal${standalone ? " task-detail-standalone" : ""}`} aria-label="Linked task" data-testid="task-detail">
    <header className="td-head">
      {event ? eventLink && <p className="td-event small"><Link to={`/events?event=${encodeURIComponent(event.id)}`}>{node.clubTask ? "Club task · linked to " : "← "}{event.name}</Link></p> : <p className="td-event small">Club task</p>}
      <div className="task-title-row">{title}{canEdit && <button type="button" className="btn small task-edit-trigger" onClick={() => setEditing(true)}><span aria-hidden="true">✎</span> Edit</button>}</div>
      <div className="task-identity">
        <span className={`task-compact-due${isLate(node, due, state.today) ? " late-text" : ""}`} data-testid={standalone ? "single-task-due" : "task-due"}>Due <strong>{due ? fmtShort(due) : "Not set"}</strong></span>
        <span className="who"><Avatar name={owner?.name} size="sm" /><span>{owner?.name ?? "No owner yet"}</span></span>
      </div>
      {description && <p className="task-requirement">{description}</p>}
    </header>
    {links.length > 0 && <nav className="task-external-links" aria-label="External task links">{links.map(link => <a key={`${link.label}:${link.url}`} className="btn small" href={link.url} target="_blank" rel="noreferrer">{link.label} <span aria-hidden="true">↗</span></a>)}</nav>}
    <TaskProgress key={`${node.id}:${actorId}:${node.ownerVersion ?? 0}:${accessToken ?? token ?? "viewer"}`} node={node} actorId={actorId} authorization={authorization} initialReply={initialReply} readOnly={readOnly} />
    {/* Cheers (R1, F4): only in the app, as the viewer; not on an emailed task link or a read-only view. */}
    {!standalone && !authorization && !readOnly && actorId === state.viewerId && node.status === "done" && <ThankPrompt nodeId={node.id} />}
    {!standalone && !authorization && !readOnly && (node.ownerId === actorId || can(state, "reminders.edit") || reminderHistory.length > 0) && <details className="task-schedule-notes small">
      <summary>Reminder history{reminderHistory.length ? ` (${reminderHistory.length})` : ""}</summary>
      {reminderHistory.length ? <ul>{reminderHistory.map(delivery => <li key={delivery.id}>Email sent <time dateTime={delivery.sentOn}>{fmtShort(delivery.sentOn)}</time></li>)}</ul> : <p>No reminder emails sent yet.</p>}
    </details>}
    <TaskSubmission key={`${node.id}:${actorId}`} node={node} actorId={actorId} authorization={authorization} readOnly={readOnly} />
    {schoolDeadlineWarnings.map(issue => <p key={issue.code} className="small late-text" role="alert">{issue.text}</p>)}
    {otherIssues.length > 0 && <details className="task-schedule-notes small"><summary>Schedule notes ({otherIssues.length})</summary><ul>{otherIssues.map(issue => <li key={issue.code}>{issue.text}</li>)}</ul></details>}
    {editing && canEdit && <TaskEditPanel key={node.id} node={node} due={due} ownerOnly={!editDefinition} onClose={closeEditor} />}
  </section>
}
