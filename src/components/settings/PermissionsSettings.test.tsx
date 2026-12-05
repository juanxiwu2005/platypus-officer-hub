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
    expect(cell("roles.edit", /^President:/).matches(":checked:disabled")).toBe(true)
    expect(cell("roles.edit", /^Vice President:/).matches(":checked")).toBe(true)
    expect(cell("roles.edit", /^Treasurer:/).matches(":checked")).toBe(false)
    expect(within(screen.getByTestId("capability-roles.edit")).getByRole("link", { name: "People & teams" }).getAttribute("href")).toBe("/settings?tab=people")
    // Event rights and budgets are set right here: no link to another tab. Reported AI answers stay on the Playbook (§11.11).
    expect(within(screen.getByTestId("capability-events.create")).queryByRole("link")).toBeNull()
    expect(within(screen.getByTestId("capability-budget.edit")).queryByRole("link")).toBeNull()
    expect(within(screen.getByTestId("capability-reports.review")).getByRole("link").getAttribute("href")).toBe("/settings?tab=playbook")
    // No presets, no radios, and changing permissions is not a row: it is listed under "Only the president".
    expect(screen.queryAllByRole("radio")).toEqual([])
    expect(screen.queryByText(/preset/i)).toBeNull()
    expect(within(screen.getByTestId("capability-table")).queryByText("Change permissions")).toBeNull()
    expect(within(screen.getByTestId("president-only")).getByText("Change permissions")).toBeTruthy()
    expect(screen.getByTestId("permissions-diff").textContent).toBe("Matches recommended")
    expect(screen.queryByTestId("permissions-reset")).toBeNull()
  })

  it("the president turns a right on for a role; it saves at once, is counted, and resets to recommended", () => {
    show(withVicePresident(base()), <PermissionsSettings />)
    fireEvent.click(cell("roles.edit", /^Treasurer:/))
    expect(current.org.settings.permissions).toEqual({ "roles.edit": ["r-fin", "r-events"] })
    // The right follows the seat, not the person.
    expect(can(current, "roles.edit", "maya")).toBe(true)
    expect(screen.getByRole("status").textContent).toContain("Saved")
    expect(cell("roles.edit", /^Treasurer:/).getAttribute("aria-label")).toBe("Treasurer: Edit roles and the officer directory, changed from recommended")
    fireEvent.click(cell("club.edit", /^Vice President:/))
    expect(screen.getByTestId("permissions-diff").textContent).toBe("2 changes from recommended·Reset to recommended")
    fireEvent.click(screen.getByTestId("permissions-reset"))
    expect(current.org.settings.permissions).toEqual({})
    expect(can(current, "roles.edit", "maya")).toBe(false)
    expect(screen.getByTestId("permissions-diff").textContent).toBe("Matches recommended")
  })

  it("a right on for every role besides the president's is saved as every officer", () => {
    show(withVicePresident(base()), <PermissionsSettings />)
    for (const role of [/^Treasurer:/, /^Marketing lead:/, /^Secretary:/]) fireEvent.click(cell("workflow.edit", role))
    expect(current.org.settings.permissions).toEqual({ "workflow.edit": "everyone" })
  })

  it.each([["a regular officer", "sam"], ["the vice president", "jordan"]])("is read-only for %s, with a line naming who can change it", (_who, viewer) => {
    show(withVicePresident(base(viewer)), <PermissionsSettings />)
    expect(screen.getByTestId("settings-read-only").textContent).toBe("Only the president (Alex Rivera) can change permissions.")
    expect(cell("roles.edit", /^Treasurer:/).matches(":disabled")).toBe(true)
    expect(screen.queryByTestId("permissions-reset")).toBeNull()
    // The table's links stay usable.
    expect(within(screen.getByTestId("capability-roles.edit")).getByRole("link", { name: "People & teams" })).toBeTruthy()
  })
})
