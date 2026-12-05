import { describe, expect, it } from "vitest"
import type { StepTemplate } from "../../data/types"
import { adoptDeadlineGroups } from "../../engine/deadlineGroups"
import { createWorkflowMilestoneGraph } from "../../engine/workflowMilestones"
import type { BuilderSnapshot } from "./model"
import { groupWaitOptions, LATER_REASON, LOOP_REASON, waitMatches, waitOptions } from "./waitsFor"

const step = (key: string, days: number, dependsOn: string[] = []): StepTemplate => ({ key, title: key, fn: "programs", ownerRoleId: null, phase: "prepare", estDays: 1, tier: "light", dependsOn, why: "", source: "Test", custom: true, anchor: { kind: "target", days, unit: "calendar", label: "Target" } })
const teams = [{ id: "ops", name: "Operations" }, { id: "fin", name: "Finance" }]
function snapshot(): BuilderSnapshot {
  const steps = [step("Budget", 30), step("Room", 30), step("Food", 14, ["Budget"]), step("Check", 7), step("Photos", -7)]
  const stepTeams = { Budget: "fin", Room: "ops", Food: "fin", Check: "ops", Photos: "ops" }
  const adoption = adoptDeadlineGroups(steps, createWorkflowMilestoneGraph(steps, stepTeams))
  return { steps: adoption.steps, stepTeams, milestoneGraph: adoption.graph }
}

describe("Waits for options (DECISIONS §6b)", () => {
  it("lists other tasks by deadline then team order, with loops and later tasks disabled with the reason", () => {
    const options = waitOptions(snapshot(), "Budget", teams, "2027-03-18")
    expect(options.map(option => [option.title, option.teamName, option.groupLabel, option.reason])).toEqual([
      ["Room", "Operations", "T−30 · Feb 16", null],
      ["Food", "Finance", "T−14 · Mar 4", LOOP_REASON],
      ["Check", "Operations", "T−7 · Mar 11", LATER_REASON],
      ["Photos", "Operations", "T+7 · Mar 25", LATER_REASON],
    ])
    expect(groupWaitOptions(options).map(group => group.options.length)).toEqual([1, 1, 1, 1])
    // Tasks it already waits for are not offered again.
    expect(waitOptions(snapshot(), "Food", teams, "2027-03-18").map(option => option.title)).not.toContain("Budget")
  })

  it("matches every typed word against title, team and deadline, with either minus sign", () => {
    const [room] = waitOptions(snapshot(), "Check", teams, "2027-03-18")
    expect(waitMatches(room, "oper t-30")).toBe(true)
    expect(waitMatches(room, "T−30 ROOM")).toBe(true)
    expect(waitMatches(room, "feb 16")).toBe(true)
    expect(waitMatches(room, "finance")).toBe(false)
  })
})
