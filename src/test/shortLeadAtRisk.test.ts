// Juanxi 2026-12-11: an event made 33 days before its date, from a 60-day workflow, showed 24 of 31 tasks at risk. Every
// target before the creation day was moved onto that day, the forecast skipped the winter break, a task nobody had taken
// was red, and close-out work that only started early was a branch error. One test per cause. Fictional data only.
import { describe, expect, it } from "vitest"
import type { DemoState, Event, StepTemplate, WorkflowMilestoneGraph, WorkflowTemplateDraft } from "../data/types"
import { seedDemo } from "../data/seed"
import { instantiateWorkflowTemplate, newWorkflowTemplate, publishWorkflowTemplate, saveWorkflowTemplateDraft } from "../data/workflowTemplates"
import { computeSchedule } from "../engine/schedule"
import { computeForecast } from "../engine/forecast"
import { isAtRisk } from "../lib/nextUp"
import { addDays } from "../lib/dates"

const step = (key: string, patch: Partial<StepTemplate> = {}): StepTemplate => ({ key, title: `Fictional ${key}`, fn: "programs", phase: "prepare", estDays: 1, tier: "light", dependsOn: [], why: "Fictional task", source: "Short lead test", custom: true, ...patch })
const steps = () => [step("plan"), step("budget", { dependsOn: ["plan"] }), step("promote", { dependsOn: ["budget"] }), step("thanks", { phase: "close" })]
const graph = (): WorkflowMilestoneGraph => ({
  version: 1, start: { title: "Start", details: "" }, done: { title: "Done", details: "" },
  eventDays: [{ id: "__event__", title: "Event day", offsetDays: 0, details: "" }],
  spine: ["__start__", "__event__", "__end__"],
  teamBranches: [{ id: "pre", teamId: "ops", fromId: "__start__", toId: "__event__", stepIds: ["plan", "budget", "promote"] }, { id: "post", teamId: "ops", fromId: "__event__", toId: "__end__", stepIds: ["thanks"] }],
  taskAnchors: { plan: { eventDayId: "__event__", offsetDays: -60 }, budget: { eventDayId: "__event__", offsetDays: -30 }, promote: { eventDayId: "__event__", offsetDays: -14 }, thanks: { eventDayId: "__event__", offsetDays: 1 } },
})

function published(): DemoState {
  const base = seedDemo(undefined, "v2")
  let state: DemoState = newWorkflowTemplate({ ...base, org: { ...base.org, workflowTeams: [{ id: "ops", name: "Operations" }] } }, "short-lead", "Short lead")
  const ownerRoleId = state.roles.find(role => role.fn === "programs")!.id
  const draft: WorkflowTemplateDraft = { name: "Short lead", kind: "custom", baseVersion: 0, teamExecution: "dependencies", steps: steps().map(value => ({ ...value, ownerRoleId })), teamMap: { version: 1, workflowId: "short-lead", stepTeams: Object.fromEntries(steps().map(value => [value.key, "ops"])) }, milestoneGraph: graph() }
  state = saveWorkflowTemplateDraft(state, "short-lead", draft)
  return publishWorkflowTemplate(state, "short-lead")
}

/** The event made on `createdOn` for `date`, with the club's clock on the creation day. */
function made(date: string, createdOn: string, owned = true) {
  const state = published()
  const event: Event = { id: "short", name: "Fictional pitch night", date, createdOn, type: "social", headcount: 30, venue: "campus", food: "none", funding: "none", speaker: false, checks: {}, goalId: null, playbookId: "custom" }
  const run = instantiateWorkflowTemplate(state, event, { templateId: "short-lead" })
  const nodes = run.nodes.map(node => owned ? node : { ...node, ownerId: null, status: "unclaimed" as const })
  const next: DemoState = { ...state, today: createdOn, events: [run.event], nodes }
  const schedule = computeSchedule(next)
  const due = (key: string) => schedule.nodes[nodes.find(node => node.stepKey === key)!.id]
  return { state: next, schedule, nodes, due }
}

describe("an event made closer to its date than its workflow plans", () => {
  it("spreads the earlier targets over the time left instead of putting them all on the creation day", () => {
    const { due } = made("2027-03-25", "2027-02-20")
    const plan = due("plan").club, budget = due("budget").club, promote = due("promote").club
    expect(plan > "2027-02-20").toBe(true)
    expect(plan < budget && budget < promote && promote < "2027-03-25").toBe(true)
    expect(due("plan").explain.club).toContain("keeps its place in the shorter time left")
    expect(due("thanks").club).toBe(addDays("2027-03-25", 1))
  })
  it("keeps every target where the workflow put it when the lead time is long enough", () => {
    const { due } = made("2027-04-28", "2027-02-01")
    expect(due("plan").club).toBe(addDays("2027-04-28", -60))
    expect(due("budget").club).toBe(addDays("2027-04-28", -30))
    expect(due("promote").club).toBe(addDays("2027-04-28", -14))
  })
  it("does not count the winter break as time nobody can work, so December work is not at risk at once", () => {
    const { state, schedule, nodes, due } = made("2027-01-21", "2026-12-19")
    const forecast = computeForecast(state)
    // The budget's target falls in the break; the forecast used to find no working day before it.
    expect(due("budget").club > "2026-12-31" && due("budget").club < "2027-01-11").toBe(true)
    expect(nodes.filter(node => isAtRisk(state, schedule, forecast, node)).map(node => node.stepKey)).not.toContain("budget")
    expect(nodes.filter(node => isAtRisk(state, schedule, forecast, node)).map(node => node.stepKey)).not.toContain("promote")
  })
  it("shows a task nobody has taken as needing an owner, not as at risk", () => {
    const { state, schedule, nodes } = made("2027-03-25", "2027-02-20", false)
    const forecast = computeForecast(state)
    for (const node of nodes) expect(forecast.nodes[node.id].color).not.toBe("red")
    expect(forecast.nodes[nodes[0].id].reasons).toContain("No officer has taken ownership yet.")
    expect(nodes.filter(node => isAtRisk(state, schedule, forecast, node))).toEqual([])
  })
  it("warns, without an at-risk error, when close-out work would start before its branch opens", () => {
    const { state, schedule, nodes } = made("2027-03-25", "2027-02-20")
    const thanks = nodes.find(node => node.stepKey === "thanks")!
    const heavy = { ...state, nodes: state.nodes.map(node => node.id === thanks.id ? { ...node, estDays: 5, tier: "heavy" as const } : node) }
    const later = computeSchedule(heavy)
    expect(later.nodes[thanks.id].issues.filter(issue => issue.code === "milestone_branch_window").map(issue => issue.severity)).toEqual(["warn"])
    expect(later.events.short.issues.some(issue => issue.code === "milestone_branch_window")).toBe(false)
    expect(schedule.events.short.issues.some(issue => issue.code === "milestone_branch_window")).toBe(false)
  })
})
