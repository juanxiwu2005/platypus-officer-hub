import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { afterJoinPath } from "../lib/handoverLanding"
import { act, as } from "./handoverHelpers"
import type { DemoState } from "../data/types"

/** The named next officer's join (Juanxi 2026-12-12): where the welcome ends, and Undo after they joined. */
const plain = (): DemoState => as({ ...seedDemo(), handoff: null, handoffRoles: [] }, "alex")
const named = () => {
  const s = act(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example", email: "taylor@example.test" } })
  return { s, taylor: s.people.find(p => p.incomingFor === "r-fin")!.id }
}

describe("after the member welcome", () => {
  it("a named next officer lands on their role's handover page; everyone else on their tasks", () => {
    const { s, taylor } = named()
    expect(afterJoinPath(s, taylor)).toBe("/handoff/r-fin")
    expect(afterJoinPath(s, "maya")).toBe("/tasks")
    expect(afterJoinPath(s, "nobody")).toBe("/tasks")
  })

  it("a handover that is finished or undone no longer sends them there", () => {
    const { s, taylor } = named()
    const done = { ...s, handoffRoles: s.handoffRoles.map(h => h.roleId === "r-fin" ? { ...h, completed: true } : h) }
    expect(afterJoinPath(done, taylor)).toBe("/tasks")
  })
})

describe("Undo after the next officer joined", () => {
  it("keeps a next officer who finished joining, and never touches their email", () => {
    const { s, taylor } = named()
    const joined = { ...s, people: s.people.map(p => p.id === taylor ? { ...p, setupCompletedOn: s.today } : p) }
    const after = act(joined, { kind: "clearIncoming", roleId: "r-fin" })
    expect(after).toEqual(joined)
    expect(after.people.find(p => p.id === taylor)?.email).toBe("taylor@example.test")
  })

  it("still undoes a next officer who has not joined", () => {
    const { s, taylor } = named()
    const after = act(s, { kind: "clearIncoming", roleId: "r-fin" })
    expect(after.people.some(p => p.id === taylor)).toBe(false)
  })
})
