import { afterEach, describe, expect, it } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { useState } from "react"
import { seedDemo } from "../data/seed"
import { StoreProvider, useStore, type Action } from "../data/store"
import type { DemoState } from "../data/types"
import { countForRole, countItems, getsItem } from "../lib/checklist"
import { ensureWorkflowPresetTeams } from "../data/workflowTeamDefaults"
import OnboardingChecklist from "../components/settings/OnboardingChecklist"
import { starterChecklist } from "../data/checklistStarter"
import { reducer } from "../data/store"
import { checklistSnapshot } from "../lib/handoverChecklist"

// Settings › People & teams › New officers: the onboarding matrix (DECISIONS §8a, 2026-12-05). Rows grouped by When, checkbox
// cells, column and row toggles with Undo, inline add, rename and delete, and what happens when the saved checklist changes
// underneath the editor. Fictional seed club only.

let current: DemoState
let dispatch: (a: Action) => void
let hideEditor: () => void
function Harness() {
  const store = useStore()
  const [shown, setShown] = useState(true)
  current = store.state; dispatch = store.dispatch; hideEditor = () => setShown(false)
  return shown ? <OnboardingChecklist /> : null
}
const show = (state: DemoState = seedDemo(undefined, "v2")) => render(<StoreProvider initial={state}><Harness /></StoreProvider>)
const startStarter = () => fireEvent.click(screen.getByRole("button", { name: "Use the Platypus starter" }))
const saved = () => current.org.onboardingChecklist!
const items = () => saved().modules.flatMap(m => m.items)
const byTitle = (title: string) => items().find(i => i.title === title)!
const ROLE_IDS = ["r-pres", "r-fin", "r-events", "r-mkt", "r-sec"]
const groupOf = (when: string) => screen.getAllByTestId("onboarding-group").find(g => g.getAttribute("data-when") === when)!
const rowTitles = (when: string) => within(groupOf(when)).queryAllByTestId("onboarding-item").map(r => r.querySelector(".ck-ttl")!.textContent)
const status = () => screen.getByTestId("onboarding-status").textContent
const undo = () => fireEvent.click(within(screen.getByTestId("onboarding-status")).getByRole("button", { name: "Undo" }))
const roleHeader = (id: string) => screen.getAllByTestId("onboarding-role").find(h => h.getAttribute("data-role-id") === id)!

afterEach(() => { cleanup(); localStorage.clear() })

