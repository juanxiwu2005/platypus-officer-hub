import { beforeEach, describe, expect, it } from "vitest"
import { seedDemo, SCHEMA_VERSION } from "../data/seed"
import { loadStateWithNotice, reducer, STORAGE_KEY } from "../data/store"
import { withSanitizedMeetings } from "../data/handoff"
import { deriveActivity } from "../data/activity"
import { addDays } from "../lib/dates"
import { handoverBlockers, handoverLeadId, handoverSteps } from "../lib/handoverSteps"
import { act, as, handOver, incomingFor, learnedAll, oldSeason, readyToHandOver, REQUIRED_CARD_IDS } from "./handoverHelpers"
import type { DemoState, Node, RoleHandoff } from "../data/types"
import type { HandoffAction } from "../data/handoff"
import { normalizeTerms } from "../data/roleTerms"

/** The five-step handover reducer rules (docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md §4, W1). */
const rec = (s: DemoState, roleId = "r-fin") => s.handoffRoles.find(r => r.roleId === roleId)!
const holder = (s: DemoState, roleId: string) => s.roles.find(r => r.id === roleId)!.holderId
/** The seed club with no season and no handover records. Alex is president, Maya treasurer, and there is no vice president. */
const plain = (): DemoState => as({ ...seedDemo(), handoff: null, handoffRoles: [] }, "alex")
/** The same club with Vera Example as vice president (with her role term, as the store keeps it). */
function withVp(s = plain()): DemoState {
  const jordan = s.people.find(p => p.id === "jordan")!
  return normalizeTerms({
    ...s,
    roles: [...s.roles, { id: "r-vp", displayName: "Vice President", fn: "vice_president", holderId: "vera", reportsToId: "r-pres" }],
    people: [...s.people, { ...jordan, id: "vera", name: "Vera Example", email: "vera.example@example.org", roleId: "r-vp" }],
  })
}
const nameTaylor = (s: DemoState, roleId = "r-fin"): DemoState => act(s, { kind: "setIncoming", roleId, successor: { kind: "new", name: "Taylor Example" } })
/** Steps 1–3 done (named, all read, all cards): the one-on-one is open. */
function learned(s0 = plain(), roleId = "r-fin"): DemoState {
  const s = nameTaylor(s0, roleId)
  return learnedAll(s, incomingFor(s, roleId)!)
}

