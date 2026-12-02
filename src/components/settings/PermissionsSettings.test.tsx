import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, screen, within } from "@testing-library/react"
import { can } from "../../data/capabilities"
import { base, current, show, withVicePresident } from "../../test/roleViewsFixtures"
import PermissionsSettings, { EVENT_CREATORS_LEGEND } from "./PermissionsSettings"

beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); localStorage.clear() })

describe("Settings › Permissions", () => {
  it("lists who can do what from the capability table, linking to the tab where each is set", () => {
    show(withVicePresident(base()), <PermissionsSettings />)
    const roles = screen.getByTestId("capability-roles.edit")
    expect(roles.textContent).toContain("President, Vice President")
    expect(within(roles).getByRole("link", { name: "People & roles" }).getAttribute("href")).toBe("/settings?tab=people")
    expect(within(screen.getByTestId("capability-roles.setFunction")).getAllByRole("cell")[0].textContent).toBe("President")
    // Event rights are set right here: no link to another tab.
    expect(within(screen.getByTestId("capability-events.create")).queryByRole("link")).toBeNull()
  })

  it("says the event right covers changing, cancelling and deleting, and chooses it by role", () => {
    show(base(), <PermissionsSettings />)
    const group = screen.getByTestId("event-creators")
    expect(within(group).getByText(EVENT_CREATORS_LEGEND).textContent).toMatch(/create, change, cancel and delete events/)
    fireEvent.click(within(group).getByRole("radio", { name: "President, VP and roles I choose" }))
    expect(current.org.settings.eventCreators).toBe("chosen")
    const roles = screen.getByTestId("event-creator-roles")
    // Current roles other than president and VP, each with whoever holds it.
    expect(within(roles).getAllByRole("checkbox").map(c => c.closest("label")!.textContent)).toEqual(["Treasurer · Maya Chen", "Events lead · Jordan Patel", "Marketing lead · Sam Okafor", "Secretary · Priya Nair"])
    fireEvent.click(within(roles).getByRole("checkbox", { name: /Treasurer/ }))
    expect(current.org.settings.eventCreatorRoleIds).toEqual(["r-fin"])
    // The right follows the seat, not the person.
    expect(can(current, "events.change", "maya")).toBe(true)
    expect(can(current, "events.change", "sam")).toBe(false)
    expect(screen.getByRole("status").textContent).toContain("Saved")
  })

  it("is read-only for a regular officer, with who manages it", () => {
    show(base("sam"), <PermissionsSettings />)
    expect(screen.getByTestId("settings-read-only").textContent).toBe("Managed by Alex Rivera (President).")
    expect(screen.getByRole("radio", { name: "Every officer" }).matches(":disabled")).toBe(true)
    // The table and its links stay usable.
    expect(within(screen.getByTestId("capability-roles.edit")).getByRole("link", { name: "People & roles" })).toBeTruthy()
  })
})
