import { useCallback, useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { useSchedule, useStore } from "../data/store"
import type { Node } from "../data/types"
import { fmtShort } from "../lib/dates"
import { Avatar } from "./ui"
import { canLead, isOfficer } from "../data/permissions"
import { planningTarget } from "../reminders/timing"
import { dueOf, isLate } from "../lib/taskDue"
import { ownDue } from "../lib/ownDates"
import { buildReminderFacts, taskDescription } from "../reminders/facts"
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
  const schedule = useSchedule().nodes[node.id], club = dueOf(node, schedule)
  // The owner sees their own task on their own date (My preferences › Schedule); everyone else sees the club's Due.
  const due = ownDue(state, node, club, actorId)
  const event = state.events.find(e => e.id === node.eventId), owner = state.people.find(p => p.id === node.ownerId)
  const authorization: TaskAuthorization | undefined = accessToken ? { kind: "access", token: accessToken } : token ? { kind: "legacy", token } : undefined
  const canEdit = !readOnly && !authorization && actorId === state.viewerId && canLead(state) && state.people.some(p => p.id === actorId && isOfficer(p))
  const facts = buildReminderFacts(state, node.id), links = taskLinks(state, node)
  const planningDays = state.org.settings.planningBufferDays ?? state.org.settings.clubBufferBusinessDays
  const target = club && planningDays && planningDays > 0 && node.status !== "done" ? planningTarget(club, planningDays) : null
  const issues = (schedule?.issues ?? []).filter(i => i.severity !== "info" && i.code !== "start_passed" && i.code !== "club_passed")
  const schoolDeadlineWarnings = issues.filter(i => i.code === "official_missed" || i.code === "official_passed")
  const otherIssues = issues.filter(i => !schoolDeadlineWarnings.includes(i))
  const title = standalone ? <h1 id="single-task-heading" ref={heading} tabIndex={-1}>{node.title}</h1> : <h2 ref={heading} tabIndex={-1}>{node.title}</h2>
  return <section className={`task-detail task-detail-universal${standalone ? " task-detail-standalone" : ""}`} aria-label="Linked task" data-testid="task-detail">
    <header className="td-head">
      {event ? eventLink && <p className="td-event small"><Link to={`/events?event=${encodeURIComponent(event.id)}`}>{node.clubTask ? "Club task · linked to " : "← "}{event.name}</Link></p> : <p className="td-event small">Club task</p>}
      <div className="task-title-row">{title}{canEdit && <button type="button" className="btn small task-edit-trigger" onClick={() => setEditing(true)}><span aria-hidden="true">✎</span> Edit</button>}</div>
      <div className="task-identity">
        <span className={`task-compact-due${isLate(node, due, state.today) ? " late-text" : ""}`} data-testid={standalone ? "single-task-due" : "task-due"}>Due <strong>{due ? fmtShort(due) : "Not set"}</strong>{due && club && due !== club && <span className="small muted" data-testid="task-club-due"> · club date {fmtShort(club)}</span>}</span>
        <span className="who"><Avatar name={owner?.name} size="sm" /><span>{owner?.name ?? "No owner yet"}</span></span>
      </div>
      {target && !standalone && !authorization && <p className="small muted">Planning target {fmtShort(target)}</p>}
      <p className="task-requirement">{facts ? taskDescription(state, node) : node.instructions ?? node.title}</p>
    </header>
    {links.length > 0 && <nav className="task-external-links" aria-label="External task links">{links.map(link => <a key={`${link.label}:${link.url}`} className="btn small" href={link.url} target="_blank" rel="noreferrer">{link.label} <span aria-hidden="true">↗</span></a>)}</nav>}
    <TaskProgress key={`${node.id}:${actorId}:${node.ownerVersion ?? 0}:${accessToken ?? token ?? "viewer"}`} node={node} actorId={actorId} authorization={authorization} initialReply={initialReply} readOnly={readOnly} />
    {/* Cheers (R1, F4): only in the app, as the viewer; not on an emailed task link or a read-only view. */}
    {!standalone && !authorization && !readOnly && actorId === state.viewerId && node.status === "done" && <ThankPrompt nodeId={node.id} />}
    <TaskSubmission key={`${node.id}:${actorId}`} node={node} actorId={actorId} authorization={authorization} readOnly={readOnly} />
    {schoolDeadlineWarnings.map(issue => <p key={issue.code} className="small late-text" role="alert">{issue.text}</p>)}
    {otherIssues.length > 0 && <details className="task-schedule-notes small"><summary>Schedule notes ({otherIssues.length})</summary><ul>{otherIssues.map(issue => <li key={issue.code}>{issue.text}</li>)}</ul></details>}
    {editing && canEdit && <TaskEditPanel node={node} due={due} onClose={closeEditor} />}
  </section>
}