describe("who acts: the role's handover lead only", () => {
  const leadActions = (roleId: string): HandoffAction[] => [
    { kind: "startRole", roleId },
    { kind: "setIncoming", roleId, successor: { kind: "new", name: "Taylor Example" } },
    { kind: "complete", roleId, successor: { kind: "vacant" } },
  ]

  it("an officer outside the role's line cannot start, name, clear, plan, mark or finish", () => {
    const s = learned(), v = as(s, "sam")
    for (const a of [...leadActions("r-fin"), { kind: "clearIncoming", roleId: "r-fin" }, { kind: "meetPlan", roleId: "r-fin", on: s.today }, { kind: "meetDone", roleId: "r-fin" }, { kind: "complete", roleId: "r-fin" }] as HandoffAction[])
      expect(act(v, a)).toBe(v)
  })

  it("the outgoing officer names and undoes their own successor, but the one-on-one and the handover stay with the president (2026-12-12)", () => {
    const maya = as(plain(), "maya")
    const named = nameTaylor(maya)
    expect(named.people.find(p => p.id === rec(named).incomingId)?.name).toBe("Taylor Example")
    expect(rec(act(named, { kind: "clearIncoming", roleId: "r-fin" })).incomingId).toBeNull()
    const s = as(learned(), "maya")
    for (const a of [{ kind: "meetPlan", roleId: "r-fin", on: s.today }, { kind: "meetDone", roleId: "r-fin" }, { kind: "complete", roleId: "r-fin" }, { kind: "complete", roleId: "r-fin", successor: { kind: "vacant" } }] as HandoffAction[])
      expect(act(s, a)).toBe(s)
  })

  it("the vice president no longer acts on other roles' handovers (decision 7)", () => {
    const s = withVp(), v = as(s, "vera")
    for (const a of leadActions("r-fin")) expect(act(v, a)).toBe(v)
    const named = as(learned(s), "vera")
    for (const a of [{ kind: "clearIncoming", roleId: "r-fin" }, { kind: "meetPlan", roleId: "r-fin", on: s.today }, { kind: "meetDone", roleId: "r-fin" }] as HandoffAction[])
      expect(act(named, a)).toBe(named)
    // The president still leads every other role when a vice president holds office.
    expect(rec(nameTaylor(s)).incomingId).toBeTruthy()
  })

  it("only the president manages the President role's handover, even with a vice president (2026-12-12)", () => {
    const s = withVp(), vera = as(s, "vera")
    expect(act(vera, { kind: "setIncoming", roleId: "r-pres", successor: { kind: "new", name: "Pat Example" } })).toBe(vera)
    const named = act(s, { kind: "setIncoming", roleId: "r-pres", successor: { kind: "new", name: "Pat Example" } })
    expect(rec(named, "r-pres").incomingId).toBeTruthy()
    const veraNamed = as(named, "vera")
    expect(act(veraNamed, { kind: "clearIncoming", roleId: "r-pres" })).toBe(veraNamed)
    const done = handOver(s, "r-pres", { kind: "new", name: "Pat Example" })
    expect(rec(done, "r-pres").completed).toBe(true)
    expect(s.people.find(p => p.id === holder(done, "r-pres"))?.name).toBeUndefined() // a new person
    expect(done.people.find(p => p.id === holder(done, "r-pres"))!.name).toBe("Pat Example")
    expect(done.people.find(p => p.id === "alex")!.leftOn).toBe(s.today)
  })

  it("for the President role with no vice president, the president leads", () => {
    const s = plain()
    const done = handOver(s, "r-pres", { kind: "new", name: "Pat Example" })
    expect(rec(done, "r-pres").completed).toBe(true)
  })

  it("only the next officer confirms the one-on-one", () => {
    const s = act(learned(), { kind: "meetDone", roleId: "r-fin" })
    expect(act(s, { kind: "meetConfirm", roleId: "r-fin" })).toBe(s) // the lead
    const maya = as(s, "maya")
    expect(act(maya, { kind: "meetConfirm", roleId: "r-fin" })).toBe(maya)
    const who = incomingFor(s, "r-fin")!
    expect(rec(act(as(s, who), { kind: "meetConfirm", roleId: "r-fin" })).meeting).toEqual({ presidentOn: s.today, incomingOn: s.today })
  })
})

