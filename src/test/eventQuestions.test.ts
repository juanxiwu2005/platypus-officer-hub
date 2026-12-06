import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import type { DemoState, Event, StepTemplate, WorkflowTemplateContent, WorkflowTemplateDraft } from "../data/types"
import { findWorkflowTemplateVersion, instantiateWorkflowTemplate, newWorkflowTemplate, publishWorkflowTemplate, saveWorkflowTemplateDraft, workflowTemplateDraftError } from "../data/workflowTemplates"
import { sanitizeOps } from "../lib/commands"
import { MAX_CUSTOM_CONDITIONS, addCustomCondition, answerQuestion, conditionOptions, customConditionsError, eventTaskPlan, normalizeAnswers, questionValue, removeCustomCondition, renameCustomCondition, stepRequired, templateQuestions, type IntakeAnswers } from "../engine/eventQuestions"
import { EVENT_STEPS } from "../engine/playbooks"

/* New event questions (owner decision, Dec 3 2026). All templates, events and names here are fictional. */

const step = (key: string, title: string, extra: Partial<StepTemplate> = {}): StepTemplate => ({ key, title, fn: "programs", phase: "prepare", estDays: 1, tier: "light", why: "Fictional step.", source: "Created by the club", custom: true, ...extra })
/** A fictional custom workflow: one ASU food task, one approval and one task on the template's own "Livestreamed" condition. */
const steps: StepTemplate[] = [
  step("t-plan", "Sketch the stargazing night"),
  step("t-foodex", "Food exception for the cocoa cart", { cond: "externalFood", ruleIds: ["R06"], dependsOn: ["t-plan"] }),
  step("t-cocoa", "Order cocoa", { dependsOn: ["t-foodex"] }),
  step("t-stream", "Set up the telescope stream", { customCond: "cc-1", dependsOn: ["t-plan"] }),
  step("t-streamcheck", "Test the stream link", { dependsOn: ["t-stream"] }),
  step("t-approve", "Budget approval for blankets", { cond: "funding", dependsOn: ["t-plan"] }),
  step("t-buy", "Buy blankets", { dependsOn: ["t-approve"] }),
]
const content: WorkflowTemplateContent = { name: "Stargazing night", kind: "custom", steps, customConditions: [{ id: "cc-1", label: "Livestreamed" }] }
const event = (patch: Partial<Event> = {}): Event => ({ id: "fictional-night", name: "Stargazing night", date: "2027-04-10", type: "social", headcount: 40, venue: "campus", food: "none", funding: "none", speaker: false, checks: {}, goalId: null, playbookId: "custom", ...patch })
const answers = (patch: Partial<IntakeAnswers> = {}): IntakeAnswers => ({ headcount: 40, venue: "campus", food: "none", funding: "none", speaker: false, checks: {}, customChecks: {}, ...patch })
const ids = (list: { id: string }[]) => list.map(item => item.id)
const keys = (list: { key: string }[]) => list.map(item => item.key)

