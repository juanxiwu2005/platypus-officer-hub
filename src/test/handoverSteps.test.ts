import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { reducer } from "../data/store"
import { CHAPTERS, REQUIRED_READING } from "../data/learning/content"
import { READING_IDS, REQUIRED_CARD, REQUIRED_CARD_COUNT } from "../data/learning/progress"
import { currentHandoverStep, handoverBlockers, handoverDoneCount, handoverLeadId, handoverLine, handoverSteps, HANDOVER_STEP_IDS, mayNameSuccessor, myHandoverActions, myIncomingRoleId, visibleHandoverRoleIds } from "../lib/handoverSteps"
import type { DemoState } from "../data/types"
import { seasonRecord, type HandoffAction } from "../data/handoff"
import { normalizeTerms } from "../data/roleTerms"

/** The five-step handover model (Stage A, docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md §3). Pure functions only. */
const act = (s: DemoState, action: HandoffAction) => reducer(s, { type: "handoffAction", action })
const as = (s: DemoState, viewerId: string) => ({ ...s, viewerId })
const fresh = (): DemoState => as({ ...seedDemo(), handoff: null, handoffRoles: [] }, "alex")
const named = (s = fresh()) => act(act(s, { kind: "startRole", roleId: "r-fin" }), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } })
const incomingOf = (s: DemoState) => s.handoffRoles.find(r => r.roleId === "r-fin")!.incomingId!
const required = CHAPTERS.flatMap(c => c.cards.map(card => card.id)).filter(id => REQUIRED_CARD.test(id))
/** The next officer's progress set directly (the learnAction reducer is tested elsewhere). */
const learned = (s: DemoState, who: string, read = 6, cards = required.length): DemoState =>
  ({ ...s, learning: { ...(s.learning ?? {}), [who]: { read: REQUIRED_READING.slice(0, read).map(r => r.id), known: required.slice(0, cards) } } })
const met = (s: DemoState, presidentOn: string | null, incomingOn: string | null): DemoState =>
  ({ ...s, handoffRoles: s.handoffRoles.map(h => h.roleId === "r-fin" ? { ...h, meeting: { presidentOn, incomingOn } } : h) })

describe("required learning (decision 4: 75 cards, six readings)", () => {
  it("chapters c1–c6 hold exactly the 75 required cards, and there are six required readings", () => {
    expect(required).toHaveLength(REQUIRED_CARD_COUNT)
    expect(REQUIRED_CARD_COUNT).toBe(75)
    expect(READING_IDS).toHaveLength(6)
    expect(REQUIRED_READING).toHaveLength(6)
  })
})