describe("naming works without a season", () => {
  it("creates a one-role season and the record in the same action, and tells the next officer once", () => {
    const s = nameTaylor(plain())
    expect(s.handoff).toMatchObject({ roleIds: ["r-fin"], partial: true })
    const r = rec(s)
    expect(r).toMatchObject({ outgoingId: "maya", completed: false })
    const p = s.people.find(x => x.id === r.incomingId)!
    expect(p).toMatchObject({ name: "Taylor Example", incomingFor: "r-fin" })
    const notices = s.notifications.filter(n => n.recipientId === p.id)
    expect(notices).toHaveLength(1)
    expect(notices[0]).toMatchObject({ text: "You are taking over Treasurer. Your handover has five steps.", nodeId: "", kind: "info", read: false })
  })

  it("names someone already in the club the same way, inside a running season", () => {
    const season = oldSeason(plain())
    const s = act(season, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } })
    expect(rec(s).incomingId).toBe("sam")
    expect(s.handoff!.partial).toBeUndefined()
    expect(s.notifications.filter(n => n.recipientId === "sam" && n.text.startsWith("You are taking over Treasurer"))).toHaveLength(1)
  })

  it("nobody is named for two open handovers at once: the second name is refused until the first is cleared", () => {
    // Alex names Sam the next President, then tries to name Sam the next Treasurer as well.
    const pres = act(plain(), { kind: "setIncoming", roleId: "r-pres", successor: { kind: "existing", personId: "sam" } })
    expect(rec(pres, "r-pres").incomingId).toBe("sam")
    const s = as(pres, "alex")
    expect(act(s, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } })).toBe(s)
    // Once Alex takes Sam off the President handover, Sam can be named for Treasurer.
    const cleared = as(act(pres, { kind: "clearIncoming", roleId: "r-pres" }), "alex")
    expect(rec(act(cleared, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } })).incomingId).toBe("sam")
    // A finished handover does not count: it is no longer open.
    const finished = as({ ...pres, handoffRoles: pres.handoffRoles.map(h => h.roleId === "r-pres" ? { ...h, completed: true } : h) }, "alex")
    expect(rec(act(finished, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } })).incomingId).toBe("sam")
  })

  it("Undo frees the name and email again, and naming them again gives a new seat, so the old link stops working (Juanxi 2026-12-12)", () => {
    const first = act(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example", email: "taylor@example.test" } })
    const id = rec(first).incomingId!
    const undone = act(act(first, { kind: "invite", roleId: "r-fin" }), { kind: "clearIncoming", roleId: "r-fin" })
    expect(rec(undone).incomingId).toBeNull()
    expect(undone.people.some(p => p.id === id)).toBe(false)
    const again = act(undone, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example", email: "taylor@example.test" } })
    expect(rec(again).incomingId).toBeTruthy()
    expect(rec(again).incomingId).not.toBe(id)
    expect(again.people.find(p => p.id === rec(again).incomingId)?.invitationConfirmedOn).toBeUndefined()
  })

  it("a refused name opens nothing: no season, no record", () => {
    const s = plain()
    expect(act(s, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "alex" } })).toBe(s)
    expect(act(s, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: " " } })).toBe(s)
    expect(act(s, { kind: "setIncoming", roleId: "nope", successor: { kind: "new", name: "Taylor Example" } })).toBe(s)
  })

  it("naming a role that was handed over starts its next round and keeps the first in history", () => {
    const done = handOver(plain(), "r-fin")
    const again = act(done, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Riley Example" } })
    expect(rec(again)).toMatchObject({ completed: false, outgoingId: holder(done, "r-fin") })
    expect(again.handoffHistory?.some(h => h.roleId === "r-fin" && h.completed)).toBe(true)
  })
})

