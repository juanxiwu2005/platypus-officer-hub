import { describe, expect, it } from "vitest"
import { reducer } from "../data/store"
import { seedDemo } from "../data/seed"
import { eventKind, eventTaskCount, inactiveEventIds } from "../data/eventLifecycle"
import { buildReminderInput } from "../reminders/facts"
import { createReminderRuntime } from "../reminders/engine"
import { myOpenWork, unclaimedOpenWork } from "../data/myWork"
import type { DemoState } from "../data/types"

// Events design A v2 (Juanxi 2026-12-02): Cancel event keeps the event, Delete removes it with Undo, Archive hides it.
const base = seedDemo(undefined, "v2")
const as = (viewerId: string, s: DemoState = base): DemoState => ({ ...s, viewerId })
const ev = (s: DemoState, id = "e-night") => s.events.find(e => e.id === id)
const runtime = { ...createReminderRuntime(base.today), version: 2 as const, mailRequiredAfter: 0 }
const remindedTasks = (s: DemoState) => buildReminderInput(s, runtime).tasks.map(t => t.nodeId)
const own = (s: DemoState, id = "e-night") => s.nodes.filter(n => n.eventId === id && !n.clubTask)
/** The day after the event, so it counts as held. */
const after = (s: DemoState): DemoState => ({ ...s, today: "2027-03-26" })

describe("where an event sits", () => {
  it("is upcoming before its date, held after it, cancelled when cancelled and archived when archived", () => {
    expect(eventKind(base, ev(base)!)).toBe("upcoming")
    expect(eventKind(after(base), ev(base)!)).toBe("held")
    expect(eventKind(base, { ...ev(base)!, cancelledOn: base.today })).toBe("cancelled")
    expect(eventKind(base, { ...ev(base)!, cancelledOn: base.today, archived: true })).toBe("archived")
  })
})

describe("Cancel event", () => {
  it("marks the event Cancelled on today and keeps it and every task", () => {
    const next = reducer(base, { type: "cancelEvent", id: "e-night" })
    expect(ev(next)?.cancelledOn).toBe(base.today)
    expect(own(next)).toHaveLength(own(base).length)
    expect(inactiveEventIds(next).has("e-night")).toBe(true)
  })
  it("stops reminders for the event's tasks and takes them off task lists, and Restore brings them back", () => {
    const ids = new Set(own(base).map(n => n.id))
    expect(remindedTasks(base).some(id => ids.has(id))).toBe(true)
    const cancelled = reducer(base, { type: "cancelEvent", id: "e-night" })
    expect(remindedTasks(cancelled).some(id => ids.has(id))).toBe(false)
    for (const p of base.people) expect(myOpenWork(cancelled, p.id).some(n => ids.has(n.id))).toBe(false)
    expect(unclaimedOpenWork(cancelled).some(n => ids.has(n.id))).toBe(false)
    const restored = reducer(cancelled, { type: "restoreEvent", id: "e-night" })
    expect(ev(restored)?.cancelledOn).toBeUndefined()
    expect(remindedTasks(restored).filter(id => ids.has(id))).toEqual(remindedTasks(base).filter(id => ids.has(id)))
  })
  it("only an upcoming event can be cancelled, and only by someone who may change events", () => {
    const maya = as("maya")
    expect(reducer(maya, { type: "cancelEvent", id: "e-night" })).toBe(maya)
    const held = after(base)
    expect(reducer(held, { type: "cancelEvent", id: "e-night" })).toBe(held)
  })
})

describe("Archive", () => {
  it("hides a held or cancelled event and keeps every record; Unarchive brings it back", () => {
    const held = after(base)
    const archived = reducer(held, { type: "archiveEvent", id: "e-night" })
    expect(ev(archived)?.archived).toBe(true)
    expect(eventKind(archived, ev(archived)!)).toBe("archived")
    expect(own(archived)).toHaveLength(own(held).length)
    expect(archived.funding.filter(f => f.eventId === "e-night")).toEqual(held.funding.filter(f => f.eventId === "e-night"))
    const back = reducer(archived, { type: "unarchiveEvent", id: "e-night" })
    expect(ev(back)?.archived).toBeUndefined()
    expect(eventKind(back, ev(back)!)).toBe("held")
    const cancelledThenArchived = reducer(reducer(base, { type: "cancelEvent", id: "e-night" }), { type: "archiveEvent", id: "e-night" })
    expect(ev(cancelledThenArchived)?.archived).toBe(true)
  })
  it("an upcoming event cannot be archived", () => {
    expect(reducer(base, { type: "archiveEvent", id: "e-night" })).toBe(base)
  })
})

