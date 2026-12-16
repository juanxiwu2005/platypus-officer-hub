import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { reducer, type NodePatch } from "../data/store"
import { applyForPerson } from "../server/core"
import { computeForecast } from "../engine/forecast"
import type { DemoState, Event } from "../data/types"

/**
 * E3 and E7: the server runs this reducer for every member, so updateNode and updateEvent check what they store. A refusal is the
 * unchanged state, as elsewhere in the reducer. Fictional seed club, Alex (president) viewing.
 */
const club = (): DemoState => ({ ...seedDemo(undefined, "v2"), viewerId: "alex" })
const edit = (s: DemoState, id: string, patch: NodePatch) => reducer(s, { type: "updateNode", id, patch })
const node = (s: DemoState, id: string) => s.nodes.find(n => n.id === id)!

describe("updateNode validation (E3)", () => {
  const s = club()
  const step = s.nodes.find(n => n.eventId === "e-night" && n.dependsOn.length && n.status !== "done")!
  const foreign = s.nodes.find(n => n.eventId === "e-speaker")!

  it("refuses unknown tier, non-officer owner, foreign dependsOn, cycle", () => {
    // An unknown tier is dropped: the task keeps its tier and the forecast still runs.
    const tiered = edit(s, step.id, { tier: "x" as unknown as "light" })
    expect(node(tiered, step.id).tier).toBe(step.tier)
    expect(() => computeForecast(tiered)).not.toThrow()
    // Owners: someone unknown, a former officer and a value that is not an id.
    expect(edit(s, step.id, { ownerId: "nobody" })).toBe(s)
    const left = { ...s, people: s.people.map(p => p.id === "sam" ? { ...p, leftOn: s.today } : p) }
    expect(edit(left, step.id, { ownerId: "sam" })).toBe(left)
    expect(edit(s, step.id, { ownerId: undefined })).toBe(s)
    // Dependencies: a step of another event, itself, an unknown id and a loop.
    expect(edit(s, step.id, { dependsOn: [foreign.id] })).toBe(s)
    expect(edit(s, step.id, { dependsOn: [step.id] })).toBe(s)
    expect(edit(s, step.id, { dependsOn: ["missing"] })).toBe(s)
    const before = node(s, step.dependsOn[0])
    expect(edit(s, before.id, { dependsOn: [...before.dependsOn, step.id] })).toBe(s)
    // The server refuses the same.
    expect(applyForPerson(s, "alex", [{ type: "updateNode", id: step.id, patch: { tier: "light", dependsOn: [foreign.id] } }]).refused).toEqual([0])
  })

  it("refuses a bad deadline, text that is not text or too long, and unknown roles", () => {
    expect(edit(s, step.id, { clubDeadlineOverride: "2026-13-45" })).toBe(s)
    expect(edit(s, step.id, { why: { text: "x" } as unknown as string })).toBe(s)
    expect(edit(s, step.id, { why: "x".repeat(1201) })).toBe(s)
    expect(edit(s, step.id, { draftLink: 7 as unknown as string })).toBe(s)
    expect(edit(s, step.id, { approverRoleId: "r-missing" })).toBe(s)
    expect(edit(s, step.id, { consultedRoleIds: ["r-fin", "r-missing"] })).toBe(s)
    expect(edit(s, step.id, { informedRoleIds: "r-fin" as unknown as string[] })).toBe(s)
  })

  it("still saves valid values, and an owner or deadline sent back unchanged", () => {
    const ok = edit(s, step.id, { tier: "heavy", ownerId: "maya", clubDeadlineOverride: "2027-03-01", why: "Fictional reason", draftLink: null, approverRoleId: "r-pres", consultedRoleIds: ["r-fin"], informedRoleIds: [], dependsOn: [] })
    expect(node(ok, step.id)).toMatchObject({ tier: "heavy", ownerId: "maya", clubDeadlineOverride: "2027-03-01", why: "Fictional reason", approverRoleId: "r-pres", consultedRoleIds: ["r-fin"], dependsOn: [] })
    // The task editor sends the current owner with every save, even one who has since left.
    const owned = { ...ok, people: ok.people.map(p => p.id === "maya" ? { ...p, leftOn: ok.today } : p) }
    expect(node(edit(owned, step.id, { ownerId: "maya", title: "Renamed step" }), step.id).title).toBe("Renamed step")
    expect(node(edit(s, step.id, { ownerId: null }), step.id).ownerId).toBeNull()
  })
})

describe("updateEvent validation (E7)", () => {
  const s = club()
  const update = (patch: Partial<Event>) => reducer(s, { type: "updateEvent", id: "e-night", patch })
  const night = (x: DemoState) => x.events.find(e => e.id === "e-night")!

  it("updateEvent refuses empty name, bad headcount, impossible date", () => {
    expect(update({ name: "   " })).toBe(s)
    expect(update({ name: "x".repeat(121) })).toBe(s)
    expect(update({ name: 42 as unknown as string })).toBe(s)
    for (const headcount of [0, -3, 5001, 2.5, Number.NaN, "40" as unknown as number]) expect(update({ headcount }), String(headcount)).toBe(s)
    expect(update({ date: "2027-02-30" })).toBe(s)
    expect(update({ date: "2027-13-01" })).toBe(s)
    expect(applyForPerson(s, "alex", [{ type: "updateEvent", id: "e-night", patch: { headcount: -1 } }]).refused).toEqual([0])
  })

  it("keeps a valid edit, with the name trimmed", () => {
    const ok = update({ name: "  Networking Night 2  ", headcount: 5000, date: "2027-03-26" })
    expect(night(ok)).toMatchObject({ name: "Networking Night 2", headcount: 5000, date: "2027-03-26" })
  })
})
