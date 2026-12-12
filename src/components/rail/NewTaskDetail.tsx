import { useEffect, useRef, useState } from "react"
import { useStore } from "../../data/store"
import { newTaskNotice } from "../../data/board"
import { canLead } from "../../data/changeReview"
import { officers } from "../../data/permissions"
import { addDays, fmtShort } from "../../lib/dates"
import { defaultTaskDue } from "../../engine/taskDates"
import { linkableEvents, linkBranch, linkError } from "../../data/clubTasks"
import { useRail } from "./RailContext"
import { TaskDueFields } from "./TaskFields"
import { TASK_NOTES_MAX } from "../../taskDetails/taskNote"
import "./newTaskDetail.css"

/** What the Tasks page shows after Add: the notice with Undo, and the email question for a task given to someone else. */
export type NewTaskCreated = (text: string, changeSetId: string, nodeId: string, ownerId: string | null) => void

const ANYONE = "__anyone"

/*
 * "+ New task" in Details (Juanxi, 2026-12-12): the Tasks page form (FB-5, M2b rules) opens on the right, like "+ New event",
 * instead of above the table. Task name, optional Notes, Assign to, Due. For yourself it is To do at once; for someone else it waits in
 * Not claimed until they press "I've got it", and they get a notice; "Anyone" (president or VP) has no owner. The one date is
 * the task's due date, from the rule engine's default (AGENTS.md rule 3); it goes through createTasks. Add and Cancel close
 * Details and give focus back to "+ New task"; the Tasks page shows the notice with Undo. Loaded on demand.
 */
export default function NewTaskDetail({ n, onCreated }: { n: number; onCreated?: NewTaskCreated }) {
  const { state, dispatch } = useStore()
  const rail = useRail()
  const lead = canLead(state)
  const [title, setTitle] = useState("")
  const [notes, setNotes] = useState("")
  const [assignee, setAssignee] = useState(state.viewerId)
  const [due, setDue] = useState(() => defaultTaskDue(state))
  const [eventId, setEventId] = useState("")
  const [error, setError] = useState("")
  const name = useRef<HTMLInputElement>(null)
  const others = officers(state).filter(p => p.id !== state.viewerId)
  const events = linkableEvents(state)
  const event = events.find(e => e.id === eventId)
  const ownerId = assignee === ANYONE ? null : assignee
  const branch = event ? linkBranch(state, event, ownerId) : null
  const owner = state.people.find(p => p.id === ownerId)
  // Each press of "+ New task" puts focus on the name, also when the form is already open.
  useEffect(() => { name.current?.focus() }, [n])
  return <section className="new-task-detail" data-testid="new-task-detail" aria-labelledby="new-task-title">
    <h2 id="new-task-title" className="new-task-title">New task</h2>
    <form id="new-task-form" className="new-task-form" data-testid="new-task-form" autoComplete="off" aria-labelledby="new-task-title"
      onKeyDown={e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); rail.closeDetail() } }}
      onSubmit={e => {
        e.preventDefault()
        const name = title.trim()
        if (!name) return setError("Give the task a name.")
        if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due < state.today) return setError("Pick a due date from today on.")
        const linkProblem = eventId ? linkError(state, eventId, due) : null
        if (linkProblem) return setError(linkProblem)
        const id = `tasks-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        dispatch({ type: "createTasks", id, sentence: name, tasks: [{ title: name, ownerId, eventId: null, ...(notes.trim() ? { instructions: notes.trim() } : {}), ...(event ? { link: { eventId: event.id, branchId: branch?.branchId ?? "event-lead", order: branch?.order ?? 0, ...(branch?.teamId ? { teamId: branch.teamId } : {}) } } : {}) }], date: due, buffered: false, source: "Added on the Tasks page" })
        onCreated?.(newTaskNotice(state, ownerId), id, `${id}:0`, ownerId)
        rail.closeDetail()
      }}>
      <label className="new-task-name">Task name<input id="new-task-name" ref={name} autoFocus value={title} maxLength={100} placeholder="e.g. Order name tags" aria-label="New task name" onChange={e => { setTitle(e.target.value); setError("") }} /></label>
      {/* Notes (Juanxi, 2026-12-12): optional; Task Details shows them under the title and Edit can change them. */}
      <label className="new-task-notes">Notes<textarea id="new-task-notes" aria-label="Notes" rows={3} maxLength={TASK_NOTES_MAX} value={notes} placeholder="Optional: anything the owner should know" onChange={e => setNotes(e.target.value)} /></label>
      <label>Assign to<select aria-label="Assign to" value={assignee} onChange={e => setAssignee(e.target.value)}>
        <option value={state.viewerId}>Me</option>
        {others.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        {lead && <option value={ANYONE}>Anyone (open)</option>}
      </select></label>
      <div className="new-task-due">
        <TaskDueFields due={due} onDue={d => { setDue(d); setError("") }} />
        {/* Quick dates (Juanxi, 2026-11-28): today plus 3, 5 or 7 calendar days. */}
        <div className="new-task-quick ctl-row ctl-sm" role="group" aria-label="Quick due dates">{[3, 5, 7].map(days => {
          const date = addDays(state.today, days)
          return <button key={days} type="button" className="btn" aria-pressed={due === date} disabled={!!event && date >= event.date} onClick={() => { setDue(date); setError("") }}>In {days} days</button>
        })}</div>
      </div>
      {/* Only the president or VP may put a task into an event's flow (Juanxi 2026-11-28); other officers make club tasks. */}
      {lead && <>
        <label className="new-task-link">Event (optional)<select aria-label="Link to an event" value={eventId} onChange={e => { setEventId(e.target.value); setError("") }}>
          <option value="">None</option>
          {events.map(e => <option key={e.id} value={e.id}>{e.name} · {fmtShort(e.date)}</option>)}
        </select></label>
        {event && <p className="new-task-link-note small muted" data-testid="new-task-link-note">Also added to {owner ? `${owner.name.split(" ")[0]}'s` : "the"} <b>{branch?.title ?? "event"}</b> branch.</p>}
      </>}
      {error && <p className="small late-text" role="alert">{error}</p>}
      <div className="new-task-buttons">
        <button className="btn btn-primary" type="submit">Add</button>
        <button className="btn" type="button" onClick={rail.closeDetail}>Cancel</button>
      </div>
    </form>
  </section>
}
