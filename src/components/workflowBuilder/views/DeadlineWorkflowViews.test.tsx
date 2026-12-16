import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import type { BuilderSnapshot } from "../model"
import { adaptiveWorkflowFixture, FIXTURE_TEAMS, FIXTURE_TEMPLATE_NAME } from "../../../test/fixtures/adaptiveWorkflowFixture"
import { DeadlineMilestones, DeadlineWorkflowViews, NEW_DEADLINE_GROUP, type DeadlineView } from "./DeadlineWorkflowViews"
import { moveTasksToCell } from "./deadlineLayout"

afterEach(cleanup)

function Host({ onAddTask = vi.fn(), onSelectGroup = vi.fn(), onChange = vi.fn() }: {
  onAddTask?: (teamId: string, groupId: string) => void
  onSelectGroup?: (groupId: string) => void
  onChange?: (next: BuilderSnapshot) => void
} = {}) {
  const [snapshot, setSnapshot] = useState(adaptiveWorkflowFixture)
  const [selected, setSelected] = useState<string | null>(null)
  const [view, setView] = useState<DeadlineView>("milestones")
  const [filter, setFilter] = useState<string[]>([])
  return <DeadlineWorkflowViews snapshot={snapshot} teams={FIXTURE_TEAMS} templateName={FIXTURE_TEMPLATE_NAME} view={view} onView={setView} filter={filter} onFilter={setFilter} actions={<button type="button" onClick={() => onSelectGroup(NEW_DEADLINE_GROUP)}>+ Deadline group</button>}>
    <DeadlineMilestones snapshot={snapshot} teams={FIXTURE_TEAMS} filter={filter} selected={selected} onSelect={setSelected} onSelectGroup={onSelectGroup} onAddTask={onAddTask}
      onMove={(keys, teamId, groupId) => {
        const next = moveTasksToCell(snapshot, keys, teamId, groupId)
        if (next.changed) { setSnapshot(next.snapshot); onChange(next.snapshot) }
      }} />
  </DeadlineWorkflowViews>
}

describe("deadline workflow views", () => {
  it("offers Milestones and Lanes and shared team filter chips", () => {
    render(<Host />)
    // Juanxi 2026-12-12: no "Workflow" heading of its own; the task count sits in the tool row, with the name when one is given.
    expect(screen.queryByRole("heading", { name: "Workflow" })).toBeNull()
    expect(screen.getByText(`${FIXTURE_TEMPLATE_NAME} · 43 tasks`)).toBeTruthy()
    const buttons = within(screen.getByRole("group", { name: "Workflow view" })).getAllByRole("button")
    expect(buttons.map(button => [button.textContent, button.getAttribute("aria-pressed")])).toEqual([["Milestones", "true"], ["Lanes", "false"]])
    expect(screen.queryByRole("checkbox", { name: "Show dependencies" })).toBeNull()
    expect(screen.queryByRole("button", { name: /date conflicts?/ })).toBeNull()
    const options = within(screen.getByRole("group", { name: "Team filter" }))
    expect(options.getAllByRole("button").map(option => option.textContent)).toEqual(["All teams", "Operations", "Finance", "Marketing", "Administration"])
    fireEvent.click(options.getByRole("button", { name: "Marketing" }))
    fireEvent.click(options.getByRole("button", { name: "Finance" }))
    expect(options.getAllByRole("button", { pressed: true })).toHaveLength(2)
    expect(screen.queryByTestId("workflow-task-ops-book")).toBeNull()
    expect(screen.getByTestId("workflow-task-mkt-poster")).toBeTruthy()
    expect(screen.getByTestId("workflow-task-fin-deposit")).toBeTruthy()
    fireEvent.click(options.getByRole("button", { name: "All teams" }))
    expect(screen.getByTestId("workflow-task-ops-book")).toBeTruthy()
  })

  it("adds a task to each chosen team and group, including an empty cell", () => {
    const onAddTask = vi.fn(), onSelectGroup = vi.fn()
    render(<Host onAddTask={onAddTask} onSelectGroup={onSelectGroup} />)
    fireEvent.click(screen.getByRole("button", { name: "Add task for Operations, T−45" }))
    expect(onAddTask).toHaveBeenLastCalledWith("team-ops", "group-45")
    fireEvent.click(screen.getByRole("button", { name: "Marketing" }))
    fireEvent.click(screen.getByRole("button", { name: "Finance" }))
    fireEvent.click(screen.getByRole("button", { name: "Add task for Marketing, T+7" }))
    expect(onAddTask).toHaveBeenLastCalledWith("team-marketing", "group-plus-7")
    fireEvent.click(screen.getByRole("button", { name: "Edit deadline group T−45" }))
    fireEvent.click(screen.getByRole("button", { name: "+ Deadline group" }))
    expect(onSelectGroup.mock.calls).toEqual([["group-45"], [NEW_DEADLINE_GROUP]])
  })

  it("puts Collapse all at the end of the team filter row, not on a row of its own", () => {
    render(<Host />)
    const chips = screen.getByRole("group", { name: "Team filter" })
    const collapse = screen.getByRole("button", { name: "Collapse all" })
    expect(collapse.closest(".wfdv-controls")).toBe(chips.closest(".wfdv-controls"))
    expect(chips.compareDocumentPosition(collapse) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    fireEvent.click(collapse)
    expect(screen.queryByTestId("workflow-task-ops-book")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }))
    expect(screen.getByTestId("workflow-task-ops-book")).toBeTruthy()
    // The view switch, the task count and the tools share the first row.
    const bar = screen.getByRole("group", { name: "Workflow view" }).parentElement!
    expect(within(bar).getByText(`${FIXTURE_TEMPLATE_NAME} · 43 tasks`)).toBeTruthy()
    expect(within(bar).getByRole("button", { name: "+ Deadline group" })).toBeTruthy()
  })

  it("keeps team and stored task order", () => {
    const onChange = vi.fn()
    render(<Host onChange={onChange} />)
    const early = screen.getByTestId("wfdv-ms-group-group-60")
    expect([...early.querySelectorAll(".wfdv-team")].map(node => node.textContent)).toEqual(["Operations", "Finance"])
    expect(within(screen.getByTestId("wfdv-block-team-ops-group-60")).getAllByRole("button", { pressed: false }).slice(0, 2).map(node => node.textContent)).toEqual(["Shortlist venues", "Hold two dates"])

  })
})