describe("templateQuestions", () => {
  it("asks only the facts the version uses, each once, and keeps the ASU requirements in their own fixed section", () => {
    const questions = templateQuestions(content)
    expect(ids(questions.workflow)).toEqual(["food", "funding", "custom:cc-1"])
    expect(questions.workflow.find(question => question.id === "food")).toMatchObject({ kind: "select", options: expect.arrayContaining([{ value: "offsite", label: "Outside caterer" }]) })
    expect(questions.workflow.find(question => question.id === "funding")).toMatchObject({ kind: "boolean", label: "Need funding or reimbursement" })
    expect(questions.workflow.at(-1)).toMatchObject({ label: "Livestreamed", kind: "boolean" })
    expect(ids(questions.school)).toEqual(["venue", "advisor", "prize", "safety", "alcohol", "drone", "schoolApproval"])
  })
  it("maps derived conditions to their facts and never repeats a school question in the workflow section", () => {
    const derived = templateQuestions({ ...content, steps: [
      step("a", "Meet the guest", { cond: "externalGuest" }), step("b", "Guest parking", { cond: "speaker" }),
      step("c", "USG food request", { cond: "usgFood" }), step("d", "Risk review", { cond: "large" }), step("e", "Alcohol permit", { cond: "alcohol" }),
      step("f", "Room booking", { cond: "campus" }),
    ] })
    expect(ids(derived.workflow)).toEqual(["food", "funding", "speaker", "partner", "travel", "outdoor"])
    // usgFood needs whether there is food, not who provides it, and the funding source.
    expect(derived.workflow[0].options?.map(option => option.value)).toEqual(["no", "yes"])
    expect(derived.workflow[1]).toMatchObject({ kind: "select", label: "Funding" })
    expect(ids(derived.school)).toEqual(["venue", "advisor", "prize", "safety", "alcohol", "drone", "schoolApproval"])
  })
  it("counts branch conditions but not unused custom conditions, and ignores conditions on a standard template's core tasks", () => {
    const branched = templateQuestions({ ...content, customConditions: [...content.customConditions!, { id: "cc-2", label: "Rain plan" }], steps: [step("a", "Branch task", { placement: { branchId: "glow", order: 0 } })], branches: [{ id: "glow", title: "Glow sticks", order: 0, side: "before_event", conditions: ["rsvp"] }] })
    expect(ids(branched.workflow)).toEqual(["rsvp"])
    const standard = templateQuestions({ kind: "standard", steps: [{ ...EVENT_STEPS.find(item => item.key === "plan")!, cond: "media" }] })
    expect(standard.workflow).toEqual([])
    // §11.5 (2026-12-05): a core task's own condition still does not count, but the purchasing chain's funding condition does.
    const chain = templateQuestions({ kind: "standard", steps: [{ ...EVENT_STEPS.find(item => item.key === "budget")!, cond: "media" }] })
    expect(ids(chain.workflow)).toEqual(["funding"])
  })
  it("asks the standard preset's questions without a separate Food dropdown on top of the food question", () => {
    const questions = templateQuestions({ kind: "standard", steps: EVENT_STEPS })
    // Funding is asked since §11.5 (2026-12-05): the purchasing chain is made only when the event needs funding.
    expect(ids(questions.workflow)).toEqual(["food", "funding", "speaker", "partner", "access", "rsvp"])
    expect(questions.workflow.filter(question => question.label === "Food")).toHaveLength(1)
  })
})

describe("answers", () => {
  const questions = templateQuestions(content)
  const food = questions.workflow.find(question => question.id === "food")!, funding = questions.workflow.find(question => question.id === "funding")!
  const live = questions.workflow.find(question => question.id === "custom:cc-1")!
  it("the food answer sets the food facts together", () => {
    const caterer = answerQuestion(answers(), food, "offsite")
    expect(caterer).toMatchObject({ food: "offsite", checks: { food: true, externalFood: true, onsiteFood: false } })
    expect(questionValue(food, caterer)).toBe("offsite")
    expect(answerQuestion(caterer, food, "no")).toMatchObject({ food: "none", checks: { food: false, externalFood: false } })
  })
  it("a no to funding clears a funding source that would otherwise still count", () => {
    const no = normalizeAnswers(answerQuestion(answers({ funding: "usg", checks: { funding: true } }), funding, false), questions, content)
    expect(no).toMatchObject({ funding: "none", checks: {} })
    expect(stepRequired(steps[5], event({ funding: no.funding, checks: no.checks }))).toBe(false)
  })
  it("saves only asked checks and this version's custom conditions", () => {
    const saved = normalizeAnswers(answerQuestion(answers({ checks: { media: true, alcohol: true }, customChecks: { "cc-9": true } }), live, true), questions, content)
    expect(saved.checks).toEqual({ alcohol: true })
    expect(saved.customChecks).toEqual({ "cc-1": true })
  })
})

