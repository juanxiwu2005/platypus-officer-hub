import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import type { DemoState } from "../../data/types"
import { StoreProvider } from "../../data/store"
import { RailProvider } from "../rail/RailContext"
import { base, current, Details, show } from "../../test/roleViewsFixtures"
import { PeopleChart } from "./RolesTeams"
import PeopleSettings from "./PeopleSettings"
// Loads the "(ASU detailed)" preset workflows, as the workflow screens do.
import "../../data/workflowPresetTemplates"

beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); localStorage.clear(); vi.clearAllMocks() })

const chart = (state: DemoState = base()) => {
  const onRoles = vi.fn(), onPerson = vi.fn()
  render(<MemoryRouter><StoreProvider initial={state}><RailProvider><PeopleChart roles={state.roles} people={state.people} onRoles={onRoles} onAddRole={vi.fn()} onPerson={onPerson} readOnly={false} /><Details /></RailProvider></StoreProvider></MemoryRouter>)
  return { onRoles, onPerson }
}
const inspector = () => screen.getByTestId("roles-inspector")

describe("People & teams chart", () => {
  it("draws no inspector beside the chart: a picked role opens in Details, and closing Details deselects it", () => {
    chart()
    expect(screen.queryByTestId("roles-inspector")).toBeNull()
    const president = screen.getByRole("button", { name: "President, Alex Rivera" })
    expect(president.getAttribute("aria-pressed")).toBe("false")
    fireEvent.click(president)
    expect(inspector().closest("aside")?.getAttribute("aria-label")).toBe("Details")
    expect(within(inspector()).getByRole("heading", { level: 3 }).textContent).toBe("President")
    expect(president.getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(screen.getByRole("button", { name: "Close details" }))
    expect(screen.queryByTestId("roles-inspector")).toBeNull()
    expect(president.getAttribute("aria-pressed")).toBe("false")
    for (const name of ["Club leadership", "Operations", "Marketing", "Finance"]) expect(screen.getByRole("button", { name: `${name}, show team` })).toBeTruthy()
  })

  it("edits role fields through the drafts: contact fields per person, duties on the role", () => {
    const { onRoles, onPerson } = chart()
    fireEvent.click(screen.getByRole("button", { name: "Treasurer, Maya Chen" }))
    fireEvent.change(within(inspector()).getByLabelText("ASU ID"), { target: { value: "99a99" } })
    expect(onPerson).toHaveBeenLastCalledWith("maya", { asuId: "9999" })
    fireEvent.change(within(inspector()).getByLabelText("Duties"), { target: { value: "Keeps the books." } })
    expect(onRoles.mock.lastCall![0].find((r: { id: string }) => r.id === "r-fin").duties).toBe("Keeps the books.")
    fireEvent.click(screen.getByRole("button", { name: "Events lead, Jordan Patel" }))
    expect(within(inspector()).getByRole("heading", { level: 3 }).textContent).toBe("Events lead")
  })

  it("without team editing, a team area or chip opens a read-only team summary and cards have no team menu", () => {
    chart()
    expect(screen.queryByTestId("team-menu-button")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Finance, show team" }))
    expect(within(inspector()).getByRole("heading", { level: 3 }).textContent).toBe("Finance")
    expect(within(inspector()).queryByRole("textbox")).toBeNull()
    expect(within(inspector()).queryByRole("button", { name: "Delete team" })).toBeNull()
    expect(inspector().textContent).toContain("No lead")
    fireEvent.click(screen.getByRole("button", { name: "Operations, 2 roles, show team" }))
    expect(within(inspector()).getByRole("heading", { level: 3 }).textContent).toBe("Operations")
  })

  it("opens the same Details from the officer directory under the chart", () => {
    chart()
    const directory = screen.getByTestId("officer-directory")
    const rowButton = within(directory).getByRole("button", { name: "Secretary" })
    fireEvent.click(rowButton)
    expect(rowButton.getAttribute("aria-pressed")).toBe("true")
    expect(screen.getByRole("button", { name: "Secretary, Priya Nair" }).getAttribute("aria-pressed")).toBe("true")
    expect(within(inspector()).getByRole("heading", { name: "Secretary" })).toBeTruthy()
    expect(within(directory).getByRole("columnheader", { name: "Team" })).toBeTruthy()
    expect(within(directory).getByRole("row", { name: /Secretary/ }).textContent).toContain("Operations")
  })

  it("moves a role from the chart only after crossing the pointer threshold and ignores canceled drops", () => {
    show(base(), <PeopleSettings />)
    const role = screen.getByRole("button", { name: "Treasurer, Maya Chen" })
    const marketing = screen.getByRole("button", { name: "Marketing, 1 role, edit team" })
    const hit = vi.fn(() => marketing)
    Object.defineProperty(document, "elementFromPoint", { value: hit, configurable: true })
    try {
      fireEvent.pointerDown(role, { pointerId: 1, button: 0, isPrimary: true, clientX: 10, clientY: 10 })
      fireEvent.pointerMove(role, { pointerId: 1, clientX: 14, clientY: 10 })
      fireEvent.pointerUp(role, { pointerId: 1, clientX: 14, clientY: 10 })
      fireEvent.click(role, { detail: 1 })
      expect(within(inspector()).getByRole("heading", { name: "Treasurer" })).toBeTruthy()
      expect(current.org.workflowRoleTeams!["r-fin"]).toBe("workflow-finance")

      fireEvent.pointerDown(role, { pointerId: 2, button: 0, isPrimary: true, clientX: 10, clientY: 10 })
      fireEvent.pointerMove(role, { pointerId: 2, clientX: 42, clientY: 10 })
      expect(screen.getByTestId("role-drag-preview")).toBeTruthy()
      fireEvent.keyDown(window, { key: "Escape" })
      fireEvent.pointerUp(role, { pointerId: 2, clientX: 42, clientY: 10 })
      expect(current.org.workflowRoleTeams!["r-fin"]).toBe("workflow-finance")
      expect(screen.queryByTestId("role-drag-preview")).toBeNull()

      fireEvent.pointerDown(role, { pointerId: 3, button: 0, isPrimary: true, clientX: 10, clientY: 10 })
      fireEvent.pointerMove(role, { pointerId: 3, clientX: 42, clientY: 10 })
      fireEvent.pointerUp(role, { pointerId: 3, clientX: 42, clientY: 10 })
      expect(current.org.workflowRoleTeams!["r-fin"]).toBe("workflow-marketing")
      expect(screen.getByTestId("role-move-status").textContent).toContain("Moved Treasurer to Marketing.")
    } finally { Reflect.deleteProperty(document, "elementFromPoint") }
  })

})

describe("Settings › People & teams: teams are edited on the Chart (DECISIONS §4)", () => {
  const zone = (id: string) => screen.getAllByTestId("team-zone").find(e => e.dataset.teamId === id)!
  it("moves a role with the team menu on its card at once, and Undo puts it back", () => {
    show(base(), <PeopleSettings />)
    fireEvent.click(screen.getByRole("button", { name: "Team for Secretary: Operations" }))
    const menu = screen.getByRole("menu", { name: "Team for Secretary" })
    expect(within(menu).getByRole("menuitemradio", { name: "Operations" }).getAttribute("aria-checked")).toBe("true")
    expect(document.activeElement).toBe(within(menu).getByRole("menuitemradio", { name: "Operations" }))
    fireEvent.keyDown(menu, { key: "ArrowDown" })
    expect(document.activeElement).toBe(within(menu).getByRole("menuitemradio", { name: "Marketing" }))
    fireEvent.click(within(menu).getByRole("menuitemradio", { name: "Marketing" }))
    expect(screen.queryByRole("menu")).toBeNull()
    expect(current.org.workflowRoleTeams!["r-sec"]).toBe("workflow-marketing")
    expect(within(zone("workflow-marketing")).queryByRole("button")).toBeTruthy()
    fireEvent.click(within(screen.getByTestId("role-move-status")).getByRole("button", { name: "Undo" }))
    expect(current.org.workflowRoleTeams!["r-sec"]).toBe("workflow-operations")
    // Escape closes the menu and returns to its button; "Edit Operations" opens the team.
    const button = screen.getByRole("button", { name: "Team for Secretary: Operations" })
    fireEvent.click(button)
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" })
    expect(screen.queryByRole("menu")).toBeNull()
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    fireEvent.click(screen.getByRole("menuitem", { name: "Edit Operations" }))
    expect(within(inspector()).getByLabelText("Name")).toHaveProperty("value", "Operations")
  })

  it("adds a team, renames it after a pause, recolours it, adds a role and makes it the lead", async () => {
    show(base(), <PeopleSettings />)
    fireEvent.click(screen.getByRole("button", { name: "+ Team" }))
    const added = current.org.workflowTeams!.at(-1)!
    expect(added).toMatchObject({ name: "New team", tone: 4 })
    const name = within(inspector()).getByLabelText("Name")
    fireEvent.change(name, { target: { value: "Finance" } })
    expect(inspector().textContent).toContain("Another team has this name.")
    fireEvent.change(name, { target: { value: "Outreach" } })
    await waitFor(() => expect(current.org.workflowTeams!.at(-1)!.name).toBe("Outreach"))
    fireEvent.click(within(inspector()).getByRole("button", { name: "Red" }))
    expect(current.org.workflowTeams!.at(-1)!.tone).toBe(5)
    expect(within(inspector()).getByLabelText("Team lead")).toHaveProperty("disabled", true)
    fireEvent.change(within(inspector()).getByLabelText("Add a role"), { target: { value: "r-mkt" } })
    expect(current.org.workflowRoleTeams!["r-mkt"]).toBe(added.id)
    fireEvent.change(within(inspector()).getByLabelText("Team lead"), { target: { value: "r-mkt" } })
    expect(current.org.workflowTeams!.at(-1)!.leadRoleId).toBe("r-mkt")
    expect(screen.getByRole("button", { name: "Marketing lead, Sam Okafor · Team lead" })).toBeTruthy()
    fireEvent.click(within(inspector()).getByRole("button", { name: "Remove Marketing lead from Outreach" }))
    expect(current.org.workflowRoleTeams!["r-mkt"]).toBe("")
    expect(current.org.workflowTeams!.at(-1)!.leadRoleId).toBeUndefined()
  })

  it("deletes a preset team with the move dialog, saving a workflow version, and Undo brings it back", () => {
    show(base(), <PeopleSettings />)
    fireEvent.click(screen.getByRole("button", { name: "Finance, edit team" }))
    fireEvent.click(within(inspector()).getByRole("button", { name: "Delete team" }))
    const dialog = screen.getByRole("dialog", { name: "Delete Finance?" })
    expect(dialog.textContent).toContain("Events already made keep their own copy.")
    fireEvent.change(within(dialog).getByLabelText("1 role moves to"), { target: { value: "workflow-operations" } })
    fireEvent.change(within(dialog).getByLabelText("40 steps in 5 workflows move to"), { target: { value: "workflow-leadership" } })
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete team" }))
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(current.org.workflowTeams!.map(t => t.name)).toEqual(["Club leadership", "Operations", "Marketing"])
    expect(current.org.workflowRoleTeams!["r-fin"]).toBe("workflow-operations")
    expect(screen.getByRole("button", { name: "Club leadership, edit team" })).toBeTruthy()
    expect(screen.queryByTestId("roles-inspector")).toBeNull()
    fireEvent.click(within(screen.getByTestId("team-deleted")).getByRole("button", { name: "Undo" }))
    expect(current.org.workflowTeams!.map(t => t.name)).toEqual(["Club leadership", "Operations", "Marketing", "Finance"])
    expect(current.org.workflowRoleTeams!["r-fin"]).toBe("workflow-finance")
    expect(screen.getByRole("button", { name: "Finance, edit team" })).toBeTruthy()
  })

  it("Escape closes the delete dialog without deleting", () => {
    show(base(), <PeopleSettings />)
    fireEvent.click(screen.getByRole("button", { name: "Marketing, edit team" }))
    fireEvent.click(within(inspector()).getByRole("button", { name: "Delete team" }))
    fireEvent.keyDown(document, { key: "Escape" })
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(current.org.workflowTeams).toHaveLength(4)
  })

  it("is read-only for someone who cannot change roles: no + Team, no team menu, no team editor", () => {
    show(base("sam"), <PeopleSettings />)
    expect(screen.queryByRole("button", { name: "+ Team" })).toBeNull()
    expect(screen.queryByTestId("team-menu-button")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Finance, show team" }))
    expect(within(inspector()).queryByRole("textbox")).toBeNull()
    expect(within(inspector()).queryByRole("button", { name: "Delete team" })).toBeNull()
  })
})
