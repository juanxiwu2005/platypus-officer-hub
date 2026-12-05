import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import type { DemoState } from "../../data/types"
import { base, current, show, withVicePresident } from "../../test/roleViewsFixtures"
import PeopleSettings from "./PeopleSettings"
import { accessChange } from "./RolesTeams"
import { linkedPeopleView } from "./settingsNav"

beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); localStorage.clear() })
const inspector = () => screen.getByTestId("roles-inspector")
const pick = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const fnSelect = () => within(inspector()).getByLabelText("Function") as HTMLSelectElement
const fnOf = (id: string, s: DemoState = current) => s.roles.find(r => r.id === id)!.fn

describe("Settings › People & teams: the Function select", () => {
  it("a saved role moving out of finance asks first, naming the access it loses", () => {
    show(base(), <PeopleSettings />)
    pick("Treasurer, Maya Chen")
    expect(fnSelect().value).toBe("finance")
    fireEvent.change(fnSelect(), { target: { value: "programs" } })
    expect(screen.getByTestId("function-confirm").textContent).toContain("Treasurer loses the right to move funding requests forward.")
    expect(fnOf("r-fin")).toBe("finance")
    fireEvent.click(within(screen.getByTestId("function-confirm")).getByRole("button", { name: "Cancel" }))
    expect(fnSelect().value).toBe("finance")
    fireEvent.change(fnSelect(), { target: { value: "programs" } })
    fireEvent.click(within(screen.getByTestId("function-confirm")).getByRole("button", { name: "Make it Programs" }))
    expect(fnOf("r-fin")).toBe("programs")
  })

  it("a function change between ordinary functions saves at once; the president role keeps its function", () => {
    show(base(), <PeopleSettings />)
    pick("President, Alex Rivera")
    expect(fnSelect().disabled).toBe(true)
    expect(inspector().textContent).toContain("The club has one president.")
    pick("Secretary, Priya Nair")
    fireEvent.change(fnSelect(), { target: { value: "membership" } })
    expect(screen.queryByTestId("function-confirm")).toBeNull()
    expect(fnOf("r-sec")).toBe("membership")
  })

  it("is the president's for president, vice president and finance: the VP sees it switched off, with the reason", () => {
    show(withVicePresident(base("jordan")), <PeopleSettings />)
    pick("Treasurer, Maya Chen")
    expect(fnSelect().disabled).toBe(true)
    expect(inspector().textContent).toContain("Only the president can make a role president, vice president or finance, or change it back.")
    pick("Secretary, Priya Nair")
    expect(fnSelect().disabled).toBe(false)
    const disabled = Array.from(fnSelect().options).filter(o => o.disabled).map(o => o.value)
    expect(disabled).toEqual(["president", "vice_president", "finance"])
  })

  it("a rename never changes a saved role's function; a new role's title still suggests one", async () => {
    show(base(), <PeopleSettings />)
    pick("Secretary, Priya Nair")
    fireEvent.change(within(inspector()).getByLabelText("Title"), { target: { value: "Finance secretary" } })
    await waitFor(() => expect(current.roles.find(r => r.id === "r-sec")!.displayName).toBe("Finance secretary"))
    expect(fnOf("r-sec")).toBe("secretary")
    fireEvent.click(screen.getByRole("button", { name: "+ Role" }))
    const fresh = current.roles.at(-1)!
    expect(fresh.displayName).toBe("New role")
    expect(accessChange("Treasurer", "finance", "vice_president")).toBe("Treasurer loses the right to move funding requests forward and gains lead rights (club settings, roles, workflows, onboarding and events).")
  })
})

