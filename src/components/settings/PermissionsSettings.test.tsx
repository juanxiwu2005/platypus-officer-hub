import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, screen, within } from "@testing-library/react"
import { can } from "../../data/capabilities"
import { base, current, show, withVicePresident } from "../../test/roleViewsFixtures"
import PermissionsSettings from "./PermissionsSettings"

beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); localStorage.clear() })

const cell = (rowId: string, name: RegExp) => within(screen.getByTestId(`capability-${rowId}`)).getByRole("checkbox", { name })

describe("Settings › Permissions", () => {
  it("shows a matrix of rights by role, with the president always allowed and links to the tab where each is set", () => {
    show(withVicePresident(base()), <PermissionsSettings />)
    const head = within(screen.getByTestId("capability-table")).getAllByRole("columnheader").map(h => h.textContent)
    expect(head).toEqual(["Who can", "PresidentAlex", "TreasurerMaya", "Vice PresidentJordan", "Marketing leadSam", "SecretaryPriya"])
    expect(cell("club", /^President:/).matches(":checked:disabled")).toBe(true)
    expect(cell("club", /^Vice President:/).matches(":checked")).toBe(true)
    expect(cell("club", /^Treasurer:/).matches(":checked")).toBe(false)
    expect(within(screen.getByTestId("capability-club")).getByRole("link", { name: "People & teams" }).getAttribute("href")).toBe("/settings?tab=people")
    expect(within(screen.getByTestId("capability-club")).getByRole("link", { name: "Onboarding" }).getAttribute("href")).toBe("/settings?tab=onboarding")
    expect(within(screen.getByTestId("capability-events")).queryByRole("link")).toBeNull()
    expect(within(screen.getByTestId("capability-playbook")).getByRole("link").getAttribute("href")).toBe("/settings?tab=playbook")
    expect(within(screen.getByTestId("capability-table")).getAllByRole("row")).toHaveLength(7)
    // No presets, no radios, and changing permissions is not a row: it is listed under "Only the president".
    expect(screen.queryAllByRole("radio")).toEqual([])
    expect(screen.queryByText(/preset/i)).toBeNull()
    expect(within(screen.getByTestId("capability-table")).queryByText("Change permissions")).toBeNull()
    expect(within(screen.getByTestId("president-only")).getByText("Change permissions")).toBeTruthy()
    expect(screen.getByTestId("permissions-diff").textContent).toBe("Matches recommended")
    expect(screen.queryByTestId("permissions-reset")).toBeNull()
  })

  it("the president grants every right in a bundle in one save, then can undo or reset", () => {
    show(withVicePresident(base()), <PermissionsSettings />)
    fireEvent.click(cell("events", /^Treasurer:/))
    expect(current.org.settings.permissions).toEqual({ "events.create": ["r-fin", "r-events"], "events.editSteps": ["r-fin", "r-events"], "budget.edit": ["r-fin", "r-events"] })
    expect(can(current, "events.change", "maya")).toBe(true)
    expect(screen.getByRole("status").textContent).toContain("Saved")
    expect(cell("events", /^Treasurer:/).getAttribute("aria-label")).toContain("changed from recommended")
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(can(current, "events.change", "maya")).toBe(false)
    fireEvent.click(cell("events", /^Treasurer:/))
    fireEvent.click(cell("club", /^Vice President:/))
    expect(screen.getByTestId("permissions-diff").textContent).toBe("2 changes from recommended·Reset to recommended")
    fireEvent.click(screen.getByTestId("permissions-reset"))
    expect(current.org.settings.permissions).toEqual({})
    expect(can(current, "roles.edit", "maya")).toBe(false)
    expect(screen.getByTestId("permissions-diff").textContent).toBe("Matches recommended")
  })

  it("a bundle granted to every role is saved as every officer", () => {
    show(withVicePresident(base()), <PermissionsSettings />)
    for (const role of [/^Treasurer:/, /^Marketing lead:/, /^Secretary:/]) fireEvent.click(cell("workflow", role))
    expect(current.org.settings.permissions).toEqual({ "workflow.edit": "everyone", "reminders.edit": "everyone" })
  })

  it("keeps old partial grants until the president changes the mixed cell", () => {
    const initial = withVicePresident(base())
    initial.org.settings.permissions = { "budget.edit": ["r-events", "r-fin"], "reports.review": ["r-sec"] }
    show(initial, <PermissionsSettings />)
    const events = cell("events", /^Treasurer:/) as HTMLInputElement
    expect(events.indeterminate).toBe(true)
    expect(events.getAttribute("aria-checked")).toBe("mixed")
    expect(events.getAttribute("aria-label")).toContain("some of these")
    expect(can(current, "budget.edit", "maya")).toBe(true)
    expect(can(current, "events.create", "maya")).toBe(false)
    fireEvent.click(cell("funding", /^Secretary:/))
    expect(events.indeterminate).toBe(true)
    fireEvent.click(events)
    expect(events.indeterminate).toBe(false)
    expect(events.checked).toBe(true)
    expect(can(current, "events.create", "maya")).toBe(true)
    fireEvent.click(events)
    expect(can(current, "events.create", "maya")).toBe(false)
    expect(can(current, "budget.edit", "maya")).toBe(false)
    expect(current.org.settings.permissions?.["reports.review"]).toEqual(["r-sec"])
  })

  it("keeps a grant that coincides with the current VP defaults through unrelated edits, reset and Undo", () => {
    const initial = withVicePresident(base())
    initial.org.settings.permissions = { "budget.edit": ["r-events"] }
    show(initial, <PermissionsSettings />)
    const diff = screen.getByTestId("permissions-diff")
    expect(diff.textContent).toBe("Matches recommended·Reset to recommended")

    fireEvent.click(cell("funding", /^Secretary:/))
    expect(current.org.settings.permissions).toEqual({ "budget.edit": ["r-events"], "funding.advance": ["r-fin", "r-events", "r-sec"] })

    fireEvent.click(screen.getByTestId("permissions-reset"))
    expect(current.org.settings.permissions).toEqual({})
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(current.org.settings.permissions?.["budget.edit"]).toEqual(["r-events"])

    const demoted = { ...current, roles: current.roles.map(role => role.id === "r-events" ? { ...role, fn: "programs" as const } : role) }
    expect(can(demoted, "budget.edit", "jordan")).toBe(true)
    expect(can(demoted, "events.create", "jordan")).toBe(false)
  })

  it("keeps an all-officers grant while completing the other rights of a mixed bundle", () => {
    const initial = withVicePresident(base())
    initial.roles = initial.roles.filter(role => role.fn === "president" || role.fn === "vice_president")
    initial.people = initial.people.filter(person => initial.roles.some(role => role.holderId === person.id))
    initial.org.settings.permissions = { "budget.edit": "everyone", "events.editSteps": [] }
    show(initial, <PermissionsSettings />)
    fireEvent.click(cell("events", /^Vice President:/))
    expect(current.org.settings.permissions).toEqual({ "budget.edit": "everyone" })
  })

  it.each([["a regular officer", "sam"], ["the vice president", "jordan"]])("is read-only for %s, with a line naming who can change it", (_who, viewer) => {
    show(withVicePresident(base(viewer)), <PermissionsSettings />)
    expect(screen.getByTestId("settings-read-only").textContent).toBe("Only the president (Alex Rivera) can change permissions.")
    expect(cell("club", /^Treasurer:/).matches(":disabled")).toBe(true)
    expect(screen.queryByTestId("permissions-reset")).toBeNull()
    // The table's links stay usable.
    expect(within(screen.getByTestId("capability-club")).getByRole("link", { name: "People & teams" })).toBeTruthy()
  })
})