describe("the one-on-one, in order", () => {
  it("plan: only once someone is named, a real day from today on, or null to clear", () => {
    const s0 = plain()
    expect(act(s0, { kind: "meetPlan", roleId: "r-fin", on: s0.today })).toBe(s0) // nobody named
    const s = nameTaylor(s0)
    expect(act(s, { kind: "meetPlan", roleId: "r-fin", on: addDays(s.today, -1) })).toBe(s)
    expect(act(s, { kind: "meetPlan", roleId: "r-fin", on: "2026-02-30" })).toBe(s)
    expect(act(s, { kind: "meetPlan", roleId: "r-fin", on: "soon" })).toBe(s)
    expect(act(s, { kind: "meetPlan", roleId: "r-fin", on: null })).toBe(s) // nothing to clear
    const planned = act(s, { kind: "meetPlan", roleId: "r-fin", on: addDays(s.today, 3) })
    expect(rec(planned).meeting).toEqual({ on: addDays(s.today, 3) })
    expect(rec(act(planned, { kind: "meetPlan", roleId: "r-fin", on: s.today })).meeting).toEqual({ on: s.today })
    expect(rec(act(planned, { kind: "meetPlan", roleId: "r-fin", on: null })).meeting?.on).toBeUndefined()
    // Planning early does not mark anything done.
    expect(handoverSteps(planned, "r-fin")[3].done).toBe(false)
  })

  it("'We talked' only after reading and cards; it sets today and cannot be repeated", () => {
    const named = nameTaylor(plain()), who = incomingFor(named, "r-fin")!
    expect(act(named, { kind: "meetDone", roleId: "r-fin" })).toBe(named)
    const readOnly = { ...named, learning: { [who]: { read: learnedAll(named, who).learning![who].read, known: REQUIRED_CARD_IDS.slice(1) } } }
    expect(act(readOnly, { kind: "meetDone", roleId: "r-fin" })).toBe(readOnly) // one card short
    const s = learnedAll(named, who)
    expect(handoverSteps(s, "r-fin")[3].locked).toBe(false)
    const talked = act(s, { kind: "meetDone", roleId: "r-fin" })
    expect(rec(talked).meeting).toEqual({ presidentOn: s.today })
    expect(act(talked, { kind: "meetDone", roleId: "r-fin" })).toBe(talked)
  })

  it("the next officer confirms only after the president's mark, once", () => {
    const s = learned(), who = incomingFor(s, "r-fin")!, early = as(s, who)
    expect(act(early, { kind: "meetConfirm", roleId: "r-fin" })).toBe(early)
    const talked = act(s, { kind: "meetDone", roleId: "r-fin" })
    const confirmed = act(as(talked, who), { kind: "meetConfirm", roleId: "r-fin" })
    expect(handoverSteps(confirmed, "r-fin")[3].done).toBe(true)
    expect(act(confirmed, { kind: "meetConfirm", roleId: "r-fin" })).toBe(confirmed)
  })

  it("clearing the next officer also clears the one-on-one", () => {
    const s = act(act(learned(), { kind: "meetPlan", roleId: "r-fin", on: plain().today }), { kind: "meetDone", roleId: "r-fin" })
    expect(rec(s).meeting?.presidentOn).toBeTruthy()
    const cleared = act(s, { kind: "clearIncoming", roleId: "r-fin" })
    expect(rec(cleared).incomingId).toBeNull()
    expect("meeting" in rec(cleared)).toBe(false)
  })
})

