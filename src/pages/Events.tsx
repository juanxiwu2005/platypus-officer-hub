import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react"
import { Link, useSearchParams } from "react-router-dom"
import { useStore, useSchedule } from "../data/store"
import { PageHead } from "../components/Page"
import { Bts, BtsRow } from "../components/Bts"
import { MetroChart } from "../components/flow/MetroChart"
import { flowChartKind } from "../components/flow/milestoneExecution"
// The Settings workflow editor, for a saved-template run; loaded only when its Edit flow opens (entry bundle budget).
const RunFlowEditor = lazy(() => import("../components/flow/RunFlowEditor").then(module => ({ default: module.RunFlowEditor })))
import { useRail } from "../components/rail/RailContext"
import { EventMenu, type EventMenuAt } from "../components/EventMenu"
import { forecastFor } from "../engine/forecast"
import { daysBetween, fmtLong } from "../lib/dates"
import { Empty, Info } from "../components/ui"
import { eventBlocked } from "../data/changeReview"
import { can } from "../data/capabilities"
import { eventKind, type EventKind } from "../data/eventLifecycle"
import type { DemoState, Event } from "../data/types"
import { SEVERITY_TONE } from "./helpers"
import { EventBudget } from "../components/EventBudget"
import { budgetLinesFor, budgetTotal } from "../engine/eventBudget"
import { NextUp } from "../components/NextUp"
import { isAtRisk } from "../lib/nextUp"

import { resolvePlanEntry } from "../reminders/planEntry"
import { useTaskAccess } from "../reminders/useTaskAccess"
import { recentPlanEvent, rememberPlanEvent } from "../reminders/planEventPreference"

// The List view was removed in S3 (Juanxi 2026-11-23): Flow is the one way to see the steps; Budget stays.
type View = "flow" | "budget"
const FOOD = { none: "No food", dining: "Sun Devil Dining", offsite: "Outside caterer", onsite: "Food made on site", tbd: "Food (how to be decided)" }
const FUNDING = { usg: "USG funding", college: "College funding", dues: "Dues", sponsor: "Sponsor", none: "No funding" }