describe("handoverSteps (five steps, fixed order)", () => {
  it("has exactly the owner's five steps", () => {
    expect(handoverSteps(fresh(), "r-fin").map(x => x.id)).toEqual([...HANDOVER_STEP_IDS])
    expect(HANDOVER_STEP_IDS).toEqual(["name", "read", "cards", "meet", "handover"])
  })

  it("before anything, only step 1 is open and it is the president's; the rest are locked", () => {
    const steps = handoverSteps(fresh(), "r-fin")
    expect(steps[0]).toMatchObject({ done: false, locked: false, mine: true, actor: "lead" })
    expect(steps.slice(1).every(x => x.locked && !x.mine)).toBe(true)
    expect(currentHandoverStep(steps)).toBe(0)
    expect(handoverLine(fresh(), steps)).toEqual({ text: "You: name the next officer", mine: true, done: false })
  })

  it("naming opens reading for the next officer only; cards stay locked until all six are read", () => {
    const s = named(), who = incomingOf(s)
    expect(handoverSteps(s, "r-fin")[1]).toMatchObject({ done: false, locked: false, mine: false })
    const mine = handoverSteps(as(s, who), "r-fin")
    expect(mine[1]).toMatchObject({ mine: true, detail: "0 of 6 read" })
    expect(mine[2].locked).toBe(true)
    const five = handoverSteps(as(learned(s, who, 5, 0), who), "r-fin")
    expect(five[2].locked).toBe(true)
    const six = handoverSteps(as(learned(s, who, 6, 0), who), "r-fin")
    expect(six[2]).toMatchObject({ locked: false, mine: true, detail: `0 of ${required.length} cards` })
    expect(currentHandoverStep(six)).toBe(2)
  })

  it("the one-on-one: the president marks it first, then the next officer confirms", () => {
    const s0 = named(), who = incomingOf(s0), s = learned(s0, who)
    expect(handoverSteps(s, "r-fin")[3]).toMatchObject({ locked: false, mine: true })
    expect(handoverSteps(as(s, who), "r-fin")[3].mine).toBe(false)
    const half = met(s, "2026-11-02", null)
    expect(handoverSteps(half, "r-fin")[3].mine).toBe(false)
    expect(handoverSteps(as(half, who), "r-fin")[3].mine).toBe(true)
    expect(handoverLine(half, handoverSteps(half, "r-fin")).text).toBe("Taylor: one-on-one")
    const both = met(s, "2026-11-02", "2026-11-02")
    expect(handoverSteps(both, "r-fin")[3].done).toBe(true)
    expect(handoverSteps(both, "r-fin")[4]).toMatchObject({ locked: false, mine: true })
  })

  it("blockers name what is missing, in order, and are empty only when everything is done", () => {
    const s0 = named(), who = incomingOf(s0)
    expect(handoverBlockers(fresh(), "r-fin")).toEqual(["Name the next officer first."])
    expect(handoverBlockers(learned(s0, who, 2, 10), "r-fin")).toEqual([
      "Taylor has read 2 of 6 documents.", `Taylor has 10 of ${required.length} rule cards.`, "The one-on-one is not marked as done yet."])
    expect(handoverBlockers(met(learned(s0, who), "2026-11-02", null), "r-fin")).toEqual(["Taylor has not confirmed the one-on-one yet."])
    expect(handoverBlockers(met(learned(s0, who), "2026-11-02", "2026-11-02"), "r-fin")).toEqual([])
  })

  it("after the handover the page opens on the last step, never back on reading", () => {
    const s = named()
    const done = { ...s, handoffRoles: s.handoffRoles.map(h => ({ ...h, completed: true })) }
    const steps = handoverSteps(as(done, incomingOf(s)), "r-fin")
    expect(steps.every(x => x.done)).toBe(true)
    expect(currentHandoverStep(steps)).toBe(4)
    expect(handoverDoneCount(steps)).toBe(5)
    expect(handoverLine(done, steps).text).toBe("Handed over")
  })

  it("the vice president leads the President role's handover; the president leads every other role", () => {
    const s = fresh()
    const president = s.roles.find(r => r.fn === "president")!
    const vp = s.roles.find(r => r.fn === "vice_president")
    expect(handoverLeadId(s, "r-fin")).toBe(president.holderId)
    expect(handoverLeadId(s, president.id)).toBe(vp?.holderId ?? president.holderId)
  })

  it("skips a vacant VP seat and keeps the president in charge when any current VP is the successor", () => {
    const base = fresh()
    const s: DemoState = { ...base, roles: [
      { id: "r-vacant-vp", displayName: "Vacant VP", fn: "vice_president", holderId: null },
      ...base.roles.map(role => ["r-events", "r-mkt"].includes(role.id) ? { ...role, fn: "vice_president" as const } : role),
    ] }
    expect(handoverLeadId(s, "r-pres")).toBe("jordan")
    expect(mayNameSuccessor(as(s, "jordan"), "r-pres", "sam")).toBe(false)
    expect(mayNameSuccessor(s, "r-pres", "sam")).toBe(true)
    const named = act(s, { kind: "setIncoming", roleId: "r-pres", successor: { kind: "existing", personId: "sam" } })
    expect(named.handoffRoles.find(role => role.roleId === "r-pres")?.incomingId).toBe("sam")
    expect(handoverLeadId(named, "r-pres")).toBe("alex")
  })

  it("visibility: leads see every role, others only their own; the incoming role is found for the next officer", () => {
    const s = named(), who = incomingOf(s)
    expect(visibleHandoverRoleIds(s)).toHaveLength(s.roles.length)
    expect(visibleHandoverRoleIds(as(s, who))).toEqual(["r-fin"])
    expect(myIncomingRoleId(as(s, who))).toBe("r-fin")
    expect(myIncomingRoleId(s)).toBeNull()
  })
})

