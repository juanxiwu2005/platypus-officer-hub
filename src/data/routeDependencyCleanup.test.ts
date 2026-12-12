import { afterEach, describe, expect, it } from "vitest"
import type { DemoState, Event, StepTemplate, WorkflowMilestoneGraph, WorkflowTemplate, WorkflowTemplateContent, WorkflowTemplateDraft } from "./types"
import { seedDemo } from "./seed"
import { ensureWorkflowPresetTeams } from "./workflowTeamDefaults"
import { findWorkflowTemplateVersion, getWorkflowTemplate, instantiateWorkflowTemplate, publishWorkflowTemplate, saveWorkflowTemplateDraft, workflowTemplatePublishError, STANDARD_WORKFLOW_TEMPLATE_ID as ID } from "./workflowTemplates"
import { cleanTemplateRouteLinks, routeImpliedLinks, withoutRouteDerivedDependencies } from "./routeDependencyCleanup"
import { loadStateWithNotice, reducer, STORAGE_KEY } from "./store"
import { applyForPerson } from "../server/core"
import { adoptDeadlineGroups } from "../engine/deadlineGroups"
import { createWorkflowMilestoneGraph, workflowMilestoneGraphError, workflowMilestoneSteps } from "../engine/workflowMilestones"
import { computeSchedule } from "../engine/schedule"

// DECISIONS.md §1.4: the one-time cleanup of Waits for that the old deadline-group adoption copied from team routes.
// Every club, event and task here is fictional.

afterEach(() => localStorage.clear())

const EVENT_DATE = "2027-03-04"
const fictionalEvent = (id: string): Event => ({ id, name: "Fictional speaker night", date: EVENT_DATE, type: "speaker", headcount: 60, venue: "campus", food: "none", funding: "none", speaker: true, checks: { speaker: true }, goalId: null, playbookId: "custom" })

/** Exactly what adoptDeadlineGroups did before 2026-12-05: every route link appended to the task's own Waits for, no mark. */
function legacyAdopt(steps: StepTemplate[], graph: WorkflowMilestoneGraph): { steps: StepTemplate[]; graph: WorkflowMilestoneGraph } {
  const { routeLinksCleared: _mark, ...adopted } = adoptDeadlineGroups(steps, graph).graph
  void _mark
  const effective = workflowMilestoneSteps(steps, graph)
  return {
    graph: adopted,
    steps: steps.map((step, index) => {
      const before = new Set(step.dependsOn ?? []), added = (effective[index].dependsOn ?? []).filter(id => !before.has(id))
      return added.length ? { ...step, dependsOn: [...(step.dependsOn ?? []), ...added] } : step
    }),
  }
}

const depsOf = (content: Pick<WorkflowTemplateContent, "steps">) => Object.fromEntries(content.steps.map(step => [step.key, [...step.dependsOn ?? []]]))
const templateOf = (state: DemoState): WorkflowTemplate => getWorkflowTemplate(state, ID)!

/** The preset's version 1 (still on routes) and the state that holds it. */
function preset() {
  const state = ensureWorkflowPresetTeams(seedDemo(undefined, "v2"))
  const v1 = findWorkflowTemplateVersion(state, ID)!
  const graph = v1.milestoneGraph ?? createWorkflowMilestoneGraph(v1.steps, v1.teamMap!.stepTeams)
  const legacy = legacyAdopt(v1.steps, graph)
  const draft = (steps: StepTemplate[], milestoneGraph: WorkflowMilestoneGraph, baseVersion: number): WorkflowTemplateDraft =>
    ({ ...v1, teamExecution: "dependencies", baseVersion, steps, milestoneGraph })
  return { state, v1, graph, legacy, draft }
}

