import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { RailProvider, useRail } from "../rail/RailContext"
import { MilestoneExecutionChart } from "./MilestoneExecutionChart"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { DemoState, Event, Node, StepTemplate, WorkflowMilestoneGraph } from "../../data/types"
import { seedDemo } from "../../data/seed"
import { projectMilestoneExecution } from "./milestoneExecution"
import { milestoneSections } from "../workflowBuilder/views/deadlineLayout"

export function milestoneExecutionFixture() {
  const state = seedDemo(undefined, "v2")
  const sourceEvent = state.events[0], base = state.nodes.find(node => node.eventId === sourceEvent.id)!
  const steps: StepTemplate[] = ["prepare", "check", "between", "after"].map(key => ({ key, title: key, fn: "programs", ownerRoleId: null, phase: key === "after" ? "close" : "prepare", estDays: 1, tier: "light", dependsOn: [], why: "Fictional task", source: "Fictional unit fixture", custom: true }))
  const graph: WorkflowMilestoneGraph = {
    version: 1, start: { title: "Start", details: "Prepare together" }, done: { title: "Done", details: "Archive the result" },
    eventDays: [{ id: "__event__", title: "Opening day", offsetDays: 0, details: "First program" }, { id: "__event2__", title: "Closing day", offsetDays: 1, details: "Second program" }],
    spine: ["__start__", "check", "__event__", "__event2__", "__end__"],
    teamBranches: [{ id: "before", teamId: "events", fromId: "__start__", toId: "check", stepIds: ["prepare"] }, { id: "between-days", teamId: "events", fromId: "__event__", toId: "__event2__", stepIds: ["between"] }, { id: "after-days", teamId: "events", fromId: "__event2__", toId: "__end__", stepIds: ["after"] }],
    taskAnchors: Object.fromEntries(steps.map(step => [step.key, { eventDayId: "__event__", offsetDays: -1 }])),
  }
  const event: Event = { ...sourceEvent, date: "2027-04-16", workflowRun: { id: "actual-run", templateId: "two-days", templateVersion: 1, templateName: "Two days", snapshot: { version: 1, savedOn: state.today, name: "Two days", kind: "custom", steps, milestoneGraph: graph, teams: [{ id: "events", name: "Operations" }], teamMap: { version: 1, workflowId: "two-days", stepTeams: Object.fromEntries(steps.map(step => [step.key, "events"])) } } } }
  const nodes: Node[] = steps.map(step => ({ ...base, id: `actual:${step.key}`, eventId: event.id, stepKey: step.key, title: `Current ${step.title}`, ruleIds: [], dependsOn: [], teamId: "events", workflowSource: { runId: "actual-run", templateId: "two-days", templateVersion: 1, templateStepId: step.key } }))
  return { state: { ...state, events: [event], nodes } as DemoState, event, nodes, graph }
}

