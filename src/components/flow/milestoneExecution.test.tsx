import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { RailProvider, useRail } from "../rail/RailContext"
import { MilestoneExecutionChart } from "./MilestoneExecutionChart"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { DemoState, Event, Node, StepTemplate, WorkflowMilestoneGraph } from "../../data/types"
import { seedDemo } from "../../data/seed"
import type { Schedule } from "../../engine/schedule"
import { openDeadlineGroups, projectMilestoneExecution } from "./milestoneExecution"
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
  // Juanxi 2026-12-12: a submitted task has to read as done at a glance, in green, not in the team's colour. There are
  // three states only; a task whose start date has come and that is not done shows its date in red instead.
  it("marks a done task green with a check and shows a red date once a task's start date has passed", () => {
    const { state, event } = milestoneExecutionFixture()
    const updated: DemoState = { ...state, today: "2027-04-14", nodes: state.nodes.map(node => node.stepKey === "prepare" ? { ...node, status: "done" as const, latestStart: "2027-04-10" } : node.stepKey === "check" ? { ...node, status: "in_progress" as const, latestStart: "2027-04-10" } : { ...node, status: "accepted" as const, latestStart: "2027-04-15" }) }
    const plan = (id: string) => ({ id, official: null, club: "2027-04-15", latestStart: "2027-04-10", recommendedClub: "2027-04-15", explain: { official: null, club: "", latestStart: "" }, pushedBy: null }) as unknown as Schedule["nodes"][string]
    const sched = { nodes: Object.fromEntries(updated.nodes.map(node => [node.id, plan(node.id)])), events: {} } as Schedule
    render(<RailProvider><MilestoneExecutionChart state={updated} eventId={event.id} sched={sched} forecast={{ nodes: {}, events: {} }} selectedId={null} onSelect={() => {}} /></RailProvider>)
    const key = (step: string) => screen.getByTestId(`flow-node-${step}`).querySelector(".mxe-key")!
    const date = (step: string) => within(screen.getByTestId(`flow-node-${step}`)).getByTestId("execution-task-date")
    expect(key("prepare").classList).toContain("is-done")
    expect(screen.getByTestId("flow-node-prepare").classList).toContain("is-done")
    expect(date("prepare").classList).not.toContain("is-late")
    // Started (in progress) but not done, and its start date has passed: a plain ring with a red date, no extra state.
    expect([...key("check").classList]).toEqual(["mxe-key"])
    expect(date("check").classList).toContain("is-late")
    expect(screen.getByTestId("flow-node-check").getAttribute("aria-label")).toContain("Start date has passed.")
    expect(date("between").classList).not.toContain("is-late")
    const legend = screen.getByLabelText("Legend")
    expect([...legend.children].map(item => item.textContent)).toEqual(["Not started", "Done", "At risk", "Red dateStart date has passed"])
    expect(legend.compareDocumentPosition(screen.getByTestId("deadline-execution-view")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  // Juanxi 2026-12-12: a conditional step chosen when the event was made is a required task in the event.
  it("draws a conditional step chosen for the event as an ordinary task", () => {
    const { state, event } = milestoneExecutionFixture()
    const updated: DemoState = { ...state, nodes: state.nodes.map(node => node.stepKey === "between" ? { ...node, stepKind: "situation" as const } : node) }
    render(<RailProvider><MilestoneExecutionChart state={updated} eventId={event.id} sched={{ nodes: {}, events: {} }} forecast={{ nodes: {}, events: {} }} selectedId={null} onSelect={() => {}} /></RailProvider>)
    const view = screen.getByTestId("deadline-execution-view")
    const expand = within(view).queryByRole("button", { name: "Expand all" })
    if (expand) fireEvent.click(expand)
    const task = within(view).getByTestId("flow-node-between")
    expect(task.classList).not.toContain("is-conditional")
    expect(task.querySelector(".is-situation")).toBeNull()
    expect(within(view).queryByText("If needed")).toBeNull()
    expect(screen.queryByText("Conditional step")).toBeNull()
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
    fireEvent.click(within(view).getByRole("button", { name: "Expand all" }))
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

describe("deadline groups fold around today", () => {
  // Juanxi 2026-12-12: an event showed every task at once. Groups that are not due yet start folded; the current
  // window and the next group stay open, and a click opens any other group.
  const groups = [
    { id: "t60", date: "2026-11-22", unfinished: true },
    { id: "t30", date: "2026-12-22", unfinished: true },
    { id: "t14", date: "2027-01-07", unfinished: true },
    { id: "t0", date: "2027-01-21", unfinished: true },
  ]

  it("opens the current window and the next group, and the first two before the first date", () => {
    expect([...openDeadlineGroups(groups, "2026-12-19")]).toEqual(["t60", "t30"])
    expect([...openDeadlineGroups(groups, "2026-11-01")]).toEqual(["t60", "t30"])
    expect([...openDeadlineGroups(groups.map(group => ({ ...group, unfinished: false })), "2027-01-21")]).toEqual(["t0"])
  })

  it("keeps an earlier group open while it has unfinished work", () => {
    const done = groups.map(group => group.id === "t60" ? { ...group, unfinished: false } : group)
    expect([...openDeadlineGroups(done, "2027-01-08")].sort()).toEqual(["t0", "t14", "t30"])
    expect([...openDeadlineGroups(groups, "2027-01-08")].sort()).toEqual(["t0", "t14", "t30", "t60"])
  })

  function renderAt(today: string, doneKeys: string[] = []) {
    const { state, event, graph } = milestoneExecutionFixture()
    graph.deadlineGroups = [{ id: "group-early", offsetDays: -14 }, { id: "group-event-day", offsetDays: 0 }, { id: "group-after", offsetDays: 7 }]
    graph.taskAnchors = { prepare: { eventDayId: "__event__", offsetDays: -14 }, check: { eventDayId: "__event__", offsetDays: -14 }, between: { eventDayId: "__event__", offsetDays: 0 }, after: { eventDayId: "__event2__", offsetDays: 6 } }
    const nodes = state.nodes.map(node => ({ ...node, status: doneKeys.includes(node.stepKey ?? "") ? "done" as const : "accepted" as const }))
    render(<RailProvider><MilestoneExecutionChart state={{ ...state, today, nodes }} eventId={event.id} sched={{ nodes: {}, events: {} }} forecast={{ nodes: {}, events: {} }} selectedId={null} onSelect={() => {}} /></RailProvider>)
    const head = (groupId: string) => screen.getByTestId(`execution-block-events-${groupId}`).querySelector<HTMLElement>(".wfdv-block-head")!
    return { view: screen.getByTestId("deadline-execution-view"), head }
  }

  it("folds groups that are not due yet and opens one on a click", () => {
    const { view, head } = renderAt("2027-03-01")
    expect(head("group-early").getAttribute("aria-expanded")).toBe("true")
    expect(head("group-event-day").getAttribute("aria-expanded")).toBe("true")
    expect(head("group-after").getAttribute("aria-expanded")).toBe("false")
    expect(within(head("group-after")).getByText("1 task")).toBeTruthy()
    expect(within(view).queryByTestId("flow-node-after")).toBeNull()
    fireEvent.click(head("group-after"))
    expect(head("group-after").getAttribute("aria-expanded")).toBe("true")
    expect(within(view).getByTestId("flow-node-after")).toBeTruthy()
    fireEvent.click(within(view).getByRole("button", { name: "Collapse all" }))
    expect(within(view).queryAllByTestId(/^flow-node-/)).toHaveLength(0)
    fireEvent.click(within(view).getByRole("button", { name: "Expand all" }))
    expect(within(view).getAllByTestId(/^flow-node-/)).toHaveLength(4)
  })

  it("folds a past group once its tasks are done", () => {
    expect(renderAt("2027-04-20", ["prepare", "check"]).head("group-early").getAttribute("aria-expanded")).toBe("false")
    cleanup()
    const { head } = renderAt("2027-04-20", ["prepare"])
    expect(head("group-early").getAttribute("aria-expanded")).toBe("true")
    expect(head("group-event-day").getAttribute("aria-expanded")).toBe("true")
    expect(head("group-after").getAttribute("aria-expanded")).toBe("true")
  })
})
