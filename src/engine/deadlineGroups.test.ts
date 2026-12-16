import { describe, expect, it } from "vitest"
import type { StepTemplate } from "../data/types"
import { seedDemo } from "../data/seed"
import { findWorkflowTemplateVersion, instantiateWorkflowTemplate, publishWorkflowTemplate, saveWorkflowTemplateDraft } from "../data/workflowTemplates"
import { computeSchedule } from "./schedule"
import { ensureWorkflowPresetTeams } from "../data/workflowTeamDefaults"
import { isAsuStep } from "./workflowPolicy"
import { createWorkflowMilestoneGraph, taskCalendarOffset, workflowMilestoneGraphError, workflowMilestoneSteps, workflowMilestoneTaskDate, withEventDayCount } from "./workflowMilestones"
import { addDeadlineGroup, adoptDeadlineGroups, deadlineConflicts, deadlineGroupOf, deadlineTaskBinding, DEFAULT_DEADLINE_GROUP_OFFSETS, MAX_DEADLINE_GROUPS, moveDeadlineGroup, removeDeadlineGroup, setTaskDeadlineGroup, snapToDeadlineGroup, sortedDeadlineGroups, taskClusters, withDefaultDeadlineGroups } from "./deadlineGroups"

const EVENT = "2027-03-04"
function standard() {
  const state = ensureWorkflowPresetTeams(seedDemo(undefined, "v2")), version = findWorkflowTemplateVersion(state, "standard-event")!
  const graph = version.milestoneGraph ?? createWorkflowMilestoneGraph(version.steps, version.teamMap!.stepTeams)
  return { state, steps: version.steps, graph, stepTeams: version.teamMap!.stepTeams, teamIds: new Set(state.org.workflowTeams!.map(team => team.id)) }
}

describe("deadline groups: adopting the standard General event workflow", () => {
  const { steps, graph, stepTeams, teamIds } = standard()
  const adopted = adoptDeadlineGroups(steps, graph)

  it("defaults legacy editors to groups without shifting exact or business-day anchors and route dependencies", () => {
    const original = Object.fromEntries(steps.map(step => [step.key, workflowMilestoneTaskDate(graph, step.key, EVENT)]))
    const grouped = withDefaultDeadlineGroups(graph)
    expect(grouped.deadlineGroups).toBeDefined()
    expect(grouped.taskAnchors).toBe(graph.taskAnchors)
    expect(grouped.routeDependencies).toBe(graph.routeDependencies)
    expect(workflowMilestoneSteps(steps, grouped)).toEqual(workflowMilestoneSteps(steps, graph))
    expect(Object.fromEntries(steps.map(step => [step.key, workflowMilestoneTaskDate(grouped, step.key, EVENT)]))).toEqual(original)
    expect(workflowMilestoneGraphError(grouped, steps, teamIds)).toBeNull()
  })

  it("produces a valid graph with the default groups, display-only routes and no more than 8 groups", () => {
    expect(workflowMilestoneGraphError(adopted.graph, adopted.steps, teamIds)).toBeNull()
    expect(adopted.graph.routeDependencies).toBe(false)
    expect(adopted.graph.deadlineGroups!.map(group => group.offsetDays)).toEqual([...DEFAULT_DEADLINE_GROUP_OFFSETS])
    expect(adopted.graph.deadlineGroups!.length).toBeLessThanOrEqual(MAX_DEADLINE_GROUPS)
  })

  // DECISIONS.md §1.4 (2026-12-05): until then adoption copied every route link into Waits for. Now only the explicit
  // Waits for stay, route links stop applying, and the graph is marked so the one-time cleanup leaves it alone.
  it("keeps exactly the explicit Waits for; the old route links stop applying and are counted", () => {
    const effective = workflowMilestoneSteps(adopted.steps, adopted.graph)
    for (const [index, step] of steps.entries()) {
      expect(adopted.steps[index].dependsOn).toEqual(step.dependsOn)
      expect(new Set(effective[index].dependsOn)).toEqual(new Set(step.dependsOn ?? []))
    }
    const routeOnly = workflowMilestoneSteps(steps, graph).reduce((count, step, index) => count + (step.dependsOn ?? []).filter(id => !(steps[index].dependsOn ?? []).includes(id)).length, 0)
    expect(routeOnly).toBeGreaterThan(0)
    expect(adopted.droppedRouteLinks).toBe(routeOnly)
    expect(adopted.graph.routeLinksCleared).toBe(true)
  })

  it("never moves a deadline later, and leaves every ASU date exactly where the rule engine put it", () => {
    for (const step of steps) {
      const old = workflowMilestoneTaskDate(graph, step.key, EVENT)!, next = workflowMilestoneTaskDate(adopted.graph, step.key, EVENT)!
      if (isAsuStep(step)) expect(next).toBe(old)
      else expect(next <= old).toBe(true)
    }
    for (const move of adopted.moved) expect(move.to).toBeLessThan(move.from)
  })

  it("puts every task in exactly one group and every cluster under one team", () => {
    for (const step of adopted.steps) expect(deadlineGroupOf(adopted.graph, step.key)).not.toBeNull()
    const clusters = taskClusters(adopted.steps, adopted.graph, stepTeams)
    expect(clusters.flatMap(cluster => cluster.stepKeys).sort()).toEqual(adopted.steps.map(step => step.key).sort())
    for (const cluster of clusters) for (const key of cluster.stepKeys) expect(stepTeams[key] ?? "").toBe(cluster.teamId)
  })

  it("is idempotent and leaves the input untouched", () => {
    const frozen = structuredClone({ steps, graph })
    expect(adoptDeadlineGroups(adopted.steps, adopted.graph).graph).toBe(adopted.graph)
    adoptDeadlineGroups(steps, graph)
    expect({ steps, graph }).toEqual(frozen)
  })

  it("publishes as a new version; an event built from it gets the explicit prerequisites and group targets, with no route windows", () => {
    const { state } = standard(), version = findWorkflowTemplateVersion(state, "standard-event")!
    const saved = publishWorkflowTemplate(saveWorkflowTemplateDraft(state, "standard-event", { ...version, teamExecution: "dependencies", baseVersion: version.version, steps: adopted.steps, milestoneGraph: adopted.graph }), "standard-event")
    const next = findWorkflowTemplateVersion(saved, "standard-event")!
    expect(next.version).toBe(version.version + 1)
    expect(findWorkflowTemplateVersion(saved, "standard-event", version.version)!.milestoneGraph?.deadlineGroups).toBeUndefined()
    const event = { id: "groups", name: "Fictional speaker night", date: EVENT, type: "speaker" as const, headcount: 60, venue: "campus" as const, food: "none" as const, funding: "none" as const, speaker: true, checks: { speaker: true }, goalId: null, playbookId: "custom" }
    const run = instantiateWorkflowTemplate(saved, event, { templateId: "standard-event", templateVersion: next.version })
    expect(run.error).toBeUndefined()
    const schedule = computeSchedule({ ...saved, events: [run.event], nodes: run.nodes })
    expect(Object.values(schedule.nodes).flatMap(plan => plan.issues).some(issue => issue.code === "milestone_branch_window")).toBe(false)
    const plan = run.nodes.find(node => node.stepKey === "plan")!
    expect(schedule.nodes[plan.id].club).toBe("2027-01-03")
  })

  it("reports the date conflicts it inherits instead of hiding them", () => {
    for (const conflict of deadlineConflicts(adopted.steps, adopted.graph)) expect(conflict.prerequisiteOffset).toBeGreaterThan(conflict.taskOffset)
  })
})