describe("Delete", () => {
  it("removes the event with its own tasks, notices and funding, and Undo puts it all back", () => {
    const count = eventTaskCount(base, "e-night")
    expect(count).toBeGreaterThan(0)
    const gone = reducer(base, { type: "deleteEvent", id: "e-night" })
    expect(ev(gone)).toBeUndefined()
    expect(own(gone)).toHaveLength(0)
    expect(gone.funding.some(f => f.eventId === "e-night")).toBe(false)
    expect(gone.deletedEvent?.event.id).toBe("e-night")
    expect(gone.deletedEvent?.nodes).toHaveLength(count)
    const back = reducer(gone, { type: "undoDeleteEvent", id: "e-night" })
    expect(back.events.map(e => e.id)).toEqual(base.events.map(e => e.id))
    expect(own(back).map(n => n.id).sort()).toEqual(own(base).map(n => n.id).sort())
    expect(back.funding.filter(f => f.eventId === "e-night")).toEqual(base.funding.filter(f => f.eventId === "e-night"))
    expect(back.notifications.map(n => n.id).sort()).toEqual(base.notifications.map(n => n.id).sort())
    expect(back.deletedEvent).toBeUndefined()
  })
  it("keeps a club task linked to the event, unlinked, and links it again on Undo", () => {
    const club = { ...own(base)[0], id: "club-linked", clubTask: true, dependsOn: [] }
    const linked: DemoState = { ...base, nodes: [...base.nodes, club] }
    const gone = reducer(linked, { type: "deleteEvent", id: "e-night" })
    expect(gone.nodes.find(n => n.id === club.id)?.eventId).toBeNull()
    const back = reducer(gone, { type: "undoDeleteEvent", id: "e-night" })
    expect(back.nodes.find(n => n.id === club.id)?.eventId).toBe("e-night")
  })
  it("restores only the event association after the club task is reassigned, rescheduled and submitted", () => {
    const id = "club-linked", placement = { branchId: "event-lead", order: 12 }
    const upstream = own(base)[0], other = base.nodes.find(n => !n.eventId)!
    const club = { ...other, id, eventId: "e-night", clubTask: true, placement, ownerId: "alex", ownerVersion: 0, status: "accepted" as const, dependsOn: [upstream.id] }
    const gone = reducer({ ...base, nodes: [...base.nodes, club] }, { type: "deleteEvent", id: "e-night" })
    const retargeted = reducer(gone, { type: "updateNode", id, patch: { ownerId: "sam", clubDeadlineOverride: "2026-11-20", dependsOn: [other.id] } })
    const file = { id: "proof", name: "report.txt", size: 3, dataUrl: "data:application/octet-stream;base64,cmVk" }
    const submitted = reducer(as("sam", retargeted), { type: "saveTaskWork", nodeId: id, input: {
      expectedRevision: 0, expectedOwnerId: "sam", expectedOwnerVersion: 1, details: "Updated club report", attachments: [file], submit: true,
    } })
    const newest = submitted.nodes.find(n => n.id === id)!
    expect(newest).toMatchObject({ eventId: null, ownerId: "sam", ownerVersion: 1, status: "done", clubDeadlineOverride: "2026-11-20" })
    expect(newest.taskWork?.files).toEqual([file])
    expect(newest.taskWork?.submissions[0]).toMatchObject({ details: "Updated club report", authorId: "sam" })

    let restored = reducer(as("alex", JSON.parse(JSON.stringify(submitted))), { type: "undoDeleteEvent", id: "e-night" })
    expect(restored.nodes.find(n => n.id === id)).toMatchObject({ eventId: "e-night", placement, dependsOn: [other.id, upstream.id],
      ownerId: newest.ownerId, ownerVersion: newest.ownerVersion, status: newest.status,
      clubDeadlineOverride: newest.clubDeadlineOverride, taskWork: newest.taskWork,
    })
    restored = reducer(reducer(restored, { type: "deleteEvent", id: "e-night" }), { type: "undoDeleteEvent", id: "e-night" })
    expect(restored.nodes.find(n => n.id === id)?.taskWork).toEqual(newest.taskWork)
  })
  it("leaves a club task attached to its newer event when undoing an older event deletion", () => {
    const club = { ...own(base)[0], id: "club-linked", clubTask: true, dependsOn: [] }
    const gone = reducer({ ...base, nodes: [...base.nodes, club] }, { type: "deleteEvent", id: "e-night" })
    const newer = { ...gone, nodes: gone.nodes.map(n => n.id === club.id ? { ...n, eventId: "e-speaker", placement: { branchId: "event-lead", order: 17 } } : n) }
    const restored = reducer(newer, { type: "undoDeleteEvent", id: "e-night" })
    expect(restored.nodes.find(n => n.id === club.id)).toMatchObject({ eventId: "e-speaker", placement: { branchId: "event-lead", order: 17 } })
  })
  it("dismissing the Undo bar makes the delete final", () => {
    const gone = reducer(base, { type: "deleteEvent", id: "e-night" })
    const final = reducer(gone, { type: "forgetDeletedEvent" })
    expect(final.deletedEvent).toBeUndefined()
    expect(reducer(final, { type: "undoDeleteEvent", id: "e-night" })).toBe(final)
  })
  it("follows who may change events", () => {
    const maya = as("maya")
    expect(reducer(maya, { type: "deleteEvent", id: "e-night" })).toBe(maya)
  })
})
