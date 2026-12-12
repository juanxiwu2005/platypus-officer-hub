import { afterEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { useState } from "react"
import type { DemoState, StepTemplate } from "../../data/types"
import { seedDemo } from "../../data/seed"
import { RailProvider, useRail } from "../rail/RailContext"
import { WorkflowBuilder } from "./WorkflowBuilder"
import { adoptDeadlineGroups, withDefaultDeadlineGroups } from "../../engine/deadlineGroups"
import { createWorkflowMilestoneGraph, workflowMilestoneSteps } from "../../engine/workflowMilestones"
import type { BuilderSnapshot } from "./model"
import { EVENT_STEPS } from "../../engine/playbooks"

const teams = [{ id: "events", name: "Events team" }, { id: "marketing", name: "Marketing team" }]
const task = (key: string, dependsOn: string[] = []): StepTemplate => ({ key, title: key, fn: "programs", ownerRoleId: "r-events", phase: "prepare", placement: { branchId: "speaker", order: 0 }, stepKind: "situation", cond: "speaker", estDays: 1, tier: "light", dependsOn, why: "Do the work", source: "Manual", custom: true, anchor: { kind: "target", days: 7, unit: "calendar", label: "Human target" } })
let latest: BuilderSnapshot
function Details() { return <aside>{useRail().workflowDetail}</aside> }
const seeded = seedDemo(undefined, "v2")
function App({ initial, state = seeded, allowSave = () => true }: { initial: BuilderSnapshot; state?: DemoState; allowSave?: () => boolean }) {
  const [snapshot, setSnapshot] = useState(initial)
  latest = snapshot
  return <RailProvider><WorkflowBuilder state={state} steps={snapshot.steps} branches={snapshot.branches} stepTeams={snapshot.stepTeams} graph={snapshot.milestoneGraph} teams={teams} policy="custom" customConditions={snapshot.customConditions} eventQuestionSettings={snapshot.eventQuestionSettings} onChange={(steps, branches, stepTeams, milestoneGraph, customConditions, eventQuestionSettings) => {
    if (!allowSave()) return false
    setSnapshot({ steps, branches, stepTeams, milestoneGraph, ...(customConditions ? { customConditions } : {}), ...(eventQuestionSettings ? { eventQuestionSettings } : {}) })
  }} /><Details /></RailProvider>
}
const show = (steps = [task("A"), task("B", ["A"])], state?: DemoState, extra: Partial<BuilderSnapshot> = {}) => render(<App state={state} initial={{ steps, branches: [{ id: "speaker", title: "Speaker", side: "before_event", order: 1, conditions: ["speaker"] }], stepTeams: Object.fromEntries(steps.map(step => [step.key, "events"])), ...extra }} />)
/** Opens the Task Details "Advanced" section, where the less common task fields live. */
const advanced = () => {
  const section = screen.getByText("Advanced").closest("details")!
  if (!section.open) fireEvent.click(screen.getByText("Advanced"))
  expect(section.open).toBe(true)
}
const menu = (trigger: string, item: string) => { fireEvent.click(screen.getByRole("button", { name: trigger })); fireEvent.click(screen.getByRole("menuitem", { name: item })) }
afterEach(cleanup)

describe("manual workflow builder", () => {
  it("Paste tasks adds plain tasks to the chosen team and deadline, with no Waits for links and no rewiring (REVIEW §4)", () => {
    show()
    const before = structuredClone(latest)
    menu("Add", "Paste tasks")
    const dialog = screen.getByRole("dialog", { name: "Paste tasks" })
    // Nothing is selected, so the team is not guessed: Add stays off until a team is chosen.
    expect((within(dialog).getByLabelText("Team") as HTMLSelectElement).value).toBe("")
    // A template names no person, as Task details says.
    expect(within(dialog).getByText("Owner: picked when you create an event. The team lead is suggested.")).toBeTruthy()
    fireEvent.change(within(dialog).getByLabelText("One task per line"), { target: { value: "- Print name tags\n\n2. Buy a thank-you gift" } })
    expect(within(dialog).getByText("2 tasks will be added · T−7")).toBeTruthy()
    expect((within(dialog).getByRole("button", { name: "Add tasks" }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(within(dialog).getByLabelText("Team"), { target: { value: "marketing" } })
    fireEvent.change(within(dialog).getByLabelText("Deadline"), { target: { value: "offset:-14" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Add tasks" }))
    expect(screen.queryByRole("dialog", { name: "Paste tasks" })).toBeNull()
    const fresh = latest.steps.filter(step => !["A", "B"].includes(step.key))
    expect(fresh.map(step => step.title)).toEqual(["Print name tags", "Buy a thank-you gift"])
    expect(fresh.every(step => step.dependsOn?.length === 0 && !step.cond && step.placement?.branchId === "main")).toBe(true)
    expect(fresh.map(step => latest.stepTeams[step.key])).toEqual(["marketing", "marketing"])
    expect(fresh.map(step => latest.milestoneGraph!.taskAnchors[step.key])).toEqual([{ eventDayId: "__event__", offsetDays: -14, unit: "calendar" }, { eventDayId: "__event__", offsetDays: -14, unit: "calendar" }])
    // Existing tasks keep their links and teams.
    expect(latest.steps.filter(step => ["A", "B"].includes(step.key))).toEqual(before.steps)
    expect(screen.getByText("Added 2 tasks.")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Undo edit" }))
    expect(latest.steps).toEqual(before.steps)
  })

  it("Paste tasks starts from the selected task's team and deadline", () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "Edit B" }))
    menu("Add", "Paste tasks")
    const dialog = screen.getByRole("dialog", { name: "Paste tasks" })
    expect((within(dialog).getByLabelText("Team") as HTMLSelectElement).value).toBe("events")
    fireEvent.keyDown(document, { key: "Escape" })
    expect(screen.queryByRole("dialog", { name: "Paste tasks" })).toBeNull()
  })

  it("renames a task, changes effort and target, and keeps its identity and prerequisites", () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "Edit B" }))
    fireEvent.change(screen.getByLabelText("Task name"), { target: { value: "Confirm transport" } })
    fireEvent.change(screen.getByLabelText("Finish by (T±)"), { target: { value: "-14" } })
    advanced()
    fireEvent.change(screen.getByLabelText("Days of work"), { target: { value: "2" } })
    fireEvent.change(screen.getByLabelText("Details"), { target: { value: "Confirm seats and pickup point." } })
    expect(latest.steps.find(step => step.key === "B")).toMatchObject({ title: "Confirm transport", estDays: 2, startPolicy: "effort", dependsOn: ["A"], why: "Confirm seats and pickup point." })
    expect(latest.milestoneGraph?.taskAnchors.B.offsetDays).toBe(-14)
  })

  it("assigns a branch to an existing team without changing task definitions", () => {
    show()
    fireEvent.click(screen.getAllByRole("button", { name: /, edit branch$/ })[0])
    const before = structuredClone(latest.steps)
    fireEvent.change(screen.getByLabelText("Team"), { target: { value: "marketing" } })
    expect(latest.stepTeams.B).toBe("marketing")
    expect(latest.steps).toEqual(before)
    expect(latest.milestoneGraph?.teamBranches[0].teamId).toBe("marketing")
  })

  it("inserts in the selected branch with the selected situation category and can undo the entire insertion", () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "Edit B" }))
    advanced()
    fireEvent.click(screen.getByRole("button", { name: "Add before" }))
    const fresh = latest.steps.find(step => !["A", "B"].includes(step.key))!
    expect(fresh).toMatchObject({ stepKind: "situation", cond: "speaker", placement: { branchId: "speaker" }, dependsOn: ["A"], ownerRoleId: null, teamDefaultOwner: true })
    expect(latest.stepTeams[fresh.key]).toBe("events")
    expect(latest.steps.find(step => step.key === "B")?.dependsOn).toEqual([fresh.key])
    fireEvent.click(screen.getByRole("button", { name: "Undo edit" }))
    expect(latest.steps).toHaveLength(2)
    expect(latest.steps.find(step => step.key === "B")?.dependsOn).toEqual(["A"])
    expect(latest.stepTeams[fresh.key]).toBeUndefined()
  })

  it("hides dependency authoring in the legacy workflow and leaves the saved graph intact", () => {
    show()
    const original = structuredClone(latest)
    fireEvent.doubleClick(screen.getByTestId("workflow-main-track"))
    fireEvent.click(screen.getByRole("button", { name: "Edit B" }))
    advanced()
    expect(screen.queryByRole("combobox", { name: "Waits for" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Connect on canvas" })).toBeNull()
    expect(screen.queryByText(/^Unlocks:/)).toBeNull()
    expect(latest).toEqual(original)
  })

  it("inserts before a merge in its own team and category without a branch picker", () => {
    show([task("Speaker task"), { ...task("Marketing task"), placement: { branchId: "marketing", order: 1 }, stepKind: "core", cond: undefined }, { ...task("Merge", ["Speaker task", "Marketing task"]), placement: { branchId: "main", order: 2 }, stepKind: "core", cond: undefined }])
    fireEvent.click(screen.getByRole("button", { name: "Edit Merge" }))
    expect(screen.queryByLabelText("Insertion branch")).toBeNull()
    expect(screen.queryByRole("button", { name: "Add parallel" })).toBeNull()
    advanced()
    fireEvent.click(screen.getByRole("button", { name: "Add before" }))
    const fresh = latest.steps.find(step => !["Speaker task", "Marketing task", "Merge"].includes(step.key))!
    expect(latest.steps).toHaveLength(4)
    expect(fresh).toMatchObject({ placement: { branchId: "main" }, dependsOn: ["Speaker task", "Marketing task"], stepKind: "core" })
    expect(fresh.cond).toBeUndefined()
    expect(latest.stepTeams[fresh.key]).toBe("events")
    expect(latest.steps.find(step => step.key === "Merge")?.dependsOn).toEqual([fresh.key])
  })

  it("keeps malformed work estimates out of the saved definition", () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "Edit B" }))
    advanced()
    fireEvent.change(screen.getByLabelText("Days of work"), { target: { value: "1.5" } })
    expect(latest.steps.find(step => step.key === "B")?.estDays).toBe(1)
    expect(screen.getByRole("alert").textContent).toContain("whole number")
  })

  it("adds a branch using an existing organization team and can add its first task", () => {
    show()
    const before = structuredClone(latest.steps)
    menu("Add", "Team branch")
    expect(screen.getByRole("heading", { name: "Add team branch" })).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Team"), { target: { value: "marketing" } })
    fireEvent.click(within(screen.getByTestId("workflow-builder-details")).getByRole("button", { name: "Add branch" }))
    expect(latest.steps).toEqual(before)
    const branch = latest.milestoneGraph!.teamBranches.at(-1)!
    expect(branch.teamId).toBe("marketing")
    expect(branch.stepIds).toEqual([])
    fireEvent.click(within(screen.getByTestId(`workflow-segment-${branch.id}`)).getByRole("button", { name: /^Add task to / }))
    expect(latest.stepTeams[latest.steps.at(-1)!.key]).toBe("marketing")
  })

  it("can clear a branch team and add unassigned work without inventing mapping values", () => {
    show()
    fireEvent.click(screen.getAllByRole("button", { name: /, edit branch$/ })[0])
    fireEvent.change(screen.getByLabelText("Team"), { target: { value: "" } })
    expect(latest.stepTeams).toEqual({})
    expect(latest.milestoneGraph?.teamBranches[0].teamId).toBe("")
    fireEvent.click(screen.getByRole("button", { name: "+ Task" }))
    expect(latest.steps).toHaveLength(3)
    expect(Object.values(latest.stepTeams)).toEqual([])
    expect(latest.milestoneGraph?.teamBranches[0].stepIds).toHaveLength(3)
  })

  it("edits both endpoints and both event days in Details, with up to three day options", () => {
    show([])
    fireEvent.click(screen.getByTestId("workflow-start"))
    fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "Begin planning" } })
    fireEvent.change(screen.getByLabelText("Details"), { target: { value: "Gather the team" } })
    expect(latest.milestoneGraph?.start).toEqual({ title: "Begin planning", details: "Gather the team" })
    fireEvent.click(screen.getByTestId("workflow-done"))
    fireEvent.change(screen.getByLabelText("Station name"), { target: { value: "All complete" } })
    expect(latest.milestoneGraph?.done.title).toBe("All complete")
    fireEvent.click(screen.getByTestId("workflow-event-day-1"))
    fireEvent.change(screen.getByLabelText("Event day name"), { target: { value: "Opening" } })
    fireEvent.click(within(screen.getByRole("group", { name: "Usually lasts" })).getByRole("button", { name: "2 days" }))
    fireEvent.click(screen.getByTestId("workflow-event-day-2"))
    fireEvent.change(screen.getByLabelText("Event day name"), { target: { value: "Showcase" } })
    fireEvent.change(screen.getByLabelText("Days after Day 1"), { target: { value: "3" } })
    expect(latest.milestoneGraph?.eventDays.map(day => [day.title, day.offsetDays])).toEqual([["Opening", 0], ["Showcase", 3]])
    expect(within(screen.getByRole("group", { name: "Usually lasts" })).getAllByRole("button").map(button => [button.textContent, button.getAttribute("aria-pressed")])).toEqual([["1 day", "false"], ["2 days", "true"], ["3 days", "false"]])
    expect(latest.steps).toEqual([])
  })

  it("does not silently chain independent same-team tasks when editing their definitions", () => {
    show([task("A"), task("B")])
    fireEvent.click(screen.getByRole("button", { name: "Edit B" }))
    fireEvent.change(screen.getByLabelText("Task name"), { target: { value: "Updated B" } })
    expect(latest.steps.map(step => step.dependsOn)).toEqual([[], []])
    expect(latest.steps.map(step => step.key)).toEqual(["A", "B"])
  })

  it("bulk-assigns selected steps to a team branch in one undoable edit", () => {
    show([task("A"), task("B", ["A"]), { ...task("C"), placement: { branchId: "main", order: 3 } }])
    const before = structuredClone(latest)
    menu("Add", "Team branch")
    fireEvent.change(screen.getByLabelText("Team"), { target: { value: "marketing" } })
    fireEvent.click(within(screen.getByTestId("workflow-builder-details")).getByRole("button", { name: "Add branch" }))
    const target = latest.milestoneGraph!.teamBranches.at(-1)!
    expect(screen.getByRole("heading", { name: "Marketing team path" })).toBeTruthy()
    expect(screen.getByText("0 steps")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "+ Select steps" }))
    expect(screen.getByRole("button", { name: "Select steps" }).getAttribute("aria-pressed")).toBe("true")
    expect((screen.getByRole("button", { name: "Assign 0 steps" }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Select A" }))
    fireEvent.click(screen.getByRole("button", { name: "Select C" }))
    fireEvent.click(screen.getByRole("button", { name: "Select B" }))
    fireEvent.click(screen.getByRole("button", { name: "Select C" }))
    expect(screen.getByText("2 steps selected")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Assign 2 steps" }))
    expect(latest.milestoneGraph!.teamBranches.find(branch => branch.id === target.id)!.stepIds).toEqual(["A", "B"])
    expect([latest.stepTeams.A, latest.stepTeams.B, latest.stepTeams.C]).toEqual(["marketing", "marketing", "events"])
    expect(latest.steps.map(step => step.key)).toEqual(["A", "B", "C"])
    expect(screen.getByText("Moved 2 steps to Marketing team.")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Select steps" }).getAttribute("aria-pressed")).toBe("false")
    fireEvent.click(screen.getByRole("button", { name: "Undo edit" }))
    expect(latest.milestoneGraph!.teamBranches.find(branch => branch.id === target.id)!.stepIds).toEqual([])
    expect(latest.stepTeams).toEqual(before.stepTeams)
  })

  it("leaves select mode with Escape and asks for a branch when none exists", () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "Select steps" }))
    expect(screen.getByTestId("workflow-builder-details")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Select A" }))
    expect(screen.getByText("1 step selected")).toBeTruthy()
    fireEvent.keyDown(window, { key: "Escape" })
    expect(screen.getByRole("button", { name: "Select steps" }).getAttribute("aria-pressed")).toBe("false")
    expect(screen.getByRole("button", { name: "+ Select steps" })).toBeTruthy()
    cleanup()
    show([])
    fireEvent.click(screen.getByRole("button", { name: "Select steps" }))
    expect(screen.getByRole("alert").textContent).toBe("Choose a team branch first.")
  })

  it("shows the branch roster from mapped roles and its description, and protects a branch that has steps", () => {
    const state = { ...seeded, org: { ...seeded.org, workflowRoleTeams: { "r-events": "events" } } }
    const holder = state.people.find(person => person.id === state.roles.find(role => role.id === "r-events")!.holderId)!
    show(undefined, state)
    fireEvent.click(screen.getAllByRole("button", { name: /, edit branch$/ })[0])
    expect(screen.getByRole("heading", { name: "Events team path" })).toBeTruthy()
    expect(within(screen.getByRole("list", { name: "Team roster" })).getByText(`${holder.name.split(" ")[0]} · Events lead`)).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Description"), { target: { value: "Books rooms and speakers." } })
    expect(latest.milestoneGraph!.teamBranches[0].details).toBe("Books rooms and speakers.")
    expect((screen.getByRole("button", { name: "Delete team branch" }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText("Move its steps first.")).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Team"), { target: { value: "marketing" } })
    expect(screen.getByText("No roles mapped to this team yet. Map roles in Teams.")).toBeTruthy()
  })
  it("puts task conditions and uncommon fields in Advanced", () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "Edit B" }))
    const details = screen.getByTestId("workflow-builder-details")
    const advancedSection = within(details).getByText("Advanced").closest("details")!
    expect(advancedSection.open).toBe(false)
    const ordered = [
      within(details).getByLabelText("Task name"), within(details).getByRole("group", { name: "Team" }), within(details).getByLabelText("Finish by (T±)"),
      within(details).getByText(/^Owner: /), within(details).getByLabelText("Days of work"),
    ]
    // A template asks for no person (Juanxi 2026-12-12); Delete task is on the first level, after Advanced.
    expect(within(details).queryByLabelText("Who does it")).toBeNull()
    const remove = within(details).getByRole("button", { name: "Delete task" })
    expect(advancedSection.contains(remove)).toBe(false)
    expect(advancedSection.compareDocumentPosition(remove) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    for (const element of ordered) expect(advancedSection.contains(element)).toBe(false)
    for (let index = 1; index < ordered.length; index++) expect(ordered[index - 1].compareDocumentPosition(ordered[index]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(details).getByText(/^Preview target: /)).toBeTruthy()
    advanced()
    for (const label of ["Team branch", "Details"]) expect(advancedSection.contains(within(details).getByLabelText(label))).toBe(true)
    for (const name of ["Add before", "Add next"]) expect(advancedSection.contains(within(details).getByRole("button", { name }))).toBe(true)
    // B sits in the Speaker situation: "Only if …" Speaker, merged from the former "Required when".
    const create = within(details).getByRole("group", { name: "When this task applies" })
    expect(advancedSection.contains(create)).toBe(true)
    expect(within(create).getByRole("button", { name: "Only if …" }).getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(within(create).getByRole("button", { name: "Only if …" }))
    expect((within(details).getByLabelText("Only if") as HTMLSelectElement).value).toBe("condition:speaker")
    expect(within(details).getByRole("option", { name: "Speaker checklist" })).toBeTruthy()
    fireEvent.click(within(create).getByRole("button", { name: "Always" }))
    expect(latest.steps.find(step => step.key === "B")?.placement?.branchId).toBe("main")
    expect(within(details).queryByLabelText("Only if")).toBeNull()
    // An older fixed owner still shows and can be switched to the team's lead.
    expect(within(details).getByText(/^Owner: Jordan Patel \(Events lead\)\./)).toBeTruthy()
    fireEvent.click(within(details).getByRole("button", { name: "Use team lead" }))
    expect(latest.steps.find(step => step.key === "B")).toMatchObject({ ownerRoleId: null, teamDefaultOwner: true })
    expect(within(details).getByText("Owner: picked when you create an event. The team lead is suggested.")).toBeTruthy()
  })

  describe("Delete task (Juanxi 2026-12-12)", () => {
    it("asks first from the first-level button; Cancel keeps the task and Undo brings a deleted one back", () => {
      show()
      fireEvent.click(screen.getByRole("button", { name: "Edit B" }))
      fireEvent.click(within(screen.getByTestId("workflow-builder-details")).getByRole("button", { name: "Delete task" }))
      let dialog = screen.getByRole("dialog", { name: "Delete this task?" })
      expect(within(dialog).getByText("Are you sure you want to delete “B”? You can undo this.")).toBeTruthy()
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
      expect(screen.queryByRole("dialog")).toBeNull()
      expect(latest.steps.map(step => step.key)).toEqual(["A", "B"])
      fireEvent.click(within(screen.getByTestId("workflow-builder-details")).getByRole("button", { name: "Delete task" }))
      dialog = screen.getByRole("dialog", { name: "Delete this task?" })
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }))
      expect(latest.steps.map(step => step.key)).toEqual(["A"])
      expect(screen.queryByRole("dialog")).toBeNull()
      fireEvent.click(screen.getByRole("button", { name: "Undo edit" }))
      expect(latest.steps.map(step => step.key)).toEqual(["A", "B"])
    })

    it("opens the same confirmation on Backspace or Delete, but not while typing or with a modifier key", () => {
      show()
      fireEvent.click(screen.getByRole("button", { name: "Edit B" }))
      const name = screen.getByLabelText("Task name")
      fireEvent.keyDown(name, { key: "Backspace" })
      fireEvent.keyDown(document.body, { key: "Backspace", metaKey: true })
      expect(screen.queryByRole("dialog")).toBeNull()
      fireEvent.keyDown(document.body, { key: "Backspace" })
      fireEvent.click(within(screen.getByRole("dialog", { name: "Delete this task?" })).getByRole("button", { name: "Cancel" }))
      fireEvent.keyDown(screen.getByRole("button", { name: "Edit B" }), { key: "Delete" })
      fireEvent.click(within(screen.getByRole("dialog", { name: "Delete this task?" })).getByRole("button", { name: "Delete" }))
      expect(latest.steps.map(step => step.key)).toEqual(["A"])
    })

    it("explains why a school task cannot be deleted, from the key or the disabled button", () => {
      const school = EVENT_STEPS.find(step => step.ruleIds?.length)!
      show([task("A"), { ...task("S"), title: "School step", ruleIds: school.ruleIds }])
      fireEvent.click(screen.getByRole("button", { name: "Edit School step" }))
      expect((within(screen.getByTestId("workflow-builder-details")).getByRole("button", { name: "Delete task" }) as HTMLButtonElement).disabled).toBe(true)
      fireEvent.keyDown(document.body, { key: "Backspace" })
      const dialog = screen.getByRole("dialog", { name: "This task can't be deleted" })
      expect(within(dialog).queryByRole("button", { name: "Delete" })).toBeNull()
      fireEvent.click(within(dialog).getByRole("button", { name: "OK" }))
      expect(latest.steps.map(step => step.key)).toEqual(["A", "S"])
    })

    it("leaves Backspace alone while Manage conditions is open over the task, and when focus is outside the workflow editor", () => {
      show()
      fireEvent.click(screen.getByRole("button", { name: "Edit B" }))
      fireEvent.click(within(screen.getByTestId("workflow-builder")).getByRole("button", { name: "Manage conditions" }))
      const manage = within(screen.getByRole("dialog", { name: "Manage conditions" }))
      fireEvent.keyDown(manage.getByRole("heading", { name: "Manage conditions" }), { key: "Backspace" })
      fireEvent.click(manage.getByRole("button", { name: "Add question" }))
      fireEvent.keyDown(manage.getByLabelText("Question text"), { key: "Backspace" })
      expect(screen.queryByRole("dialog", { name: "Delete this task?" })).toBeNull()
      fireEvent.click(manage.getByRole("button", { name: "Cancel" }))
      fireEvent.click(manage.getByRole("button", { name: "Done" }))
      expect(screen.queryByRole("dialog")).toBeNull()
      const outside = document.createElement("button")
      outside.textContent = "Another panel"
      document.body.append(outside)
      outside.focus()
      fireEvent.keyDown(outside, { key: "Backspace" })
      expect(screen.queryByRole("dialog")).toBeNull()
      outside.remove()
      fireEvent.keyDown(document.body, { key: "Backspace" })
      expect(screen.getByRole("dialog", { name: "Delete this task?" })).toBeTruthy()
    })

    it("has no Backspace shortcut in an event's own flow", () => {
      render(<RailProvider><WorkflowBuilder state={seeded} steps={[task("A"), task("B")]} stepTeams={{ A: "events", B: "events" }} teams={teams} policy="custom" event={{ ...seeded.events[0] }} onChange={() => true} /><Details /></RailProvider>)
      fireEvent.click(screen.getByRole("button", { name: "Edit B" }))
      fireEvent.keyDown(document.body, { key: "Backspace" })
      expect(screen.queryByRole("dialog")).toBeNull()
    })
  })

  it("changes the team with Team buttons, moving the task to that team's branch", () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "Edit B" }))
    const group = screen.getByRole("group", { name: "Team" })
    expect(within(group).getAllByRole("button").map(button => [button.textContent, button.getAttribute("aria-pressed")])).toEqual([["Events team", "true"], ["Marketing team", "false"]])
    fireEvent.click(within(group).getByRole("button", { name: "Marketing team" }))
    expect(latest.stepTeams).toMatchObject({ A: "events", B: "marketing" })
    // A and B shared one Events branch, so B's new branch keeps that interval.
    const source = latest.milestoneGraph!.teamBranches.find(branch => branch.stepIds.includes("A"))!
    const target = latest.milestoneGraph!.teamBranches.find(branch => branch.stepIds.includes("B"))!
    expect(target).toMatchObject({ teamId: "marketing", fromId: source.fromId, toId: source.toId })
    expect(within(screen.getByRole("group", { name: "Team" })).getByRole("button", { name: "Marketing team" }).getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(screen.getByRole("button", { name: "Undo edit" }))
    expect(latest.stepTeams.B).toBe("events")
  })

  it("offers deadline groups only on an older draft, and Undo brings the old graph back", () => {
    show()
    const before = structuredClone(latest)
    expect(before.milestoneGraph).toBeUndefined()
    fireEvent.click(screen.getByRole("button", { name: "Edit B" }))
    const graph = createWorkflowMilestoneGraph(before.steps, before.stepTeams)
    expect(screen.getByText(/^Deadline groups: merge this workflow's deadlines into up to 8 groups\./)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Use deadline groups" }))
    expect(latest.milestoneGraph?.deadlineGroups?.map(group => group.offsetDays)).toEqual([-60, -30, -14, -7, 0, 7])
    expect(latest.milestoneGraph?.routeDependencies).toBe(false)
    expect(screen.getByText("Deadline groups are ready.")).toBeTruthy()
    // Juanxi 2026-12-12: the deadline views are the only frame; no card around them (that was a box inside a box).
    expect(screen.getByTestId("workflow-builder").querySelector(".wfb-card")).toBeNull()
    expect(screen.getByTestId("deadline-workflow-views").parentElement?.className).toBe("wfb-stack")
    expect(screen.queryByRole("button", { name: "Use deadline groups" })).toBeNull()
    expect(screen.queryByLabelText("Finish by (T±)")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Undo edit" }))
    expect(latest.milestoneGraph).toEqual(graph)
    expect(latest.steps).toEqual(before.steps)
    expect(screen.getByRole("button", { name: "Use deadline groups" })).toBeTruthy()
  })

  it("keeps only authored dependencies when an old template gets a new task in a grouped cell", () => {
    const steps = [task("A"), task("B"), task("C", ["A"])]
    const stepTeams = { A: "events", B: "events", C: "events" }
    const graph = withDefaultDeadlineGroups(createWorkflowMilestoneGraph(steps, stepTeams))
    expect(workflowMilestoneSteps(steps, graph).find(step => step.key === "B")?.dependsOn).toEqual(["A"])
    show(steps, seeded, { stepTeams, milestoneGraph: graph })

    fireEvent.click(screen.getByRole("button", { name: "Add task for Events team, T−7" }))
    expect(latest.steps).toHaveLength(4)
    expect(latest.steps.find(step => step.key === "B")?.dependsOn).toEqual([])
    expect(latest.steps.find(step => step.key === "C")?.dependsOn).toEqual(["A"])
    expect(latest.milestoneGraph?.routeDependencies).toBe(false)
    expect(latest.milestoneGraph?.taskAnchors.B).toEqual(graph.taskAnchors.B)
  })

  it("picks a deadline group with pills, warns when it gives less time, and leaves school deadlines to the rule engine", () => {
    show([task("A"), task("B", ["A"]), { ...task("School"), ruleIds: ["R03"] }])
    fireEvent.click(screen.getByRole("button", { name: "Use deadline groups" }))
    fireEvent.click(screen.getByRole("button", { name: /^B/ }))
    const pills = () => within(screen.getByRole("group", { name: "Deadline" })).getAllByRole("button")
    expect(pills().map(button => button.textContent)).toEqual(["T−60", "T−30", "T−14", "T−7", "Event day", "T+7"])
    expect(pills().filter(button => button.getAttribute("aria-pressed") === "true").map(button => button.textContent)).toEqual(["T−7"])
    fireEvent.click(screen.getByRole("button", { name: "Event day" }))
    expect(latest.milestoneGraph?.taskAnchors.B).toMatchObject({ offsetDays: 0, unit: "calendar" })
    expect(screen.getByText("B is now due at Event day: 7 days less.")).toBeTruthy()
    expect(screen.getByText(/^Preview target: /)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "T−14" }))
    expect(latest.milestoneGraph?.taskAnchors.B.offsetDays).toBe(-14)
    expect(screen.queryByText("B is now due at Event day: 7 days less.")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: /^School/ }))
    expect(pills().every(button => (button as HTMLButtonElement).disabled)).toBe(true)
    expect(screen.getByText("School deadline: the rule engine sets this date.")).toBeTruthy()
  })
  it("edits deadline groups from the views: previews earlier and later changes, a new group fits the 8-group limit, and a cell adds a task there", () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "Use deadline groups" }))
    fireEvent.click(screen.getByRole("button", { name: "Edit deadline group T−7" }))
    const days = () => screen.getByLabelText("Days")
    fireEvent.change(days(), { target: { value: "5" } })
    expect(screen.getByText("2 tasks move 2 days later.")).toBeTruthy()
    fireEvent.change(days(), { target: { value: "10" } })
    expect(screen.getByText("2 tasks move 3 days earlier.")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Move group" }))
    expect(latest.milestoneGraph?.deadlineGroups?.map(group => group.offsetDays)).toContain(-10)
    expect(latest.milestoneGraph?.taskAnchors.A.offsetDays).toBe(-10)
    menu("Add", "Deadline group")
    fireEvent.change(days(), { target: { value: "90" } })
    fireEvent.click(screen.getByRole("button", { name: "Add group" }))
    expect(latest.milestoneGraph?.deadlineGroups).toHaveLength(7)
    fireEvent.click(within(screen.getByRole("group", { name: "Team filter" })).getByRole("button", { name: "Marketing team" }))
    fireEvent.click(screen.getByRole("button", { name: "Add task for Marketing team, T−90" }))
    const fresh = latest.steps.find(item => !["A", "B"].includes(item.key))!
    expect(latest.stepTeams[fresh.key]).toBe("marketing")
    expect(latest.milestoneGraph?.taskAnchors[fresh.key]).toMatchObject({ offsetDays: -90, unit: "calendar" })
  })
  it("shows all three event dates in both views and resolves occupied removal in one undoable edit", () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "Use deadline groups" }))
    fireEvent.click(screen.getByRole("button", { name: "3 days" }))
    expect(screen.getByRole("button", { name: "Edit deadline group Day 3" })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Lanes" }))
    expect(screen.getByTestId("workflow-deadline-station-__event3__").textContent).toBe("Day 3")
    fireEvent.click(screen.getByRole("button", { name: "Milestones" }))
    fireEvent.click(screen.getByRole("button", { name: "Edit deadline group T−7" }))
    fireEvent.click(screen.getByRole("button", { name: "Delete group" }))
    const before = structuredClone(latest)
    const confirm = screen.getByRole("button", { name: "Confirm delete group" }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    fireEvent.click(within(screen.getByRole("group", { name: "Confirm group deletion" })).getByRole("button", { name: "Cancel" }))
    expect(latest).toEqual(before)
    fireEvent.click(screen.getByRole("button", { name: "Delete group" }))
    fireEvent.change(screen.getByLabelText("Move tasks to"), { target: { value: "__event3__" } })
    expect(screen.getByText(/^2 tasks: .+ → /)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Confirm delete group" }))
    expect(latest.steps).toEqual(before.steps)
    expect(latest.milestoneGraph?.taskAnchors.B.eventDayId).toBe("__event3__")
    fireEvent.click(screen.getByRole("button", { name: "1 day" }))
    expect(screen.getByRole("dialog", { name: "Change event length" })).toBeTruthy()
    fireEvent.click(within(screen.getByRole("dialog", { name: "Change event length" })).getByRole("button", { name: "Cancel" }))
    expect(latest.milestoneGraph?.taskAnchors.B.eventDayId).toBe("__event3__")
    fireEvent.click(screen.getByRole("button", { name: "Undo edit" }))
    expect(latest).toEqual(before)
  })
  it("sets a task condition in Advanced and renames or safely removes it in Manage conditions", () => {
    show([{ ...task("A"), placement: { branchId: "main", order: 0 }, cond: undefined }, task("B", ["A"])], undefined, { customConditions: [] })
    fireEvent.click(screen.getByRole("button", { name: "Edit A" }))
    advanced()
    const condition = () => within(screen.getByRole("group", { name: "When this task applies" }))
    expect(condition().getByRole("button", { name: "Always" }).getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(condition().getByRole("button", { name: "Only if …" }))
    expect(latest.steps.find(step => step.key === "A")!.placement?.branchId).toBe("main")
    fireEvent.change(screen.getByLabelText("Only if"), { target: { value: "__add__" } })
    fireEvent.change(screen.getByLabelText("New question"), { target: { value: "Livestream" } })
    fireEvent.click(screen.getByRole("button", { name: "Add question" }))
    expect(latest.customConditions).toEqual([{ id: "cc-1", label: "Livestream" }])
    expect(latest.steps.find(step => step.key === "A")!).toMatchObject({ customCond: "cc-1", placement: { branchId: "main" } })
    expect(screen.getByText("New event asks “Livestream?” and creates this task on Yes.")).toBeTruthy()
    fireEvent.click(condition().getByRole("button", { name: "Only if …" }))
    fireEvent.change(screen.getByLabelText("Only if"), { target: { value: "__add__" } })
    fireEvent.change(screen.getByLabelText("New question"), { target: { value: "livestream" } })
    fireEvent.click(screen.getByRole("button", { name: "Add question" }))
    expect(screen.getByRole("alert").textContent).toMatch(/different/)
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    const details = within(screen.getByTestId("workflow-builder-details"))
    fireEvent.click(details.getByRole("button", { name: "Manage conditions" }))
    const dialog = () => within(screen.getByRole("dialog", { name: "Manage conditions" }))
    // Clicking the name edits it in place; Enter keeps it.
    fireEvent.click(dialog().getByRole("button", { name: "Rename Livestream" }))
    fireEvent.change(dialog().getByLabelText("Name of Livestream"), { target: { value: "Stream online" } })
    fireEvent.keyDown(dialog().getByLabelText("Name of Livestream"), { key: "Enter" })
    fireEvent.click(dialog().getByRole("button", { name: "Save conditions" }))
    expect(latest.customConditions).toEqual([{ id: "cc-1", label: "Stream online" }])
    fireEvent.click(details.getByRole("button", { name: "Manage conditions" }))
    fireEvent.click(dialog().getByRole("button", { name: "Delete Stream online" }))
    const confirm = within(screen.getByRole("dialog", { name: "Delete “Stream online”?" }))
    expect(confirm.getByText("1 task uses this question: A.")).toBeTruthy()
    expect((confirm.getByLabelText("For tasks using this question") as HTMLSelectElement).value).toBe("always")
    fireEvent.click(confirm.getByRole("button", { name: "Delete question" }))
    fireEvent.click(dialog().getByRole("button", { name: "Save conditions" }))
    expect(latest.customConditions).toEqual([])
    expect(latest.steps.find(step => step.key === "A")!.customCond).toBeUndefined()
    expect(condition().getByRole("button", { name: "Always" }).getAttribute("aria-pressed")).toBe("true")
  })
  it("reorders and hides a common question without changing task predicates, and undoes both together", () => {
    show()
    const before = structuredClone(latest.steps)
    fireEvent.click(within(screen.getByTestId("workflow-builder")).getByRole("button", { name: "Manage conditions" }))
    const dialog = within(screen.getByRole("dialog", { name: "Manage conditions" }))
    fireEvent.click(dialog.getByRole("checkbox", { name: "Common: Guest speaker or performer" }))
    fireEvent.click(dialog.getByRole("button", { name: "Move Guest speaker or performer up" }))
    fireEvent.click(dialog.getByRole("button", { name: "Save conditions" }))
    expect(latest.eventQuestionSettings?.slice(0, 3)).toEqual([{ id: "food", common: true }, { id: "speaker", common: false }, { id: "funding", common: true }])
    expect(latest.steps).toEqual(before)
    fireEvent.click(screen.getByRole("button", { name: "Undo edit" }))
    expect(latest.eventQuestionSettings).toBeUndefined()
  })
  it("lets a custom workflow add questions even with none previously saved", () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "Edit A" }))
    advanced()
    fireEvent.click(screen.getByRole("button", { name: "Only if …" }))
    const only = screen.getByLabelText("Only if") as HTMLSelectElement
    expect([...only.options].map(option => option.value)).toContain("__add__")
  })

  describe("who does it (DECISIONS §6a)", () => {
    // Events team led by the Events lead; Marketing team has two roles and no lead.
    const led = { ...seeded, org: { ...seeded.org, workflowTeams: [{ id: "events", name: "Events team", leadRoleId: "r-events" }, { id: "marketing", name: "Marketing team" }], workflowRoleTeams: { "r-events": "events", "r-sec": "events", "r-mkt": "marketing", "r-fin": "marketing" } } }
    const owned = (key: string, ownerRoleId: string, fn: StepTemplate["fn"] = "programs") => ({ ...task(key), ownerRoleId, fn })

    it("a task added in a team's row is owned by the team's lead, shown by name", () => {
      show([owned("A", "r-sec", "secretary")], led)
      fireEvent.click(screen.getByRole("button", { name: "Use deadline groups" }))
      fireEvent.click(screen.getByRole("button", { name: "Add task for Events team, T−7" }))
      const fresh = latest.steps.find(step => step.key !== "A")!
      // Not copied from the row's last task (Secretary), and not left empty.
      expect(fresh).toMatchObject({ ownerRoleId: null, teamDefaultOwner: true, dependsOn: [] })
      expect(fresh.cond).toBeUndefined()
      // People are picked when an event is created; the template names no one.
      expect(screen.queryByLabelText("Who does it")).toBeNull()
      expect(screen.getByText("Owner: picked when you create an event. The team lead is suggested.")).toBeTruthy()
      expect(screen.queryByText("No lead set")).toBeNull()
    })

    it("a team with no lead displays the staffed fallback", () => {
      show([owned("A", "r-events")], led)
      menu("Add", "Paste tasks")
      const dialog = screen.getByRole("dialog", { name: "Paste tasks" })
      fireEvent.change(within(dialog).getByLabelText("Team"), { target: { value: "marketing" } })
      fireEvent.change(within(dialog).getByLabelText("One task per line"), { target: { value: "Post on Instagram" } })
      fireEvent.click(within(dialog).getByRole("button", { name: "Add tasks" }))
      const fresh = latest.steps.find(step => step.title === "Post on Instagram")!
      expect(fresh).toMatchObject({ ownerRoleId: null, teamDefaultOwner: true })
      fireEvent.click(screen.getByRole("button", { name: "Edit Post on Instagram" }))
      expect(screen.getByText("Owner: picked when you create an event. The team lead is suggested.")).toBeTruthy()
    })

    it("moving a template task to another team hands it to that team's default owner, and Undo restores the old owner", () => {
      show([{ ...task("A"), ownerRoleId: null, teamDefaultOwner: true }, owned("B", "r-sec", "secretary")], led)
      fireEvent.click(screen.getByRole("button", { name: "Edit A" }))
      fireEvent.click(within(screen.getByRole("group", { name: "Team" })).getByRole("button", { name: "Marketing team" }))
      expect(latest.steps.find(step => step.key === "A")).toMatchObject({ ownerRoleId: null, teamDefaultOwner: true })
      fireEvent.click(screen.getByRole("button", { name: "Edit B" }))
      expect(screen.getByText(/^Owner: Priya .*\(Secretary\)\./)).toBeTruthy()
      fireEvent.click(within(screen.getByRole("group", { name: "Team" })).getByRole("button", { name: "Marketing team" }))
      // An Events-team Secretary no longer fits a Marketing task: the task follows the Marketing default.
      expect(latest.steps.find(step => step.key === "B")).toMatchObject({ ownerRoleId: null, teamDefaultOwner: true })
      fireEvent.click(screen.getByRole("button", { name: "Undo edit" }))
      expect(latest.steps.find(step => step.key === "B")).toMatchObject({ ownerRoleId: "r-sec" })
      fireEvent.click(screen.getByRole("button", { name: "Undo edit" }))
      expect(latest.stepTeams.A).toBe("events")
      expect(latest.steps.find(step => step.key === "A")?.teamDefaultOwner).toBe(true)
    })

    it("an event's own flow keeps Who does it, with the task's team listed first", () => {
      const event = { ...seeded.events[0], teamLeads: {} }
      render(<RailProvider><WorkflowBuilder state={led} steps={[{ ...task("A"), ownerRoleId: null, teamDefaultOwner: true }]} stepTeams={{ A: "marketing" }} teams={teams} policy="custom" event={event} onChange={() => true} /><Details /></RailProvider>)
      fireEvent.click(screen.getByRole("button", { name: "Edit A" }))
      const who = screen.getByLabelText("Who does it") as HTMLSelectElement
      expect(who.selectedOptions[0].textContent).toBe("Team default")
      expect([...who.querySelectorAll("optgroup")].map(group => group.label)).toEqual(["Marketing team", "Events team", "Other roles"])
      expect(screen.getByText("Staffed team fallback: Maya Chen (Treasurer).")).toBeTruthy()
    })
  })

  it("keeps a refused event-flow edit out of the shared Undo history", () => {
    const steps = [task("A")], stepTeams = { A: "events" }
    const milestoneGraph = adoptDeadlineGroups(steps, createWorkflowMilestoneGraph(steps, stepTeams)).graph
    const initial = { steps, stepTeams, milestoneGraph }
    render(<App initial={initial} allowSave={() => false} />)
    fireEvent.click(screen.getByRole("button", { name: "Lanes" }))
    fireEvent.click(screen.getByRole("button", { name: "Add task for Marketing team, Event day" }))
    expect(latest).toEqual(initial)
    expect((screen.getByRole("button", { name: "Undo edit" }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByTestId("workflow-builder-details")).toBeNull()
  })

  it("reorders and restores Lanes without writing the workflow", () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "Use deadline groups" }))
    const grouped = structuredClone(latest)
    const switchView = (name: "Milestones" | "Lanes") => fireEvent.click(screen.getByRole("button", { name }))
    const laneNames = () => within(screen.getByRole("region", { name: "Workflow deadlines and team lanes" })).getAllByRole("group").map(lane => lane.getAttribute("aria-label"))
    switchView("Lanes")
    expect(laneNames()).toEqual(["Events team", "Marketing team"])
    fireEvent.click(screen.getByRole("button", { name: "Move Marketing team lane up" }))
    expect(laneNames()).toEqual(["Marketing team", "Events team"])
    switchView("Milestones")
    switchView("Lanes")
    expect(laneNames()).toEqual(["Marketing team", "Events team"])
    fireEvent.click(screen.getByRole("button", { name: "Auto-arrange lanes" }))
    expect(laneNames()).toEqual(["Events team", "Marketing team"])
    expect(latest).toEqual(grouped)
  })

  it("shares the selected task, team filter and Undo across the deadline views", () => {
    show()
    fireEvent.click(screen.getByRole("button", { name: "Use deadline groups" }))
    fireEvent.click(screen.getByTestId("workflow-task-B"))
    fireEvent.click(within(screen.getByRole("group", { name: "Team filter" })).getByRole("button", { name: "Events team" }))
    fireEvent.click(within(screen.getByRole("group", { name: "Team filter" })).getByRole("button", { name: "Marketing team" }))
    expect(within(screen.getByRole("group", { name: "Team filter" })).getAllByRole("button", { pressed: true })).toHaveLength(2)
    fireEvent.click(screen.getByRole("button", { name: "Lanes" }))
    expect(screen.getByTestId("workflow-task-B").getAttribute("aria-pressed")).toBe("true")
    expect(screen.getByTestId("workflow-builder-details").getAttribute("aria-label")).toBe("Details: B")
    fireEvent.click(screen.getByRole("button", { name: "Add task for Marketing team, Event day" }))
    const fresh = latest.steps.find(step => step.title === "New task")!
    expect(latest.stepTeams[fresh.key]).toBe("marketing")
    expect(latest.milestoneGraph?.taskAnchors[fresh.key].offsetDays).toBe(0)
    expect(latest.steps.find(step => step.key === "B")?.dependsOn).toEqual(["A"])
    fireEvent.click(screen.getByRole("button", { name: "Milestones" }))
    expect(within(screen.getByRole("group", { name: "Team filter" })).getAllByRole("button", { pressed: true })).toHaveLength(2)
    expect(screen.getByTestId(`workflow-task-${fresh.key}`).getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(screen.getByRole("button", { name: "Undo edit" }))
    expect(latest.steps.map(step => step.key)).toEqual(["A", "B"])
  })
})
