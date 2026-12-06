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
  return <DeadlineWorkflowViews snapshot={snapshot} teams={FIXTURE_TEAMS} templateName={FIXTURE_TEMPLATE_NAME} view={view} onView={setView} filter={filter} onFilter={setFilter} onSelectGroup={onSelectGroup}>
    <DeadlineMilestones snapshot={snapshot} teams={FIXTURE_TEAMS} filter={filter} selected={selected} onSelect={setSelected} onSelectGroup={onSelectGroup} onAddTask={onAddTask}
      onMove={(keys, teamId, groupId) => {
        const next = moveTasksToCell(snapshot, keys, teamId, groupId)
        if (next.changed) { setSnapshot(next.snapshot); onChange(next.snapshot) }
      }} />
  </DeadlineWorkflowViews>
}

const drag = (from: HTMLElement, to: HTMLElement) => { fireEvent.dragStart(from); fireEvent.dragOver(to); fireEvent.drop(to) }

describe("deadline workflow views", () => {
  it("offers Milestones and Lanes and a shared checkbox filter", () => {
    render(<Host />)
    expect(screen.getByRole("heading", { name: "Workflow" })).toBeTruthy()
    expect(screen.getByText(`${FIXTURE_TEMPLATE_NAME} · 43 tasks`)).toBeTruthy()
    const buttons = within(screen.getByRole("group", { name: "Workflow view" })).getAllByRole("button")
    expect(buttons.map(button => [button.textContent, button.getAttribute("aria-pressed")])).toEqual([["Milestones", "true"], ["Lanes", "false"]])
    expect(screen.queryByRole("checkbox", { name: "Show dependencies" })).toBeNull()
    expect(screen.queryByRole("button", { name: /date conflicts?/ })).toBeNull()
    fireEvent.click(screen.getByText("Teams: All"))
    const options = within(screen.getByRole("group", { name: "Team filter" }))
    expect(options.getAllByRole("checkbox").map(option => option.closest("label")?.textContent)).toEqual(["All", "Operations", "Finance", "Marketing", "Administration"])
    fireEvent.click(options.getByRole("checkbox", { name: "Marketing" }))
    fireEvent.click(options.getByRole("checkbox", { name: "Finance" }))
    expect(screen.getByText("Teams: 2")).toBeTruthy()
    expect(screen.queryByTestId("workflow-task-ops-book")).toBeNull()
    expect(screen.getByTestId("workflow-task-mkt-poster")).toBeTruthy()
    expect(screen.getByTestId("workflow-task-fin-deposit")).toBeTruthy()
    fireEvent.click(options.getByRole("checkbox", { name: "All" }))
    expect(screen.getByTestId("workflow-task-ops-book")).toBeTruthy()
  })

  it("adds a task at the chosen group, for the first filtered team or the first team overall", () => {
    const onAddTask = vi.fn(), onSelectGroup = vi.fn()
    render(<Host onAddTask={onAddTask} onSelectGroup={onSelectGroup} />)
    fireEvent.click(screen.getByRole("button", { name: "+ Task at T−45" }))
    expect(onAddTask).toHaveBeenLastCalledWith("team-ops", "group-45")
    fireEvent.click(screen.getByText("Teams: All"))
    fireEvent.click(screen.getByRole("checkbox", { name: "Marketing" }))
    fireEvent.click(screen.getByRole("checkbox", { name: "Finance" }))
    fireEvent.click(screen.getByRole("button", { name: "+ Task at T+7" }))
    expect(onAddTask).toHaveBeenLastCalledWith("team-marketing", "group-plus-7")
    fireEvent.click(screen.getByRole("button", { name: "Edit deadline group T−45" }))
    fireEvent.click(screen.getByRole("button", { name: "+ Deadline group" }))
    expect(onSelectGroup.mock.calls).toEqual([["group-45"], [NEW_DEADLINE_GROUP]])
  })

  it("keeps team and stored task order, and moves tasks onto another date or team's block", () => {
    const onChange = vi.fn()
    render(<Host onChange={onChange} />)
    const early = screen.getByTestId("wfdv-ms-group-group-60")
    expect([...early.querySelectorAll(".wfdv-team")].map(node => node.textContent)).toEqual(["Operations", "Finance"])
    expect(within(screen.getByTestId("wfdv-block-team-ops-group-60")).getAllByRole("button", { pressed: false }).slice(0, 2).map(node => node.textContent)).toEqual(["Shortlist venues", "Hold two dates"])
    drag(screen.getByTestId("workflow-task-ops-venue"), screen.getByTestId("wfdv-ms-group-group-45"))
    expect(onChange.mock.lastCall?.[0].stepTeams["ops-venue"]).toBe("team-ops")
    expect(onChange.mock.lastCall?.[0].milestoneGraph.taskAnchors["ops-venue"].offsetDays).toBe(-45)
    drag(screen.getByTestId("workflow-task-ops-venue"), screen.getByTestId("wfdv-block-team-finance-group-30"))
    expect(onChange.mock.lastCall?.[0].stepTeams["ops-venue"]).toBe("team-finance")
    expect(onChange.mock.lastCall?.[0].milestoneGraph.taskAnchors["ops-venue"].offsetDays).toBe(-30)
  })
})
