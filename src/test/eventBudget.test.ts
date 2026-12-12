import { beforeEach, describe, expect, it } from "vitest"
import { canMoveTask } from "../data/board"
import { loadState, reducer, STORAGE_KEY } from "../data/store"
import type { Event } from "../data/types"
import { seedDemo } from "../data/seed"
import { budgetFor, budgetStepComplete, fundingAdvanceBasis, lineTotal, needsUsgApproval } from "../engine/eventBudget"
import { computeForecast } from "../engine/forecast"
import { aiSnapshot } from "../lib/aiContext"
import { fundingMissing } from "../lib/assistantLocal"
import { EMPTY_PACKAGE } from "../lib/preflight"
import { applyForPerson } from "../server/core"
import { fundingDecisionDate } from "../engine/schedule"

describe("Event Budget", () => {
  beforeEach(() => window.localStorage.clear())

  const grantBudget = (state: ReturnType<typeof seedDemo>) => ({
    ...state,
    org: { ...state.org, settings: { ...state.org.settings, permissions: { "budget.edit": ["r-mkt"] } } },
  })

  it("calculates each line and the finance flow from applicable line-item status", () => {
    let state = seedDemo(undefined, "v2")
    const eventId = "e-speaker"
    state = reducer(state, { type: "budgetLineUpdate", eventId, id: "e-speaker:budget:1", patch: { quantity: 2, pricePerUnit: 125, status: "finance_record" } })
    const line = state.events.find(event => event.id === eventId)!.budgetItems![0]
    expect(lineTotal(line)).toBe(250)
    expect(state.nodes.find(node => node.eventId === eventId && node.stepKey === "financeRecord")!.status).toBe("done")
    expect(state.nodes.find(node => node.eventId === eventId && node.stepKey === "foodCompliance")!.status).toBe("done")

    state = reducer(state, { type: "budgetLineUpdate", eventId, id: line.id, patch: { status: "not_started" } })
    // Reopened by the budget; it has an owner, so it is back in To do (Juanxi 2026-12-12: assigned means accepted).
    expect(state.nodes.find(node => node.eventId === eventId && node.stepKey === "financeRecord")!.status).toBe("accepted")
    expect(state.nodes.find(node => node.eventId === eventId && node.stepKey === "foodCompliance")!.status).toBe("done")
  })

  it("allows an officer with an explicit grant to add, edit and remove a budget line", () => {
    const state = { ...seedDemo(undefined, "v2"), viewerId: "sam" }
    const action = { type: "budgetLineAdd", eventId: "e-speaker" } as const
    expect(reducer(state, action)).toBe(state)
    const added = reducer(grantBudget(state), action)
    const line = added.events.find(event => event.id === "e-speaker")!.budgetItems!.at(-1)!
    const edited = reducer(added, { type: "budgetLineUpdate", eventId: "e-speaker", id: line.id, patch: { item: "Printing", quantity: 2 } })
    expect(edited.events.find(event => event.id === "e-speaker")!.budgetItems!.at(-1)).toMatchObject({ item: "Printing", quantity: 2 })
    expect(reducer(edited, { type: "budgetLineDelete", eventId: "e-speaker", id: line.id }).events.find(event => event.id === "e-speaker")!.budgetItems).toHaveLength(1)
  })

  it("adds all edited values in one action and still rejects writes from an incoming officer", () => {
    const eventId = "e-speaker"
    const state = grantBudget({ ...seedDemo(undefined, "v2"), viewerId: "sam" })
    const action = { type: "budgetLineAdd", eventId, initial: { item: "  Fictional signs  ", quantity: 3, pricePerUnit: 12.5, category: "general", source: "sponsor", status: "quote_gather" } } as const
    const added = reducer(state, action)
    const lines = added.events.find(event => event.id === eventId)!.budgetItems!
    expect(lines).toHaveLength(2)
    expect(lines.at(-1)).toMatchObject({ ...action.initial, item: "Fictional signs", id: "e-speaker:budget:2" })
    const incoming = { ...state, people: state.people.map(p => p.id === "sam" ? { ...p, incomingFor: "r-marketing" } : p) }
    expect(reducer(incoming, action)).toBe(incoming)
  })

  it("requires Food Exception Permit only for food lines", () => {
    const general = { id: "general", item: "Signs", quantity: 1, pricePerUnit: 20, source: "none" as const, category: "general" as const, status: "not_started" as const }
    const food = { ...general, id: "food", category: "food" as const }
    expect(budgetStepComplete([general], "foodCompliance")).toBe(true)
    expect(budgetStepComplete([food], "foodCompliance")).toBe(false)
  })

  it("does not allow a finance flow task to be manually marked done", () => {
    const state = seedDemo(undefined, "v2")
    const node = state.nodes.find(item => item.eventId === "e-speaker" && item.stepKey === "financeRecord")!
    expect(canMoveTask(state, node, "done")).toMatch(/Event Budget/)
    expect(reducer(state, { type: "moveTask", nodeId: node.id, status: "done" }).nodes.find(item => item.id === node.id)!.status).not.toBe("done")
  })

  it("migrates v11 funding into Event Budget without deleting legacy funding", () => {
    const current = seedDemo(undefined, "v2")
    const legacy = { ...current, schemaVersion: 11, events: current.events.map(event => {
      const { budgetItems: _budgetItems, ...rest } = event
      return rest
    }) }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(legacy))
    const migrated = loadState()
    expect(migrated.funding).toEqual(legacy.funding)
    const line = migrated.events.find(event => event.id === "e-night")!.budgetItems![0]
    expect(line).toMatchObject({ item: "Migrated funding request", quantity: 1, pricePerUnit: 2000, source: "usg", status: "budget_request" })

    const paidHistory = { ...legacy, funding: legacy.funding.map(f => f.eventId === "e-night" ? { ...f, stage: "ordered_or_reimbursed" as const } : f) }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(paidHistory))
    const paid = loadState()
    expect(paid.events.find(event => event.id === "e-night")?.budgetItems?.[0].status).toBe("paid_reimbursed")
    expect(paid.funding).toEqual(paidHistory.funding)
  })

  it("shares requested totals with Ask and preserves the separate allocation for each event", () => {
    const state = seedDemo(undefined, "v2")
    const eventFor = (s: typeof state, id: string) => s.events.find(event => event.id === id)!
    const withItem = reducer(state, { type: "budgetLineAdd", eventId: "e-night", initial: { item: "Fictional printing", quantity: 4, pricePerUnit: 40, source: "sponsor", status: "not_started", category: "general" } })
    const updated = reducer(withItem, { type: "fundingAmount", eventId: "e-night", amount: 1800 })
    expect(budgetFor(updated, eventFor(updated, "e-night"))).toMatchObject({
      requested: 2160, requestedForApplication: 2000, allocation: { amount: 1800 }, stage: null,
    })
    expect(eventFor(updated, "e-speaker")).toBe(eventFor(state, "e-speaker"))
    expect(updated.funding).toBe(state.funding)
    expect(aiSnapshot(updated).funding).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventId: "e-night", requested: 2160, allocated: 1800,
        requestedBySource: [{ source: "usg", amount: 2000 }, { source: "sponsor", amount: 160 }] }),
      expect.objectContaining({ eventId: "e-speaker", requested: 500, allocated: null }),
    ]))
    expect(fundingMissing(updated, "e-speaker")).toMatchObject({ text: "Spring Speaker Night: there is no funding application." })
    expect(fundingMissing(updated, "e-night")).toMatchObject({ text: expect.stringContaining("$999") })
    const application = { ...EMPTY_PACKAGE, flyer: true, invoiceTo: "ASU", publicPurpose: "Fictional orientation" }
    const checked = reducer(updated, { type: "fundingPackage", eventId: "e-night", application: { ...application, amount: 999 } })
    expect(fundingMissing(checked, "e-night")).toMatchObject({ text: expect.stringContaining("checklist is complete") })
    expect(eventFor(checked, "e-night").fundingAllocation?.application?.amount).toBe(999)
    const aboveCap = reducer(checked, { type: "fundingPackage", eventId: "e-night", application: { ...application, amount: 1000 } })
    expect(fundingMissing(aboveCap, "e-night")).toMatchObject({ text: expect.stringContaining("capped at $999") })
  })

  it("edits archived funding with unreported spending without adding a null to the event allocation", () => {
    const sample = seedDemo(undefined, "v2")
    const eventId = "e-night"
    const event = (state: typeof sample) => state.events.find(item => item.id === eventId)!
    const funding = sample.funding.map(entry => entry.eventId === eventId ? { ...entry, spent: null } : entry)
    const state = { ...sample, funding }
    const allocation = budgetFor(state, event(state)).allocation!
    expect(allocation).not.toHaveProperty("spent")
    expect(aiSnapshot(state).funding).toContainEqual(expect.objectContaining({ eventId, spent: 0 }))
    expect(reducer(state, { type: "fundingAmount", eventId, amount: allocation.amount })).toBe(state)

    const editedAmount = reducer(state, { type: "fundingAmount", eventId, amount: 1300 })
    const editedDate = reducer(state, { type: "fundingSpendBy", eventId, date: "2026-12-29" })
    expect(event(editedAmount).fundingAllocation).toEqual({ ...allocation, amount: 1300 })
    expect(event(editedDate).fundingAllocation).toEqual({ ...allocation, spendBy: "2026-12-29" })
    for (const edited of [editedAmount, editedDate]) {
      expect(event(edited).fundingAllocation).not.toHaveProperty("spent")
      expect(edited.funding).toBe(funding)
      expect(edited.funding.find(entry => entry.eventId === eventId)?.spent).toBeNull()
    }

    const reported = reducer(editedAmount, { type: "fundingSpend", eventId, spent: 110 })
    expect(event(reported).fundingAllocation?.spent).toBe(110)
    expect(reducer(reported, { type: "fundingAmount", eventId, amount: 109 })).toBe(reported)
    const withReportedArchive = { ...sample, funding: funding.map(entry => entry.eventId === eventId ? { ...entry, spent: 0 } : entry) }
    expect(event(reducer(withReportedArchive, { type: "fundingAmount", eventId, amount: 1300 })).fundingAllocation?.spent).toBe(0)
  })

  it("projects a legacy line once, respects an empty list, and restores the edited allocation on event undo", () => {
    const sample = seedDemo(undefined, "v2")
    const state = { ...sample, events: sample.events.map(event => event.id === "e-night" ? { ...event, budgetItems: undefined } : event) }
    const primary = (s: typeof state) => s.events.find(event => event.id === "e-night")!
    const first = budgetFor(state, primary(state))
    expect(first).toMatchObject({ requested: 2000, lines: [{ item: "Migrated funding request" }], allocation: { amount: 2000 } })
    const confirmed = reducer(state, { type: "advanceFunding", eventId: "e-night", expected: fundingAdvanceBasis(first)! })
    expect(primary(confirmed).budgetItems?.[0].status).toBe("budget_approval")
    const edited = reducer(state, { type: "fundingAmount", eventId: "e-night", amount: 1300 })
    expect(budgetFor(edited, primary(edited))).toMatchObject({ requested: 2000, allocation: { amount: 1300 } })
    const empty = reducer(edited, { type: "budgetLineDelete", eventId: "e-night", id: first.lines[0].id })
    expect(budgetFor(empty, primary(empty))).toMatchObject({ requested: 0, allocation: { amount: 1300 }, lines: [] })
    expect(empty.funding).toBe(sample.funding)
    const deleted = reducer(empty, { type: "deleteEvent", id: "e-night" })
    expect(aiSnapshot(deleted).funding.map(row => row.eventId)).not.toContain("e-night")
    expect(deleted.deletedEvent?.funding).toContain(sample.funding[0])
    const restored = reducer(deleted, { type: "undoDeleteEvent", id: "e-night" })
    expect(budgetFor(restored, primary(restored))).toEqual(budgetFor(empty, primary(empty)))
    expect(restored.funding).toContain(sample.funding[0])
  })

  it("advances only matching budget lines and refuses stale approvals and missing write permissions on the server", () => {
    const state = seedDemo(undefined, "v2")
    const eventId = "e-night"
    const original = state.events[0]
    const sponsor = { ...original.budgetItems![0], id: "sponsor", source: "sponsor" as const }
    const advancedLine = { ...original.budgetItems![1], status: "purchase_approval" as const }
    const event = { ...original, budgetItems: [{ ...original.budgetItems![0], status: "budget_request" as const }, advancedLine, sponsor] }
    const marked = { ...state, events: [event, ...state.events.slice(1)],
      org: { ...state.org, settings: { ...state.org.settings, permissions: { "budget.edit": ["r-fin"] } } },
    }
    const expected = fundingAdvanceBasis(budgetFor(marked, event))!
    const direct = { type: "advanceFunding", eventId, expected } as const
    const withoutBudget = { ...marked, org: { ...marked.org, settings: { ...marked.org.settings, permissions: {
      "funding.advance": ["r-mkt"], "changes.approve": ["r-mkt"], "budget.edit": [],
    } } } }
    expect(applyForPerson(withoutBudget, "sam", [direct]).refused).toEqual([0])
    const op = { op: "advance_funding", eventId } as const
    const staged = reducer(marked, { type: "draftChanges", changeSet: { id: "approval", sentence: "Advance the fictional request", status: "pending", ops: [op] } })
    const review = { type: "reviewChange", id: "approval", index: 0, decision: "applied", human: { funding: expected } } as const
    const result = applyForPerson(staged, state.viewerId, [review, direct])
    expect(result.refused).toEqual([1])
    expect(result.state.changeSets.find(change => change.id === "approval")?.status).toBe("applied")
    const approved = result.state.events[0]
    expect(budgetFor(result.state, approved).stage).toBe("budget_approved")
    expect(approved.budgetItems?.map(line => line.status)).toEqual(["budget_approval", "purchase_approval", sponsor.status])
    expect(result.state.funding).toBe(state.funding)

    const changes = [
      { type: "budgetLineAdd", eventId, initial: { ...event.budgetItems[0], item: "Fictional added cost" } },
      { type: "budgetLineUpdate", eventId, id: advancedLine.id, patch: { pricePerUnit: 799 } },
      { type: "budgetLineUpdate", eventId, id: advancedLine.id, patch: { source: "sponsor" } },
    ] as const
    for (const action of changes) {
      const edited = applyForPerson(staged, "maya", [action])
      expect(edited.refused).toEqual([])
      expect(budgetFor(edited.state, edited.state.events[0]).stage).toBe("budget_request")
      expect(applyForPerson(edited.state, state.viewerId, [review, direct]).refused).toEqual([0, 1])
    }

    const unrelated = reducer(staged, { type: "saveClubProfile", profile: { planningNotes: "Fictional planning update" } })
    expect(unrelated.org.workspace.planningNotes).toBe("Fictional planning update")
    expect(applyForPerson(unrelated, state.viewerId, [review]).refused).toEqual([])
  })

  it("waits for every matching request and for invoices before advancing", () => {
    const initial = seedDemo(undefined, "v2")
    const eventId = "e-speaker"
    const eventAt = (state: typeof initial) => state.events.find(event => event.id === eventId)!
    const budgetAt = (state: typeof initial) => budgetFor(state, eventAt(state))
    const firstLine = eventAt(initial).budgetItems![0]
    const fresh = reducer(initial, { type: "startFunding", eventId })
    expect(budgetAt(fresh)).toMatchObject({ stage: null, advanceProblem: expect.stringContaining("Budget Request") })
    expect(applyForPerson(fresh, fresh.viewerId, [{ type: "advanceFunding", eventId, expected: { stage: "budget_request", lines: "" } }]).refused).toEqual([0])
    expect(fresh.nodes.find(n => n.eventId === eventId && n.stepKey === "budgetApproval")?.status).not.toBe("done")
    const added = reducer(fresh, { type: "budgetLineAdd", eventId, initial: {
      ...firstLine, item: "Fictional speaker fee", status: "budget_request",
    } })
    expect(budgetAt(added)).toMatchObject({ stage: null, advanceProblem: expect.stringContaining("Budget Request") })
    const ready = reducer(added, { type: "budgetLineUpdate", eventId, id: firstLine.id, patch: { status: "budget_request" } })
    expect(budgetAt(ready)).toMatchObject({ stage: "budget_request", advanceProblem: null })
    const approved = reducer(ready, { type: "advanceFunding", eventId, expected: fundingAdvanceBasis(budgetAt(ready))! })
    expect(eventAt(approved).budgetItems?.map(line => line.status)).toEqual(["budget_approval", "budget_approval"])

    const ordered = { ...approved, events: approved.events.map(event => event.id !== eventId ? event : {
      ...event, budgetItems: event.budgetItems?.map(line => ({ ...line, status: "order_placed" as const })),
    }) }
    const atOrder = budgetAt(ordered)
    expect(atOrder).toMatchObject({ stage: "ordered_or_reimbursed", advanceProblem: expect.stringContaining("Invoice") })
    expect(reducer(ordered, { type: "advanceFunding", eventId, expected: fundingAdvanceBasis(atOrder)! })).toBe(ordered)
    const invoice = eventAt(ordered).budgetItems!.reduce((state, line) =>
      reducer(state, { type: "budgetLineUpdate", eventId, id: line.id, patch: { status: "invoice" } }), ordered)
    const attendance = reducer(invoice, { type: "advanceFunding", eventId, expected: fundingAdvanceBasis(budgetAt(invoice))! })
    expect(eventAt(attendance).budgetItems?.map(line => line.status)).toEqual(["attendance_submit", "attendance_submit"])
  })

  it("uses the matching USG lines for the approval wait even after the submission task is done", () => {
    const state = seedDemo("2026-10-26", "legacy")
    const event = { ...state.events[0], date: "2026-12-10" }
    const source = event.budgetItems![0]
    const sponsor = { ...source, id: "sponsor", source: "sponsor" as const, status: "finance_record" as const }
    const speaker = { ...source, id: "speaker", category: "speaker" as const, status: "budget_approval" as const }
    const food = { ...source, id: "food", category: "food" as const, status: "budget_request" as const }
    const pending = { ...event, budgetItems: [food, speaker, sponsor] }
    const approved = { ...pending, budgetItems: [{ ...food, status: "budget_approval" as const }, speaker, sponsor] }
    expect(needsUsgApproval(state, pending, "usg")).toBe(true)
    expect(needsUsgApproval(state, pending, "usgspeaker")).toBe(false)
    expect(needsUsgApproval(state, approved, "usg")).toBe(false)
    const upstream = { ...state.nodes.find(node => node.eventId === event.id && node.stepKey === "usg")!,
      status: "done" as const, completedOn: state.today, dependsOn: [] }
    const successor = { ...upstream, id: "fictional-purchase", stepKey: null, phase: "prepare" as const, status: "accepted" as const,
      anchor: { kind: "fixed" as const, official: null, club: "2026-11-16" }, dependsOn: [upstream.id] }
    const forecast = (ev: Event) => computeForecast({ ...state, events: [ev], nodes: [upstream, successor] }).nodes[successor.id]
    expect(forecast(pending).probability).toBe(0)
    expect(forecast(approved).probability).toBeGreaterThan(0.8)
  })

  it("finds a funding decision from money semantics for both v2 and legacy graphs", () => {
    const v2 = seedDemo(undefined, "v2")
    expect(fundingDecisionDate(v2, "e-night")).toBe(v2.nodes.filter(node => node.eventId === "e-night" && node.phase === "money").map(node => node.officialDeadline).filter(Boolean).sort()[0] ?? null)
    const legacy = seedDemo(undefined, "legacy")
    expect(fundingDecisionDate(legacy, "e-night")).toBe("2026-11-04")
  })
})
