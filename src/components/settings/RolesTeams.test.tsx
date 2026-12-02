import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import type { DemoState } from "../../data/types"
import { StoreProvider } from "../../data/store"
import { RailProvider } from "../rail/RailContext"
import { base, current, Details, show } from "../../test/roleViewsFixtures"
import { PeopleChart } from "./RolesTeams"
import WorkflowTeams from "./WorkflowTeams"

beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); localStorage.clear(); vi.clearAllMocks() })

const chart = (state: DemoState = base()) => {
  const onRoles = vi.fn(), onPerson = vi.fn()
  render(<MemoryRouter><StoreProvider initial={state}><RailProvider><PeopleChart roles={state.roles} people={state.people} onRoles={onRoles} onPerson={onPerson} readOnly={false} /><Details /></RailProvider></StoreProvider></MemoryRouter>)
  return { onRoles, onPerson }
}
const inspector = () => screen.getByTestId("roles-inspector")

describe("People & roles chart", () => {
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
    for (const name of ["Club leadership · 1 step", "Operations · 25 steps", "Marketing · 8 steps", "Finance · 12 steps"]) expect(screen.getByRole("button", { name: `${name}, show team` })).toBeTruthy()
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

  it("a team area opens a read-only team summary", () => {
    chart()
    fireEvent.click(screen.getByRole("button", { name: "Finance · 12 steps, show team" }))
    expect(within(inspector()).getByRole("heading", { level: 3 }).textContent).toBe("Finance")
    expect(within(inspector()).queryByRole("textbox")).toBeNull()
    expect(within(inspector()).queryByRole("button", { name: "Delete team" })).toBeNull()
    expect(within(inspector()).getByRole("button", { name: "Change in Workflow" })).toBeTruthy()
  })

  it("shows the contact list with a Team column", () => {
    chart()
    fireEvent.click(screen.getByRole("button", { name: "Secretary, Priya Nair" }))
    fireEvent.click(screen.getByRole("button", { name: "Contact list" }))
    expect(screen.queryByTestId("roles-inspector")).toBeNull()
    expect(screen.getByRole("columnheader", { name: "Team" })).toBeTruthy()
    expect(screen.getByRole("row", { name: /Secretary/ }).textContent).toContain("Operations")
  })
})

describe("Settings › Workflow › Teams", () => {
  it("moves a role to another team at once, and Undo puts it back", () => {
    show(base(), <WorkflowTeams />)
    const select = screen.getByLabelText("Team for Secretary") as HTMLSelectElement
    expect(select.selectedOptions[0].textContent).toBe("Operations")
    fireEvent.change(select, { target: { value: "workflow-marketing" } })
    expect(current.org.workflowRoleTeams!["r-sec"]).toBe("workflow-marketing")
    fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Undo" }))
    expect(current.org.workflowRoleTeams!["r-sec"]).toBe("workflow-operations")
  })

  it("adds, renames and deletes a team; a used team cannot be deleted", () => {
    show(base(), <WorkflowTeams />)
    const team = (id: string) => screen.getAllByTestId("workflow-team").find(e => e.dataset.teamId === id)!
    expect((within(team("workflow-finance")).getByRole("button", { name: "Delete Finance" }) as HTMLButtonElement).disabled).toBe(true)
    expect(team("workflow-finance").textContent).toContain("Roles are in this team.")
    fireEvent.click(screen.getByRole("button", { name: "+ Team" }))
    const added = current.org.workflowTeams!.at(-1)!
    expect(added.name).toBe("New team")
    const name = within(team(added.id)).getByLabelText("Team name")
    fireEvent.focus(name)
    fireEvent.change(name, { target: { value: "Finance" } })
    expect(within(team(added.id)).getByRole("alert").textContent).toBe("Another team has this name.")
    fireEvent.change(name, { target: { value: "Outreach" } })
    expect(current.org.workflowTeams!.at(-1)!.name).toBe("Outreach")
    fireEvent.click(within(team(added.id)).getByRole("button", { name: "Delete Outreach" }))
    expect(current.org.workflowTeams!.map(t => t.name)).toEqual(["Club leadership", "Operations", "Marketing", "Finance"])
  })

  it("is read-only for someone who cannot change workflows", () => {
    show(base("sam"), <WorkflowTeams />)
    expect(screen.getByTestId("settings-read-only").textContent).toBe("Managed by Alex Rivera (President).")
    expect(screen.queryByRole("button", { name: "+ Team" })).toBeNull()
  })
})
