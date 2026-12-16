import { describe, expect, it } from "vitest"
import type { StepTemplate, WorkflowBranch } from "../../data/types"
import { seedDemo } from "../../data/seed"
import { checkWorkflow, presetSteps } from "../../engine/workflow"
import { builderDeletionReason, createBuilderStep, deleteBuilderStep, editError, graphError, insertTeamBuilderStep, type BuilderSnapshot } from "./model"
const ROLES = seedDemo().roles

const branch: WorkflowBranch = { id: "speaker", title: "Speaker", order: 0, side: "before_event", conditions: ["speaker", "travel"] }
const task = (key: string, dependsOn: string[] = []): StepTemplate => ({ key, title: key, fn: "programs", ownerRoleId: "r-events", phase: "prepare", stepKind: "situation", cond: "speaker", placement: { branchId: "speaker", order: 0 }, estDays: 2, tier: "light", dependsOn, why: "Instructions", source: "Test", custom: true, anchor: { kind: "target", days: 7, unit: "calendar", label: "Human target" } })
const snapshot = (): BuilderSnapshot => ({ steps: [task("A"), task("B", ["A"]), task("C", ["B"])], branches: [branch], stepTeams: { A: "team-1", B: "team-1", C: "team-2" } })

describe("workflow editor graph operations", () => {
  it("rejects cycles and dangling references", () => {
    expect(graphError([task("A", ["B"]), task("B", ["A"])])).toContain("loop")
    expect(graphError([task("A", ["missing"])])).toContain("no longer exists")
  })

  it("keeps downstream work connected when a removable step is deleted", () => {
    const result = deleteBuilderStep(snapshot(), "B")
    expect(result.steps.find(step => step.key === "C")?.dependsOn).toEqual(["A"])
    expect(result.stepTeams.B).toBeUndefined()
    expect(builderDeletionReason(task("finalcheck"), "custom")).toBeNull()
  })

  it("lets the preset remove its organization core steps but never an ASU step or one an ASU step waits for", () => {
    for (const key of ["finalcheck", "checkin", "headcount", "plan"]) expect(builderDeletionReason(task(key), "standard")).toBeNull()
    const school = { ...task("registry", ["venuechoice"]), ruleIds: ["R01"] }
    expect(builderDeletionReason(school, "standard")).toContain("Event Registry guidelines")
    expect(builderDeletionReason(school, "custom")).toContain("Event Registry guidelines")
    const steps = [task("venuechoice"), school]
    expect(builderDeletionReason(steps[0], "standard", steps)).toBe("A school-required step waits for this step.")
    expect(builderDeletionReason(steps[0], "custom", steps)).toBe("A school-required step waits for this step.")
  })

  it("accepts removing a preset core step in the template editor while ASU steps stay protected", () => {
    const preset = presetSteps()
    const before = { steps: preset, stepTeams: {} }
    expect(editError(before, deleteBuilderStep(before, "checkin"), "standard", ROLES)).toBeNull()
    expect(editError(before, deleteBuilderStep(before, "finalcheck"), "standard", ROLES)).toBeNull()
    expect(editError(before, deleteBuilderStep(before, "registry"), "standard", ROLES)).toContain("ASU rule")
    // Other callers keep the old rule: every organization core step is required.
    expect(checkWorkflow(deleteBuilderStep(before, "checkin").steps, ROLES).some(issue => issue.level === "blocked" && issue.key === "checkin")).toBe(true)
  })

  it("generates opaque 36-character step identifiers independently of titles", () => {
    const a = createBuilderStep("Same name"), b = createBuilderStep("Same name")
    expect(a.key).toHaveLength(36)
    expect(a.key).not.toBe(b.key)
    expect(a.key).not.toContain("Same")
  })

})

describe("explicit team ordering", () => {
  it("inserts before a cross-team merge in the clicked team, keeping all external handoffs", () => {
    const current = snapshot()
    current.steps = [task("a"), task("b"), { ...task("merge", ["a", "b"]), stepKind: "core", cond: undefined, placement: { branchId: "main", order: 1 } }]
    current.stepTeams = { a: "ops", b: "marketing", merge: "leadership" }
    const result = insertTeamBuilderStep(current, "merge", "before", "new")
    expect(result.stepTeams.new).toBe("leadership")
    expect(result.steps.find(step => step.key === "new")).toMatchObject({ stepKind: "core", placement: { branchId: "main" }, dependsOn: ["a", "b"] })
    expect(result.steps.find(step => step.key === "merge")?.dependsOn).toEqual(["a", "b", "new"])
  })

})
