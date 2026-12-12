import { describe, expect, it } from "vitest"
import { walkthroughEnabled } from "../onboarding/gate/enabled"
import { FLOWS, stepAt } from "../onboarding/engine/flows"

describe("walkthrough switch", () => {
  it("is off unless the build or the link turns it on", () => {
    expect(walkthroughEnabled({})).toBe(false)
    expect(walkthroughEnabled({ buildFlag: "false", windowSearch: "", routerSearch: "" })).toBe(false)
    expect(walkthroughEnabled({ windowSearch: "?walkthrough=0" })).toBe(false)
  })
  it("reads the flag before the # (what a normal link looks like) and after it", () => {
    expect(walkthroughEnabled({ windowSearch: "?walkthrough=1" })).toBe(true)
    expect(walkthroughEnabled({ routerSearch: "?walkthrough=1" })).toBe(true)
    expect(walkthroughEnabled({ buildFlag: "true" })).toBe(true)
  })
})

describe("walkthrough flows", () => {
  it("gives every step a unique id and path, and maps each path back to its step", () => {
    for (const [flow, steps] of Object.entries(FLOWS)) {
      expect(new Set(steps.map(s => s.id)).size).toBe(steps.length)
      expect(new Set(steps.map(s => s.path)).size).toBe(steps.length)
      steps.forEach((s, i) => expect(stepAt(`/welcome/${s.path}`)).toEqual({ flow, index: i }))
    }
    expect(stepAt("/welcome")).toBeNull()
    expect(stepAt("/welcome/classic")).toBeNull()
  })
  it("ob-7 with Availability and Reminders (2026-12-12): nine founder screens and four member screens, in this order (Busy weeks removed 2026-12-05)", () => {
    expect(FLOWS.founder.map(s => s.id)).toEqual(["founder.name", "founder.mission", "founder.start", "founder.groups", "founder.team", "founder.availability", "founder.reminders", "founder.invite", "founder.ready"])
    // The progress chain groups the founder screens into Club, Team and Invite; Ready shows the three stages done.
    expect(FLOWS.founder.map(s => s.section ?? "-")).toEqual(["club", "club", "team", "team", "team", "team", "team", "invite", "-"])
    expect(FLOWS.member.map(s => s.id)).toEqual(["member.invitation", "member.reminders", "member.availability", "member.done"])
    for (const old of ["founder/constitution", "founder/goals", "founder/first-event", "founder/confirm", "member/you", "member/about", "member/busy-weeks"]) expect(stepAt(`/welcome/${old}`), old).toBeNull()
  })
  it("never lets a required step be optional: Team (it finishes setup), Availability, Reminders, Invite and the member Invitation, Reminders, Availability, Done are required", () => {
    const required = ["founder.team", "founder.availability", "founder.reminders", "founder.invite", "member.invitation", "member.reminders", "member.availability", "member.done"]
    for (const id of required) expect(Object.values(FLOWS).flat().find(s => s.id === id)?.optional).toBe(false)
  })
  it("has no screen to skip: since ob-7 no founder screen, and since 2026-12-05 no member screen (Busy weeks, the one that could, is gone)", () => {
    expect(FLOWS.member.filter(s => s.optional)).toEqual([])
    expect(FLOWS.founder.filter(s => s.optional)).toEqual([])
  })
})