describe("stepRequired and the skip-through plan", () => {
  it("requires a custom-condition task only on a yes answer, in addition to its cond", () => {
    expect(stepRequired(steps[3], event())).toBe(false)
    expect(stepRequired(steps[3], event({ customChecks: { "cc-1": true } }))).toBe(true)
    expect(stepRequired({ ...steps[3], cond: "rsvp" }, event({ customChecks: { "cc-1": true } }))).toBe(false)
  })
  it("rewires waits past skipped tasks and flags skipped ASU and approval tasks", () => {
    const plan = eventTaskPlan(content, event())
    expect(keys(plan.tasks)).toEqual(["t-plan", "t-cocoa", "t-streamcheck", "t-buy"])
    expect(keys(plan.notNeeded)).toEqual(["t-foodex", "t-stream", "t-approve"])
    expect(plan.rewired.map(item => [item.task.key, item.skipped.key, keys(item.waitsFor)])).toEqual([
      ["t-cocoa", "t-foodex", ["t-plan"]], ["t-streamcheck", "t-stream", ["t-plan"]], ["t-buy", "t-approve", ["t-plan"]],
    ])
    expect(plan.flagged.map(item => [item.task.key, item.skipped.key, item.reason])).toEqual([["t-cocoa", "t-foodex", "asu"], ["t-buy", "t-approve", "approval"]])
    const all = eventTaskPlan(content, event({ food: "offsite", funding: "usg", checks: { externalFood: true, funding: true }, customChecks: { "cc-1": true } }))
    expect(all.notNeeded).toEqual([])
    expect(all.rewired).toEqual([])
    expect(all.flagged).toEqual([])
  })
  it("passes through a chain of skipped tasks transitively", () => {
    const chain = { ...content, steps: [step("a", "Start"), step("b", "Skipped one", { customCond: "cc-1", dependsOn: ["a"] }), step("c", "Skipped two", { customCond: "cc-1", dependsOn: ["b"] }), step("d", "Finish", { dependsOn: ["c"] })] }
    expect(eventTaskPlan(chain, event()).rewired.map(item => [item.task.key, item.skipped.key, keys(item.waitsFor)])).toEqual([["d", "c", ["a"]]])
  })
})

describe("generation from a saved version", () => {
  const base = (): DemoState => {
    const s = seedDemo(undefined, "v2")
    return { ...s, viewerId: s.roles.find(item => item.fn === "president")!.holderId!, org: { ...s.org, workflowTeams: [{ id: "ops", name: "Operations" }] } }
  }
  const published = (): DemoState => {
    let s = newWorkflowTemplate(base(), "stargazing", "Stargazing night")
    const ownerRoleId = s.roles.find(role => role.fn === "programs")!.id
    const draft: WorkflowTemplateDraft = { ...content, baseVersion: 0, steps: steps.map(item => ({ ...item, ownerRoleId })), teamMap: { version: 1, workflowId: "stargazing", stepTeams: Object.fromEntries(steps.map(item => [item.key, "ops"])) } }
    s = saveWorkflowTemplateDraft(s, "stargazing", draft)
    return publishWorkflowTemplate(s, "stargazing")
  }
  it("keeps the custom conditions in the saved version and creates the tasks the preview promised", () => {
    const s = published()
    const version = findWorkflowTemplateVersion(s, "stargazing", 1)!
    expect(version.customConditions).toEqual([{ id: "cc-1", label: "Livestreamed" }])
    const no = instantiateWorkflowTemplate(s, event(), { templateId: "stargazing", templateVersion: 1 })
    expect(no.error).toBeUndefined()
    expect(no.nodes.map(node => node.stepKey)).toEqual(keys(eventTaskPlan(version, event()).tasks))
    expect(no.nodes.find(node => node.stepKey === "t-streamcheck")?.dependsOn).toEqual(["fictional-night:t-plan"])
    const yes = instantiateWorkflowTemplate(s, event({ customChecks: { "cc-1": true, "cc-7": true } }), { templateId: "stargazing", templateVersion: 1 })
    expect(yes.nodes.map(node => node.stepKey)).toContain("t-stream")
    expect(yes.event.customChecks).toEqual({ "cc-1": true })
  })
  it("versions condition presentation independently of task predicates and protects the school question section", () => {
    const s = published()
    const v1 = findWorkflowTemplateVersion(s, "stargazing", 1)!
    const settings = [{ id: "custom:cc-1", common: false }, { id: "food", common: true }]
    expect(workflowTemplateDraftError({ ...v1, eventQuestionSettings: [{ id: "venue", common: false }] }, s.roles)).toBe("Choose valid event questions.")
    const next = publishWorkflowTemplate(saveWorkflowTemplateDraft(s, "stargazing", { ...v1, baseVersion: 1, eventQuestionSettings: settings }), "stargazing")
    const v2 = findWorkflowTemplateVersion(next, "stargazing", 2)!
    expect(v2.eventQuestionSettings).toEqual(settings)
    expect(v2.steps).toEqual(v1.steps)
    expect(findWorkflowTemplateVersion(next, "stargazing", 1)?.eventQuestionSettings).toBeUndefined()
    expect(templateQuestions(v2).workflow.slice(0, 2).map(item => [item.id, item.common])).toEqual([["custom:cc-1", false], ["food", true]])
    expect(templateQuestions(v2).school).toEqual(templateQuestions(v1).school)
  })
  it("carries custom answers through the create_event command, and ignores malformed ones", () => {
    const op = sanitizeOps([{ op: "create_event", name: "Stargazing night", customChecks: { "cc-1": true, "cc-2": false, "Bad id": true } }], base())[0]
    expect(op).toMatchObject({ customChecks: { "cc-1": true } })
    expect(sanitizeOps([{ op: "create_event", name: "Stargazing night", customChecks: ["cc-1"] }], base())[0]).not.toHaveProperty("customChecks")
  })
  it("rejects a task that uses a condition the template does not define", () => {
    const s = base(), roles = s.roles
    expect(workflowTemplateDraftError({ ...content, steps: [step("a", "Orphan", { customCond: "cc-5" })] }, roles)).toBe("Choose an existing custom condition for each conditional task.")
    expect(workflowTemplateDraftError(content, roles)).toBeNull()
  })
})

