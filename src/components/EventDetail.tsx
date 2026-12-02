import { useEffect, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { useStore } from "../data/store"
import { canChangeEvent, canLead, eventBlocked } from "../data/changeReview"
import { eventKind, eventTaskCount, type EventKind } from "../data/eventLifecycle"
import { EVENT_CHECKLIST } from "../data/eventChecklist"
import { useRail } from "./rail/RailContext"
import { fmtLong } from "../lib/dates"
import { Empty } from "./ui"

/*
 * An event's Details (Events design A v2, Juanxi 2026-12-02). The facts are plain text, so a number cannot be changed by a
 * stray tap; Edit (bottom left) turns them into fields with Save and Discard changes. Name, date and people follow who may
 * change events; Details stay open to every officer. Food and the checklists are shown but not edited here, because
 * changing them would change which steps the event needs. Cancel event asks whether to only cancel it or delete it; a held
 * or cancelled event can be archived (hidden from the list, every record kept).
 */

const FOOD: Record<string, string> = { none: "No food", dining: "Sun Devil Dining", offsite: "Outside caterer", onsite: "Food made on site", tbd: "Yes, how to be decided" }
const TAG: Record<EventKind, string | null> = { upcoming: null, held: "Held", cancelled: "Cancelled", archived: "Archived" }
type Confirm = null | "cancel" | "delete"

export function EventDetail({ eventId, created }: { eventId: string; created?: string }) {
  const { state, dispatch } = useStore()
  const rail = useRail()
  const navigate = useNavigate()
  const location = useLocation()
  const event = state.events.find(item => item.id === eventId)
  const [editing, setEditing] = useState(false)
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [copied, setCopied] = useState(false)
  const [draft, setDraft] = useState({ name: "", date: "", headcount: 0, details: "" })
  const [error, setError] = useState("")
  useEffect(() => { setCopied(false) }, [event?.details])
  if (!event) return <Empty>This event no longer exists.</Empty>
  const kind = eventKind(state, event)
  const mayChange = canChangeEvent(state)
  const blocked = eventBlocked(state, "change")
  const officer = !blocked?.startsWith("Only current officers")
  const tasks = eventTaskCount(state, event.id)
  const has = EVENT_CHECKLIST.filter(item => item.key === "speaker" ? event.speaker || event.checks?.speaker : event.checks?.[item.key] === true && item.key !== "food").map(item => item.label)

  const startEdit = () => { setDraft({ name: event.name, date: event.date, headcount: event.headcount, details: event.details ?? "" }); setError(""); setConfirm(null); setEditing(true) }
  const save = () => {
    const name = draft.name.trim()
    if (mayChange && !name) return setError("Give the event a name.")
    if (mayChange && !/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) return setError("Pick a date.")
    if (mayChange && (!Number.isInteger(draft.headcount) || draft.headcount < 1 || draft.headcount > 5000)) return setError("People must be a whole number from 1 to 5000.")
    const patch: { name?: string; date?: string; headcount?: number; details?: string } = {}
    if (mayChange && name !== event.name) patch.name = name
    if (mayChange && draft.date !== event.date) patch.date = draft.date
    if (mayChange && draft.headcount !== event.headcount) patch.headcount = draft.headcount
    if (draft.details.trim() !== (event.details ?? "")) patch.details = draft.details.trim()
    if (Object.keys(patch).length) dispatch({ type: "updateEvent", id: event.id, patch })
    setEditing(false)
  }
  const remove = () => {
    dispatch({ type: "deleteEvent", id: event.id })
    rail.closeDetail()
    navigate("/events")
  }
  // Moved here from the task details (FB-4): the text belongs to the event, and forms for any of its steps reuse it.
  const copy = async () => { try { await navigator.clipboard.writeText(event.details ?? ""); setCopied(true) } catch { setCopied(false) } }

  // Right after Create event: what was made, with Undo for its creator or a lead (as in the chat's confirmation).
  const change = created ? state.changeSets.find(c => c.id === created) : undefined
  const mayUndo = !!change && !change.undone && (change.by === state.viewerId || canLead(state))
  const undo = () => {
    if (!change) return
    dispatch({ type: "undoCreatedEvent", id: change.id })
    rail.closeDetail()
    if (location.pathname === "/events") navigate("/events")
  }

  return <section className="event-detail" aria-label="Event details" data-testid="event-detail" data-kind={kind}>
    {change && !change.undone && <div className="mini-card created-card" role="status" data-testid="event-created">
      <b>{event.name} created</b>
      <span className="small muted">{tasks} {tasks === 1 ? "step" : "steps"} for {fmtLong(event.date)}.</span>
      {mayUndo && <div className="action-row"><button type="button" className="btn btn-quiet small" data-testid="undo-event" onClick={undo}>Undo</button></div>}
    </div>}
    <header className="event-detail-head">
      <h2>{event.name}</h2>
      {TAG[kind] && <span className={`event-tag event-tag-${kind}`} data-testid="event-kind">{TAG[kind]}</span>}
    </header>
    {kind === "cancelled" && <p className="small muted" data-testid="event-cancelled-note">Cancelled on {fmtLong(event.cancelledOn!)}. Its open tasks are off every list and no reminders go out.</p>}
    {kind === "archived" && <p className="small muted" data-testid="event-archived-note">Archived: hidden from the event list. Every record is kept.</p>}

    {!editing ? <>
      <dl className="event-facts" data-testid="event-facts">
        <div><dt>Date</dt><dd><time dateTime={event.date}>{fmtLong(event.date)}</time></dd></div>
        <div><dt>People</dt><dd>About {event.headcount}</dd></div>
        <div><dt>Food</dt><dd>{FOOD[event.food]}</dd></div>
        <div><dt>This event has</dt><dd>{has.length ? has.join(", ") : "None of the checklist items"}</dd></div>
        <div className="event-facts-wide"><dt>Event Details</dt><dd className="event-details-text" data-testid="event-details-text">{event.details?.trim() || <span className="muted">No details yet. Press Edit to add them.</span>}</dd></div>
      </dl>
      <div className="event-copy"><button type="button" className="btn small" disabled={!event.details?.trim()} onClick={copy}>{copied ? "Event details copied" : "Copy details"}</button></div>
    </> : <form className="event-edit" data-testid="event-edit-form" onSubmit={e => { e.preventDefault(); save() }}>
      <label className="field"><span>Event name</span><input data-testid="event-edit-name" value={draft.name} maxLength={80} disabled={!mayChange} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))} /></label>
      <div className="form-2">
        <label className="field"><span>Date</span><input type="date" data-testid="event-edit-date" value={draft.date} disabled={!mayChange} onChange={e => setDraft(d => ({ ...d, date: e.target.value }))} /></label>
        <label className="field"><span>People</span><input type="number" data-testid="event-edit-people" min={1} max={5000} value={draft.headcount} disabled={!mayChange} onChange={e => setDraft(d => ({ ...d, headcount: Number(e.target.value) }))} /></label>
      </div>
      {!mayChange && blocked && <p className="small muted">{blocked} You can still edit Event Details.</p>}
      <label className="field"><span>Event Details</span><textarea data-testid="event-edit-details" rows={10} maxLength={5000} value={draft.details} placeholder="Describe the event, agenda, audience, venue needs, partners, supplies, accessibility needs, and anything a form or assistant should know." onChange={e => setDraft(d => ({ ...d, details: e.target.value }))} /></label>
      <p className="small muted">Food and checklists decide which steps the event needs, so they stay as planned.</p>
      {error && <p className="small late-text" role="alert">{error}</p>}
      <div className="action-row"><button type="submit" className="btn btn-primary" data-testid="event-save">Save</button><button type="button" className="btn" data-testid="event-discard" onClick={() => { setEditing(false); setError("") }}>Discard changes</button></div>
    </form>}

    {confirm === "cancel" && <div className="event-confirm" role="group" aria-label={`Cancel ${event.name}?`} data-testid="event-cancel-confirm">
      <b>Cancel {event.name}?</b>
      <button type="button" className="event-choice" data-testid="event-cancel-only" onClick={() => { dispatch({ type: "cancelEvent", id: event.id }); setConfirm(null) }}>
        <b>Cancel event</b><span className="small muted">It stays in the list, marked Cancelled. Reminders stop. You can restore it.</span>
      </button>
      <button type="button" className="event-choice event-choice-danger" data-testid="event-cancel-delete" onClick={remove}>
        <b>Delete</b><span className="small muted">Removes the event with its {tasks} {tasks === 1 ? "task" : "tasks"} and records. You can undo right after.</span>
      </button>
      <button type="button" className="btn btn-quiet small" onClick={() => setConfirm(null)}>Go back</button>
    </div>}
    {confirm === "delete" && <div className="event-confirm" role="group" aria-label={`Delete ${event.name}?`} data-testid="event-delete-confirm">
      <b>Delete {event.name}?</b>
      <span className="small muted">Removes the event with its {tasks} {tasks === 1 ? "task" : "tasks"} and records. You can undo right after.</span>
      <div className="action-row"><button type="button" className="btn btn-danger" data-testid="event-delete-yes" onClick={remove}>Delete</button><button type="button" className="btn" onClick={() => setConfirm(null)}>Go back</button></div>
    </div>}

    {!editing && !confirm && <footer className="event-detail-foot" data-testid="event-detail-foot">
      {officer && (kind === "upcoming" || kind === "held") && <button type="button" className="btn" data-testid="event-edit" onClick={startEdit}>Edit</button>}
      <span className="spacer" />
      {mayChange && kind === "upcoming" && <button type="button" className="btn" data-testid="event-cancel" onClick={() => setConfirm("cancel")}>Cancel event</button>}
      {mayChange && kind === "cancelled" && <button type="button" className="btn" data-testid="event-restore" onClick={() => dispatch({ type: "restoreEvent", id: event.id })}>Restore</button>}
      {mayChange && (kind === "held" || kind === "cancelled") && <button type="button" className="btn" data-testid="event-archive" onClick={() => dispatch({ type: "archiveEvent", id: event.id })}>Archive</button>}
      {mayChange && kind === "archived" && <button type="button" className="btn" data-testid="event-unarchive" onClick={() => dispatch({ type: "unarchiveEvent", id: event.id })}>Unarchive</button>}
      {mayChange && (kind === "cancelled" || kind === "archived") && <button type="button" className="btn btn-quiet late-text" data-testid="event-delete" onClick={() => setConfirm("delete")}>Delete</button>}
    </footer>}
  </section>
}
