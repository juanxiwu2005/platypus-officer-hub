import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import Settings from "../pages/Settings"
import { seedDemo } from "../data/seed"
import { reducer, SAVE_MESSAGES, STORAGE_KEY, StoreProvider, useStore } from "../data/store"
import type { DemoState } from "../data/types"
import { PERSON_WEEKLY_EMAIL_LIMIT } from "./policy"
import { REMINDER_MODES } from "../data/reminderMode"

let current: ReturnType<typeof useStore>
function Probe() { current = useStore(); return null }
/** A club saved before the reminder timeline: no `reminderTimeline`, a reminder limit of 2, and the retired legacy reminder days. */
function fixture(): DemoState {
  const s = seedDemo(undefined, "v2")
  const { reminderTimeline: _none, ...settings } = s.org.settings; void _none
  return reducer({...s, nodes: [], nudges: [], protocolLog: [], org: {...s.org, settings: {...settings, reminderMode: "review_then_auto", maxRemindersPerTask: 2, silenceProtocol: {...s.org.settings.silenceProtocol, nudgeDays: [4, 6]}}}}, {type: "upgradeReminderPlan"})
}
const fresh = () => reducer(seedDemo(undefined, "v2"), { type: "reset" })
const show = (state: DemoState) => render(<MemoryRouter initialEntries={["/settings?tab=reminders"]}><StoreProvider initial={state}><Probe /><Settings /></StoreProvider></MemoryRouter>)
const handle = (k: string) => screen.getByTestId(`timeline-handle-${k}`)
const date = (k: string) => screen.getByTestId(`timeline-date-${k}`).textContent
const settings = () => current.state.org.settings
beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); localStorage.clear() })

describe("Settings › Reminders: sending mode (DECISIONS §7a)", () => {
  it("offers two modes; a new club starts on review; an old save without a choice reads as review and stores none", async () => {
    show(fresh())
    expect(REMINDER_MODES).toEqual(["auto_email", "review_then_auto"])
    expect((await screen.findByTestId("settings-reminder-mode-review_then_auto") as HTMLInputElement).checked).toBe(true)
    expect(screen.queryByTestId("settings-reminder-mode-review_then_self")).toBeNull()
    expect(screen.getByTestId("reminder-plan-settings").textContent).toBe(`At most ${PERSON_WEEKLY_EMAIL_LIMIT} reminders per person a week. Review plan`)
    cleanup()
    const s = fixture(), { reminderMode: _gone, ...rest } = s.org.settings; void _gone
    show({ ...s, org: { ...s.org, settings: rest } })
    await screen.findByTestId("reminder-settings")
    expect(REMINDER_MODES.map(m => (screen.getByTestId(`settings-reminder-mode-${m}`) as HTMLInputElement).checked)).toEqual([false, true])
    expect(settings().reminderMode).toBeUndefined()
  })

  it("Undo restores a legacy club's unset reminder mode and review behavior", async () => {
    const s = fixture(), { reminderMode: _gone, ...rest } = s.org.settings; void _gone
    show({ ...s, org: { ...s.org, settings: rest } })
    fireEvent.click(await screen.findByTestId("settings-reminder-mode-auto_email"))
    fireEvent.click(screen.getByRole("button", { name: "Switch" }))
    expect(settings().reminderMode).toBe("auto_email")
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(Object.hasOwn(settings(), "reminderMode")).toBe(false)
    expect((screen.getByTestId("settings-reminder-mode-review_then_auto") as HTMLInputElement).checked).toBe(true)
  })

  it("a failed sending-mode save leaves the old mode active, keeps the draft, and can be retried", async () => {
    show(fixture())
    await waitFor(() => expect(localStorage.getItem(STORAGE_KEY)).toBeTruthy())
    const original = Storage.prototype.setItem
    const failure = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function(this: Storage, key, value) {
      if (key === STORAGE_KEY) throw new Error("Storage full")
      original.call(this, key, value)
    })
    const automatic = await screen.findByTestId("settings-reminder-mode-auto_email") as HTMLInputElement
    fireEvent.click(automatic)
    expect(settings().reminderMode).toBe("review_then_auto")
    fireEvent.click(screen.getByRole("button", { name: "Switch" }))
    await screen.findByText(SAVE_MESSAGES.storage)
    expect(automatic.checked).toBe(false)
    expect(settings().reminderMode).toBe("review_then_auto")
    failure.mockRestore()
    fireEvent.click(screen.getByRole("button", {name: "Retry"}))
    await waitFor(() => expect(settings().reminderMode).toBe("auto_email"))
    expect(automatic.checked).toBe(true)
    expect(settings().silenceProtocol.nudgeDays).toEqual([4, 6])
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!).org.settings.reminderMode).toBe("auto_email")
  })
})

