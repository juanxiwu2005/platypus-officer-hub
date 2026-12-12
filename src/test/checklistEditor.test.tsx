import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { useState } from "react"
import { seedDemo } from "../data/seed"
import { reducer, StoreProvider, useStore, type Action } from "../data/store"
import { starterChecklist } from "../data/checklistStarter"
import type { DemoState } from "../data/types"
import { countItems } from "../lib/checklist"
import { checklistSnapshot } from "../lib/handoverChecklist"
import OnboardingChecklist from "../components/settings/OnboardingChecklist"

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
const byTitle = (title: string) => items().find(i => i.title === title)
const groupOf = (when: string) => screen.getAllByTestId("onboarding-group").find(g => g.getAttribute("data-when") === when)!
const rowTitles = (when: string) => within(groupOf(when)).queryAllByTestId("onboarding-item").map(r => r.querySelector("textarea")?.value ?? r.querySelector(".ck-title-read")?.textContent)
const status = () => screen.getByTestId("onboarding-status").textContent
const undo = () => fireEvent.click(within(screen.getByTestId("onboarding-status")).getByRole("button", { name: "Undo" }))
const title = (name: string) => screen.getByRole("textbox", { name: `Item: ${name}` })
const grip = (name: string) => screen.getByRole("button", { name: `Move ${name}` })
const box = (name: string) => screen.getByRole("checkbox", { name: `Preview: ${name}` }) as HTMLInputElement

afterEach(() => { cleanup(); localStorage.clear(); vi.useRealTimers() })

describe("the shared Onboarding list", () => {
  it("groups items by deadline and the preview checkbox changes only its visual state", () => {
    show()
    startStarter()
    expect(screen.getByTestId("onboarding-affects").textContent).toBe("Shows on: Handover step 4 · Handoffs board")
    expect(screen.getAllByTestId("onboarding-group").map(g => g.getAttribute("data-when"))).toEqual(["day1", "day3", "week1", "week2", "month1", "none"])
    expect(rowTitles("day1")).toEqual(["Get added to the club shared drive"])
    expect(rowTitles("day3")).toEqual(["Join the officer group chat", "Meet your buddy", "Get admin access to the club social accounts"])
    expect(rowTitles("none")).toEqual([])
    expect(screen.getAllByRole("checkbox")).toHaveLength(countItems(saved()))
    const before = current
    const name = "Meet your buddy"
    expect(box(name).checked).toBe(false)
    fireEvent.click(box(name))
    expect(box(name).checked).toBe(true)
    fireEvent.click(box(name))
    expect(box(name).checked).toBe(false)
    expect(current).toBe(before)
    expect(checklistSnapshot(current, "r-fin")).toEqual(checklistSnapshot(current, "r-mkt"))
  })

  it("adds to the end of a group for everyone and keeps the field open on Enter", () => {
    show()
    startStarter()
    fireEvent.click(screen.getByRole("button", { name: "Add item to Month 1" }))
    const field = screen.getByRole("textbox", { name: "New item for Month 1" }) as HTMLInputElement
    fireEvent.change(field, { target: { value: "Plan the spring retreat" } })
    fireEvent.keyDown(field, { key: "Enter" })
    expect(rowTitles("month1").at(-1)).toBe("Plan the spring retreat")
    expect(byTitle("Plan the spring retreat")).toMatchObject({ everyone: true, hiddenFor: [], roleIds: [] })
    expect(status()).toContain("Added “Plan the spring retreat”")
    expect(field.value).toBe("")
    expect(document.activeElement).toBe(field)
    fireEvent.keyDown(field, { key: "Escape" })
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add item to Month 1" }))
    fireEvent.click(screen.getByRole("button", { name: "Add item to No deadline" }))
    const empty = screen.getByRole("textbox", { name: "New item for No deadline" })
    fireEvent.change(empty, { target: { value: "Find the receipts folder" } })
    fireEvent.blur(empty)
    expect(rowTitles("none")).toEqual(["Find the receipts folder"])
  })

  it("saves text after a pause, Enter or blur, and moves a deadline change to the end of its group", () => {
    vi.useFakeTimers()
    show()
    startStarter()
    fireEvent.change(title("Meet your buddy"), { target: { value: "Meet your officer buddy" } })
    expect(byTitle("Meet your officer buddy")).toBeUndefined()
    act(() => vi.advanceTimersByTime(500))
    expect(byTitle("Meet your officer buddy")).toBeTruthy()
    fireEvent.change(title("Meet your officer buddy"), { target: { value: "Chat with your officer buddy" } })
    fireEvent.keyDown(title("Meet your officer buddy"), { key: "Enter" })
    expect(byTitle("Chat with your officer buddy")).toBeTruthy()
    fireEvent.change(screen.getByRole("combobox", { name: "Deadline for Chat with your officer buddy" }), { target: { value: "week2" } })
    expect(rowTitles("week2").at(-1)).toBe("Chat with your officer buddy")
    expect(status()).toContain("Moved “Chat with your officer buddy” · Week 2")
    fireEvent.change(title("Day 30 review"), { target: { value: "One-month review" } })
    fireEvent.blur(title("Day 30 review"))
    expect(byTitle("One-month review")).toBeTruthy()
  })

  it("moves with arrow keys within a group, keeps focus, and crosses the group boundary", () => {
    show()
    startStarter()
    const name = "Meet your buddy"
    fireEvent.keyDown(grip(name), { key: "ArrowUp" })
    expect(rowTitles("day3")[0]).toBe(name)
    expect(document.activeElement).toBe(grip(name))
    fireEvent.keyDown(grip(name), { key: "ArrowUp" })
    expect(rowTitles("day1").at(-1)).toBe(name)
    expect(status()).toContain("Moved “Meet your buddy” · Day 1")
    undo()
    expect(rowTitles("day3")[0]).toBe(name)
  })

  it("asks before deletion, focuses Cancel, accepts Escape and restores the row in place with Undo", () => {
    show()
    startStarter()
    const name = "Join the officer group chat"
    const n = countItems(saved())
    const remove = () => screen.getByRole("button", { name: `Delete ${name}` })
    fireEvent.click(remove())
    const cancel = screen.getByRole("button", { name: "Cancel" })
    expect(document.activeElement).toBe(cancel)
    expect(countItems(saved())).toBe(n)
    fireEvent.keyDown(cancel, { key: "Escape" })
    expect(document.activeElement).toBe(remove())
    fireEvent.click(remove())
    fireEvent.click(screen.getByRole("button", { name: "Delete" }))
    expect(countItems(saved())).toBe(n - 1)
    expect(status()).toContain(`Deleted “${name}”`)
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Delete Meet your buddy" }))
    undo()
    expect(rowTitles("day3")[0]).toBe(name)
  })

  it("lets an officer without the edit right check the preview and hides editing controls", () => {
    const s = seedDemo(undefined, "v2")
    show({ ...s, viewerId: "maya", org: { ...s.org, onboardingChecklist: starterChecklist(s) } })
    expect(screen.queryByRole("textbox")).toBeNull()
    expect(screen.queryByRole("combobox")).toBeNull()
    expect(screen.queryByRole("button", { name: /^(Add item|Delete|Move) / })).toBeNull()
    const before = current
    fireEvent.click(box("Meet your buddy"))
    expect(box("Meet your buddy").checked).toBe(true)
    expect(current).toBe(before)
  })

  it("saves pending text on page hide or unmount and clears history when the template is reset", () => {
    show()
    startStarter()
    fireEvent.change(title("Meet your buddy"), { target: { value: "Typed then hidden" } })
    act(() => { window.dispatchEvent(new Event("pagehide")) })
    expect(byTitle("Typed then hidden")).toBeTruthy()
    fireEvent.change(title("Day 30 review"), { target: { value: "Typed then closed" } })
    act(() => hideEditor())
    expect(byTitle("Typed then closed")).toBeTruthy()
    cleanup()
    show()
    startStarter()
    fireEvent.change(title("Meet your buddy"), { target: { value: "Typed before reset" } })
    act(() => dispatch({ type: "reset" }))
    expect(current.org.onboardingChecklist).toBeUndefined()
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
  })

  it("shows a damaged template warning and replaces it with a valid starter", () => {
    const s = seedDemo(undefined, "v2")
    show({ ...s, org: { ...s.org, onboardingChecklist: { version: 3, modules: "nope" } as never } })
    expect(screen.getByTestId("onboarding-empty").textContent).toContain("The saved checklist could not be read.")
    startStarter()
    expect(saved().modules).toHaveLength(5)
    expect(screen.queryByText("The saved checklist could not be read.")).toBeNull()
  })
})