export default function Events() {
  const { state } = useStore()
  const sched = useSchedule()
  const rail = useRail()
  const [urlParams, setParams] = useSearchParams()
  // A step selected here and then deleted (flow edit, Undo, Reset demo) is not a bad task link: drop its stale node choice.
  // Links that were never shown on this page, or that carry an access grant or return task, are still checked strictly.
  const shownNode = useRef<string | null>(null)
  const staleNode = urlParams.get("node")
  const vanished = !!staleNode && staleNode === shownNode.current && !urlParams.has("access") && !urlParams.has("from") && !state.nodes.some(n => n.id === staleNode)
  const params = useMemo(() => { if (!vanished) return urlParams; const next = new URLSearchParams(urlParams); next.delete("node"); return next }, [urlParams, vanished])
  useEffect(() => { if (vanished) setParams(params, { replace: true }) }, [vanished])
  const access = useTaskAccess(params.get("access") ?? "")
  const entry = resolvePlanEntry(state, params, access.grant, access.checking, "events", recentPlanEvent(state))
  useEffect(() => { if (entry.node && !entry.error) shownNode.current = entry.node.id }, [entry.node?.id, entry.error])
  const appliedSelection = useRef<string | null>(null)
  const chart = useRef<HTMLDivElement>(null)
  const [savedView, setViewState] = useState<View>("flow")
  const [editingFlow, setEditingFlow] = useState(false)
  const lead = can(state, "events.editSteps")
  const requestedView = params.get("view")
  const view: View = requestedView === "flow" || requestedView === "budget" ? requestedView : params.has("node") ? "flow" : savedView
  const forecast = forecastFor(state)
  // An archived event opens only when chosen; otherwise the first event still in the list.
  const ev = entry.linked ? entry.event : state.events.find(e => e.id === params.get("event")) ?? state.events.find(e => !e.archived) ?? state.events[0]
  // Editing belongs to one event: choosing another event closes it.
  useEffect(() => { setEditingFlow(false) }, [ev?.id])
  useEffect(() => {
    const detail = rail.detail
    if ((detail?.kind === "budgetLine" || detail?.kind === "funding") && (view !== "budget" || detail.eventId !== ev?.id)) rail.closeDetail()
  }, [rail.detail, rail.closeDetail, view, ev?.id])
  const eventsByDate = useMemo(() => [...state.events].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name)), [state.events])
  const listed = useMemo(() => eventsByDate.filter(e => !e.archived), [eventsByDate])
  const archived = useMemo(() => eventsByDate.filter(e => e.archived), [eventsByDate])
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [menu, setMenu] = useState<EventMenuAt | null>(null)
  const menuFrom = useRef<HTMLElement | null>(null)
  const selected = entry.linked && !entry.error && !entry.checking ? entry.node?.id ?? null : rail.detail?.kind === "node" || rail.detail?.kind === "task" ? rail.detail.id : null
  const selectionKey = JSON.stringify([params.get("event"), params.get("node"), params.get("access"), params.get("from")])
  useEffect(() => {
    if (entry.linked && entry.event && !entry.checking && !entry.error && !params.has("event")) {
      const next = new URLSearchParams(params); next.set("event", entry.event.id)
      setParams(next, { replace: true })
    }
  }, [selectionKey, entry.event?.id, entry.checking, entry.error])
  useEffect(() => {
    if (entry.checking || entry.error) {
      appliedSelection.current = null
      if (rail.detail?.kind === "task" || rail.detail?.kind === "node") rail.closeDetail()
    } else if (entry.linked && entry.node) {
      if (appliedSelection.current === selectionKey) return
      appliedSelection.current = selectionKey
      rail.show({ kind: "task", id: entry.node.id })
    } else if (appliedSelection.current !== null) {
      appliedSelection.current = null
      if (rail.detail?.kind === "task") rail.closeDetail()
    }
  }, [selectionKey, entry.checking, entry.error, state.demoLinkKey])
  useEffect(() => {
    if (view !== "flow" || !selected || entry.error || entry.checking) return
    const center = () => {
      const scroller = chart.current?.querySelector<HTMLElement>(".metro")
      const dot = chart.current?.querySelector<HTMLElement>(".is-selected .m-dot")
      if (!scroller || !dot) return
      const frame = scroller.getBoundingClientRect(), point = dot.getBoundingClientRect()
      scroller.scrollBy?.({ left: point.left + point.width / 2 - frame.left - frame.width / 2, behavior: "instant" })
    }
    let second = 0
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(center) })
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(center) : null
    if (chart.current) observer?.observe(chart.current)
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); observer?.disconnect() }
  }, [selected, view, ev?.id, entry.error, entry.checking, rail.open])
  const openNode = (id: string) => {
    const next = new URLSearchParams(params)
    next.set("event", ev!.id); next.set("node", id)
    if (entry.origin) next.set("from", entry.origin.id)
    setParams(next)
    // Clicking the current node should also reopen a deliberately hidden panel.
    if (id === entry.node?.id) rail.show({ kind: "task", id })
  }
  const chooseEvent = (eventId: string) => {
    rememberPlanEvent(state, eventId)
    if (params.has("access") && entry.origin && !entry.origin.eventId) {
      const next = new URLSearchParams(params)
      next.set("event", eventId); next.set("node", entry.origin.id); next.set("from", entry.origin.id)
      setParams(next)
      return
    }
    const next = new URLSearchParams(params)
    for (const key of ["node", "access", "from"]) next.delete(key)
    next.set("event", eventId)
    setParams(next)
  }
  // Double click on an event: switch to it and open its Details (round 2, Juanxi 2026-12-02).
  const openDetails = (eventId: string) => { chooseEvent(eventId); rail.show({ kind: "event", eventId }) }
  // Right click, or the keyboard's menu key, opens the event menu at the pointer (or under the event's button).
  const openMenu = (eventId: string, x: number, y: number, from: HTMLElement) => { menuFrom.current = from; setMenu({ eventId, x, y }) }
  const setView = (v: View) => {
    setViewState(v)
    const next = new URLSearchParams(params)
    next.set("view", v)
    setParams(next, { replace: true })
  }
  useEffect(() => { if (ev && !entry.checking && !entry.error) rememberPlanEvent(state, ev.id) }, [ev?.id, state.demoLinkKey, entry.checking, entry.error])
  const nodes = useMemo(() => state.nodes.filter(n => n.eventId === ev?.id), [state.nodes, ev?.id])
  useEffect(() => { if (!entry.linked && ev && params.get("event") && !state.events.some(e => e.id === params.get("event"))) setParams({}, { replace: true }) }, [ev?.id])
  if (entry.checking) return <p role="status">Opening task…</p>
  if (entry.error) return <section className="card"><h1>Check your task link</h1><p role="alert">{entry.error}</p><Link to="/events">Open Plan</Link></section>
  if (!ev) return <><PageHead path="/events" /><DeletedBar /><div className="new-event-empty"><Empty>No events yet.</Empty><NewEvent testId="new-event-empty" /></div></>

  const evIssues = sched.events[ev.id]?.issues ?? []
  const done = nodes.filter(n => n.status === "done").length
  const red = nodes.filter(n => isAtRisk(state, sched, forecast, n)).length
  // A saved-template run is drawn from its own copy of the template graph; its Edit flow opens the Settings editor on that copy.
  const templateGraph = flowChartKind(ev, nodes) === "template-graph"

  // The page head sits above the event list, as Settings' head sits above its sections, so the title and the Events | Tasks
  // switch are in the same place on Events and on Tasks (DESIGN_TOKENS §15).
  return (<>
    <PageHead path="/events" actions={state.events.length > 1 ? (
      <label className="event-picker">
        <span className="sr-only">Choose an event</span>
        <select aria-label="Choose an event" value={ev.id} onChange={e => chooseEvent(e.target.value)}>
          {listed.map(e => <option key={e.id} value={e.id}>{pickerName(state, e)}</option>)}
          {archived.length > 0 && <optgroup label="Archived">{archived.map(e => <option key={e.id} value={e.id}>{e.name}</option>)}</optgroup>}
        </select>
      </label>
    ) : undefined} />
    <div className="events-layout">
      {/* The event list with "+ New event" at its bottom and archived events folded away (Events design A v2, 2026-12-02). */}
      <div className="event-side">
        {listed.length > 0 && <nav className="event-nav" aria-label="Events">
          {listed.map(e => <EventNavItem key={e.id} event={e} kind={eventKind(state, e)} current={e.id === ev.id} onChoose={chooseEvent} onOpen={openDetails} onMenu={openMenu} />)}
        </nav>}
        <NewEvent />
        {archived.length > 0 && <div className="event-archived" data-testid="event-archived">
          <button type="button" className="event-archived-toggle" aria-expanded={archivedOpen} onClick={() => setArchivedOpen(o => !o)} data-testid="event-archived-toggle">Archived ({archived.length})</button>
          {archivedOpen && <nav className="event-nav event-nav-archived" aria-label="Archived events">
            {archived.map(e => <EventNavItem key={e.id} event={e} kind="archived" current={e.id === ev.id} onChoose={chooseEvent} onOpen={openDetails} onMenu={openMenu} />)}
          </nav>}
        </div>}
        {menu && <EventMenu at={menu} onChoose={chooseEvent} onClose={refocus => { setMenu(null); if (refocus) menuFrom.current?.focus() }} />}
      </div>
      <div className="events-content">
      <DeletedBar />

      <section className="card event-head" aria-labelledby="ev-title">
        <div className="event-head-row">
          <h2 id="ev-title">{ev.name}</h2>
          {TAG[eventKind(state, ev)] && <span className={`event-tag event-tag-${eventKind(state, ev)}`} data-testid="event-head-kind">{TAG[eventKind(state, ev)]}</span>}
          <Info>{[ev.venue === "campus" ? "On campus" : "Off campus", FOOD[ev.food], FUNDING[ev.funding], ev.speaker ? "Guest speaker" : null, `About ${ev.headcount} people`].filter(Boolean).join(" · ")}.{ev.details ? ` ${ev.details}` : ""}</Info>
          <button type="button" className="btn btn-quiet small" onClick={() => rail.show({ kind: "event", eventId: ev.id })} data-testid="event-details-open">Details</button>
          {/* Plain text, so a stray tap cannot move the event (Juanxi 2026-12-02); the date is changed with Edit in Details. */}
          <time dateTime={ev.date} data-testid="event-date-text">{fmtLong(ev.date)}</time>
          <span className="spacer" />
          <div className="stat-row">
            <div data-testid="event-stat-people"><b className="num">{ev.headcount}</b><span>{ev.headcount === 1 ? "person" : "people"}</span></div>
            <div><b className="num">${budgetTotal(budgetLinesFor(state, ev)).toLocaleString()}</b><span>requested</span></div>
            <div><b className="num">{daysBetween(state.today, ev.date)}</b><span>days left</span></div>
            <div><b className="num">{done}/{nodes.length}</b><span>done</span></div>
            <div className={red ? "late-text" : ""}><b className="num">{red}</b><span>at risk</span></div>
          </div>
        </div>
        {eventKind(state, ev) === "cancelled" && <p className="small muted" data-testid="event-cancelled-banner">Cancelled on {fmtLong(ev.cancelledOn!)}. Its open tasks are off every list and no reminders go out. Restore, Archive or Delete it in Details.</p>}
        {ev.archived && <p className="small muted" data-testid="event-archived-banner">Archived: hidden from the event list, every record kept. Unarchive it in Details.</p>}
        {evIssues.length > 0 && <ul className="issues" data-testid="event-issues">{evIssues.map(i => <li key={i.code} className={`issue ${SEVERITY_TONE[i.severity]}`}>{i.text}</li>)}</ul>}
        <BtsRow>
          <Bts label="Data">The event date is the one date a person sets. Every step date below is computed from it.</Bts>
          <Bts label="Rule engine">Due dates and start days come from the workflow and the event date. School rules still apply.</Bts>
          <Bts label="Computed">Days left = event date minus today (calendar days). At risk = unfinished steps with a schedule error, a red forecast, Stuck status, or a passed club deadline.</Bts>
        </BtsRow>
      </section>

      <div className="toolbar">
        <div className="seg" role="group" aria-label="View">
          <button type="button" aria-pressed={view === "flow"} onClick={() => setView("flow")} data-testid="view-flow">Flow</button>
          <button type="button" aria-pressed={view === "budget"} onClick={() => setView("budget")} data-testid="view-budget">Budget</button>
        </div>
        {lead && view === "flow" && <button type="button" className="btn small" aria-pressed={editingFlow} onClick={() => setEditingFlow(editing => !editing)} data-testid="flow-edit-toggle">{editingFlow ? "Done editing" : "Edit flow"}</button>}
      </div>

      {view === "flow" && <BtsRow><Bts label="Computed">{templateGraph ? "Branches and the main line come from this event's copy of its workflow template; Edit flow changes this event only. Dates come from the rule engine." : "Each dot's place comes from its dates. Colour: done when finished; at risk with a schedule error, a red forecast, Stuck status or a passed club deadline; started or due when work began or its start day has come; otherwise not started."}</Bts><Bts label="Forecast">{Math.round((forecast.events[ev.id]?.probability ?? 0) * 100)}% of {forecast.events[ev.id]?.runs.toLocaleString()} simulated runs finish this event on time.</Bts></BtsRow>}
      {view === "flow" && templateGraph && editingFlow && <Suspense fallback={<p className="small muted" role="status">Loading editor…</p>}><RunFlowEditor key={ev.id} eventId={ev.id} /></Suspense>}
      {view === "flow" && !(templateGraph && editingFlow) && <div className="metro-fade" ref={chart}><MetroChart key={ev.id} state={state} sched={sched} forecast={forecast} eventId={ev.id} selectedId={selected} onSelect={openNode} canEdit={lead && !templateGraph} editing={editingFlow} onEditingChange={setEditingFlow} /></div>}
      {view === "flow" && !editingFlow && <NextUp eventId={ev.id} sched={sched} forecast={forecast} onOpen={openNode} />}
        {view === "budget" && <EventBudget event={ev} />}
      </div>
    </div>
  </>)
}