describe("milestone execution projection", () => {
  it("maps stable template keys to real tasks and keeps the two fixed event dates", () => {
    const { event, nodes } = milestoneExecutionFixture(), before = structuredClone({ event, nodes })
    const projected = projectMilestoneExecution(event, nodes)
    expect(projected.graph?.teamBranches.map(branch => branch.id)).toEqual(["before", "between-days", "after-days"])
    expect(projected.nodeByStep.get("prepare")?.id).toBe("actual:prepare")
    expect(projected.steps[0].title).toBe("Current prepare")
    expect(projected.dates).toEqual({ __event__: "2027-04-16", __event2__: "2027-04-17" })
    expect(projected.unplaced).toEqual([])
    expect({ event, nodes }).toEqual(before)
  })
  it("removes filtered conditional tasks and reconnects a missing shared junction without inventing task records", () => {
    const { event, nodes } = milestoneExecutionFixture()
    const actual = nodes.filter(node => node.stepKey !== "check" && node.stepKey !== "between")
    const projected = projectMilestoneExecution(event, actual)
    expect(projected.graph?.spine).toEqual(["__start__", "__event__", "__event2__", "__end__"])
    expect(projected.graph?.teamBranches[0]).toMatchObject({ toId: "__event__", stepIds: ["prepare"] })
    expect(projected.graph?.teamBranches[1].stepIds).toEqual([])
    expect(projected.steps.map(step => step.key)).toEqual(["prepare", "after"])
    expect(projected.nodeByStep.size).toBe(2)
  })
  it("does not match duplicate titles and retains tasks added outside the template", () => {
    const { event, nodes } = milestoneExecutionFixture()
    nodes[1].title = nodes[0].title
    const extra = { ...nodes[0], id: "new-task", stepKey: "manual", workflowSource: undefined }
    const projected = projectMilestoneExecution(event, [...nodes, extra])
    expect(projected.nodeByStep.get("check")?.id).toBe("actual:check")
    expect(projected.unplaced).toEqual([extra])
    expect(projected.nodeByStep.size + projected.unplaced.length).toBe(5)
  })
  it("keeps malformed saved graphs read-only with all actual tasks accessible", () => {
    const { event, nodes } = milestoneExecutionFixture()
    event.workflowRun!.snapshot.milestoneGraph!.spine = ["__start__", "missing", "__end__"]
    const projected = projectMilestoneExecution(event, nodes)
    expect(projected.graph).toBeNull()
    expect(projected.unplaced).toEqual(nodes)
    expect(projected.issues.join()).toContain("review")
  })
})


afterEach(() => { cleanup(); vi.restoreAllMocks() })
function StationDetails() { return <aside>{useRail().workflowDetail}</aside> }
describe("milestone activity chart", () => {
  it("opens real task IDs and keeps event-day details separate from task actions", () => {
    const { state, event } = milestoneExecutionFixture(), onSelect = vi.fn(), before = structuredClone(state)
    render(<RailProvider><MilestoneExecutionChart state={state} eventId={event.id} sched={{ nodes: {}, events: {} }} forecast={{ nodes: {}, events: {} }} selectedId={null} onSelect={onSelect} /><StationDetails /></RailProvider>)
    expect(within(screen.getByTestId("deadline-execution-view")).getAllByTestId(/^flow-node-/)).toHaveLength(4)
    fireEvent.click(screen.getByTestId("flow-node-prepare"))
    expect(onSelect).toHaveBeenCalledWith("actual:prepare")
    fireEvent.click(screen.getByTestId("flow-event-day-2"))
    const details = screen.getByTestId("execution-milestone-details")
    expect(within(details).getByRole("heading", { name: "Closing day" })).toBeTruthy()
    expect(within(details).getByText("Apr 17")).toBeTruthy()
    expect(details.textContent).toContain("Event day · fixed date")
    expect(within(details).queryByRole("button", { name: /mark done/i })).toBeNull()
    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(state).toEqual(before)
  })
})