describe("the matrix (DECISIONS §8a)", () => {
  it("groups rows by When, says where it shows, and gives each role a column with its team's colour dot", () => {
    show(ensureWorkflowPresetTeams(seedDemo(undefined, "v2")))
    expect(screen.getByTestId("onboarding-affects").textContent).toBe("Shows on: Handover step 4 · Handoffs board")
    startStarter()
    expect(screen.getAllByTestId("onboarding-group").map(g => g.getAttribute("data-when"))).toEqual(["day1", "day3", "week1", "week2", "month1", "none"])
    expect(rowTitles("day1")).toEqual(["Get added to the club shared drive"])
    expect(rowTitles("day3")).toEqual(["Join the officer group chat", "Meet your buddy", "Get admin access to the club social accounts"])
    expect(rowTitles("none")).toEqual([])
    // Team by team, as People & teams orders them, each header with its team's tone.
    const heads = screen.getAllByTestId("onboarding-role")
    expect(heads.map(h => h.getAttribute("data-role-id"))).toEqual(["r-pres", "r-events", "r-sec", "r-mkt", "r-fin"])
    expect(heads[0].querySelector(".ck-tdot")!.className).toContain("wfx-tone-0")
    expect(heads[4].querySelector(".ck-tdot")!.className).toContain("wfx-tone-3")
    // The name starts with the words on the header: the role, then its count.
    expect(within(heads[4]).getByRole("button").getAttribute("aria-label")).toBe(`Treasurer ${countForRole(saved(), "r-fin")} items of ${countItems(saved())}, Finance. Tick the whole column`)
    // Real checkboxes, one per item and role.
    expect(screen.getAllByRole("checkbox", { name: /^Treasurer gets / })).toHaveLength(countItems(saved()))
  })

  it("a cell is a checkbox that gives or takes one item from one role", () => {
    show()
    startStarter()
    const box = () => screen.getByRole("checkbox", { name: "Treasurer gets Meet your buddy" }) as HTMLInputElement
    expect(box().checked).toBe(true)
    fireEvent.click(box())
    expect(getsItem(byTitle("Meet your buddy"), "r-fin")).toBe(false)
    expect(box().checked).toBe(false)
  })

  it("a role's header ticks the whole column, a second click clears it, and Undo takes each back", () => {
    show()
    startStarter()
    const header = () => roleHeader("r-mkt").querySelector("button")!
    const before = countForRole(saved(), "r-mkt"), total = countItems(saved())
    expect(before).toBeLessThan(total)
    fireEvent.click(header())
    expect(countForRole(saved(), "r-mkt")).toBe(total)
    expect(status()).toContain("Marketing lead gets every item now")
    fireEvent.click(header())
    expect(countForRole(saved(), "r-mkt")).toBe(0)
    expect(status()).toContain("Marketing lead gets no items now")
    // Other roles keep what they had.
    expect(countForRole(saved(), "r-pres")).toBeGreaterThan(0)
    undo()
    expect(countForRole(saved(), "r-mkt")).toBe(total)
    undo()
    expect(countForRole(saved(), "r-mkt")).toBe(before)
  })

  it("the All roles box ticks or clears a row, shows a partly ticked row as mixed, and Undo takes it back", () => {
    show()
    startStarter()
    const all = () => screen.getByRole("checkbox", { name: "All roles get Get added as a bank co-signer" }) as HTMLInputElement
    expect(all().checked).toBe(false)
    expect(all().indeterminate).toBe(true)
    fireEvent.click(all())
    expect(byTitle("Get added as a bank co-signer")).toMatchObject({ everyone: true, roleIds: [], hiddenFor: [] })
    expect(status()).toContain("Every role gets “Get added as a bank co-signer” now")
    fireEvent.click(all())
    expect(ROLE_IDS.some(id => getsItem(byTitle("Get added as a bank co-signer"), id))).toBe(false)
    expect(all().indeterminate).toBe(false)
    undo(); undo()
    expect(byTitle("Get added as a bank co-signer")).toMatchObject({ everyone: false, roleIds: ["r-fin"] })
  })

  it("Add item at the bottom of a group adds an item for every role; Enter keeps the field open for the next", () => {
    show()
    startStarter()
    fireEvent.click(screen.getByRole("button", { name: "Add item to Month 1" }))
    const field = () => screen.getByRole("textbox", { name: "New item for Month 1" }) as HTMLInputElement
    fireEvent.change(field(), { target: { value: "Plan the spring retreat" } })
    fireEvent.keyDown(field(), { key: "Enter" })
    expect(rowTitles("month1").at(-1)).toBe("Plan the spring retreat")
    expect(byTitle("Plan the spring retreat")).toMatchObject({ everyone: true })
    expect(status()).toContain("Added “Plan the spring retreat” for every role")
    expect(field().value).toBe("")
    expect(document.activeElement).toBe(field())
    fireEvent.keyDown(field(), { key: "Escape" })
    expect(screen.queryByRole("textbox", { name: "New item for Month 1" })).toBeNull()
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add item to Month 1" }))
    // An empty group takes items too: No deadline had none. Leaving the field saves it.
    fireEvent.click(screen.getByRole("button", { name: "Add item to No deadline" }))
    fireEvent.change(screen.getByRole("textbox", { name: "New item for No deadline" }), { target: { value: "Find the receipts folder" } })
    fireEvent.blur(screen.getByRole("textbox", { name: "New item for No deadline" }))
    expect(rowTitles("none")).toEqual(["Find the receipts folder"])
  })

  it("a title opens to rename it and change its When; Escape keeps the old one", () => {
    show()
    startStarter()
    fireEvent.click(screen.getByRole("button", { name: "Edit Meet your buddy" }))
    fireEvent.change(screen.getByRole("textbox", { name: "Item title" }), { target: { value: "Meet your officer buddy" } })
    fireEvent.change(screen.getByRole("combobox", { name: "When for Meet your buddy" }), { target: { value: "week2" } })
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Item title" }), { key: "Enter" })
    expect(rowTitles("week2")).toContain("Meet your officer buddy")
    expect(rowTitles("day3")).not.toContain("Meet your buddy")
    expect(status()).toContain("Moved “Meet your officer buddy” to Week 2")
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Edit Meet your officer buddy" }))
    fireEvent.click(screen.getByRole("button", { name: "Edit Day 30 review" }))
    fireEvent.change(screen.getByRole("textbox", { name: "Item title" }), { target: { value: "Thrown away" } })
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Item title" }), { key: "Escape" })
    expect(byTitle("Day 30 review")).toBeTruthy()
    expect(items().some(i => i.title === "Thrown away")).toBe(false)
  })

  it("× deletes an item, focus moves to the next row's ×, and Undo brings it back", () => {
    show()
    startStarter()
    const n = countItems(saved())
    fireEvent.click(screen.getByRole("button", { name: "Delete Join the officer group chat" }))
    expect(countItems(saved())).toBe(n - 1)
    expect(status()).toContain("Deleted “Join the officer group chat”")
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete Meet your buddy" }))
    undo()
    expect(countItems(saved())).toBe(n)
    expect(rowTitles("day3")[0]).toBe("Join the officer group chat")
  })

  it("someone who cannot change onboarding sees the matrix read-only: no buttons, disabled boxes, only groups with items", () => {
    const s = seedDemo(undefined, "v2")
    show(s)
    startStarter()
    const list = current.org.onboardingChecklist
    cleanup()
    show({ ...s, viewerId: "maya", org: { ...s.org, onboardingChecklist: list } })
    expect(screen.queryByRole("button", { name: /^Add item to/ })).toBeNull()
    expect(screen.queryByRole("button", { name: /^Delete / })).toBeNull()
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull()
    expect(screen.queryByRole("button", { name: /Tick the whole column/ })).toBeNull()
    expect(screen.getAllByRole("checkbox").every(b => (b as HTMLInputElement).disabled)).toBe(true)
    expect(screen.getAllByTestId("onboarding-group").map(g => g.getAttribute("data-when"))).toEqual(["day1", "day3", "week1", "week2", "month1"])
  })

  it("the phone role picker lists every role with its count, and only the picked column is not marked off", () => {
    show()
    startStarter()
    const pick = screen.getByTestId("onboarding-role-pick") as HTMLSelectElement
    expect([...pick.options].map(o => o.value)).toEqual(ROLE_IDS)
    expect(pick.options[1].textContent).toBe(`Treasurer (${countForRole(saved(), "r-fin")} items)`)
    expect(screen.getAllByTestId("onboarding-role").filter(h => !h.classList.contains("is-off")).map(h => h.getAttribute("data-role-id"))).toEqual(["r-pres"])
    fireEvent.change(pick, { target: { value: "r-fin" } })
    expect(screen.getAllByTestId("onboarding-role").filter(h => !h.classList.contains("is-off")).map(h => h.getAttribute("data-role-id"))).toEqual(["r-fin"])
  })
})