/** A route link the legacy adoption copied, and a task plus a prerequisite that neither the route nor the task's own list has. */
function picks(v1: WorkflowTemplateContent, legacy: { steps: StepTemplate[] }, graph: WorkflowMilestoneGraph) {
  const routes = routeImpliedLinks(v1.steps, graph)
  const own = new Map(v1.steps.map(step => [step.key, new Set(step.dependsOn ?? [])]))
  const copied = legacy.steps.flatMap(step => (step.dependsOn ?? []).filter(id => !own.get(step.key)!.has(id)).map(id => ({ task: step.key, prerequisite: id })))
  // The last task in dependency order cannot be anyone's ancestor, so a new Waits for on it never makes a loop.
  const order: string[] = [], seen = new Set<string>(), byKey = new Map(legacy.steps.map(step => [step.key, step]))
  const visit = (key: string) => { if (seen.has(key)) return; seen.add(key); for (const id of byKey.get(key)?.dependsOn ?? []) visit(id); order.push(key) }
  legacy.steps.forEach(step => visit(step.key))
  const task = order.at(-1)!, taken = new Set([...own.get(task)!, ...routes.get(task)!])
  const prerequisite = order.find(key => key !== task && !taken.has(key))!
  return { copied, personLink: { task, prerequisite } }
}
const withLink = (steps: StepTemplate[], task: string, prerequisite: string) => steps.map(step => step.key === task ? { ...step, dependsOn: [...step.dependsOn ?? [], prerequisite] } : step)
const withoutLink = (steps: StepTemplate[], task: string, prerequisite: string) => steps.map(step => step.key === task ? { ...step, dependsOn: (step.dependsOn ?? []).filter(id => id !== prerequisite) } : step)

describe("route link cleanup: a template adopted before the cleanup", () => {
  const { state, v1, graph, legacy, draft } = preset()
  const { copied, personLink } = picks(v1, legacy, graph)

  it("the fixture reproduces the old adoption: route links were copied into Waits for", () => {
    expect(copied.length).toBeGreaterThan(0)
    expect(depsOf(legacy)).not.toEqual(depsOf(v1))
  })

  it("an unsaved adopted draft loses only the route links; a link the person added after adopting stays", () => {
    const saved = saveWorkflowTemplateDraft(state, ID, draft(withLink(legacy.steps, personLink.task, personLink.prerequisite), legacy.graph, v1.version))
    expect(templateOf(saved).draft).toBeDefined()
    const cleaned = withoutRouteDerivedDependencies(saved)
    const result = templateOf(cleaned).draft!
    expect(depsOf(result)).toEqual(depsOf({ steps: withLink(v1.steps, personLink.task, personLink.prerequisite) }))
    expect(result.milestoneGraph?.routeLinksCleared).toBe(true)
    // Only Waits for changed: titles, owners, deadlines, groups and routes are as they were.
    expect({ ...result, steps: result.steps.map(step => ({ ...step, dependsOn: [] })), milestoneGraph: { ...result.milestoneGraph, routeLinksCleared: undefined } })
      .toEqual({ ...templateOf(saved).draft!, steps: templateOf(saved).draft!.steps.map(step => ({ ...step, dependsOn: [] })), milestoneGraph: { ...templateOf(saved).draft!.milestoneGraph, routeLinksCleared: undefined } })
    expect(templateOf(cleaned).versions).toEqual(templateOf(saved).versions)
    expect(workflowTemplatePublishError(cleaned, ID)).toBeNull()
    expect(workflowMilestoneGraphError(result.milestoneGraph, result.steps)).toBeNull()
  })

  it("a saved version loses only the route links; a route link the person removed and added again is kept", () => {
    const removed = copied[0]
    const v2Steps = withoutLink(legacy.steps, removed.task, removed.prerequisite)
    const published = publishWorkflowTemplate(saveWorkflowTemplateDraft(state, ID, draft(v2Steps, legacy.graph, v1.version)), ID)
    const v2 = findWorkflowTemplateVersion(published, ID)!
    expect(v2.version).toBe(v1.version + 1)
    const readded = saveWorkflowTemplateDraft(published, ID, draft(withLink(v2Steps, removed.task, removed.prerequisite), legacy.graph, v2.version))
    const cleaned = withoutRouteDerivedDependencies(readded)
    const template = templateOf(cleaned)
    expect(depsOf(template.versions[0])).toEqual(depsOf(v1))
    expect(depsOf(template.versions[1])).toEqual(depsOf(v1))
    expect(depsOf(template.draft!)).toEqual(depsOf({ steps: withLink(v1.steps, removed.task, removed.prerequisite) }))
    expect(template.versions[1]).toMatchObject({ version: v2.version, savedOn: v2.savedOn, name: v2.name })
    expect(template.versions[1].milestoneGraph?.routeLinksCleared).toBe(true)
    expect(template.versions[0]).toEqual(templateOf(readded).versions[0])
    expect(workflowTemplatePublishError(cleaned, ID)).toBeNull()
  })

  it("runs once: a second run changes nothing, and a route-matching link added after the cleanup stays", () => {
    const saved = publishWorkflowTemplate(saveWorkflowTemplateDraft(state, ID, draft(legacy.steps, legacy.graph, v1.version)), ID)
    const cleaned = withoutRouteDerivedDependencies(saved)
    expect(cleaned).not.toBe(saved)
    expect(withoutRouteDerivedDependencies(cleaned)).toBe(cleaned)
    expect(cleanTemplateRouteLinks(templateOf(cleaned))).toEqual(templateOf(cleaned))
    const v2 = findWorkflowTemplateVersion(cleaned, ID)!, { task, prerequisite } = copied[0]
    const edited = saveWorkflowTemplateDraft(cleaned, ID, { ...v2, teamExecution: "dependencies", baseVersion: v2.version, steps: withLink(v2.steps, task, prerequisite) })
    expect(templateOf(edited).draft!.steps.find(step => step.key === task)!.dependsOn).toContain(prerequisite)
    expect(withoutRouteDerivedDependencies(edited)).toBe(edited)
  })

  it("leaves a template with no route-based content before its adoption alone, apart from the mark", () => {
    const template: WorkflowTemplate = { id: "fictional-copy", updatedOn: state.today, versions: [], draft: draft(legacy.steps, legacy.graph, 0) }
    const cleaned = cleanTemplateRouteLinks(template)
    expect(depsOf(cleaned.draft!)).toEqual(depsOf(legacy))
    expect(cleaned.draft!.milestoneGraph?.routeLinksCleared).toBe(true)
  })

  it("never touches a template still on routes, or one adopted after the cleanup", () => {
    const onRoutes = saveWorkflowTemplateDraft(state, ID, draft(v1.steps, graph, v1.version))
    expect(withoutRouteDerivedDependencies(onRoutes)).toBe(onRoutes)
    const adopted = adoptDeadlineGroups(v1.steps, graph)
    const fresh = saveWorkflowTemplateDraft(state, ID, draft(adopted.steps, adopted.graph, v1.version))
    expect(templateOf(fresh).draft!.milestoneGraph?.routeLinksCleared).toBe(true)
    expect(withoutRouteDerivedDependencies(fresh)).toBe(fresh)
  })
})

