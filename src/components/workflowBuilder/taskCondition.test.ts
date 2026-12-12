import { describe, expect, it } from "vitest"
import type { StepTemplate } from "../../data/types"
import { templateQuestions, workflowQuestionCatalog, workflowQuestionSettingsError } from "../../engine/eventQuestions"
import type { BuilderSnapshot } from "./model"
import { deleteQuestion, fixedQuestionTasks, keptConditionTasks, questionTasks, restoreQuestion } from "./taskCondition"

const step = (key: string, extra: Partial<StepTemplate> = {}): StepTemplate => ({ key, title: `Task ${key}`, fn: "programs", phase: "prepare", estDays: 1, tier: "light", why: "Fictional step.", source: "Created by the club", custom: true, placement: { branchId: "main", order: 0 }, stepKind: "situation", ...extra })
/** A fictional club workflow: food tasks on their own, in a food lane and on USG food, one custom question and one RSVP task. */
const base: BuilderSnapshot = {
  stepTeams: {},
  customConditions: [{ id: "cc-1", label: "Livestreamed" }],
  branches: [{ id: "glow", title: "Glow sticks", order: 0, side: "before_event", conditions: ["food"] }],
  steps: [
    step("a", { cond: "food" }),
    step("b", { placement: { branchId: "glow", order: 2 } }),
    step("c", { cond: "usgFood" }),
    step("d", { customCond: "cc-1" }),
    step("e", { cond: "rsvp", customCond: "cc-1" }),
    step("f", { stepKind: "core" }),
  ],
}
const keyed = (snapshot: BuilderSnapshot) => Object.fromEntries(snapshot.steps.map(item => [item.key, item]))

describe("Manage conditions: tasks that use a question", () => {
  it("finds tasks through their own condition, their lane's condition, or a custom question", () => {
    expect(questionTasks(base, "custom", "food").map(item => item.key)).toEqual(["a", "b", "c"])
    expect(questionTasks(base, "custom", "funding").map(item => item.key)).toEqual(["c"])
    expect(questionTasks(base, "custom", "custom:cc-1").map(item => item.key)).toEqual(["d", "e"])
    expect(questionTasks(base, "custom", "travel")).toEqual([])
  })
})