/** Why "+ New event" is off for this viewer (FB-5); null when they may create events. The words live in changeReview. */
export const newEventBlocked = (s: DemoState): string | null => eventBlocked(s, "create")

const TAG: Record<EventKind, string | null> = { upcoming: null, held: "Held", cancelled: "Cancelled", archived: "Archived" }
const pickerName = (s: DemoState, e: Event) => { const tag = TAG[eventKind(s, e)]; return tag ? `${e.name} (${tag})` : e.name }

/** One event in the list. The Held or Cancelled tag sits beside the button, so the button's text stays the event's name. */
function EventNavItem({ event, kind, current, onChoose, onOpen, onMenu }: { event: Event; kind: EventKind; current: boolean; onChoose: (id: string) => void; onOpen: (id: string) => void; onMenu: (id: string, x: number, y: number, from: HTMLElement) => void }) {
  const tag = kind === "archived" ? null : TAG[kind]
  const tagId = `event-tag-${event.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`
  return <span className={`event-nav-item${tag ? " has-tag" : ""}`}>
    <button type="button" title={event.name} aria-current={current ? "page" : undefined} aria-describedby={tag ? tagId : undefined} onClick={() => onChoose(event.id)} onDoubleClick={() => onOpen(event.id)} onContextMenu={e => {
      e.preventDefault()
      const box = e.currentTarget.getBoundingClientRect()
      // The keyboard's menu key gives no pointer place, so the menu opens under the button.
      const keyboard = e.clientX === 0 && e.clientY === 0
      onMenu(event.id, keyboard ? box.left : e.clientX, keyboard ? box.bottom : e.clientY, e.currentTarget)
    }}>{event.name}</button>
    {tag && <span className={`event-tag event-tag-${kind}`} id={tagId}>{tag}</span>}
  </span>
}

