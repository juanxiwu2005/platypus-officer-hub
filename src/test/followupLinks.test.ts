import { describe, expect, it } from "vitest"
import { reducer } from "../data/store"
import { seedDemo } from "../data/seed"
import { followupSourceId, orphanFollowupIds, withoutOrphanFollowups } from "../data/followupLinks"
import { cannotDelete } from "../lib/flowEdit"
import { boardItems } from "../reminders/board"
import { digestCentre, reminderCentre } from "../reminders/centre"
import type { DemoState, Node } from "../data/types"

// Juanxi, 2026-12-11: deleting tasks left their "Review the handover" follow-ups on the reminder board, overdue.
const base = seedDemo(undefined, "v2")
const ownTasks = (s: DemoState, id = "e-night") => s.nodes.filter(n => n.eventId === id && !n.clubTask)
const source = ownTasks(base).find(n => !cannotDelete(n))!
const retroOf = (n: Node, caseId = `silence:${n.id}:2026-11-05:v0`, extra: Partial<Node> = {}): Node => ({
  ...n, id: `retro:${caseId}`, title: `Review the handover: ${n.title}`, eventId: null, clubTask: undefined, placement: undefined,
  dependsOn: [], status: "unclaimed", clubDeadline: "2026-11-17", source: "SEO Ghost Owner Protocol · day 10", ...extra,
})
const withRetro = (s: DemoState, retro = retroOf(source)): DemoState => ({ ...s, nodes: [...s.nodes, retro] })
const has = (s: DemoState, id: string) => s.nodes.some(n => n.id === id)

describe("follow-ups follow the task they review", () => {
  it("reads the reviewed task from the case, or from the follow-up's id for both case formats", () => {
    const retro = retroOf(source)
    expect(followupSourceId(base, retro)).toBe(source.id)
    expect(followupSourceId(base, { id: `retro:silence:${source.id}:2026-11-05:3` })).toBe(source.id)
    expect(followupSourceId({ silenceCases: [{ id: "case-x", nodeId: source.id, ownerId: "alex", startedOn: "2026-11-01", closedOn: null }] }, { id: "retro:case-x" })).toBe(source.id)
    expect(followupSourceId(base, source)).toBeNull()
  })

  it("Delete event removes the open follow-ups of its tasks, and Undo brings them back", () => {
    const s = withRetro(base)
    const retroId = retroOf(source).id
    const deleted = reducer(s, { type: "deleteEvent", id: "e-night" })
    expect(has(deleted, source.id)).toBe(false)
    expect(has(deleted, retroId)).toBe(false)
    const back = reducer(deleted, { type: "undoDeleteEvent", id: "e-night" })
    expect(has(back, source.id)).toBe(true)
    expect(has(back, retroId)).toBe(true)
  })

  it("removing a step on the chart removes its open follow-up", () => {
    const s = withRetro(base)
    const next = reducer(s, { type: "removeEventStep", eventId: "e-night", nodeId: source.id })
    expect(has(next, source.id)).toBe(false)
    expect(has(next, retroOf(source).id)).toBe(false)
  })

  it("keeps a finished follow-up as a record, and follow-ups of tasks that still exist", () => {
    const done = retroOf(source, undefined, { status: "done" })
    const s = withRetro(base, done)
    expect(orphanFollowupIds({ ...s, nodes: s.nodes.filter(n => n.id !== source.id) }).size).toBe(0)
    const live = withRetro(base)
    expect(withoutOrphanFollowups(live)).toBe(live)
  })

  it("cleans follow-ups already left behind in saved data, and the board never shows them", () => {
    const orphan = retroOf({ ...source, id: "gone-task", title: "Quote Gather" })
    const saved = withRetro(base, orphan)
    const q = reminderCentre(saved)
    expect(boardItems(saved, q, digestCentre(saved, q), new Set()).some(x => x.nodeId === orphan.id)).toBe(false)
    expect(has(withoutOrphanFollowups(saved), orphan.id)).toBe(false)
    // Any change to the tasks also drops it.
    const after = reducer(saved, { type: "removeEventStep", eventId: "e-night", nodeId: source.id })
    expect(has(after, orphan.id)).toBe(false)
  })
})
