import { describe, expect, it } from "vitest"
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

  it("gives a new task with no owner its team's default, and keeps an owner it came with", () => {
    const before = snap([], {})
    const next = withTeamOwners(before, snap([step("a", null), step("b", "r-sec"), step("c", null)], { a: "fin", b: "ops" }), context)
    expect(next.steps.map(item => [item.ownerRoleId, item.fn])).toEqual([["r-fin", "finance"], ["r-sec", "programs"], [null, "programs"]])
  })

  it("re-defaults a moved task only while it still has the old team's default and this edit did not pick an owner", () => {
    const before = snap([step("lead", "r-events"), step("picked", "r-sec"), step("empty", null), step("both", "r-events")], { lead: "ops", picked: "ops", empty: "ops", both: "ops" })
    const moved = snap([step("lead", "r-events"), step("picked", "r-sec"), step("empty", null), step("both", "r-mkt")], { lead: "fin", picked: "fin", empty: "fin", both: "fin" })
    expect(withTeamOwners(before, moved, context).steps.map(item => item.ownerRoleId)).toEqual(["r-fin", "r-sec", null, "r-mkt"])
    // Nothing changes when no team changed.
    expect(withTeamOwners(before, before, context)).toBe(before)
  })

  it("labels each choice with the person and the role, grouped by team", () => {
    expect(ownerOptionLabel(state, "r-events")).toBe("Jordan Patel (Events lead)")
    const open = { ...state, roles: state.roles.map(role => role.id === "r-sec" ? { ...role, holderId: null } : role) }
    expect(ownerOptionLabel(open, "r-sec")).toBe("Open seat (Secretary)")
    expect(ownerGroups(context)).toEqual([{ label: "Operations", roleIds: ["r-events", "r-sec"] }, { label: "Finance", roleIds: ["r-fin", "r-mkt"] }, { label: "Other roles", roleIds: ["r-pres"] }])
  })
})
