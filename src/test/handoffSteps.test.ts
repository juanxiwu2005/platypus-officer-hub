import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { reducer } from "../data/store"
import { CHAPTERS, REQUIRED_READING } from "../data/learning/content"
import { READING_IDS, REQUIRED_CARD, REQUIRED_CARD_COUNT } from "../data/learning/progress"
import { handbookSources, sourceFingerprint } from "../lib/handbook"
import { currentStep, handoffSteps, nextLine, presidentWaitsFor, STEP_IDS, visibleRoleIds } from "../lib/handoffSteps"
import type { DemoState } from "../data/types"
import type { HandoffAction } from "../data/handoff"
import { readyToHandOver } from "./handoverHelpers"

/** Handoff in six steps (Juanxi 2026-11-29): name, fill the gaps, learn, meet, hand over, first 30 days. */
const act = (s: DemoState, action: HandoffAction) => reducer(s, { type: "handoffAction", action })
const as = (s: DemoState, viewerId: string) => ({ ...s, viewerId })
const fresh = (): DemoState => { const s = seedDemo(); return { ...as(s, "alex"), handoff: null, handoffRoles: [] } }
const named = (s = fresh()) => act(act(s, { kind: "startRole", roleId: "r-fin" }), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } })
const incomingOf = (s: DemoState) => s.handoffRoles.find(r => r.roleId === "r-fin")!.incomingId!
const allCards = CHAPTERS.flatMap(c => c.cards.map(card => card.id))

describe("required rule cards", () => {
  it("chapters c1–c6 hold exactly the 75 required cards", () => {
    expect(allCards.filter(id => REQUIRED_CARD.test(id))).toHaveLength(REQUIRED_CARD_COUNT)
  })
  it("there are six required readings", () => {
    expect(READING_IDS).toHaveLength(6)
    expect(REQUIRED_READING).toHaveLength(6)
  })
})

describe("handoffSteps", () => {
  it("a role not in a handoff yet opens on step 1, which is the president's", () => {
    const steps = handoffSteps(fresh(), "r-fin", true)
    expect(steps.map(x => x.id)).toEqual([...STEP_IDS])
    expect(currentStep(steps)).toBe(0)
    expect(steps[0].mine).toBe(true)
    expect(nextLine(fresh(), steps).text).toBe("You: name the next officer")
  })

  it("naming the next officer finishes step 1 and makes learning theirs", () => {
    const s = named()
    const steps = handoffSteps(s, "r-fin", true)
    expect(steps[0].done).toBe(true)
    expect(steps[2].actorId).toBe(incomingOf(s))
    const theirs = handoffSteps(as(s, incomingOf(s)), "r-fin", false)
    expect(theirs[2].mine).toBe(true)
    expect(theirs[2].detail).toBe("reading 0/6")
  })

  it("the outgoing officer fills the gaps; the president answers for an open role", () => {
    const s = named()
    expect(handoffSteps(as(s, "maya"), "r-fin", false)[1].mine).toBe(true)
    expect(handoffSteps(s, "r-fin", true)[1].mine).toBe(false)
    const base = fresh()
    const vacant = named({ ...base, roles: base.roles.map(r => r.id === "r-fin" ? { ...r, holderId: null } : r) })
    expect(handoffSteps(vacant, "r-fin", true)[1].actorId).toBe("alex")
    expect(handoffSteps(vacant, "r-fin", true)[1].mine).toBe(true)
  })

  it("learning is done only after all six readings and all 75 required cards", () => {
    const s = named(), id = incomingOf(s)
    const almost = { ...s, learning: { [id]: { read: [...READING_IDS], known: allCards.filter(c => REQUIRED_CARD.test(c)).slice(1) } } }
    expect(handoffSteps(almost, "r-fin", true)[2].done).toBe(false)
    expect(handoffSteps(almost, "r-fin", true)[2].detail).toBe("cards 74/75")
    const done = { ...s, learning: { [id]: { read: [...READING_IDS], known: allCards.filter(c => REQUIRED_CARD.test(c)) } } }
    expect(handoffSteps(done, "r-fin", true)[2].done).toBe(true)
  })

  it("hand over becomes the president's once the handbook is confirmed, and finishing it opens the first 30 days", () => {
    let s = named()
    const sources = handbookSources(s, "r-fin")
    s = act(s, { kind: "draft", roleId: "r-fin", raw: { entries: sources.slice(0, 3).map(x => ({ sourceId: x.id })) }, fingerprint: sourceFingerprint(sources), model: null, source: "test" })
    expect(handoffSteps(s, "r-fin", true)[4].mine).toBe(false)
    s = act(as(s, "maya"), { kind: "confirm", roleId: "r-fin" })
    expect(handoffSteps(as(s, "alex"), "r-fin", true)[4].mine).toBe(true)
    s = act(as(s, "alex"), { kind: "approve", roleId: "r-fin" })
    // Since the five-step handover (contract §4) the approval alone no longer finishes it: the reading, cards and one-on-one do.
    expect(act(s, { kind: "complete", roleId: "r-fin" })).toBe(s)
    s = act(readyToHandOver(s, "r-fin"), { kind: "complete", roleId: "r-fin" })

    const steps = handoffSteps(as(s, incomingOf(s)), "r-fin", false)
    expect(steps[4].done).toBe(true)
    expect(steps[5].mine).toBe(true)
  })

  it("a role card never shows a raw step list, only who acts next", () => {
    const s = named()
    expect(nextLine(as(s, "maya"), handoffSteps(as(s, "maya"), "r-fin", false)).text).toMatch(/^You: \d+ questions? open$/)
    expect(nextLine(as(s, "sam"), handoffSteps(as(s, "sam"), "r-fin", false)).text).toMatch(/^Maya: /)
  })
})

describe("who sees which role", () => {
  it("leads see every role; others only the roles they hand over or take over", () => {
    const s = named()
    expect(visibleRoleIds(s, true)).toHaveLength(s.roles.length)
    expect(visibleRoleIds(as(s, "maya"), false)).toEqual(["r-fin"])
    expect(visibleRoleIds(as(s, incomingOf(s)), false)).toEqual(["r-fin"])
  })
})

describe("the President role goes last", () => {
  it("waits while another role in this round is not handed over", () => {
    let s = named()
    s = act(s, { kind: "startRole", roleId: "r-pres" })
    expect(presidentWaitsFor(s, "r-pres")).toEqual(["Treasurer"])
    expect(presidentWaitsFor(s, "r-fin")).toEqual([])
  })
})