describe("an open handover's own copy", () => {
  function named(viewerId = "alex"): DemoState {
    const s = { ...seedDemo(undefined, "v2"), handoff: null, handoffRoles: [] }
    const next = { ...s, org: { ...s.org, onboardingChecklist: starterChecklist(s) } }
    const out = reducer(next, { type: "handoffAction", action: { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } } })
    return { ...out, viewerId }
  }
  const copy = () => current.handoffRoles.find(r => r.roleId === "r-fin")!.checklist!
  const note = () => screen.getByTestId("onboarding-copy-note")

  it("offers a manual update for a reorder and Undo restores the original copy", () => {
    show(named())
    expect(within(note()).queryByRole("button")).toBeNull()
    const before = copy()
    fireEvent.keyDown(grip("Meet your buddy"), { key: "ArrowUp" })
    expect(copy()).toBe(before)
    expect(note().textContent).toContain("1 change not in that copy.")
    fireEvent.click(within(note()).getByRole("button", { name: "Update Taylor's copy too" }))
    expect(copy()).toEqual(checklistSnapshot(current, "r-fin"))
    expect(copy().map(i => i.id)).not.toEqual(before.map(i => i.id))
    expect(within(note()).queryByRole("button")).toBeNull()
    undo()
    expect(copy()).toEqual(before)
    expect(rowTitles("day3")[0]).toBe("Meet your buddy")
  })

  it("is not offered to an officer without the edit right", () => {
    show(named("jordan"))
    expect(screen.queryByTestId("onboarding-copy-note")).toBeNull()
  })
})
