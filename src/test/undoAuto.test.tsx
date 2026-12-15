import { afterEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { AppliedCard } from "../components/rail/ChangeCard"
import { seedDemo } from "../data/seed"
import { reducer, StoreProvider, useStore, type Action } from "../data/store"
import { undoStillSafe } from "../data/changeReview"
import { applyForPerson } from "../server/core"
import { memberView } from "../server/memberView"
import type { ChangeSet, DemoState } from "../data/types"

/**
 * F-16 (E1): Undo on an applied change never overwrites later work. It is refused once a task or contact the change touched or
 * created changed since, or a created task has saved work or is done; right after the change it still works. Fictional seed club.
 */
const club = (viewerId = "alex"): DemoState => ({ ...seedDemo(undefined, "v2"), viewerId })
const as = (s: DemoState, viewerId: string): DemoState => ({ ...s, viewerId })
const undo = (s: DemoState, id: string) => reducer(s, { type: "undoAuto", id })
/** Alex adds one club task for Sam, due in a week, the way the Tasks page form does. */
function created(s = club()) {
  const next = reducer(s, { type: "createTasks", id: "ct", sentence: "Order name tags", tasks: [{ title: "Order name tags", ownerId: "sam", eventId: null }], date: "2026-12-30", buffered: false })
  expect(next.nodes.some(n => n.id === "ct:0")).toBe(true)
  return next
}
const work = (s: DemoState, nodeId: string): Action => {
  const n = s.nodes.find(x => x.id === nodeId)!
  return { type: "saveTaskWork", nodeId, input: { details: "Fictional work notes.", attachments: [], expectedRevision: n.taskWork?.revision ?? 0, expectedOwnerId: n.ownerId, expectedOwnerVersion: n.ownerVersion ?? 0, submit: true } }
}
const autoSet = (ops: ChangeSet["ops"], extra: Partial<ChangeSet> = {}): ChangeSet => ({ id: "auto-1", sentence: "Fictional request", ops, status: "pending", ...extra })

describe("undo of an applied change (F-16)", () => {
  it("undo right after apply still works", () => {
    const next = created()
    expect(next.changeSets.find(c => c.id === "ct")!.after?.nodes["ct:0"]).toBeTruthy()
    const undone = undo(next, "ct")
    expect(undone.nodes.some(n => n.id === "ct:0")).toBe(false)
    expect(undone.changeSets.find(c => c.id === "ct")!.undone).toBe(true)

    const s = club()
    const n = s.nodes.find(x => x.status !== "done" && x.ownerId)!
    const applied = reducer(s, { type: "aiAutoApply", changeSet: autoSet([{ op: "set_tier", nodeId: n.id, tier: n.tier === "heavy" ? "light" : "heavy" }]) })
    const back = undo(applied, "auto-1")
    expect(back.nodes.find(x => x.id === n.id)!.tier).toBe(n.tier)
    // A later change to another task, or the clock moving on (the engine re-dates tasks), does not block Undo.
    const elsewhere = s.nodes.find(x => x.id !== n.id && x.status !== "done")!
    const busy = reducer(reducer(applied, { type: "updateNode", id: elsewhere.id, patch: { title: "Someone else's edit" } }), { type: "advanceClock", days: 3 })
    expect(undo(busy, "auto-1").nodes.find(x => x.id === n.id)!.tier).toBe(n.tier)
  })

  it("undo is refused after the task was marked done / submitted / reassigned", () => {
    const next = created()
    const done = reducer(as(next, "sam"), { type: "moveTask", nodeId: "ct:0", status: "done" })
    expect(done.nodes.find(n => n.id === "ct:0")!.status).toBe("done")
    expect(undo(as(done, "alex"), "ct")).toEqual(as(done, "alex"))

    const submitted = reducer(as(next, "sam"), work(next, "ct:0"))
    expect(submitted.nodes.find(n => n.id === "ct:0")!.taskWork).toBeTruthy()
    const lead = as(submitted, "alex")
    expect(undo(lead, "ct")).toBe(lead)

    const reassigned = reducer(next, { type: "updateNode", id: "ct:0", patch: { ownerId: "maya" } })
    expect(reassigned.nodes.find(n => n.id === "ct:0")!.ownerId).toBe("maya")
    expect(undo(reassigned, "ct")).toBe(reassigned)
  })

  it("an applied small edit is not undone over a later edit of the same task", () => {
    const s = club()
    const n = s.nodes.find(x => x.status !== "done" && x.ownerId)!
    const applied = reducer(s, { type: "aiAutoApply", changeSet: autoSet([{ op: "rename_task", nodeId: n.id, title: "Renamed by AI" }]) })
    const later = reducer(applied, { type: "updateNode", id: n.id, patch: { instructions: "Fictional later instructions." } })
    expect(undo(later, "auto-1")).toBe(later)
    expect(later.nodes.find(x => x.id === n.id)!.instructions).toBe("Fictional later instructions.")
  })

  it("nothing a request carries decides what Undo removes or compares", () => {
    const s = club()
    const n = s.nodes.find(x => x.status !== "done" && x.ownerId)!
    const victim = s.nodes.find(x => x.id !== n.id && x.status !== "done")!
    // A small edit that claims to have created someone else's task: Undo leaves that task alone.
    const forged = reducer(s, { type: "aiAutoApply", changeSet: autoSet([{ op: "set_tier", nodeId: n.id, tier: n.tier === "heavy" ? "light" : "heavy" }], { createdIds: [victim.id] }) })
    expect(forged.changeSets.at(-1)!.createdIds).toBeUndefined()
    expect(undo(forged, "auto-1").nodes.some(x => x.id === victim.id)).toBe(true)
    // A draft dressed as an applied change cannot be undone.
    const draft = reducer(s, { type: "draftChanges", changeSet: { id: "draft-1", sentence: "Fictional", ops: [{ op: "add_node", title: "Fictional task", eventId: null, ownerId: "sam", tier: "light" }], status: "pending", auto: true, by: "alex", before: { nodes: [{ ...victim, title: "Overwritten" }], contacts: [] }, createdIds: [victim.id] } })
    expect(draft.changeSets.find(c => c.id === "draft-1")).toMatchObject({ auto: undefined, before: undefined, createdIds: undefined })
    expect(undo(draft, "draft-1")).toBe(draft)
  })

  it("a change saved before Undo kept fingerprints can no longer be undone", () => {
    const next = created()
    const legacy = { ...next, changeSets: next.changeSets.map(c => c.id === "ct" ? { ...c, after: undefined } : c) }
    expect(undo(legacy, "ct")).toBe(legacy)
  })

  it("the server and a member's snapshot reach the same answer", () => {
    const next = created()
    const change = next.changeSets.find(c => c.id === "ct")!
    // Alex's snapshot leaves out private fields, yet the fingerprints still match.
    expect(undoStillSafe(memberView(next, "alex"), change)).toBe(true)
    expect(applyForPerson(next, "alex", [{ type: "undoAuto", id: "ct" }]).refused).toEqual([])
    const submitted = reducer(as(next, "sam"), work(next, "ct:0"))
    expect(undoStillSafe(memberView(submitted, "alex"), change)).toBe(false)
    expect(applyForPerson(submitted, "alex", [{ type: "undoAuto", id: "ct" }]).refused).toEqual([0])
  })
})

describe("the applied card's Undo (F-16)", () => {
  afterEach(() => { cleanup(); localStorage.clear() })
  let store: ReturnType<typeof useStore>
  function Probe() { store = useStore(); return null }

  it("says the change can no longer be undone and hides Undo", () => {
    const next = created()
    const reassigned = reducer(next, { type: "updateNode", id: "ct:0", patch: { ownerId: "maya" } })
    render(<StoreProvider initial={reassigned}><Probe /><AppliedCard id="ct" /></StoreProvider>)
    fireEvent.click(screen.getByTestId("undo-auto"))
    expect(screen.getByTestId("undo-problem").textContent).toBe("Changed since. Undo is no longer available.")
    expect(screen.queryByTestId("undo-auto")).toBeNull()
    expect(store.state.nodes.some(n => n.id === "ct:0")).toBe(true)
  })

  it("undoes a change nobody touched since", async () => {
    render(<StoreProvider initial={created()}><Probe /><AppliedCard id="ct" /></StoreProvider>)
    fireEvent.click(screen.getByTestId("undo-auto"))
    await waitFor(() => expect(screen.getByTestId("applied-set").textContent).toContain("Undone"))
    expect(store.state.nodes.some(n => n.id === "ct:0")).toBe(false)
  })
})