describe("route link cleanup: where it runs", () => {
  const { state, v1, legacy, draft } = preset()
  const legacyState = publishWorkflowTemplate(saveWorkflowTemplateDraft(state, ID, draft(legacy.steps, legacy.graph, v1.version)), ID)
  const legacyV2 = findWorkflowTemplateVersion(legacyState, ID)!

  it("on the server path: any applied action also cleans the club; a refused action leaves it as it was", () => {
    const applied = applyForPerson(legacyState, "alex", [{ type: "saveClubProfile", profile: { mission: "Practice event planning together." } }])
    expect(applied.refused).toEqual([])
    expect(depsOf(findWorkflowTemplateVersion(applied.state, ID)!)).toEqual(depsOf(v1))
    const refused = applyForPerson(legacyState, "alex", [{ type: "setDefaultWorkflowTemplate", id: "missing-template" }])
    expect(refused.refused).toEqual([0])
    expect(refused.state.org.workflowTemplates).toEqual(legacyState.org.workflowTemplates)
  })

  it("in the browser reducer, before the action, so the action works on cleaned templates", () => {
    const next = reducer(legacyState, { type: "setAi", enabled: !legacyState.aiEnabled })
    expect(depsOf(findWorkflowTemplateVersion(next, ID)!)).toEqual(depsOf(v1))
    expect(reducer(next, { type: "setAi", enabled: next.aiEnabled }).org.workflowTemplates).toBe(next.org.workflowTemplates)
  })

  it("publishes the exact draft through route cleanup without accepting a newer shared draft", () => {
    const uncleaned = saveWorkflowTemplateDraft(state, ID, draft(legacy.steps, legacy.graph, v1.version))
    const expectedDraft = templateOf(uncleaned).draft!
    const action = { type: "publishWorkflowTemplate" as const, id: ID, expectedDraft }
    expect(expectedDraft.milestoneGraph?.routeLinksCleared).toBeUndefined()

    const revisedDraft = { ...expectedDraft, description: "New shared edits after review" }
    const revised = saveWorkflowTemplateDraft(uncleaned, ID, revisedDraft)
    expect(reducer(revised, action)).toBe(revised)
    const refused = applyForPerson(revised, "alex", [action])
    expect(refused.refused).toEqual([0])
    expect(templateOf(refused.state).draft).toEqual(revisedDraft)

    const published = reducer(uncleaned, action)
    const server = applyForPerson(uncleaned, "alex", [action])
    expect(server.refused).toEqual([])
    expect(templateOf(server.state)).toEqual(templateOf(published))
    const saved = findWorkflowTemplateVersion(published, ID)!
    expect(saved.version).toBe(v1.version + 1)
    expect(saved.milestoneGraph?.routeLinksCleared).toBe(true)
    expect(depsOf(saved)).toEqual(depsOf(v1))
    expect(templateOf(published).draft).toBeUndefined()
  })

  it("when a saved club loads in the browser; old saved data still loads", () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(legacyState))
    const loaded = loadStateWithNotice()
    expect(loaded.notice).toBeNull()
    expect(depsOf(findWorkflowTemplateVersion(loaded.state, ID)!)).toEqual(depsOf(v1))
    expect(findWorkflowTemplateVersion(loaded.state, ID)!.milestoneGraph?.deadlineGroups).toEqual(legacyV2.milestoneGraph?.deadlineGroups)
    expect(loaded.state.nodes).toEqual(legacyState.nodes)
  })

  it("leaves events made from the old version as they are, and they still schedule; new events get the cleaned version", () => {
    const old = instantiateWorkflowTemplate(legacyState, fictionalEvent("fictional-before"), { templateId: ID, templateVersion: legacyV2.version })
    expect(old.error).toBeUndefined()
    const withEvent: DemoState = { ...legacyState, events: [...legacyState.events, old.event], nodes: [...legacyState.nodes, ...old.nodes] }
    const before = computeSchedule(withEvent)
    const cleaned = reducer(withEvent, { type: "setAi", enabled: !withEvent.aiEnabled })
    expect(depsOf(findWorkflowTemplateVersion(cleaned, ID)!)).toEqual(depsOf(v1))
    expect(cleaned.events.find(event => event.id === old.event.id)).toEqual(old.event)
    expect(cleaned.nodes.filter(node => node.eventId === old.event.id)).toEqual(withEvent.nodes.filter(node => node.eventId === old.event.id))
    const after = computeSchedule(cleaned)
    for (const node of old.nodes) expect(after.nodes[node.id]).toEqual(before.nodes[node.id])

    const fresh = instantiateWorkflowTemplate(cleaned, fictionalEvent("fictional-after"), { templateId: ID, templateVersion: legacyV2.version })
    expect(fresh.error).toBeUndefined()
    const links = (nodes: typeof old.nodes) => nodes.reduce((count, node) => count + node.dependsOn.length, 0)
    expect(links(fresh.nodes)).toBeLessThan(links(old.nodes))
  })
})

describe("route link mark", () => {
  it("is valid only on a graph whose routes are display only", () => {
    const { v1, graph } = preset()
    expect(workflowMilestoneGraphError({ ...graph, routeLinksCleared: true }, v1.steps)).toBe("Use a supported dependency mode.")
    const adopted = adoptDeadlineGroups(v1.steps, graph)
    expect(workflowMilestoneGraphError(adopted.graph, adopted.steps)).toBeNull()
  })
})