describe("confirming the handover", () => {
  it("is refused while any blocker is left, and allowed once there is none; the old approval does not matter", () => {
    const named = nameTaylor(plain()), who = incomingFor(named, "r-fin")!
    const steps = [named, learnedAll(named, who), act(learnedAll(named, who), { kind: "meetDone", roleId: "r-fin" })]
    for (const s of steps) {
      expect(handoverBlockers(s, "r-fin").length).toBeGreaterThan(0)
      expect(act(s, { kind: "complete", roleId: "r-fin" })).toBe(s)
    }
    const ready = readyToHandOver(plain(), "r-fin")
    expect(rec(ready)).toMatchObject({ approved: false, entries: [] })
    expect(handoverBlockers(ready, "r-fin")).toEqual([])
    const done = act(ready, { kind: "complete", roleId: "r-fin" })
    expect(rec(done)).toMatchObject({ completed: true, completedOn: done.today })
    expect(holder(done, "r-fin")).toBe(incomingFor(ready, "r-fin"))
  })

  it("the reducer's own check matches handoverBlockers in every state on the way (it does not load the blockers' wording)", () => {
    const named = nameTaylor(plain()), who = incomingFor(named, "r-fin")!
    const partial = (read: number, cards: number) => ({ ...named, learning: { [who]: { read: learnedAll(named, who).learning![who].read.slice(0, read), known: REQUIRED_CARD_IDS.slice(0, cards) } } })
    const full = learnedAll(named, who), talked = act(full, { kind: "meetDone", roleId: "r-fin" })
    const met = as(act(as(talked, who), { kind: "meetConfirm", roleId: "r-fin" }), "alex")
    const season = oldSeason(plain())
    // The club's reading list from Settings (2026-11-30): a link added after everything was read blocks again; a shorter list does not.
    const listed = (s: DemoState, ids: string[], extra = false): DemoState => ({ ...s, org: { ...s.org, handoverReadings: [
      ...ids.map(id => ({ id, title: `Reading ${id}`, url: `https://example.org/${id}`, kind: "school" as const })),
      ...(extra ? [{ id: "club-1", title: "Club notes", url: "https://example.org/club", kind: "club" as const }] : [])] } })
    const states: [DemoState, string][] = [[plain(), "r-fin"], [named, "r-fin"], [partial(6, 74), "r-fin"], [partial(5, 75), "r-fin"], [full, "r-fin"], [talked, "r-fin"], [met, "r-fin"],
      [readyToHandOver(season, "r-pres", { kind: "new", name: "Pat Example" }), "r-pres"], [readyToHandOver(plain(), "r-pres", { kind: "new", name: "Pat Example" }), "r-pres"],
      [listed(met, ["handbook", "funding"], true), "r-fin"], [listed(met, ["handbook", "funding"]), "r-fin"], [listed(as(act(as(act(partial(5, 75), { kind: "meetDone", roleId: "r-fin" }), who), { kind: "meetConfirm", roleId: "r-fin" }), "alex"), ["handbook"]), "r-fin"]]
    for (const [s, roleId] of states) expect(act(s, { kind: "complete", roleId }) !== s).toBe(handoverBlockers(s, roleId).length === 0)
    // The President role no longer waits for the other roles (Juanxi 2026-11-30), so its ready state in a full season counts too.
    expect(states.filter(([s, roleId]) => handoverBlockers(s, roleId).length === 0)).toHaveLength(4)
  })

  it("each role is handed over on its own: the President role does not wait for the others, and the new president leads the rest", () => {
    // Juanxi 2026-11-30: "Handoff does not need to wait for the other roles"; this supersedes five-step decision 7's "President goes last".
    let s = oldSeason(plain())
    s = readyToHandOver(s, "r-pres", { kind: "new", name: "Pat Example" })
    expect(handoverBlockers(s, "r-pres")).toEqual([])
    expect(s.handoffRoles.filter(h => h.roleId !== "r-pres").every(h => !h.completed)).toBe(true)
    const done = act(s, { kind: "complete", roleId: "r-pres" })
    expect(done).not.toBe(s)
    expect(done.handoffRoles.find(h => h.roleId === "r-pres")?.completed).toBe(true)
    const pat = holder(done, "r-pres")!
    expect(done.people.find(p => p.id === pat)?.name).toBe("Pat Example")
    expect(handoverLeadId(done, "r-fin")).toBe(pat)
    expect(done.handoffRoles.find(h => h.roleId === "r-fin")?.completed).toBe(false)
  })

  it("leaving a role open is a separate lead decision with no step gates, even without a season", () => {
    const s = plain()
    const open = act(s, { kind: "complete", roleId: "r-fin", successor: { kind: "vacant" } })
    expect(rec(open)).toMatchObject({ completed: true, incomingId: null })
    expect(holder(open, "r-fin")).toBeNull()
    expect(act(s, { kind: "complete", roleId: "r-pres", successor: { kind: "vacant" } })).toBe(s) // never the President role
    const vera = as(withVp(), "vera")
    expect(act(vera, { kind: "complete", roleId: "r-fin", successor: { kind: "vacant" } })).toBe(vera)

    const named = nameTaylor(s)
    expect(act(named, { kind: "complete", roleId: "r-fin", successor: { kind: "vacant" } })).toBe(named) // clear the named officer first
  })
})

