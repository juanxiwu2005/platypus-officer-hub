import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { HashRouter } from "react-router-dom"
import { StoreProvider, useStore } from "../data/store"
import { seedDemo } from "../data/seed"
import type { DemoState } from "../data/types"
import { addDays, fmtLong } from "../lib/dates"
import App from "../App"

// DECISIONS.md §10 in the browser demo: the Test pill at the top right replaces the Demo menu and keeps all of its controls
// (I12: View as and AI features live behind it, and a "Viewing as" line shows whose view the demo is in). Club changes confirm first.
vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} })

const TODAY = "2026-10-31"
let current: DemoState
function Probe() { current = useStore().state; return null }

async function open() {
  window.location.hash = "#/"
  render(<StoreProvider initial={seedDemo(TODAY)}><HashRouter><App /><Probe /></HashRouter></StoreProvider>)
  return screen.findByTestId("test-tools")
}
const dialog = () => document.getElementById("test-tools-pop")!
const text = (el: HTMLElement) => el.textContent?.replace(/\s+/g, " ").trim()
const press = async (el: HTMLElement) => { await act(async () => { fireEvent.click(el) }) }

describe("Test tools in the browser demo", () => {
  beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear() })
  afterEach(cleanup)

  it("is a closed Test pill with the date, holding View as and AI features, not the bar", async () => {
    const pill = await open()
    expect(text(pill)).toBe(`Test · ${fmtLong(TODAY)}`)
    expect(pill.getAttribute("aria-haspopup")).toBe("dialog")
    expect(pill.getAttribute("aria-expanded")).toBe("false")
    expect(dialog().getAttribute("role")).toBe("dialog")
    expect(dialog().hidden).toBe(true)
    expect(dialog().contains(screen.getByTestId("view-as"))).toBe(true)
    expect(dialog().contains(screen.getByRole("checkbox", { name: "AI features", hidden: true }))).toBe(true)
    expect(screen.queryByTestId("demo-menu")).toBeNull()
    expect(screen.queryByTestId("viewing-as")).toBeNull()
    expect(screen.getByTestId("viewing-as-slot").getAttribute("role")).toBe("status")
  })

  it("opens with focus inside, switches person in one click, says so, and Back to me restores the president", async () => {
    const pill = await open()
    await press(pill)
    expect(pill.getAttribute("aria-expanded")).toBe("true")
    expect(dialog().hidden).toBe(false)
    expect(document.activeElement).toBe(screen.getByTestId("view-as-alex"))
    expect(screen.getByTestId("view-as-alex").getAttribute("aria-pressed")).toBe("true")
    expect(text(screen.getByTestId("view-as-alex"))).toContain("You")
    // The study-task controls stay in the same dialog, unchanged; an open seat is listed but cannot be picked.
    expect(within(dialog()).getByRole("button", { name: "Start task 2" })).toBeTruthy()
    await press(screen.getByTestId("view-as-maya"))
    expect(current.viewerId).toBe("maya")
    expect(pill.getAttribute("aria-expanded")).toBe("false")
    expect(document.activeElement).toBe(pill)
    const line = await screen.findByTestId("viewing-as")
    expect(text(line)).toMatch(/^Viewing as Maya Chen · Treasurer/)
    await press(within(line).getByRole("button", { name: "Back to me" }))
    expect(screen.queryByTestId("viewing-as")).toBeNull()
    expect(current.viewerId).toBe("alex")
    expect(screen.getByTestId("view-as-alex").getAttribute("aria-pressed")).toBe("true")
  })

  it("closes with Escape and returns focus to the pill; the AI switch still works", async () => {
    const pill = await open()
    await press(pill)
    fireEvent.keyDown(window, { key: "Escape" })
    expect(dialog().hidden).toBe(true)
    expect(document.activeElement).toBe(pill)
    await press(pill)
    const ai = within(dialog()).getByRole("checkbox", { name: "AI features" })
    expect((ai as HTMLInputElement).checked).toBe(true)
    await press(ai)
    expect(current.aiEnabled).toBe(false)
  })

  it("hiding the line lasts for this person in this session, and comes back for someone else", async () => {
    const pill = await open()
    await press(pill)
    await press(screen.getByTestId("view-as-maya"))
    await press(await screen.findByRole("button", { name: "Hide this notice" }))
    expect(screen.queryByTestId("viewing-as")).toBeNull()
    expect(JSON.parse(window.sessionStorage.getItem("platypus.viewingAs.hidden") ?? "[]")).toEqual(["maya"])
    await press(pill)
    await press(screen.getByTestId("view-as-sam"))
    expect(text(await screen.findByTestId("viewing-as"))).toMatch(/^Viewing as Sam /)
  })

  it("asks before resetting; Escape cancels only the confirm step and returns focus to Reset", async () => {
    const pill = await open()
    await press(pill)
    await press(within(dialog()).getByRole("checkbox", { name: "AI features" }))
    expect(current.aiEnabled).toBe(false)
    await press(pill)
    await press(screen.getByTestId("reset-demo"))
    expect(document.activeElement).toBe(screen.getByTestId("test-cancel"))
    expect(text(screen.getByRole("group", { name: "Confirm reset demo data" }))).toContain("Reset the demo?")
    fireEvent.keyDown(window, { key: "Escape" })
    expect(dialog().hidden).toBe(false)
    expect(screen.queryByTestId("reset-demo-confirm")).toBeNull()
    expect(document.activeElement).toBe(screen.getByTestId("reset-demo"))
    expect(current.aiEnabled).toBe(false)
    await press(screen.getByTestId("reset-demo"))
    await press(screen.getByTestId("reset-demo-confirm"))
    expect(current.aiEnabled).toBe(true)
    expect(dialog().hidden).toBe(true)
    expect(document.activeElement).toBe(pill)
    expect(await screen.findByText("Demo data reset")).toBeTruthy()
  })

  it("starts a fresh club after a confirm: no events, tasks or contacts, the same people", async () => {
    const pill = await open()
    const people = current.people.map(p => p.id)
    expect(current.events.length).toBeGreaterThan(0)
    await press(pill)
    await press(screen.getByTestId("fresh-club"))
    expect(current.events.length).toBeGreaterThan(0)
    await press(screen.getByTestId("fresh-club-confirm"))
    expect(current).toMatchObject({ events: [], nodes: [], contacts: [] })
    expect(current.people.map(p => p.id)).toEqual(people)
    expect(current.org.name).toBe(seedDemo(TODAY).org.name)
  })

  it("moves the clock to a later date after a confirm, and refuses a date that is not later", async () => {
    const pill = await open()
    await press(pill)
    const date = screen.getByTestId("clock-date") as HTMLInputElement
    expect(date.value).toBe(addDays(TODAY, 7))
    fireEvent.change(date, { target: { value: TODAY } })
    await press(screen.getByTestId("clock-move"))
    expect(screen.getByTestId("test-error").textContent).toMatch(/after the club date/)
    expect(screen.queryByTestId("clock-move-confirm")).toBeNull()
    fireEvent.change(screen.getByTestId("clock-date"), { target: { value: addDays(TODAY, 3) } })
    await press(screen.getByTestId("clock-move"))
    expect(text(screen.getByRole("group", { name: "Confirm move clock" }))).toContain(fmtLong(addDays(TODAY, 3)))
    expect(current.today).toBe(TODAY)
    await press(screen.getByTestId("clock-move-confirm"))
    expect(current.today).toBe(addDays(TODAY, 3))
    expect(text(pill)).toBe(`Test · ${fmtLong(addDays(TODAY, 3))}`)
    // The demo's quick clock buttons stay, one click each.
    await press(pill)
    await press(screen.getByTestId("clock-1"))
    expect(current.today).toBe(addDays(TODAY, 4))
  })

  it("leaves starting fresh and moving the clock to club leads while viewing as an officer", async () => {
    const pill = await open()
    await press(pill)
    await press(screen.getByTestId("view-as-maya"))
    await press(pill)
    expect(screen.getByTestId("reset-demo")).toBeTruthy()
    expect(screen.queryByTestId("fresh-club")).toBeNull()
    expect(screen.queryByTestId("clock-date")).toBeNull()
  })
})