describe("deadline group edits", () => {
  const { steps, graph } = standard()
  const adopted = adoptDeadlineGroups(steps, graph)
  const group = (offset: number) => adopted.graph.deadlineGroups!.find(item => item.offsetDays === offset)!
  const ordinary = adopted.steps.find(step => !isAsuStep(step) && taskCalendarOffset(adopted.graph, step.key) === -30)!
  const school = adopted.steps.find(step => isAsuStep(step))!

  it("snaps to the latest group that is not after the deadline", () => {
    const groups = [-60, -30, -14, -7, 0, 7].map(offsetDays => ({ id: String(offsetDays), offsetDays }))
    expect([-55, -18, -3, 1, 14, -90].map(offset => snapToDeadlineGroup(offset, groups).offsetDays)).toEqual([-60, -30, -7, 0, 7, -60])
  })

  it("previews earlier and later group moves, and never moves ASU dates", () => {
    const earlier = moveDeadlineGroup(adopted.steps, adopted.graph, group(-30).id, -35)
    expect(earlier.error).toBeNull(); expect(earlier.warning).toBe("4 tasks move 5 days earlier.")
    expect(taskCalendarOffset(earlier.graph, ordinary.key)).toBe(-35)
    const later = moveDeadlineGroup(adopted.steps, adopted.graph, group(-30).id, -25)
    expect(later.warning).toMatch(/move 5 days later/)
    expect(workflowMilestoneGraphError(later.graph, adopted.steps)).toBeNull()
    for (const step of adopted.steps.filter(isAsuStep)) expect(later.graph.taskAnchors[step.key]).toEqual(adopted.graph.taskAnchors[step.key])
  })

  it("refuses to move the event day, to stack two groups on one day, or to exceed 8 groups", () => {
    expect(moveDeadlineGroup(adopted.steps, adopted.graph, group(0).id, -3).error).toBeTruthy()
    expect(moveDeadlineGroup(adopted.steps, adopted.graph, group(-30).id, -14).error).toMatch(/already uses that date/)
    let current = adopted.graph
    for (const offset of [-90, -45, -85]) current = addDeadlineGroup(current, offset, `g${offset}`).graph
    expect(current.deadlineGroups).toHaveLength(9)
    expect(addDeadlineGroup(current, -100).error).toMatch(/up to 8/)
    expect(workflowMilestoneGraphError(current, adopted.steps)).toBeNull()
  })

  it("allows a group beyond 60 days and removes only an empty one", () => {
    const added = addDeadlineGroup(adopted.graph, -90, "g-90").graph
    expect(removeDeadlineGroup(adopted.steps, added, "g-90").error).toBeNull()
    expect(removeDeadlineGroup(adopted.steps, added, group(-30).id).error).toMatch(/Choose where this group's tasks/)
  })

  it("keeps legacy date rules and fixed event-day tasks distinct, while a new after group follows the last of three days", () => {
    const oldGroup = addDeadlineGroup(adopted.graph, 1, "old-after").graph
    const threeDays = withEventDayCount(adopted.steps, oldGroup, 3)
    const followUp = addDeadlineGroup(threeDays, { offsetDays: 1, anchor: "event-end" }, "follow-up").graph
    const [day2, day3] = threeDays.eventDays.slice(1)
    const ordinaryKeys = adopted.steps.filter(step => !isAsuStep(step)).slice(0, 3).map(step => step.key)
    const targets = ["old-after", day3.id, "follow-up"]
    const placed = ordinaryKeys.reduce((graph, key, index) => setTaskDeadlineGroup(adopted.steps, graph, key, targets[index]).graph, followUp)

    expect(sortedDeadlineGroups(placed).find(item => item.id === day2.id)?.bindings.map(item => item.id)).toEqual([day2.id, "old-after"])
    expect(ordinaryKeys.map(key => taskCalendarOffset(placed, key))).toEqual([1, 2, 3])
    expect(ordinaryKeys.map(key => deadlineTaskBinding(placed, key)?.id)).toEqual(targets)
    expect(workflowMilestoneGraphError(placed, adopted.steps)).toBeNull()

    const shortened = withEventDayCount(adopted.steps, placed, 1)
    expect(ordinaryKeys.map(key => taskCalendarOffset(shortened, key))).toEqual([1, 0, 1])
    expect(deadlineTaskBinding(shortened, ordinaryKeys[0])?.id).toBe("old-after")
    expect(deadlineTaskBinding(shortened, ordinaryKeys[2])?.id).toBe("follow-up")
    expect(workflowMilestoneGraphError(shortened, adopted.steps)).toBeNull()

    const reassigned = removeDeadlineGroup(adopted.steps, placed, "old-after", day2.id)
    expect(reassigned.error).toBeNull()
    expect(deadlineTaskBinding(reassigned.graph, ordinaryKeys[0])?.id).toBe(day2.id)
    expect(taskCalendarOffset(reassigned.graph, ordinaryKeys[0])).toBe(1)
    expect(reassigned.graph.taskAnchors[school.key]).toEqual(placed.taskAnchors[school.key])
    expect(removeDeadlineGroup(adopted.steps, placed, day3.id, day2.id).error).toBe("Event days stay fixed.")
  })

  it("moves one task, warns when it gets less time, and refuses school tasks", () => {
    const later = setTaskDeadlineGroup(adopted.steps, adopted.graph, ordinary.key, group(-7).id)
    expect(later.warning).toMatch(/23 days less/)
    expect(setTaskDeadlineGroup(adopted.steps, adopted.graph, school.key, group(-7).id).error).toMatch(/rule engine/)
  })

  it("rejects a task that is off every group", () => {
    const broken = { ...adopted.graph, taskAnchors: { ...adopted.graph.taskAnchors, [ordinary.key]: { eventDayId: "__event__", offsetDays: -29, unit: "calendar" as const } } }
    expect(workflowMilestoneGraphError(broken, adopted.steps)).toBe("Put each task on one of the deadline groups.")
  })

  it("gives a task earlier than every default group a group of its own instead of a later date", () => {
    const early: StepTemplate[] = adopted.steps.map(step => step.key === ordinary.key ? step : step)
    const graph90 = { ...graph, taskAnchors: { ...graph.taskAnchors, [ordinary.key]: { eventDayId: "__event__", offsetDays: -90, unit: "calendar" as const } } }
    const result = adoptDeadlineGroups(early, graph90)
    expect(result.graph.deadlineGroups![0].offsetDays).toBe(-90)
    expect(taskCalendarOffset(result.graph, ordinary.key)).toBe(-90)
  })
})