describe("Settings › People & teams: remove, team and directory", () => {
  it("offers Remove role only for an open role nothing uses; other roles point to Close role", () => {
    const s = base()
    const open = { id: "r-open", displayName: "Outreach chair", fn: "outreach" as const, holderId: null, reportsToId: "r-pres", duties: "" }
    const used = { id: "r-used", displayName: "Alumni chair", fn: "outreach" as const, holderId: null, reportsToId: "r-pres", duties: "" }
    show({ ...s, roles: [...s.roles, open, used], contacts: s.contacts.map((c, i) => i === 0 ? { ...c, ownerRoleId: "r-used" } : c) }, <PeopleSettings />)
    pick("Outreach chair, Open position")
    fireEvent.click(within(inspector()).getByRole("button", { name: "Remove Outreach chair" }))
    expect(current.roles.some(r => r.id === "r-open")).toBe(false)
    pick("Alumni chair, Open position")
    expect(within(inspector()).queryByRole("button", { name: /^Remove/ })).toBeNull()
    expect(within(inspector()).getByTestId("remove-role-note").textContent).toBe("Used by contacts. To remove it, use Close role under Change this role.")
    pick("Treasurer, Maya Chen")
    expect(within(inspector()).queryByRole("button", { name: /^Remove/ })).toBeNull()
    expect(within(inspector()).getByTestId("remove-role-note").textContent).toBe("To remove it, use Close role under Change this role.")
  })

  it("chooses a role's team in its details, also for a new role before it is saved (DECISIONS §4)", () => {
    show(base(), <PeopleSettings />)
    pick("Secretary, Priya Nair")
    const team = within(inspector()).getByLabelText("Team") as HTMLSelectElement
    expect(team.selectedOptions[0].textContent).toBe("Operations")
    expect(within(inspector()).getByTestId("role-team").textContent).toContain("Operations owns 25 steps in")
    expect(within(inspector()).queryByRole("button", { name: "Change in Workflow" })).toBeNull()
    fireEvent.change(team, { target: { value: "workflow-finance" } })
    expect(current.org.workflowRoleTeams!["r-sec"]).toBe("workflow-finance")
    pick("+ Role")
    const added = current.roles.at(-1)!
    expect(current.org.workflowRoleTeams![added.id]).toBeDefined()
    fireEvent.change(within(inspector()).getByLabelText("Team"), { target: { value: "workflow-marketing" } })
    expect(current.org.workflowRoleTeams![added.id]).toBe("workflow-marketing")
  })

  it("a bad email is refused for that officer only, named and marked next to the field", async () => {
    show(base(), <PeopleSettings />)
    pick("Treasurer, Maya Chen")
    const email = within(inspector()).getByLabelText("Email")
    fireEvent.change(email, { target: { value: "maya@gmail.test" } })
    expect(email.getAttribute("aria-invalid")).toBe("true")
    expect(within(inspector()).getByTestId("directory-field-error").textContent).toBe("Maya Chen: use an example.org demo email.")
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Maya Chen: use an example.org demo email."))
    expect(current.people.find(p => p.id === "maya")!.email).toBe("maya.chen@example.org")
    fireEvent.change(email, { target: { value: "maya.c@example.org" } })
    expect(email.getAttribute("aria-invalid")).toBeNull()
    await waitFor(() => expect(current.people.find(p => p.id === "maya")!.email).toBe("maya.c@example.org"))
    expect(screen.getByRole("status").textContent).toContain("Saved")
  })

  it("is read-only for a regular officer: who manages it, no fields, and the chart can still be explored", () => {
    show(base("sam"), <PeopleSettings />)
    expect(screen.getByTestId("settings-read-only").textContent).toBe("Managed by Alex Rivera (President).")
    expect(screen.queryByRole("button", { name: "+ Role" })).toBeNull()
    expect(screen.queryByTestId("invite-officers")).toBeNull()
    pick("Treasurer, Maya Chen")
    expect(within(inspector()).getByRole("heading", { level: 3 }).textContent).toBe("Treasurer")
    expect(within(inspector()).queryAllByRole("textbox")).toHaveLength(0)
    expect(within(inspector()).queryByRole("combobox")).toBeNull()
    expect(inspector().textContent).toContain("maya.chen@example.org")
    act(() => { fireEvent.click(screen.getByRole("button", { name: "Contact list" })) })
    expect(screen.queryByRole("button", { name: "Edit roles" })).toBeNull()
    expect(screen.queryByRole("columnheader", { name: "ASU ID" })).toBeNull()
  })
})

describe("Settings › People & teams: the New officers view (DECISIONS §2d, §8)", () => {
  it("is the third view; it holds Handover readings above the checklist and hides the chart's add buttons and Details", async () => {
    show(base(), <PeopleSettings />)
    const views = screen.getByRole("group", { name: "Roles view" })
    expect(within(views).getAllByRole("button").map(b => b.textContent)).toEqual(["Chart", "Contact list", "New officers"])
    pick("Treasurer, Maya Chen")
    expect(screen.getByTestId("roles-inspector")).toBeTruthy()
    act(() => { fireEvent.click(within(views).getByRole("button", { name: "New officers" })) })
    const view = await screen.findByTestId("new-officers")
    expect(screen.queryByTestId("roles-inspector")).toBeNull()
    expect(screen.queryByRole("button", { name: "+ Role" })).toBeNull()
    expect(screen.queryByRole("button", { name: "+ Team" })).toBeNull()
    const readings = await within(view).findByTestId("handover-readings")
    const checklist = await within(view).findByTestId("onboarding-settings")
    expect(readings.compareDocumentPosition(checklist) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(view).queryByTestId("new-officers-read-only")).toBeNull()
  })

  it("a regular officer reads New officers with its own Managed by line and no editing controls", async () => {
    show(base("sam"), <PeopleSettings />)
    act(() => { fireEvent.click(screen.getByRole("button", { name: "New officers" })) })
    const view = await screen.findByTestId("new-officers")
    expect(within(view).getByTestId("new-officers-read-only").textContent).toBe("Managed by Alex Rivera (President).")
    expect(screen.queryByTestId("settings-read-only")).toBeNull()
    await within(view).findByTestId("onboarding-settings")
    expect(within(view).queryByRole("button", { name: /^Add item to/ })).toBeNull()
  })

  it("old links: ?tab=onboarding and ?view=officers open New officers; other views fall back to the Chart", () => {
    expect(linkedPeopleView("onboarding", null)).toBe("officers")
    expect(linkedPeopleView("people", "officers")).toBe("officers")
    expect(linkedPeopleView("people", "list")).toBe("list")
    expect(linkedPeopleView("people", "nonsense")).toBe("chart")
    expect(linkedPeopleView("people", null)).toBe("chart")
  })
})
