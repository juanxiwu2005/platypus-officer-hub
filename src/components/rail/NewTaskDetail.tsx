import { useEffect, useRef, useState } from "react"
import { useStore } from "../../data/store"
import { newTaskNotice } from "../../data/board"
import { canLead, createTasks, MAX_NEW_TASK_NOTES } from "../../data/changeReview"
import { can } from "../../data/capabilities"
import { officers } from "../../data/permissions"
import { addDays, fmtShort } from "../../lib/dates"
import { defaultTaskDue } from "../../engine/taskDates"
import { linkableEvents, linkBranch, linkError } from "../../data/clubTasks"
import { useRail } from "./RailContext"
import { TaskDueFields } from "./TaskFields"
import "./newTaskDetail.css"

/** What the Tasks page shows after Add: the notice with Undo, and the email question for a task given to someone else. */
export type NewTaskCreated = (text: string, changeSetId: string, nodeId: string, ownerId: string | null) => void

const ANYONE = "__anyone"

/*
 * "+ New task" in Details (Juanxi, 2026-12-12): the Tasks page form (FB-5, M2b rules) opens on the right, like "+ New event",
 * instead of above the table. A task with an owner is ready at once, and the assigned officer gets a notice.
 * "Anyone" (president or VP) has no owner. The one date is
 * the task's due date, from the rule engine's default (AGENTS.md rule 3); it goes through createTasks. Add and Cancel close
 * Details and give focus back to "+ New task"; the Tasks page shows the notice with Undo. Loaded on demand.
 */
export default function NewTaskDetail({ n, onCreated }: { n: number; onCreated?: NewTaskCreated }) {
  const { state, confirmDispatch } = useStore()
  const rail = useRail()
  const lead = canLead(state)
  // The same right createTasks checks for a linked task (E5): who may edit an event's steps, by default the president or VP.
  const canLink = can(state, "events.editSteps")
  const [title, setTitle] = useState("")
  const [notes, setNotes] = useState("")
  const [assignee, setAssignee] = useState(state.viewerId)
  const [due, setDue] = useState(() => defaultTaskDue(state))
  const [eventId, setEventId] = useState("")
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const name = useRef<HTMLInputElement>(null)
  const others = officers(state).filter(p => p.id !== state.viewerId)
  const events = linkableEvents(state)
  const event = canLink ? events.find(e => e.id === eventId) : undefined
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
        const linkProblem = event ? linkError(state, event.id, due) : null
        if (linkProblem) return setError(linkProblem)
        if (saving) return
        const id = `tasks-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        const action = { type: "createTasks" as const, id, sentence: name, tasks: [{ title: name, notes, ownerId, eventId: null, ...(event ? { link: { eventId: event.id, branchId: branch?.branchId ?? "event-lead", order: branch?.order ?? 0, ...(branch?.teamId ? { teamId: branch.teamId } : {}) } } : {}) }], date: due, buffered: false, source: "Added on the Tasks page" }
        // No success notice, Undo or email question for a task that was not added (E5): check the rule first, then wait for the save
        // (in a shared club, the server's answer).
        const refused = "This task could not be added."
        if (createTasks(state, action) === state) return setError(refused)
        const notice = newTaskNotice(state, ownerId)
        setSaving(true)
        void confirmDispatch(action).then(ok => {
          setSaving(false)
          if (!ok) return setError(refused)
          onCreated?.(notice, id, `${id}:0`, ownerId)
          rail.closeDetail()
        })
      }}>
      <label className="new-task-name">Task name<input id="new-task-name" ref={name} autoFocus value={title} maxLength={100} placeholder="e.g. Order name tags" aria-label="New task name" onChange={e => { setTitle(e.target.value); setError("") }} /></label>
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
      {/* Only who may edit an event's steps puts a task into its flow (Juanxi 2026-11-28; by default the president or VP); others make club tasks. */}
      {canLink && <>
        <label className="new-task-link">Event (optional)<select aria-label="Link to an event" value={eventId} onChange={e => { setEventId(e.target.value); setError("") }}>
          <option value="">None</option>
          {events.map(e => <option key={e.id} value={e.id}>{e.name} · {fmtShort(e.date)}</option>)}
        </select></label>
        {event && <p className="new-task-link-note small muted" data-testid="new-task-link-note">Also added to {owner ? `${owner.name.split(" ")[0]}'s` : "the"} <b>{branch?.title ?? "event"}</b> branch.</p>}
      </>}
      <label>Notes (optional)<textarea value={notes} maxLength={MAX_NEW_TASK_NOTES} rows={3} onChange={e => setNotes(e.target.value)} /></label>
      {error && <p className="small late-text" role="alert">{error}</p>}
      <div className="new-task-buttons">
        <button className="btn btn-primary" type="submit" disabled={saving}>Add</button>
        <button className="btn" type="button" onClick={rail.closeDetail}>Cancel</button>
      </div>
    </form>
  </section>
}