describe("tasks move to the next officer automatically", () => {
  /** Maya's open tasks in every status that matters, a pending extension request and an open quiet case on one of them. */
  function busyMaya(): { s: DemoState; ids: Record<string, string> } {
    const s0 = plain()
    const mine = s0.nodes.filter(n => n.ownerId === "maya" && n.status !== "done")
    expect(mine.length).toBeGreaterThanOrEqual(3)
    const [a, b, c] = mine
    const set = (n: Node, patch: Partial<Node>) => ({ ...n, ...patch })
    const nodes = s0.nodes.map(n => n.id === a.id ? set(n, { status: "unclaimed", acceptedOn: null }) : n.id === b.id ? set(n, { status: "waiting", waitingOn: "A reply", acceptedOn: "2026-10-01" }) : n.id === c.id ? set(n, { status: "blocked", acceptedOn: "2026-10-02" }) : n)
    const doneTask = { ...a, id: "t-maya-done", status: "done" as const, completedOn: "2026-10-01" }
    return {
      s: { ...s0, nodes: [...nodes, doneTask],
        extensionRequests: [{ id: "x-1", nodeId: b.id, ownerId: "maya", requestedOn: s0.today, requestedDate: addDays(s0.today, 9), previousDeadline: null, draftLink: "", reason: "", status: "pending" }],
        silenceCases: [{ id: "q-1", nodeId: c.id, ownerId: "maya", startedOn: s0.today, closedOn: null }] },
      ids: { unclaimed: a.id, waiting: b.id, blocked: c.id },
    }
  }

  it("Not claimed becomes To do; every other status stays; owner, date and version move; nobody has to claim", () => {
    const { s, ids } = busyMaya()
    const before = new Map(s.nodes.map(n => [n.id, n]))
    const done = handOver(s, "r-fin")
    const taylor = holder(done, "r-fin")!
    const moved = done.nodes.filter(n => before.get(n.id)?.ownerId === "maya" && before.get(n.id)?.status !== "done")
    for (const n of moved) {
      const old = before.get(n.id)!
      expect(n).toMatchObject({ ownerId: taylor, assignedOn: done.today, ownerVersion: (old.ownerVersion ?? 0) + 1 })
      if (n.id === ids.unclaimed) expect(n).toMatchObject({ status: "accepted", acceptedOn: done.today })
      else expect(n).toMatchObject({ status: old.status, acceptedOn: old.acceptedOn })
    }
    expect(done.nodes.find(n => n.id === ids.waiting)).toMatchObject({ status: "waiting", waitingOn: "A reply" })
    expect(done.nodes.find(n => n.id === "t-maya-done")).toEqual(before.get("t-maya-done"))
    expect(done.notifications.filter(n => n.recipientId === taylor).map(n => n.text)).toContain(`${moved.length} open tasks from Treasurer are now yours.`)
    expect(done.notifications.some(n => n.text.includes("I've got it"))).toBe(false)
    expect(done.extensionRequests.find(r => r.id === "x-1")!.status).toBe("cancelled")
    expect(done.silenceCases.find(c => c.id === "q-1")!.closedOn).toBe(done.today)
    // The new officer can update a moved task right away (no "Tap I've got it first").
    const updated = reducer(as(done, taylor), { type: "replyTask", nodeId: ids.unclaimed, reply: "working" })
    expect(updated.nodes.find(n => n.id === ids.unclaimed)!.status).toBe("in_progress")
  })

  it("one task reads in the singular", () => {
    const s0 = plain()
    const keep = s0.nodes.filter(n => n.ownerId === "maya" && n.status !== "done")[0].id
    const s = { ...s0, nodes: s0.nodes.filter(n => n.ownerId !== "maya" || n.status === "done" || n.id === keep) }
    const done = handOver(s, "r-fin")
    expect(done.notifications.some(n => n.text === "1 open task from Treasurer is now yours.")).toBe(true)
  })
})