/** Right after Delete: the event with its tasks and records can come back. Dismiss makes the delete final. */
function DeletedBar() {
  const { state, dispatch } = useStore()
  const [, setParams] = useSearchParams()
  const r = state.deletedEvent
  if (!r || state.events.some(e => e.id === r.event.id)) return null
  const tasks = r.nodes.length
  return <div className="event-deleted-bar" role="status" data-testid="event-deleted">
    <span>Deleted {r.event.name} with its {tasks} {tasks === 1 ? "task" : "tasks"}.</span>
    <span className="spacer" />
    <button type="button" className="btn small" data-testid="event-delete-undo" onClick={() => { dispatch({ type: "undoDeleteEvent", id: r.event.id }); setParams({ event: r.event.id }) }}>Undo</button>
    <button type="button" className="btn btn-quiet small icon-btn" aria-label="Dismiss" data-testid="event-delete-dismiss" onClick={() => dispatch({ type: "forgetDeletedEvent" })}>✕</button>
  </div>
}

/** "+ New event": opens the empty event form in Details, at the bottom of the event list (Events design A v2, 2026-12-02). No AI box on the page itself (AGENTS.md 7.1). */
function NewEvent({ testId = "new-event" }: { testId?: string }) {
  const { state } = useStore()
  const rail = useRail()
  const why = newEventBlocked(state)
  return <span className={`new-event${testId === "new-event" ? " new-event-row" : ""}`}>
    <button type="button" className={testId === "new-event" ? "btn event-new-btn" : "btn btn-primary"} data-testid={testId} disabled={!!why} aria-describedby={why ? `${testId}-why` : undefined} onClick={() => rail.newEvent()}>+ New event</button>
    {why && <span className="small muted new-event-why" id={`${testId}-why`} data-testid={`${testId}-why`}>{why}</span>}
  </span>
}
