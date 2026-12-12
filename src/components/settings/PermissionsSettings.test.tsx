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
    expect(head).toEqual(["Module", "PresidentAlex RiveraAlways allowed", "TreasurerMaya Chen", "Vice PresidentJordan PatelVice president", "Marketing leadSam Okafor", "SecretaryPriya Nair"])
    expect(cell("club", /^President:/).matches(":checked:disabled")).toBe(true)
    expect(cell("club", /^Vice President:/).matches(":checked")).toBe(true)
    expect(cell("club", /^Treasurer:/).matches(":checked")).toBe(false)
    expect(within(screen.getByTestId("capability-club")).getByRole("link", { name: "People & teams" }).getAttribute("href")).toBe("/settings?tab=people")
    expect(within(screen.getByTestId("capability-club")).getByRole("link", { name: "Onboarding" }).getAttribute("href")).toBe("/settings?tab=onboarding")
    expect(within(screen.getByTestId("capability-events")).getByRole("link", { name: "Open Events" }).getAttribute("href")).toBe("/events")
    expect(within(screen.getByTestId("capability-playbook")).getByRole("link").getAttribute("href")).toBe("/settings?tab=playbook")
    expect(within(screen.getByTestId("capability-table")).getAllByRole("row")).toHaveLength(7)
    // No presets, no radios, and changing permissions is not a row: it is listed under "Only the president".
    expect(screen.queryAllByRole("radio")).toEqual([])
    expect(screen.queryByText(/preset/i)).toBeNull()
    expect(within(screen.getByTestId("capability-table")).queryByText("Change permissions")).toBeNull()
    expect(screen.getByTestId("president-only").textContent).toContain("Only the president can change permissions")
    expect(screen.queryByTestId("permissions-reset")).toBeNull()
  })

  it("the president grants every right in a bundle in one save, then can undo or reset", () => {
    show(withVicePresident(base()), <PermissionsSettings />)
    fireEvent.click(cell("events", /^Treasurer:/))
    expect(current.org.settings.permissions).toEqual({ "events.create": ["r-fin", "r-events"], "events.editSteps": ["r-fin", "r-events"], "budget.edit": ["r-fin", "r-events"] })
    expect(can(current, "events.change", "maya")).toBe(true)
    expect(screen.getByRole("status").textContent).toContain("Saved")
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(can(current, "events.change", "maya")).toBe(false)
    fireEvent.click(cell("events", /^Treasurer:/))
    fireEvent.click(cell("club", /^Vice President:/))
    fireEvent.click(screen.getByTestId("permissions-reset"))
    expect(current.org.settings.permissions).toEqual({})
    expect(can(current, "roles.edit", "maya")).toBe(false)
  })

  it("a bundle granted to every role is saved as every officer", () => {
    show(withVicePresident(base()), <PermissionsSettings />)
    for (const role of [/^Treasurer:/, /^Marketing lead:/, /^Secretary:/]) fireEvent.click(cell("workflow", role))
    expect(current.org.settings.permissions).toEqual({ "workflow.edit": "everyone", "reminders.edit": "everyone" })
  })

  it("keeps old partial grants until reviewed and restores them after either explicit action", () => {
    const initial = withVicePresident(base())
    initial.org.settings.permissions = { "budget.edit": ["r-fin", "r-events"], "reports.review": ["r-sec"] }
    show(initial, <PermissionsSettings />)
    const events = cell("events", /^Treasurer:/) as HTMLInputElement
    expect(events.indeterminate).toBe(false)
    expect(events.checked).toBe(false)
    expect(events.getAttribute("aria-checked")).toBeNull()
    const review = () => fireEvent.click(screen.getByRole("button", { name: "Review existing grants for Treasurer: Events" }))
    const dialog = () => within(screen.getByRole("dialog", { name: "Treasurer · Events" }))
    expect(can(current, "budget.edit", "maya")).toBe(true)
    fireEvent.click(cell("funding", /^Secretary:/))
    expect(current.org.settings.permissions?.["budget.edit"]).toEqual(["r-fin", "r-events"])
    review()
    expect(dialog().getByText("Edit event budgets")).toBeTruthy()
    expect(dialog().queryByText("Edit tasks in an event's flow")).toBeNull()
    fireEvent.click(dialog().getByRole("button", { name: "Cancel" }))
    expect(can(current, "events.create", "maya")).toBe(false)
    review()
    fireEvent.click(dialog().getByRole("button", { name: "Remove existing grants" }))
    expect(can(current, "events.create", "maya")).toBe(false)
    expect(can(current, "budget.edit", "maya")).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(can(current, "budget.edit", "maya")).toBe(true)
    review()
    fireEvent.click(dialog().getByRole("button", { name: "Grant full set" }))
    expect(can(current, "events.create", "maya")).toBe(true)
    expect(current.org.settings.permissions?.["reports.review"]).toEqual(["r-sec"])
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(can(current, "events.create", "maya")).toBe(false)
    expect(can(current, "budget.edit", "maya")).toBe(true)
  })

  it("keeps a grant that coincides with the current VP defaults through unrelated edits, reset and Undo", () => {
    const initial = withVicePresident(base())
    initial.org.settings.permissions = { "budget.edit": ["r-events"] }
    show(initial, <PermissionsSettings />)
    expect(screen.getByTestId("permissions-reset")).toBeTruthy()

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
    fireEvent.click(screen.getByRole("button", { name: "Grant full set" }))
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
