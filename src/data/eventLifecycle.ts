import type { DemoState, Event, Node } from "./types"
import { applySchedule } from "../engine/schedule"
import { canChangeEvent, eventBlocked } from "./changeReview"
import { orphanFollowupIds } from "./followupLinks"

/*
 * Cancel, delete and archive an event (Events design A v2, Juanxi 2026-12-02).
 * - Cancel keeps the event in the list, marked Cancelled. Its open tasks leave reminders and task lists; nothing is removed,
 *   and Restore brings it back as it was.
 * - Delete removes the event with its own tasks, their notices and its funding record, the same set Undo removes right after
 *   Create event. What it removed is kept in `deletedEvent` until the next delete, so Undo can put it all back.
 * - Archive hides a held or cancelled event from the list. Every record is kept, and Unarchive brings it back.
 * All of these follow who may change events (the president or VP, plus the officers they choose).
 */

export type EventKind = "upcoming" | "held" | "cancelled" | "archived"

/** Where an event sits in its life: archived first, then cancelled, then held (its date has passed), else upcoming. */
export function eventKind(s: Pick<DemoState, "today">, ev: Event): EventKind {
  if (ev.archived) return "archived"
  if (ev.cancelledOn) return "cancelled"
  return ev.date < s.today ? "held" : "upcoming"
}

/** Events whose open tasks no longer belong in reminders or anyone's task list: cancelled or archived. */
export function inactiveEventIds(s: Pick<DemoState, "events">): Set<string> {
  return new Set(s.events.filter(e => e.cancelledOn || e.archived).map(e => e.id))
}

/** True for a task of a cancelled or archived event. A club task someone linked to it stays theirs, so it stays active. */
export function onInactiveEvent(s: Pick<DemoState, "events">, n: Node, inactive = inactiveEventIds(s)): boolean {
  return !!n.eventId && !n.clubTask && inactive.has(n.eventId)
}

const withEvent = (s: DemoState, id: string, patch: (e: Event) => Event): DemoState =>
  applySchedule({ ...s, events: s.events.map(e => e.id === id ? patch(e) : e) })

export function cancelEvent(s: DemoState, id: string): DemoState {
  const ev = s.events.find(e => e.id === id)
  if (!ev || !canChangeEvent(s) || eventKind(s, ev) !== "upcoming") return s
  return withEvent(s, id, e => ({ ...e, cancelledOn: s.today }))
}

export function restoreEvent(s: DemoState, id: string): DemoState {
  const ev = s.events.find(e => e.id === id)
  if (!ev?.cancelledOn || ev.archived || !canChangeEvent(s)) return s
  return withEvent(s, id, ({ cancelledOn: _cancelled, ...rest }) => { void _cancelled; return rest })
}

export function archiveEvent(s: DemoState, id: string): DemoState {
  const ev = s.events.find(e => e.id === id)
  if (!ev || !canChangeEvent(s)) return s
  const kind = eventKind(s, ev)
  if (kind !== "held" && kind !== "cancelled") return s
  return withEvent(s, id, e => ({ ...e, archived: true }))
}

export function unarchiveEvent(s: DemoState, id: string): DemoState {
  const ev = s.events.find(e => e.id === id)
  if (!ev?.archived || !canChangeEvent(s)) return s
  return withEvent(s, id, ({ archived: _archived, ...rest }) => { void _archived; return rest })
}

/** How many of the event's own tasks Delete would remove (club tasks linked to it are kept). */
export const eventTaskCount = (s: DemoState, id: string) => s.nodes.filter(n => n.eventId === id && !n.clubTask).length

export function deleteEvent(s: DemoState, id: string): DemoState {
  const index = s.events.findIndex(e => e.id === id)
  if (index < 0 || !canChangeEvent(s)) return s
  const own = new Set(s.nodes.filter(n => n.eventId === id && !n.clubTask).map(n => n.id))
  // Open follow-ups of those tasks go too, and are kept in the record so Undo brings them back (followupLinks.ts).
  const removed = new Set([...own, ...orphanFollowupIds(s, own)])
  const linkedTasks = s.nodes.filter(n => n.clubTask && n.eventId === id)
  const nodes = s.nodes.filter(n => !removed.has(n.id)).map(n => {
    let next = n.dependsOn.some(d => removed.has(d)) ? { ...n, dependsOn: n.dependsOn.filter(d => !removed.has(d)) } : n
    if (next.clubTask && next.eventId === id) {
      const { placement: _placement, ...rest } = next
      void _placement
      next = { ...rest, eventId: null }
    }
    return next
  })
  const record = {
    event: s.events[index], index,
    nodes: s.nodes.filter(n => removed.has(n.id)), linkedTasks,
    notifications: s.notifications.filter(n => removed.has(n.nodeId)),
    funding: s.funding.filter(f => f.eventId === id),
    on: s.today, by: s.viewerId,
  }
  return applySchedule({
    ...s,
    events: s.events.filter(e => e.id !== id),
    nodes,
    notifications: s.notifications.filter(n => !removed.has(n.nodeId)),
    funding: s.funding.filter(f => f.eventId !== id),
    deletedEvent: record,
  })
}

/** Undo the last Delete: the event, its tasks, notices and funding come back, and linked club tasks are linked again. */
export function undoDeleteEvent(s: DemoState, id: string): DemoState {
  const r = s.deletedEvent
  if (!r || r.event.id !== id || !canChangeEvent(s) || s.events.some(e => e.id === id)) return s
  const back = new Set(r.nodes.map(n => n.id))
  const linked = new Map(r.linkedTasks.map(n => [n.id, n]))
  const surviving = s.nodes.filter(n => !back.has(n.id)).map(n => {
    const previous = linked.get(n.id)
    if (!previous || !n.clubTask || n.eventId) return n
    // The club task stayed active after Delete. Only restore the event relationship and its removed edges.
    const restoredEdges = previous.dependsOn.filter(nodeId => back.has(nodeId) && !n.dependsOn.includes(nodeId))
    return { ...n, eventId: id, placement: previous.placement, dependsOn: [...n.dependsOn, ...restoredEdges] }
  })
  const nodes = [...surviving, ...r.nodes]
  const events = [...s.events]
  events.splice(Math.min(r.index, events.length), 0, r.event)
  const notices = new Set(s.notifications.map(n => n.id))
  const funds = new Set(s.funding.map(f => f.eventId))
  const { deletedEvent: _gone, ...rest } = s
  void _gone
  return applySchedule({
    ...rest,
    events,
    nodes,
    notifications: [...s.notifications, ...r.notifications.filter(n => !notices.has(n.id))],
    funding: [...s.funding, ...r.funding.filter(f => !funds.has(f.eventId))],
  })
}

/** Dismissing the Undo bar makes the delete final: the kept copy is dropped. */
export function forgetDeletedEvent(s: DemoState): DemoState {
  if (!s.deletedEvent) return s
  const { deletedEvent: _gone, ...rest } = s
  void _gone
  return rest
}

/** Edit in Details is for officers, on an upcoming or held event. One rule for the Details button and the event menu. */
export const mayEditEvent = (s: DemoState, kind: EventKind) => !eventBlocked(s, "change")?.startsWith("Only current officers") && (kind === "upcoming" || kind === "held")
