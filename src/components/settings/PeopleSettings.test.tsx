import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import type { DemoState } from "../../data/types"
import { base, current, show, withVicePresident } from "../../test/roleViewsFixtures"
import PeopleSettings from "./PeopleSettings"
import { can } from "../../data/capabilities"

beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); localStorage.clear() })
const inspector = () => screen.getByTestId("roles-inspector")
const pick = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
const fnOf = (id: string, s: DemoState = current) => s.roles.find(r => r.id === id)!.fn

describe("Settings › People & teams: vice president designation", () => {
  it("lets only the president confirm a vice president designation, without changing team or custom rights", () => {
    const s = base()
    show({ ...s, org: { ...s.org, settings: { ...s.org.settings, permissions: { "playbook.manage": ["r-sec"] } } } }, <PeopleSettings />)
    pick("Secretary, Priya Nair")
    expect(within(inspector()).queryByLabelText("Function")).toBeNull()
    const designate = within(inspector()).getByRole("button", { name: "Designate as vice president" })
    fireEvent.click(designate)
    const confirmation = within(inspector()).getByRole("group", { name: "Confirm vice president designation" })
    expect(fnOf("r-sec")).toBe("secretary")
    fireEvent.keyDown(within(confirmation).getByRole("button", { name: "Cancel" }), { key: "Escape" })
    expect(document.activeElement).toBe(designate)
    fireEvent.click(designate)
    fireEvent.click(within(inspector()).getByRole("button", { name: "Confirm designation" }))
    expect(fnOf("r-sec")).toBe("vice_president")
    expect(current.org.workflowRoleTeams!["r-sec"]).toBe("workflow-operations")
    expect(can(current, "workflow.edit", "priya")).toBe(true)
    expect(fnOf("r-fin")).toBe("finance")
    expect(fnOf("r-pres")).toBe("president")
    fireEvent.click(within(inspector()).getByRole("button", { name: "Remove vice president designation" }))
    fireEvent.click(within(inspector()).getByRole("button", { name: "Remove designation" }))
    expect(fnOf("r-sec")).toBe("programs")
    expect(current.org.workflowRoleTeams!["r-sec"]).toBe("workflow-operations")
    expect(can(current, "workflow.edit", "priya")).toBe(false)
    expect(can(current, "playbook.manage", "priya")).toBe(true)
  })

  it("keeps existing leadership and finance seats and never offers the designation to a non-president", () => {
    show(withVicePresident(base("jordan")), <PeopleSettings />)
    pick("Vice President, Jordan Patel · Vice president")
    expect(inspector().textContent).toContain("Vice president")
    expect(within(inspector()).queryByRole("button", { name: "Remove vice president designation" })).toBeNull()
    pick("Treasurer, Maya Chen")
    expect(within(inspector()).queryByRole("button", { name: "Designate as vice president" })).toBeNull()
    expect(fnOf("r-fin")).toBe("finance")
    pick("Secretary, Priya Nair")
    expect(within(inspector()).queryByRole("button", { name: "Designate as vice president" })).toBeNull()
  })

  it("renaming either an existing or new role never sets its function or grants lead rights", async () => {
    show(base(), <PeopleSettings />)
    pick("Secretary, Priya Nair")
    fireEvent.change(within(inspector()).getByLabelText("Title"), { target: { value: "Finance secretary" } })
    await waitFor(() => expect(current.roles.find(r => r.id === "r-sec")!.displayName).toBe("Finance secretary"))
    expect(fnOf("r-sec")).toBe("secretary")
    pick("+ Role")
    const fresh = current.roles.at(-1)!
    expect(fresh.displayName).toBe("New role")
    expect(fresh.fn).toBe("programs")
    expect(current.org.workflowRoleTeams![fresh.id]).toBe("")
    fireEvent.change(within(inspector()).getByLabelText("Title"), { target: { value: "Deputy President" } })
    await waitFor(() => expect(current.roles.find(r => r.id === fresh.id)!.displayName).toBe("Deputy President"))
    expect(fnOf(fresh.id)).toBe("programs")
  })
})

