import { describe, expect, it } from "vitest"
import { resolveTeamTaskOwners, withTeamDefaultForUnsetOwners } from "../../data/teamTaskOwner"
import type { StepTemplate } from "../../data/types"
import { seedDemo } from "../../data/seed"
import type { BuilderSnapshot } from "./model"
import { ownerContext, ownerGroups, ownerOptionLabel, teamDefaultOwner, withTeamOwners } from "./teamOwner"

const seeded = seedDemo(undefined, "v2")
const state = { ...seeded, org: { ...seeded.org, workflowTeams: [{ id: "ops", name: "Operations", leadRoleId: "r-events" }, { id: "fin", name: "Finance" }, { id: "empty", name: "Empty" }], workflowRoleTeams: { "r-events": "ops", "r-sec": "ops", "r-fin": "fin", "r-mkt": "fin" } } }
const context = ownerContext(state, [{ id: "ops", name: "Operations" }, { id: "fin", name: "Finance" }, { id: "empty", name: "Empty" }])
const step = (key: string, ownerRoleId: string | null): StepTemplate => ({ key, title: key, fn: "programs", ownerRoleId, phase: "prepare", estDays: 1, tier: "light", dependsOn: [], why: "", source: "Test" })
const snap = (steps: StepTemplate[], stepTeams: Record<string, string>): BuilderSnapshot => ({ steps, stepTeams })

describe("team default owner (DECISIONS §6a)", () => {
  it("is the team's lead role, else its first role, else nobody; an event's teams take today's lead", () => {
    expect(teamDefaultOwner(context, "ops")).toEqual({ roleId: "r-events", hasLead: true })
    expect(teamDefaultOwner(context, "fin")).toEqual({ roleId: "r-fin", hasLead: false })
    expect(teamDefaultOwner(context, "empty")).toEqual({ roleId: null, hasLead: false })
    expect(teamDefaultOwner(context, undefined)).toEqual({ roleId: null, hasLead: false })
    // A lead role that no longer exists falls back to the first role.
    const gone = ownerContext({ ...state, org: { ...state.org, workflowTeams: [{ id: "ops", name: "Operations", leadRoleId: "r-deleted" }] } }, [{ id: "ops", name: "Operations" }])
    expect(teamDefaultOwner(gone, "ops")).toEqual({ roleId: "r-events", hasLead: false })
  })

  it("marks newly authored team tasks and resolves eligible event leads, club leads, and staffed fallbacks", () => {
    const next = withTeamOwners(snap([], {}), snap([step("a", null), step("b", "r-sec"), step("c", null)], { a: "fin", b: "ops", c: "empty" }), context)
    expect(next.steps.map(item => [item.ownerRoleId, item.teamDefaultOwner])).toEqual([[null, true], [null, true], [null, true]])
    expect(resolveTeamTaskOwners(state, next.steps, next.stepTeams, { fin: "sam" }).map(item => item.ownerRoleId)).toEqual(["r-mkt", "r-events", null])
    const stale = { ...state, people: state.people.map(person => person.id === "jordan" ? { ...person, leftOn: state.today } : person) }
    expect(resolveTeamTaskOwners(stale, next.steps, next.stepTeams).map(item => item.ownerRoleId)).toEqual(["r-fin", "r-sec", null])
  })

  it("preserves explicit owners even if they match the old team's current lead", () => {
    const before = snap([step("fixed", "r-events"), { ...step("dynamic", null), teamDefaultOwner: true }], { fixed: "ops", dynamic: "ops" })
    const moved = snap(before.steps, { fixed: "fin", dynamic: "fin" })
    expect(withTeamOwners(before, moved, context)).toBe(moved)
    expect(resolveTeamTaskOwners(state, moved.steps, moved.stepTeams).map(item => item.ownerRoleId)).toEqual(["r-events", "r-fin"])
  })

  it("at event creation, a team task with no owner follows the team default; fixed owners and teamless tasks stay", () => {
    const steps = [step("unset", null), { ...step("missing", null), ownerRoleId: undefined }, step("fixed", "r-sec"), step("teamless", null)]
    const marked = withTeamDefaultForUnsetOwners(steps, { unset: "fin", missing: "ops", fixed: "fin" })
    expect(marked.map(item => [item.key, item.ownerRoleId ?? null, item.teamDefaultOwner ?? false])).toEqual([["unset", null, true], ["missing", null, true], ["fixed", "r-sec", false], ["teamless", null, false]])
    expect(marked[2]).toBe(steps[2])
  })

  it("labels each choice with the person and the role, grouped by team", () => {
    expect(ownerOptionLabel(state, "r-events")).toBe("Jordan Patel (Events lead)")
    const open = { ...state, roles: state.roles.map(role => role.id === "r-sec" ? { ...role, holderId: null } : role) }
    expect(ownerOptionLabel(open, "r-sec")).toBe("Open seat (Secretary)")
    expect(ownerGroups(context)).toEqual([{ label: "Operations", roleIds: ["r-events", "r-sec"] }, { label: "Finance", roleIds: ["r-fin", "r-mkt"] }, { label: "Other roles", roleIds: ["r-pres"] }])
    // A task's own team comes first; the rest keep team order.
    expect(ownerGroups(context, "fin").map(group => group.label)).toEqual(["Finance", "Operations", "Other roles"])
  })
})