describe("myHandoverActions (Playbook badge and home card, HANDOFF_PLACEMENT_CONTRACT.md §2)", () => {
  const roleIds = (s: DemoState) => myHandoverActions(s).map(a => `${a.roleId}:${a.step}:${a.lead ? "lead" : "own"}`)
  it("the president's open lead steps, one per started role; nothing for someone with nothing to do", () => {
    const f = fresh()
    const s = { ...f, handoff: { id: "season:2026-10-26", from: "2026-10-26", to: "2026-11-25", roleIds: f.roles.map(r => r.id) }, handoffRoles: f.roles.map(seasonRecord) }
    expect(roleIds(s)).toEqual(s.roles.map(r => `${r.id}:name:lead`))
    expect(roleIds(as(s, "maya"))).toEqual([])
  })
  it("before any handover has started (no open record), nothing counts", () => {
    expect(roleIds(fresh())).toEqual([])
  })
  it("after naming, the next officer's own step is theirs (not lead), and the lead's next step waits", () => {
    const named = act(fresh(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } })
    expect(roleIds(named).includes("r-fin:name:lead")).toBe(false)
    expect(roleIds(named).some(x => x.startsWith("r-fin:"))).toBe(false)
    expect(roleIds(as(named, "sam"))).toEqual(["r-fin:read:own"])
  })
  it("amendment 7a with a vice president: the VP leads the President role until named for it, then the president leads", () => {
    // Vera Example is vice president (with her role term, as the store keeps it); every role's handover has started.
    const f = fresh()
    const jordan = f.people.find(p => p.id === "jordan")!
    const club = normalizeTerms({
      ...f,
      roles: [...f.roles, { id: "r-vp", displayName: "Vice President", fn: "vice_president", holderId: "vera", reportsToId: "r-pres" }],
      people: [...f.people, { ...jordan, id: "vera", name: "Vera Example", email: "vera.example@example.org", roleId: "r-vp" }],
    })
    let s: DemoState = { ...club, handoff: { id: "season:2026-10-26", from: "2026-10-26", to: "2026-11-25", roleIds: club.roles.map(r => r.id) }, handoffRoles: club.roles.map(seasonRecord) }
    const pres = (v: string) => roleIds(as(s, v)).filter(x => x.startsWith("r-pres:"))
    // Before naming: the VP names the next President; the president has nothing for that role (but leads every other one).
    expect(roleIds(as(s, "vera"))).toEqual(["r-pres:name:lead"])
    expect(pres("alex")).toEqual([])
    expect(roleIds(as(s, "alex"))).toEqual(club.roles.filter(r => r.id !== "r-pres").map(r => `${r.id}:name:lead`))
    // The president names the VP the next President: the VP's step is now their own reading, and the president leads.
    s = act(as(s, "alex"), { kind: "setIncoming", roleId: "r-pres", successor: { kind: "existing", personId: "vera" } })
    expect(s.handoffRoles.find(h => h.roleId === "r-pres")!.incomingId).toBe("vera")
    expect(pres("vera")).toEqual(["r-pres:read:own"])
    expect(pres("alex")).toEqual([])
    // After the VP has learned everything: the president's We talked, then the VP's confirmation, then the president's handover.
    s = learned(s, "vera")
    expect(pres("alex")).toEqual(["r-pres:meet:lead"])
    expect(pres("vera")).toEqual([])
    s = act(as(s, "alex"), { kind: "meetDone", roleId: "r-pres" })
    expect(pres("alex")).toEqual([])
    expect(pres("vera")).toEqual(["r-pres:meet:own"])
    s = act(as(s, "vera"), { kind: "meetConfirm", roleId: "r-pres" })
    expect(pres("alex")).toEqual(["r-pres:handover:lead"])
    expect(pres("vera")).toEqual([])
  })
  it("a handed-over role lists nothing", () => {
    let s = act(fresh(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } })
    s = { ...s, handoffRoles: s.handoffRoles.map(h => h.roleId === "r-fin" ? { ...h, completed: true } : h) }
    expect(roleIds(s).some(x => x.startsWith("r-fin:"))).toBe(false)
  })
})
