import { afterEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { deadlineGroupOf } from "../../../engine/deadlineGroups"
import type { BuilderSnapshot } from "../model"
import { adaptiveWorkflowFixture, FIXTURE_TEAMS, FIXTURE_TEMPLATE_NAME } from "../../../test/fixtures/adaptiveWorkflowFixture"
import { DeadlineWorkflowViews, NEW_DEADLINE_GROUP } from "./DeadlineWorkflowViews"

afterEach(cleanup)

/** A tiny host that keeps the snapshot and the selection, like WorkflowBuilder does. */
function Host({ onChange, onAddTask, onSelectGroup, initial = adaptiveWorkflowFixture() }: { onChange?: (next: BuilderSnapshot) => void; onAddTask?: (teamId: string, groupId: string) => void; onSelectGroup?: (groupId: string) => void; initial?: BuilderSnapshot }) {
  const [snapshot, setSnapshot] = useState(initial)
  const [selected, setSelected] = useState<string | null>(null)
  return <DeadlineWorkflowViews snapshot={snapshot} teams={FIXTURE_TEAMS} templateName={FIXTURE_TEMPLATE_NAME} selected={selected} onSelect={setSelected}
    onChange={next => { onChange?.(next); setSnapshot(next); return true }} onAddTask={onAddTask} onSelectGroup={onSelectGroup} />
}

const view = (name: "Compact" | "Detailed" | "Milestone") => fireEvent.click(within(screen.getByRole("group", { name: "Workflow view" })).getByRole("button", { name }))
const drag = (from: HTMLElement, to: HTMLElement) => { fireEvent.dragStart(from); fireEvent.dragOver(to); fireEvent.drop(to) }

describe("deadline workflow views", () => {
  it("shows the header, the Compact view by default and the team filter", () => {
    render(<Host />)
    expect(screen.getByRole("heading", { name: "Workflow" })).toBeTruthy()
    expect(screen.getByText(`${FIXTURE_TEMPLATE_NAME} · 43 tasks`)).toBeTruthy()
    expect(screen.getByText("Draft")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Compact" }).getAttribute("aria-pressed")).toBe("true")
    const options = within(screen.getByRole("combobox", { name: "Team filter" })).getAllByRole("option").map(option => option.textContent)
    expect(options).toEqual(["All", "Operations", "Finance", "Marketing", "Administration"])
    expect(screen.getByRole("button", { name: "1 date conflict" })).toBeTruthy()
  })

  it("Detailed collapses a cell of 10+ tasks to two cards and +N more, and expands it with Less to close", () => {
    render(<Host />)
    view("Detailed")
    const cell = screen.getByTestId("wfdv-cell-team-ops-group-60")
    expect(within(cell).getAllByRole("button", { pressed: false }).filter(button => button.classList.contains("wfdv-card"))).toHaveLength(2)
    fireEvent.click(within(cell).getByRole("button", { name: "+9 more" }))
    expect(cell.querySelectorAll(".wfdv-card")).toHaveLength(11)
    fireEvent.click(within(cell).getByRole("button", { name: "Less" }))
    expect(cell.querySelectorAll(".wfdv-card")).toHaveLength(2)
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }))
    expect(cell.querySelectorAll(".wfdv-card")).toHaveLength(11)
    expect(screen.getByRole("button", { name: "Collapse all" })).toBeTruthy()
    // Every group shows in Detailed, the empty T−45 and T0 included, in a Team column.
    expect(within(screen.getByTestId("wfdv-detailed")).getAllByRole("columnheader").map(header => header.textContent)).toEqual(["Team", "T−60", "T−45", "T−30", "T−14", "T−7", "T0", "T+7"])
    // Team rows carry their tone by organization order.
    expect(cell.closest("tr")!.className).toBe("wfx-tone-0")
  })

  it("Compact hides empty columns but keeps the event day, with hollow and ASU-marked stations", () => {
    render(<Host />)
    const compact = screen.getByTestId("wfdv-compact")
    expect(within(compact).getAllByRole("columnheader").map(header => header.textContent)).toEqual(["Team", "T−60", "T−30", "T−14", "T−7", "T0", "T+7"])
    const ops60 = screen.getByTestId("wfdv-station-team-ops-group-60")
    expect(ops60.textContent).toBe("11")
    expect(screen.getByTestId("wfdv-station-team-finance-group-7").className).toContain("is-conditional")
    expect(screen.getByTestId("wfdv-station-team-ops-group-30").querySelector(".wfdv-asu-dot")).toBeTruthy()
    expect(ops60.querySelector(".wfdv-asu-dot")).toBeNull()
    // The team line runs from Operations' first to last station.
    const stops = within(ops60.closest("[role=row]") as HTMLElement).getAllByRole("cell").map(cell => cell.getAttribute("data-line"))
    expect(stops).toEqual(["start", "mid", "end", null, null, null])
  })

  it("Milestone shows only teams with tasks under every group and collapses a block from its header", () => {
    render(<Host />)
    view("Milestone")
    const names = (groupId: string) => within(screen.getByTestId(`wfdv-ms-group-${groupId}`)).queryAllByRole("button", { expanded: true }).map(button => button.querySelector(".wfdv-team")!.textContent)
    expect(names("group-60")).toEqual(["Operations", "Finance"])
    expect(names("group-7")).toEqual(["Finance", "Marketing"])
    expect(names("group-plus-7")).toEqual(["Administration"])
    expect(within(screen.getByTestId("wfdv-ms-group-group-45")).getByText("No tasks yet")).toBeTruthy()
    const block = screen.getByTestId("wfdv-block-team-admin-group-plus-7")
    expect(within(block).getByText("4 tasks")).toBeTruthy()
    fireEvent.click(within(block).getByRole("button", { expanded: true }))
    expect(within(block).queryByText("File receipts")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }))
    expect(within(block).getByText("File receipts")).toBeTruthy()
  })

  it("keeps the selection across views and highlights waits-for and unlocks in each", () => {
    render(<Host />)
    view("Detailed")
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }))
    fireEvent.click(screen.getByRole("button", { name: "Book the venue" }))
    const relationIn = (title: string) => screen.getByRole("button", { name: new RegExp(`^${title}`) }).getAttribute("data-relation")
    expect(relationIn("Book the venue")).toBe("selected")
    expect(relationIn("Pay the venue deposit")).toBe("waits-for")
    expect(screen.getByRole("button", { name: "Publish the event page" }).getAttribute("data-relation")).toBe("unlocks")
    expect(relationIn("Draft the budget")).toBe("dimmed")
    view("Milestone")
    expect(screen.getByRole("button", { name: /^Book the venue/ }).getAttribute("aria-pressed")).toBe("true")
    expect(relationIn("Pay the venue deposit")).toBe("waits-for")
    view("Compact")
    expect(screen.getByTestId("wfdv-station-team-ops-group-30").getAttribute("data-relation")).toBe("selected")
    expect(screen.getByTestId("wfdv-station-team-marketing-group-14").getAttribute("data-relation")).toBe("unlocks")
    expect(screen.getByTestId("wfdv-station-team-admin-group-plus-7").getAttribute("data-relation")).toBe("dimmed")
    // Turning dependencies off clears every highlight but keeps the selection.
    fireEvent.click(screen.getByRole("checkbox", { name: "Show dependencies" }))
    expect(screen.getByTestId("wfdv-station-team-admin-group-plus-7").getAttribute("data-relation")).toBeNull()
    expect(screen.getByTestId("wfdv-station-team-ops-group-30").getAttribute("aria-pressed")).toBe("true")
  })

  it("the team filter hides other teams in every view", () => {
    render(<Host />)
    fireEvent.change(screen.getByRole("combobox", { name: "Team filter" }), { target: { value: "team-marketing" } })
    expect(within(screen.getByTestId("wfdv-compact")).getAllByRole("rowheader").map(header => header.textContent)).toEqual(["Marketing"])
    expect(within(screen.getByTestId("wfdv-compact")).getAllByRole("columnheader").map(header => header.textContent)).toEqual(["Team", "T−14", "T−7", "T0"])
    view("Detailed")
    expect(within(screen.getByTestId("wfdv-detailed")).getAllByRole("rowheader").map(header => header.textContent)).toEqual(["Marketing"])
    view("Milestone")
    const milestone = screen.getByTestId("wfdv-milestone")
    expect(within(milestone).queryByText("Operations")).toBeNull()
    expect(within(milestone).getAllByText("Marketing")).toHaveLength(2)
  })

  it("a drag to a later group writes one snapshot and shows the engine warning", () => {
    const onChange = vi.fn()
    render(<Host onChange={onChange} />)
    view("Detailed")
    drag(screen.getByRole("button", { name: "Approve the poster" }), screen.getByTestId("wfdv-cell-team-ops-group-7"))
    expect(onChange).toHaveBeenCalledTimes(1)
    const next: BuilderSnapshot = onChange.mock.calls[0][0]
    expect(next.stepTeams["mkt-poster"]).toBe("team-ops")
    expect(deadlineGroupOf(next.milestoneGraph!, "mkt-poster")!.id).toBe("group-7")
    expect(screen.getByRole("status").textContent).toBe("Approve the poster is now due at T−7: 7 days less.")
    // Milestone: a task dropped on another group keeps its team.
    view("Milestone")
    drag(screen.getByRole("button", { name: "Send the reminder" }), screen.getByTestId("wfdv-ms-group-group-14"))
    const second: BuilderSnapshot = onChange.mock.calls[1][0]
    expect(second.stepTeams["mkt-reminder"]).toBe("team-marketing")
    expect(deadlineGroupOf(second.milestoneGraph!, "mkt-reminder")!.id).toBe("group-14")
    expect(screen.getByRole("status").textContent).toBe("")
  })

  it("a Compact station drag moves the whole cluster and leaves the school deadline", () => {
    const onChange = vi.fn()
    render(<Host onChange={onChange} />)
    const target = screen.getByTestId("wfdv-station-team-ops-group-14").closest("[role=cell]") as HTMLElement
    drag(screen.getByTestId("wfdv-station-team-ops-group-30"), target)
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId("wfdv-station-team-ops-group-14").textContent).toBe("7")
    expect(screen.getByTestId("wfdv-station-team-ops-group-30").textContent).toBe("1")
    expect(screen.getByRole("status").textContent).toBe("5 tasks are now due later, at T−14. 1 school deadline stayed on the rule date.")
  })

  it("refuses a school deadline drag without writing", () => {
    const onChange = vi.fn()
    render(<Host onChange={onChange} />)
    view("Detailed")
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }))
    drag(screen.getByRole("button", { name: /^Submit the room reservation form/ }), screen.getByTestId("wfdv-cell-team-ops-group-14"))
    expect(onChange).not.toHaveBeenCalled()
    expect(screen.getByRole("status").textContent).toBe("School deadlines come from the rule engine.")
  })

  it("wires + Add, + Task, + Deadline group, group labels and the conflict chip", () => {
    const onAddTask = vi.fn(), onSelectGroup = vi.fn()
    render(<Host onAddTask={onAddTask} onSelectGroup={onSelectGroup} />)
    fireEvent.click(screen.getByRole("button", { name: "+ Task" }))
    expect(onAddTask).toHaveBeenLastCalledWith("team-ops", "group-60")
    fireEvent.click(screen.getByRole("button", { name: "+ Deadline group" }))
    expect(onSelectGroup).toHaveBeenLastCalledWith(NEW_DEADLINE_GROUP)
    fireEvent.click(screen.getByRole("button", { name: "Edit deadline group T+7" }))
    expect(onSelectGroup).toHaveBeenLastCalledWith("group-plus-7")
    // The conflict chip selects the conflicting task; + Task then follows its group and the team filter.
    fireEvent.click(screen.getByRole("button", { name: "1 date conflict" }))
    expect(screen.getByTestId("wfdv-station-team-ops-group-30").getAttribute("aria-pressed")).toBe("true")
    fireEvent.change(screen.getByRole("combobox", { name: "Team filter" }), { target: { value: "team-finance" } })
    fireEvent.click(screen.getByRole("button", { name: "+ Task" }))
    expect(onAddTask).toHaveBeenLastCalledWith("team-finance", "group-30")
    view("Detailed")
    fireEvent.click(screen.getByRole("button", { name: "Add task for Finance at T−45" }))
    expect(onAddTask).toHaveBeenLastCalledWith("team-finance", "group-45")
  })
})