describe("saved one-on-ones are sanitized on load", () => {
  beforeEach(() => window.localStorage.clear())
  const withMeetings = (meetings: unknown[]): DemoState => {
    const s = oldSeason(plain())
    return { ...s, handoffRoles: s.handoffRoles.map((h, i) => (i < meetings.length ? { ...h, meeting: meetings[i] } : h) as RoleHandoff) }
  }

  it("drops non-objects and bad dates, keeps good ones, and leaves everything else as it was", () => {
    const s = withMeetings(["2026-11-01", [1], { on: "2026-11-01", presidentOn: "2026-13-01", incomingOn: 5 }, { on: null, presidentOn: "2026-11-02", incomingOn: "2026-11-03" }, { presidentOn: "nope" }, null])
    const out = withSanitizedMeetings(s)
    const m = out.handoffRoles.map(h => h.meeting)
    expect(m[0]).toBeUndefined()
    expect(m[1]).toBeUndefined()
    expect(m[2]).toEqual({ on: "2026-11-01" })
    expect(m[3]).toBe(s.handoffRoles[3].meeting) // valid: the same object
    expect(m[4]).toBeUndefined()
    expect(m[5]).toBeUndefined()
    expect(out.handoffRoles.every(h => !("meeting" in h) || h.meeting !== undefined)).toBe(true)
    expect(out.handoffRoles.map(({ meeting: _m, ...rest }) => rest)).toEqual(s.handoffRoles.map(({ meeting: _m, ...rest }) => rest))
  })

  it("returns the same state when nothing is wrong, including old saves without meetings", () => {
    const old = oldSeason(plain())
    expect(withSanitizedMeetings(old)).toBe(old)
    const good = withMeetings([{ on: "2026-11-01", presidentOn: "2026-11-02" }])
    expect(withSanitizedMeetings(good)).toBe(good)
  })

  it("runs when a save is loaded, with no schema change", () => {
    const s = withMeetings([{ on: "bad", presidentOn: "2026-11-02" }, "junk"])
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...s, schemaVersion: SCHEMA_VERSION }))
    const { state, notice } = loadStateWithNotice()
    expect(notice).toBeNull()
    expect(state.schemaVersion).toBe(SCHEMA_VERSION)
    expect(state.handoffRoles[0].meeting).toEqual({ presidentOn: "2026-11-02" })
    expect("meeting" in state.handoffRoles[1]).toBe(false)
  })
})