describe("activity chart status and version", () => {
  // Juanxi 2026-12-12: a submitted task has to read as done at a glance, in green, not in the team's colour.
  it("marks a done task green with a check and a task whose start date has come with a dot", () => {
    const { state, event } = milestoneExecutionFixture()
    const updated: DemoState = { ...state, today: "2027-04-14", nodes: state.nodes.map(node => node.stepKey === "prepare" ? { ...node, status: "done" as const } : { ...node, status: "accepted" as const, latestStart: "2027-04-10" }) }
    render(<RailProvider><MilestoneExecutionChart state={updated} eventId={event.id} sched={{ nodes: {}, events: {} }} forecast={{ nodes: {}, events: {} }} selectedId={null} onSelect={() => {}} /></RailProvider>)
    expect(screen.getByTestId("flow-node-prepare").querySelector(".mxe-key")!.classList).toContain("is-done")
    expect(screen.getByTestId("flow-node-prepare").classList).toContain("is-done")
    expect(screen.getByTestId("flow-node-check").querySelector(".mxe-key")!.classList).toContain("is-now")
    const legend = screen.getByLabelText("Legend")
    expect(legend.compareDocumentPosition(screen.getByTestId("deadline-execution-view")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })
  it("says when Settings has a newer saved version or unsaved changes than the one the event was made with", () => {
    const { state, event } = milestoneExecutionFixture()
    const version = { ...structuredClone(event.workflowRun!.snapshot), version: 1 }
    const chart = (next: DemoState) => render(<RailProvider><MilestoneExecutionChart state={next} eventId={event.id} sched={{ nodes: {}, events: {} }} forecast={{ nodes: {}, events: {} }} selectedId={null} onSelect={() => {}} /></RailProvider>)
    const withTemplate = (template: object): DemoState => ({ ...state, org: { ...state.org, workflowTemplates: [template as never] } })
    chart(withTemplate({ id: "two-days", versions: [version], updatedOn: state.today }))
    expect(screen.queryByTestId("execution-version-note")).toBeNull()
    cleanup()
    chart(withTemplate({ id: "two-days", versions: [version, { ...version, version: 2 }], updatedOn: state.today }))
    expect(screen.getByTestId("execution-version-note").textContent).toBe("Settings now has Version 2 of Two days. This event keeps Version 1, the version it was made with. New events use Version 2.")
    cleanup()
    const { version: _version, savedOn: _savedOn, teams: _teams, ...content } = version
    chart(withTemplate({ id: "two-days", versions: [version], draft: { ...content, baseVersion: 1, steps: [...content.steps.slice(1), content.steps[0]] }, updatedOn: state.today }))
    expect(screen.getByTestId("execution-version-note").textContent).toContain("Press Save version in Settings")
  })
})

describe("deadline-group activity chart", () => {
  // Juanxi 2026-12-11: an event made from a deadline-group workflow must read the same as Settings → Workflow → Milestones.
  it("shows the same deadline groups, team blocks and task order as Settings, with the event's real tasks", () => {
    const { state, event, graph } = milestoneExecutionFixture(), onSelect = vi.fn()
    graph.deadlineGroups = [{ id: "group-early", offsetDays: -14 }, { id: "group-event-day", offsetDays: 0 }, { id: "group-after", offsetDays: 7 }]
    graph.taskAnchors = { prepare: { eventDayId: "__event__", offsetDays: -14 }, check: { eventDayId: "__event__", offsetDays: -14 }, between: { eventDayId: "__event__", offsetDays: 0 }, after: { eventDayId: "__event2__", offsetDays: 6 } }
    const snapshot = event.workflowRun!.snapshot
    const settings = milestoneSections({ steps: snapshot.steps, stepTeams: snapshot.teamMap!.stepTeams, milestoneGraph: graph }, snapshot.teams, [])
      .filter(section => section.blocks.length).map(section => [section.column.group.id, section.blocks.flatMap(block => block.stepKeys)])
    render(<RailProvider><MilestoneExecutionChart state={state} eventId={event.id} sched={{ nodes: {}, events: {} }} forecast={{ nodes: {}, events: {} }} selectedId={null} onSelect={onSelect} /></RailProvider>)
    const view = screen.getByTestId("deadline-execution-view")
    expect(screen.queryByTestId("flow-chart")).toBeNull()
    const shown = [...view.querySelectorAll<HTMLElement>("[data-testid^='execution-group-']")].map(group => [group.dataset.testid!.replace("execution-group-", ""), [...group.querySelectorAll<HTMLElement>("[data-step-id]")].map(task => task.dataset.stepId)])
    // Every day of the event shows with its date, as in Settings, even with no task due that day.
    expect(shown.filter(([, keys]) => keys.length)).toEqual(settings)
    expect(screen.getByTestId("flow-event-day-2").textContent).toContain("Apr 17")
    expect(within(screen.getByTestId("execution-group-group-early")).getByText("Apr 2")).toBeTruthy()
    expect(within(view).getAllByTestId(/^flow-node-/)).toHaveLength(4)
    expect(screen.getByTestId("flow-node-prepare").textContent).toContain("Current prepare")
    fireEvent.click(screen.getByTestId("flow-node-prepare"))
    expect(onSelect).toHaveBeenCalledWith("actual:prepare")
  })
})