describe("the saved checklist changes from outside the editor", () => {
  it("Reset demo closes an open rename and clears the Undo history", () => {
    show()
    startStarter()
    fireEvent.click(screen.getByRole("button", { name: "Edit Meet your buddy" }))
    fireEvent.change(screen.getByRole("textbox", { name: "Item title" }), { target: { value: "Typed before the reset" } })
    act(() => dispatch({ type: "reset" }))
    expect(current.org.onboardingChecklist).toBeUndefined()
    expect(screen.getByTestId("onboarding-empty")).toBeTruthy()
    expect(screen.queryByRole("textbox", { name: "Item title" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
  })

  it("an open rename is saved when the page is hidden or the editor closes", () => {
    show()
    startStarter()
    fireEvent.click(screen.getByRole("button", { name: "Edit Meet your buddy" }))
    fireEvent.change(screen.getByRole("textbox", { name: "Item title" }), { target: { value: "Typed then hidden" } })
    act(() => { window.dispatchEvent(new Event("pagehide")) })
    expect(byTitle("Typed then hidden")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Edit Day 30 review" }))
    fireEvent.change(screen.getByRole("textbox", { name: "Item title" }), { target: { value: "Typed then closed" } })
    act(() => hideEditor())
    expect(byTitle("Typed then closed")).toBeTruthy()
  })
})

describe("a damaged saved checklist", () => {
  const withChecklist = (value: unknown): DemoState => { const s = seedDemo(undefined, "v2"); return { ...s, org: { ...s.org, onboardingChecklist: value as never } } }

  it("shows what can be read: a module without its items list leaves the matrix empty", () => {
    show(withChecklist({ version: 1, updatedOn: "", modules: [{ id: "a", title: "Damaged module", when: "none", who: "new" }] }))
    expect(screen.queryAllByTestId("onboarding-item")).toHaveLength(0)
    expect(screen.getByTestId("onboarding-empty")).toBeTruthy()
    expect(screen.queryByText("The saved checklist could not be read.")).toBeNull()
  })

  it("shows one line when the value is not a checklist, and the starter replaces it", () => {
    show(withChecklist({ version: 3, modules: "nope" }))
    expect(screen.getByTestId("onboarding-empty").textContent).toContain("The saved checklist could not be read.")
    startStarter()
    expect(saved().modules).toHaveLength(5)
    expect(screen.queryByText("The saved checklist could not be read.")).toBeNull()
  })
})

describe("an open handover's own copy (DECISIONS §11.18)", () => {
  /** The starter as the template and Taylor Example named for Treasurer, so the handover has its own copy. Alex views. */
  function named(viewerId = "alex"): DemoState {
    const s0 = { ...seedDemo(undefined, "v2"), handoff: null, handoffRoles: [] }
    const s = { ...s0, org: { ...s0.org, onboardingChecklist: starterChecklist(s0) } }
    const out = reducer(s, { type: "handoffAction", action: { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } } })
    return { ...out, viewerId }
  }
  const copy = () => current.handoffRoles.find(r => r.roleId === "r-fin")!.checklist!
  const note = () => screen.getByTestId("onboarding-copy-note")

  it("says the copy is separate, counts the changes, and updates it only when the button is pressed", () => {
    show(named())
    expect(note().textContent).toBe("Taylor Example's handover (Treasurer) already has its own copy. Changes here apply to the next person you name.")
    expect(within(note()).queryByRole("button")).toBeNull()
    const before = copy()
    // A matrix change goes to the template only.
    const missing = items().find(i => !getsItem(i, "r-fin"))!
    fireEvent.click(screen.getByRole("checkbox", { name: `Treasurer gets ${missing.title}` }))
    expect(copy()).toBe(before)
    expect(note().textContent).toContain("1 change not in that copy.")
    fireEvent.click(within(note()).getByRole("button", { name: "Update Taylor's copy too" }))
    expect(copy()).toEqual(checklistSnapshot(current, "r-fin"))
    expect(copy().some(i => i.id === missing.id)).toBe(true)
    expect(status()).toContain(`Taylor Example's handover now has ${copy().length} items`)
    expect(within(note()).queryByRole("button")).toBeNull()
    // Undo puts the copy back; the template keeps the change.
    undo()
    expect(copy()).toEqual(before)
    expect(getsItem(items().find(i => i.id === missing.id)!, "r-fin")).toBe(true)
  })

  it("is not offered to someone who may not change onboarding", () => {
    show(named("jordan"))
    expect(screen.queryByTestId("onboarding-copy-note")).toBeNull()
  })
})