describe("custom condition helpers", () => {
  it("validates count, ids and labels", () => {
    expect(customConditionsError(undefined)).toBeNull()
    expect(customConditionsError(Array.from({ length: MAX_CUSTOM_CONDITIONS + 1 }, (_, i) => ({ id: `cc-${i + 1}`, label: `Fictional ${i + 1}` })))).toMatch(/at most 12/)
    expect(customConditionsError([{ id: "Bad", label: "Livestreamed" }])).toMatch(/valid ID/)
    expect(customConditionsError([{ id: "food", label: "Snacks" }])).toMatch(/valid ID/)
    expect(customConditionsError([{ id: "cc-1", label: " " }])).toMatch(/1 to 60/)
    expect(customConditionsError([{ id: "cc-1", label: "x".repeat(61) }])).toMatch(/1 to 60/)
    expect(customConditionsError([{ id: "cc-1", label: "Livestreamed" }, { id: "cc-2", label: "livestreamed" }])).toMatch(/different name/)
  })
  it("adds, renames and removes conditions without touching other tasks", () => {
    const added = addCustomCondition(content, "  Rain plan ")
    expect(added).toMatchObject({ id: "cc-2", error: null, content: { customConditions: [{ id: "cc-1", label: "Livestreamed" }, { id: "cc-2", label: "Rain plan" }] } })
    expect(addCustomCondition(content, "LIVESTREAMED")).toMatchObject({ id: null, content })
    expect(renameCustomCondition(content, "cc-1", "Streamed online").content.customConditions).toEqual([{ id: "cc-1", label: "Streamed online" }])
    expect(renameCustomCondition(content, "cc-4", "Ghost").error).toBeTruthy()
    const removed = removeCustomCondition(content, "cc-1")
    expect(removed.customConditions).toBeUndefined()
    expect(removed.steps.find(item => item.key === "t-stream")).not.toHaveProperty("customCond")
    expect(removed.steps.find(item => item.key === "t-foodex")?.cond).toBe("externalFood")
    expect(content.steps[3].customCond).toBe("cc-1")
  })
  it("lists the standard conditions, then the template's own", () => {
    const options = conditionOptions(content)
    expect(options.at(-1)).toEqual({ value: "cc-1", label: "Livestreamed", kind: "custom" })
    expect(options.filter(option => option.kind === "standard").map(option => option.value)).toContain("externalGuest")
  })
})