describe("old six-step saves (contract decisions 2–3)", () => {
  beforeEach(() => window.localStorage.clear())
  /** Treasurer half-way through the six-step flow: Taylor named, an interview, an approved handbook, questions, reading, read-back, a shadow task, ticks and a check-in. */
  function sixStepSave(): DemoState {
    const s = nameTaylor(oldSeason(plain()))
    const r = rec(s)
    const shadow = s.nodes.find(n => n.ownerId === "maya" && n.status !== "done")!.id
    const old: Partial<RoleHandoff> = {
      interview: ["Reconcile after every event."], entries: [{ sourceId: "interview:r-fin:1", text: "Reconcile after every event." }],
      sources: [{ id: "interview:r-fin:1", kind: "interview", text: "Reconcile after every event." }], fingerprint: "fp", source: "Built-in", model: null,
      confirmed: true, approved: true, checks: ["confirm"], reviewed: false, startDate: s.today,
      questions: [{ id: "q:generic:wrong", text: "What went wrong?", kind: "gap", status: "answered", answer: "Late receipts." }],
      reading: { Calendar: "got" }, readBack: { answers: ["a", "b", "c"], flags: [{ flagged: true, resolved: false }, { flagged: false, resolved: false }, { flagged: false, resolved: false }] },
      shadowNodeId: shadow, reviews: [{ day: 7, on: s.today, clarity: 4, confidence: 3, welcome: 5, missing: "", accepted: false }],
    }
    return { ...s, handoffRoles: s.handoffRoles.map(h => h === r ? { ...h, ...old } : h) }
  }

  it("the removed six-step actions change nothing", () => {
    const s = sixStepSave()
    const removed = ["start", "roleDate", "interview", "draft", "confirm", "approve", "check", "answerQuestion", "readSection", "readBack", "resolveReadBack", "startShadow", "review", "acceptReview"]
    const payload = { roleId: "r-fin", from: s.today, to: "2026-11-21", date: s.today, lines: ["x"], raw: { entries: [] }, fingerprint: "fp", model: null, source: "t", itemId: "confirm", id: "q:generic:wrong", answer: "x", section: "Calendar", mark: "got", answers: ["a", "b", "c"], index: 0, add: true, day: 7, clarity: 3, confidence: 3, welcome: 3, missing: "" }
    for (const kind of removed) for (const viewer of ["alex", "maya", incomingFor(s, "r-fin")!]) {
      const v = as(s, viewer)
      expect(act(v, { ...payload, kind } as unknown as HandoffAction)).toEqual(v)
    }
  })

  it("loads with every old field untouched and shows the five steps from its data", () => {
    const saved = sixStepSave()
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...saved, schemaVersion: SCHEMA_VERSION }))
    const { state, notice } = loadStateWithNotice()
    expect(notice).toBeNull()
    expect(state.handoffRoles).toEqual(saved.handoffRoles)
    const steps = handoverSteps(as(state, "alex"), "r-fin")
    expect(steps.map(x => [x.id, x.done, x.locked])).toEqual([["name", true, false], ["read", false, false], ["cards", false, true], ["meet", false, true], ["handover", false, true]])
    // The approved handbook no longer counts for anything: the handover still needs steps 2–4.
    expect(handoverBlockers(as(state, "alex"), "r-fin").length).toBeGreaterThan(0)
    const done = handOver(as(state, "alex"), "r-fin")
    const { meeting: _m, ...kept } = rec(done)
    const { meeting: _none, ...before } = rec(saved)
    expect(kept).toEqual({ ...before, completed: true, completedOn: done.today })
  })

  it("a save finished in the six-step flow shows all five steps done", () => {
    const s = sixStepSave()
    const finished = { ...s, handoffRoles: s.handoffRoles.map(h => h.roleId === "r-fin" ? { ...h, completed: true, completedOn: s.today } : h) }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...finished, schemaVersion: SCHEMA_VERSION }))
    const { state } = loadStateWithNotice()
    expect(handoverSteps(as(state, "alex"), "r-fin").every(x => x.done)).toBe(true)
  })
})

describe("activity record: named, met and completed", () => {
  const steps = (prev: DemoState, next: DemoState) => deriveActivity(prev, next, { type: "handoffAction" }, prev.viewerId).filter(e => e.kind === "handoff.step")

  it("records each five-step milestone once, with IDs only", () => {
    const s0 = plain()
    const named = nameTaylor(s0), who = incomingFor(named, "r-fin")!
    expect(steps(s0, named)).toEqual([expect.objectContaining({ actorId: "alex", personIds: ["maya", who], facts: { roleId: "r-fin", step: "named" } })])
    const talked = act(learnedAll(named, who), { kind: "meetDone", roleId: "r-fin" })
    expect(steps(learnedAll(named, who), talked)).toEqual([]) // only half of the one-on-one
    const met = act(as(talked, who), { kind: "meetConfirm", roleId: "r-fin" })
    expect(steps(talked, met).map(e => e.facts)).toEqual([{ roleId: "r-fin", step: "met" }])
    const done = act(as(met, "alex"), { kind: "complete", roleId: "r-fin" })
    expect(steps(as(met, "alex"), done).map(e => e.facts)).toEqual([{ roleId: "r-fin", step: "completed" }])
    // The reducer writes the same facts into the saved record.
    expect(done.activity?.filter(e => e.kind === "handoff.step").map(e => e.facts?.step)).toEqual(["named", "met", "completed"])
    expect(JSON.stringify(done.activity?.filter(e => e.kind === "handoff.step"))).not.toContain("Taylor")
  })
})