describe("Settings › People & teams: remove, team and directory", () => {
  it("offers Remove role only for an open role nothing uses; blocked roles explain why", () => {
    const s = base()
    const open = { id: "r-open", displayName: "Outreach chair", fn: "outreach" as const, holderId: null, reportsToId: "r-pres", duties: "" }
    const used = { id: "r-used", displayName: "Alumni chair", fn: "outreach" as const, holderId: null, reportsToId: "r-pres", duties: "" }
    show({ ...s, roles: [...s.roles, open, used], contacts: s.contacts.map((c, i) => i === 0 ? { ...c, ownerRoleId: "r-used" } : c) }, <PeopleSettings />)
    pick("Outreach chair, Open position")
    fireEvent.click(within(inspector()).getByRole("button", { name: "Remove Outreach chair" }))
    expect(current.roles.some(r => r.id === "r-open")).toBe(false)
    pick("Alumni chair, Open position")
    expect(within(inspector()).queryByRole("button", { name: /^Remove/ })).toBeNull()
    expect(within(inspector()).getByTestId("remove-role-note").textContent).toBe("This role has an officer or tasks. Move them to another role first.")
    pick("Treasurer, Maya Chen")
    expect(within(inspector()).queryByRole("button", { name: /^Remove/ })).toBeNull()
    expect(within(inspector()).getByTestId("remove-role-note").textContent).toBe("This role has an officer or tasks. Move them to another role first.")
  })

  it("chooses a role's team in its details, also for a new role before it is saved (DECISIONS §4)", () => {
    show(base(), <PeopleSettings />)
    pick("Secretary, Priya Nair")
    const team = within(inspector()).getByLabelText("Team") as HTMLSelectElement
    expect(team.selectedOptions[0].textContent).toBe("Operations")
    expect(within(inspector()).getByTestId("role-team").textContent).not.toContain("steps")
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
    fireEvent.change(email, { target: { value: "maya@gmail" } })
    expect(email.getAttribute("aria-invalid")).toBe("true")
    expect(within(inspector()).getByTestId("directory-field-error").textContent).toBe("Maya Chen: enter a valid email address.")
    await waitFor(() => expect(screen.getByTestId("people-settings").querySelector(".save-line")?.textContent).toBe("Maya Chen: enter a valid email address."))
    expect(current.people.find(p => p.id === "maya")!.email).toBe("maya.chen@example.org")
    fireEvent.change(email, { target: { value: "maya.c@example.org" } })
    expect(email.getAttribute("aria-invalid")).toBeNull()
    await waitFor(() => expect(current.people.find(p => p.id === "maya")!.email).toBe("maya.c@example.org"))
    expect(screen.getByTestId("people-settings").querySelector(".save-line")?.textContent).toContain("Saved")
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
    expect(screen.queryByRole("button", { name: "Edit roles" })).toBeNull()
    expect(screen.queryByRole("columnheader", { name: "ASU ID" })).toBeNull()
  })
})

describe("Settings › People & teams on the server", () => {
  it("shows a joined officer's sign-in email read-only, and keeps a not-yet-joined officer's email editable", async () => {
    const s = base()
    const club: DemoState = { ...s, org: { ...s.org, setupCompletedOn: s.today }, people: s.people.map(p => p.id === "maya" ? { ...p, setupCompletedOn: s.today } : p.id === "priya" ? { ...p, email: "", setupCompletedOn: null } : p) }
    show(club, <PeopleSettings />, { email: "alex@gmail.com", menu: null })
    pick("Treasurer, Maya Chen")
    expect(within(inspector()).queryByLabelText("Email")).toBeNull()
    expect(within(inspector()).getByText("Sign-in email").parentElement!.textContent).toContain("maya.chen@example.org")
    pick("Secretary, Priya Nair")
    const email = within(inspector()).getByLabelText("Email") as HTMLInputElement
    expect(email.value).toBe("")
    // A blank email is accepted for an officer who has not joined yet: renaming them saves.
    fireEvent.change(within(inspector()).getByLabelText("Officer name"), { target: { value: "Priya N" } })
    await waitFor(() => expect(current.people.find(p => p.id === "priya")!.name).toBe("Priya N"))
    expect(current.people.find(p => p.id === "priya")!.email).toBe("")
  })
})