describe("Manage conditions: deleting a built-in question", () => {
  it("hides it in this workflow and makes its tasks apply to every event", () => {
    const next = deleteQuestion(base, "custom", "food", "always")
    const steps = keyed(next)
    expect(steps.a.cond).toBeUndefined()
    expect(steps.a.stepKind).toBe("core")
    // The lane asks about food, so its task joins the main flow and keeps its order.
    expect(steps.b.placement).toEqual({ branchId: "main", order: 2 })
    expect(steps.c.cond).toBeUndefined()
    expect(steps.d).toEqual(base.steps[3])
    expect(steps.e).toEqual(base.steps[4])
    expect(next.eventQuestionSettings?.find(row => row.id === "food")).toEqual({ id: "food", common: true, removed: true })
    expect(workflowQuestionSettingsError(next)).toBeNull()
    expect(workflowQuestionCatalog(next).find(question => question.id === "food")?.removed).toBe(true)
    expect(templateQuestions({ ...next, kind: "custom" }).workflow.map(question => question.id)).not.toContain("food")
    // The saved template before the delete is untouched.
    expect(base.steps[0].cond).toBe("food")
  })
  it("moves its tasks to another built-in or custom question", () => {
    const travel = keyed(deleteQuestion(base, "custom", "food", "condition:travel"))
    expect([travel.a.cond, travel.b.cond, travel.c.cond]).toEqual(["travel", "travel", "travel"])
    expect(travel.a.stepKind).toBe("situation")
    const custom = keyed(deleteQuestion(base, "custom", "food", "custom:cc-1"))
    expect(custom.a).toMatchObject({ customCond: "cc-1" })
    expect(custom.a.cond).toBeUndefined()
  })
  it("is asked again if a task uses it later, and Add question with its name restores it", () => {
    const deleted = deleteQuestion(base, "custom", "funding", "always")
    const reused = { ...deleted, steps: [...deleted.steps, step("g", { cond: "funding" })] }
    expect(templateQuestions({ ...reused, kind: "custom" }).workflow.map(question => question.id)).toContain("funding")
    const restored = restoreQuestion(deleted, " need funding or reimbursement? ")
    expect(restored?.eventQuestionSettings?.find(row => row.id === "funding")).toEqual({ id: "funding", common: true })
    expect(restoreQuestion(base, "Food")).toBeNull()
  })
  it("keeps a task's other custom question instead of replacing it", () => {
    const withTwo = { ...base, customConditions: [...base.customConditions!, { id: "cc-2", label: "Outdoors" }],
      steps: [...base.steps, step("g", { cond: "food", customCond: "cc-2" })] }
    const next = keyed(deleteQuestion(withTwo, "custom", "food", "custom:cc-1"))
    expect(next.a.customCond).toBe("cc-1")
    expect(next.g.customCond).toBe("cc-2")
    expect(next.g.cond).toBeUndefined()
    expect(keptConditionTasks(withTwo, "custom", "food", "custom:cc-1").map(item => item.key)).toEqual(["g"])
    // With "always", the tasks that keep another condition are the ones that do not apply to every event.
    expect(keptConditionTasks(withTwo, "custom", "food", "always").map(item => item.key)).toEqual(["g"])
  })
  it("keeps the other condition of a lane that asked two questions when its task leaves the lane", () => {
    const lanes = { ...base, branches: [{ id: "show", title: "Show night", order: 0, side: "before_event" as const, conditions: ["food" as const, "speaker" as const] }],
      steps: [step("h", { placement: { branchId: "show", order: 1 } })] }
    const next = keyed(deleteQuestion(lanes, "custom", "food", "always"))
    expect(next.h).toMatchObject({ placement: { branchId: "main", order: 1 }, cond: "speaker", stepKind: "situation" })
    // The lane's other condition fills the task's built-in place, so a built-in replacement cannot take it.
    expect(keptConditionTasks(lanes, "custom", "food", "condition:travel").map(item => item.key)).toEqual(["h"])
    expect(keyed(deleteQuestion(lanes, "custom", "food", "custom:cc-1")).h).toMatchObject({ cond: "speaker", customCond: "cc-1" })
  })
  it("cannot be deleted while a school-required task uses it", () => {
    const school = { ...base, steps: [...base.steps, step("asu", { cond: "food", ruleIds: ["R01"] })] }
    expect(fixedQuestionTasks(school, "custom", "food").map(item => item.key)).toEqual(["asu"])
    expect(deleteQuestion(school, "custom", "food", "always")).toBe(school)
  })
})

describe("Manage conditions: deleting a custom question", () => {
  it("removes it from the template and reassigns its tasks", () => {
    const next = deleteQuestion(base, "custom", "custom:cc-1", "condition:media")
    expect(next.customConditions).toEqual([])
    expect(next.eventQuestionSettings?.some(row => row.id === "custom:cc-1")).toBe(false)
    const steps = keyed(next)
    expect(steps.d).toMatchObject({ cond: "media" })
    expect(steps.d.customCond).toBeUndefined()
    // Task e's own RSVP condition has nothing to do with the deleted question, so it stays instead of being replaced.
    expect(steps.e).toMatchObject({ cond: "rsvp", stepKind: "situation" })
    expect(steps.e.customCond).toBeUndefined()
    expect(keptConditionTasks(base, "custom", "custom:cc-1", "condition:media").map(item => item.key)).toEqual(["e"])
    const always = keyed(deleteQuestion(base, "custom", "custom:cc-1", "always"))
    expect(always.d.customCond).toBeUndefined()
    expect(always.d.stepKind).toBe("core")
    // A task's other condition stays when its custom question goes.
    expect(always.e).toMatchObject({ cond: "rsvp", stepKind: "situation" })
    expect(always.e.customCond).toBeUndefined()
  })
  it("ignores an unknown question", () => {
    expect(deleteQuestion(base, "custom", "custom:cc-9", "always")).toBe(base)
    expect(deleteQuestion(base, "custom", "venue", "always")).toBe(base)
  })
})

describe("question settings validation", () => {
  it("accepts removed only as true on a built-in question", () => {
    const customConditions = [{ id: "cc-1", label: "Livestreamed" }]
    expect(workflowQuestionSettingsError({ customConditions, eventQuestionSettings: [{ id: "food", common: true, removed: true }] })).toBeNull()
    expect(workflowQuestionSettingsError({ customConditions, eventQuestionSettings: [{ id: "custom:cc-1", common: true, removed: true }] })).toBeTruthy()
    expect(workflowQuestionSettingsError({ customConditions, eventQuestionSettings: [{ id: "food", common: true, removed: false as unknown as true }] })).toBeTruthy()
  })
})
