import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import Settings from "../pages/Settings"
import { RailProvider, useRail } from "../components/rail/RailContext"
import { planningTarget } from "./timing"
import { seedDemo } from "../data/seed"
import { reducer, STORAGE_KEY, StoreProvider, useStore } from "../data/store"
import type { DemoState } from "../data/types"

let current: ReturnType<typeof useStore>
function Probe() { current = useStore(); return null }
function Details() { return <aside>{useRail().workflowDetail}</aside> }
function fixture(): DemoState {
  const s = seedDemo(undefined, "v2")
  return reducer({ ...s, nodes: [], nudges: [], protocolLog: [] }, { type: "upgradeReminderPlan" })
}
const show = (state = fixture()) => render(<MemoryRouter initialEntries={["/settings?tab=reminders"]}><StoreProvider initial={state}><RailProvider><Probe /><Settings /><Details /></RailProvider></StoreProvider></MemoryRouter>)
const settings = () => current.state.org.settings
const toggle = () => screen.findByRole("switch", { name: "Send reminders automatically" }) as Promise<HTMLInputElement>
const approve = () => screen.getByRole("button", { name: "Turn on automatic sending" })
beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear() })

describe("automatic reminder settings", () => {
  it("cancels without writing, starts a delay on confirmation and invalidates it when switched off", async () => {
    show()
    const control = await toggle()
    expect(control.checked).toBe(false)
    control.focus()
    fireEvent.click(control)
    expect(screen.getByRole("dialog")).toBeTruthy()
    expect(document.activeElement?.textContent).toBe("Cancel")
    fireEvent.keyDown(document, { key: "Escape" })
    expect(document.activeElement).toBe(control)
    expect(settings().automaticReminderActivation).toBeUndefined()

    fireEvent.click(control)
    const before = Date.now()
    fireEvent.click(approve())
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(control.checked).toBe(true)
    expect(settings().automaticReminderActivation?.notBefore).toBeGreaterThanOrEqual(before + 30_000)
    fireEvent.click(control)
    expect(control.checked).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }))
    expect(settings().automaticReminderActivation?.generation).toBe(1)
    fireEvent.click(control)
    fireEvent.click(screen.getByRole("button", { name: "Turn off automatic sending" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(settings().automaticReminderActivation).toEqual({ generation: 2, notBefore: null })
    expect(control.checked).toBe(false)
  })

  it("can retry a failed save without activating before it succeeds", async () => {
    show()
    const control = await toggle()
    await waitFor(() => expect(localStorage.getItem(STORAGE_KEY)).toBeTruthy())
    const original = Storage.prototype.setItem
    const failure = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (key === STORAGE_KEY) throw new Error("Storage full")
      original.call(this, key, value)
    })
    fireEvent.click(control)
    fireEvent.click(approve())
    expect(settings().automaticReminderActivation).toBeUndefined()
    expect(screen.getByRole("dialog")).toBeTruthy()
    await screen.findByText("Could not save the sending mode. Try again.")
    failure.mockRestore()
    fireEvent.click(approve())
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    expect(control.checked).toBe(true)
  })
})

describe("weekday timeline", () => {
  it("counts planning days through a weekend", () => {
    expect(planningTarget("2026-10-19", 1)).toBe("2026-10-18")
    expect(planningTarget("2026-10-19", 2)).toBe("2026-10-17")
  })
  it("reflects the personal calendar-day delay in the same chart as the club schedule", async () => {
    const s = fixture()
    show({ ...s, people: s.people.map(p => p.id === s.viewerId ? { ...p, latestStartReminderDelay: 1 } : p) })
    const chart = within(await screen.findByTestId("reminder-timeline"))
    expect(chart.getAllByText("Saturday").length).toBeGreaterThan(0)
    expect(chart.getByLabelText(/Saturday · Latest start/)).toBeTruthy()
    expect(chart.queryByLabelText(/Friday · Latest start/)).toBeNull()
    expect(chart.queryByText(/January|October|Recovery plan/)).toBeNull()
  })

  it("adds a rule, moves it by keyboard, removes it and undoes the removal", async () => {
    show()
    const chart = within(await screen.findByTestId("reminder-timeline"))
    fireEvent.click(screen.getByRole("button", { name: "Add a reminder" }))
    fireEvent.change(screen.getByLabelText("Reminder timing"), { target: { value: "created" } })
    fireEvent.click(screen.getByRole("button", { name: "Add reminder", exact: true }))
    expect(chart.getByLabelText(/Monday · When the task is created/)).toBeTruthy()
    const overdue = chart.getByRole("button", { name: /After the due date/ })
    fireEvent.keyDown(overdue, { key: "ArrowRight" })
    expect(settings().reminderRules?.find(r => r.anchor === "overdue")?.days).toBe(4)
    fireEvent.click(chart.getByRole("button", { name: /Monday · When the task is created/ }))
    fireEvent.click(screen.getByRole("button", { name: "Remove reminder" }))
    expect(settings().reminderRules?.some(r => r.anchor === "created")).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(settings().reminderRules?.some(r => r.anchor === "created")).toBe(true)
  })

  it("keeps a long before-due rule visible and editable on the chart", async () => {
    show()
    const chart = within(await screen.findByTestId("reminder-timeline"))
    fireEvent.click(chart.getByRole("button", { name: /Before the due date/ }))
    fireEvent.change(screen.getByLabelText(/Second reminder offset|First reminder offset/), { target: { value: "20" } })
    fireEvent.click(screen.getByRole("button", { name: "Save reminder" }))
    expect(chart.getByRole("button", { name: /Wednesday · Before the due date/ })).toBeTruthy()
    expect(chart.getByLabelText(/Friday · Latest start/)).toBeTruthy()
  })

  it("shows saved legacy rules without saving, and leaves follow-up settings intact", async () => {
    const s = fixture()
    const t = { nudgeDays: 2, checkDays: 2, overdueDays: 4, stages: { start: true, nudge: false, club: true, check: false, over: true } }
    show({ ...s, org: { ...s.org, settings: { ...s.org.settings, reminderTimeline: t } } })
    await screen.findByTestId("reminder-timeline")
    expect(screen.queryByText("Before the due date")).toBeNull()
    expect(settings().reminderRules).toBeUndefined()
    fireEvent.change(screen.getByLabelText("Planning buffer"), { target: { value: "2" } })
    expect(settings().planningBufferDays).toBe(2)
    expect(settings().reminderTimeline).toEqual(t)
    expect(settings().clubBufferBusinessDays).toBe(s.org.settings.clubBufferBusinessDays)
  })

  it("lets officers without the reminders permission read the timeline while blocking edits", async () => {
    show({ ...fixture(), viewerId: "jordan" })
    expect((await toggle()).matches(":disabled")).toBe(true)
    expect(screen.getByTestId("reminder-timeline")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Add a reminder" }).matches(":disabled")).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: /Latest start/ }))
    expect(screen.getByLabelText("Reminder timing").matches(":disabled")).toBe(true)
  })
})
