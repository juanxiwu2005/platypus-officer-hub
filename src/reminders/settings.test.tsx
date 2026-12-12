import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import Settings from "../pages/Settings"
import { RailProvider, useRail } from "../components/rail/RailContext"
import { DEFAULT_REMINDER_RULES, LEGACY_DEFAULT_REMINDER_RULES, defaultReminderRules, reminderRulesOf } from "./timing"
import { DEFAULT_REMINDER_TIMELINE } from "../data/settingsDefaults"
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
  it("starts a club on three reminders: task created, latest start and the due day if unfinished, with no planning buffer (Juanxi 2026-12-12)", async () => {
    show()
    const chart = within(await screen.findByTestId("reminder-timeline"))
    expect(chart.getByLabelText(/Monday · When the task is created/)).toBeTruthy()
    expect(chart.getByLabelText(/Friday · Latest start/)).toBeTruthy()
    expect(chart.getByLabelText(/Tuesday · Due day if unfinished/)).toBeTruthy()
    expect(chart.queryByRole("button", { name: /Before the due date|After the due date/ })).toBeNull()
    expect(screen.queryByLabelText(/Planning buffer/)).toBeNull()
    expect(screen.queryByText(/Aim to finish/)).toBeNull()
    expect(screen.getByLabelText("Default due date for new tasks")).toBeTruthy()
    expect(reminderRulesOf(settings())).toEqual(DEFAULT_REMINDER_RULES)
  })
  it("shows the club's own timeline, without anyone's old personal delay (Juanxi 2026-12-12)", async () => {
    const s = fixture()
    show({ ...s, people: s.people.map(p => p.id === s.viewerId ? { ...p, latestStartReminderDelay: 1 } : p) })
    const chart = within(await screen.findByTestId("reminder-timeline"))
    expect(chart.getByLabelText(/Friday · Latest start/)).toBeTruthy()
    expect(chart.queryByLabelText(/Saturday · Latest start/)).toBeNull()
    expect(chart.queryByText(/January|October|Recovery plan/)).toBeNull()
  })

  it("adds a rule, moves it by keyboard, removes it and undoes the removal", async () => {
    show()
    const chart = within(await screen.findByTestId("reminder-timeline"))
    fireEvent.click(screen.getByRole("button", { name: "Add a reminder" }))
    expect((screen.getByRole("option", { name: "When the task is created" }) as HTMLOptionElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText("Reminder timing"), { target: { value: "overdue" } })
    fireEvent.click(screen.getByRole("button", { name: /^Add reminder$/ }))
    const overdue = chart.getByRole("button", { name: /After the due date/ })
    fireEvent.keyDown(overdue, { key: "ArrowRight" })
    expect(settings().reminderRules?.find(r => r.anchor === "overdue")?.days).toBe(2)
    fireEvent.click(chart.getByRole("button", { name: /Monday · When the task is created/ }))
    fireEvent.click(screen.getByRole("button", { name: "Remove reminder" }))
    expect(settings().reminderRules?.some(r => r.anchor === "created")).toBe(false)
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(settings().reminderRules?.some(r => r.anchor === "created")).toBe(true)
  })

  it("keeps a long before-due rule visible and editable on the chart", async () => {
    show()
    const chart = within(await screen.findByTestId("reminder-timeline"))
    fireEvent.click(screen.getByRole("button", { name: "Add a reminder" }))
    fireEvent.change(screen.getByLabelText("Reminder timing"), { target: { value: "before_due" } })
    fireEvent.click(screen.getByRole("button", { name: /^Add reminder$/ }))
    fireEvent.click(chart.getByRole("button", { name: /Before the due date/ }))
    fireEvent.change(screen.getByLabelText(/reminder offset/), { target: { value: "20" } })
    fireEvent.click(screen.getByRole("button", { name: "Save reminder" }))
    expect(chart.getByRole("button", { name: /Wednesday · Before the due date/ })).toBeTruthy()
    expect(chart.getByLabelText(/Friday · Latest start/)).toBeTruthy()
  })

  it("moves a club still on the old default to the new one once, and keeps a club's own rules", async () => {
    const legacy = [...LEGACY_DEFAULT_REMINDER_RULES]
    const s = fixture()
    expect(reminderRulesOf({ ...s.org.settings, reminderRules: legacy })).toEqual(DEFAULT_REMINDER_RULES)
    // Rules a president added carry their own ids, so an edited club never matches the old default again.
    const own = legacy.map((rule, i) => ({ ...rule, id: `own-${i}` }))
    expect(reminderRulesOf({ ...s.org.settings, reminderRules: own })).toEqual(own)
    expect(reminderRulesOf({ ...s.org.settings, reminderRules: undefined, reminderTimeline: DEFAULT_REMINDER_TIMELINE })).toEqual(DEFAULT_REMINDER_RULES)
    expect(defaultReminderRules(1).map(r => r.anchor)).toEqual(["created"])
    expect(defaultReminderRules(2).map(r => r.anchor)).toEqual(["created", "latest_start"])
    expect(defaultReminderRules(3).map(r => r.anchor)).toEqual(["created", "latest_start", "due"])
  })

  it("shows saved legacy rules without saving, and leaves follow-up settings intact", async () => {
    const s = fixture()
    const t = { nudgeDays: 2, checkDays: 2, overdueDays: 4, stages: { start: true, nudge: false, club: true, check: false, over: true } }
    show({ ...s, org: { ...s.org, settings: { ...s.org.settings, reminderTimeline: t, planningBufferDays: 2 } } })
    const chart = within(await screen.findByTestId("reminder-timeline"))
    expect(screen.queryByText("Before the due date")).toBeNull()
    expect(chart.getByRole("button", { name: /After the due date/ })).toBeTruthy()
    expect(chart.queryByLabelText(/When the task is created/)).toBeNull()
    expect(settings().reminderRules).toBeUndefined()
    expect(screen.queryByLabelText(/Planning buffer/)).toBeNull()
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