describe("Settings › Reminders: the timeline editor (DECISIONS §7b)", () => {
  it("draws the worked example on fixed dates, one slider per stage, and no controls for the retired settings", async () => {
    show(fresh())
    await screen.findByTestId("reminder-timeline")
    // ASU deadline Fri Jan 29 2027 (REVIEW §2): the club deadline 3 working days before it, the rest around the club deadline.
    expect(["start", "nudge", "club", "check", "over", "recovery"].map(date)).toEqual(["Jan 21", "Jan 23", "Jan 26", "Jan 28", "Jan 29", "Jan 31"])
    expect(screen.getAllByRole("slider").map(h => h.getAttribute("aria-label"))).toEqual(["Start reminder", "Nudge", "Club deadline", "Check-in", "Overdue"])
    expect(handle("club").getAttribute("aria-valuetext")).toBe("Tue, Jan 26, 3 working days before the ASU deadline")
    expect(screen.getByTestId("reminder-stage-count").textContent).toMatch(/^5 of 5 stages on\./)
    expect(screen.getByTestId("reminder-timeline-reset-line").textContent).toBe("Recommended settings")
    for (const label of [/remind at/i, /quiet hours/i, /Reminder limit per task/, /Private check day/, /Temporary owner day/, /Recovery day/]) expect(screen.queryByLabelText(label)).toBeNull()
  })

  it("an old reminder limit shows as stage switches, and nothing is saved until something changes", async () => {
    const s = fixture()
    show(s)
    await screen.findByTestId("reminder-timeline")
    // Limit 2: the start and club-deadline reminders; check-in stays on.
    expect(["start", "nudge", "club", "check", "over"].map(k => (screen.getByTestId(`reminder-stage-switch-${k}`) as HTMLInputElement).checked)).toEqual([true, false, true, true, false])
    expect(screen.getByTestId("timeline-stage-nudge").getAttribute("aria-pressed")).toBe("false")
    expect(handle("over").getAttribute("aria-valuetext")).toMatch(/, off$/)
    expect(settings()).toEqual(s.org.settings)
  })

  it("arrow keys move a focused handle one day (working days for the club deadline), and handles never cross", async () => {
    show(fresh())
    await screen.findByTestId("reminder-timeline")
    fireEvent.keyDown(handle("start"), { key: "ArrowLeft" })
    await waitFor(() => expect(settings().taskDueDays).toBe(6))
    expect(date("start")).toBe("Jan 20")
    fireEvent.keyDown(handle("club"), { key: "ArrowRight" })
    await waitFor(() => expect(settings().clubBufferBusinessDays).toBe(2))
    expect(date("club")).toBe("Jan 27")
    // Three working days earlier from Wed Jan 27 is Fri Jan 22: the weekend is skipped.
    for (let i = 0; i < 3; i++) fireEvent.keyDown(handle("club"), { key: "ArrowLeft" })
    await waitFor(() => expect(settings().clubBufferBusinessDays).toBe(5))
    expect(date("club")).toBe("Jan 22")
    // The nudge moves earlier until it is one day after the start reminder, then stops; check-in stops before Overdue.
    for (let i = 0; i < 10; i++) fireEvent.keyDown(handle("nudge"), { key: "ArrowLeft" })
    await waitFor(() => expect(settings().reminderTimeline!.nudgeDays).toBe(5))
    expect(settings().taskDueDays).toBe(6)
    for (let i = 0; i < 10; i++) fireEvent.keyDown(handle("over"), { key: "ArrowDown" })
    expect(settings().reminderTimeline).toMatchObject({ checkDays: 2, overdueDays: 3 })
  })

  it("a stage name on the axis switches the stage off and on, and the reminder limit follows the switches", async () => {
    show(fresh())
    await screen.findByTestId("reminder-timeline")
    fireEvent.click(screen.getByTestId("timeline-stage-nudge"))
    await waitFor(() => expect(settings().reminderTimeline!.stages.nudge).toBe(false))
    expect((screen.getByTestId("reminder-stage-switch-nudge") as HTMLInputElement).checked).toBe(false)
    expect(settings().maxRemindersPerTask).toBe(3)
    fireEvent.click(screen.getByTestId("reminder-stage-switch-over"))
    await waitFor(() => expect(settings().reminderTimeline!.stages.over).toBe(false))
    expect(settings().maxRemindersPerTask).toBe(2)
    expect(screen.getByTestId("reminder-stage-count").textContent).toMatch(/^3 of 5 stages on\./)
    fireEvent.click(screen.getByTestId("timeline-stage-check"))
    await waitFor(() => expect(settings().reminderTimeline!.stages.check).toBe(false))
    expect(screen.getByTestId("reminder-stage-recovery").textContent).toContain("Off with Check-in")
    fireEvent.click(screen.getByTestId("timeline-stage-nudge"))
    await waitFor(() => expect(settings().reminderTimeline!.stages.nudge).toBe(true))
  })

  it("a number in the list moves its handle (one state), and Reset to recommended brings everything back", async () => {
    show(fresh())
    await screen.findByTestId("reminder-timeline")
    fireEvent.change(screen.getByTestId("reminder-stage-days-over"), { target: { value: "4" } })
    expect(date("over")).toBe("Jan 30")
    expect(handle("over").getAttribute("aria-valuenow")).toBe("4")
    // Crossing Overdue: the typed text stays, nothing moves or saves.
    fireEvent.change(screen.getByTestId("reminder-stage-days-check"), { target: { value: "9" } })
    expect(date("check")).toBe("Jan 28")
    await waitFor(() => expect(settings().reminderTimeline!.overdueDays).toBe(4))
    expect(settings().reminderTimeline!.checkDays).toBe(2)
    expect(screen.getByTestId("reminder-timeline-reset-line").textContent).toMatch(/^1 change from recommended/)
    await act(async () => { fireEvent.click(screen.getByTestId("reminder-timeline-reset")) })
    await waitFor(() => expect(settings().reminderTimeline!.overdueDays).toBe(3))
    expect(date("over")).toBe("Jan 29")
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy()
  })

  it("someone without the reminders right sees the timeline read-only", async () => {
    show({ ...fresh(), viewerId: "sam" })
    await screen.findByTestId("reminder-timeline")
    expect(screen.getByTestId("settings-read-only")).toBeTruthy()
    expect(handle("start").getAttribute("aria-disabled")).toBe("true")
    const before = settings()
    fireEvent.keyDown(handle("start"), { key: "ArrowLeft" })
    expect((screen.getByTestId("timeline-stage-nudge") as HTMLButtonElement).disabled).toBe(true)
    expect(settings()).toBe(before)
  })
})
