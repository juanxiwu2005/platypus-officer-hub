import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import Settings from "../pages/Settings"
import { RailProvider, useRail } from "../components/rail/RailContext"
import { seedDemo } from "../data/seed"
import { reducer, STORAGE_KEY, StoreProvider, useStore, type RemoteStore } from "../data/store"
import type { DemoState } from "../data/types"

// Whether this site's reminder worker emails the club (F-01). The demo build always says yes; the server tests below set it.
const site = vi.hoisted(() => ({ automatic: true }))
vi.mock("../server/session", async orig => ({ ...(await orig<typeof import("../server/session")>()), useAutomaticReminderEmail: () => site.automatic }))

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
afterEach(() => { cleanup(); vi.restoreAllMocks(); localStorage.clear(); site.automatic = true })

/** The signed-in build: the store is backed by the server (a scripted remote that accepts every change). */
function showServer(initial: DemoState, automatic: boolean) {
  site.automatic = automatic
  let state = initial
  let apply: (next: DemoState) => void = () => {}
  const remote: RemoteStore = {
    send: vi.fn(),
    confirmPlan: vi.fn(async () => false),
    attach: receive => { apply = receive; return () => {} },
    confirm: vi.fn<RemoteStore["confirm"]>(async action => { state = reducer(state, action); apply(state); return true }),
  }
  render(<MemoryRouter initialEntries={["/settings?tab=reminders"]}><StoreProvider initial={initial} remote={remote}><RailProvider><Probe /><Settings /><Details /></RailProvider></StoreProvider></MemoryRouter>)
}
const withMode = (mode: "auto_email" | "review_then_auto") => {
  const s = fixture()
  return { ...s, org: { ...s.org, settings: { ...s.org.settings, reminderMode: mode } } }
}

describe("reminder settings when this site sends no automatic email (F-01)", () => {
  it("says automatic email is off and does not let it be switched on", async () => {
    showServer(withMode("review_then_auto"), false)
    const control = await toggle()
    expect(screen.getByTestId("reminder-mode-line").textContent).toBe("Automatic email is off on this site. Officers send reminders from Today.")
    expect(control.checked).toBe(false)
    expect(control.matches(":disabled")).toBe(true)
    fireEvent.click(control)
    expect(screen.queryByRole("dialog")).toBeNull()
    expect(settings().reminderMode).toBe("review_then_auto")
  })

  it("still lets a club saved in automatic mode switch to review", async () => {
    showServer(withMode("auto_email"), false)
    const control = await toggle()
    expect(screen.getByTestId("reminder-mode-line").textContent).toMatch(/Automatic email is off on this site/)
    expect(control.checked).toBe(true)
    expect(control.matches(":disabled")).toBe(false)
    fireEvent.click(control)
    fireEvent.click(screen.getByRole("button", { name: "Turn off automatic sending" }))
    await waitFor(() => expect(settings().reminderMode).toBe("review_then_auto"))
    expect(control.matches(":disabled")).toBe(true)
  })

  it("where the site does email, says reminders go out only on days that have them (R-04)", async () => {
    showServer(withMode("auto_email"), true)
    await toggle()
    const line = screen.getByTestId("reminder-mode-line").textContent ?? ""
    expect(line).toBe("On a day a member has reminders, Platypus sends them in one email at that member’s preferred time.")
    expect(line).not.toMatch(/daily email/)
  })
})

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
  it("keeps the shared timeline independent of personal timing", async () => {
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
    fireEvent.change(screen.getByLabelText("Reminder timing"), { target: { value: "created" } })
    fireEvent.click(screen.getByRole("button", { name: /^Add reminder$/ }))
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
    // The withdrawn planning buffer (planningBufferDays, Juanxi 2026-12-12) may still be in old saves: it loads without errors and is never read.
    const legacy = { ...s.org.settings, reminderTimeline: t, planningBufferDays: 2 } as typeof s.org.settings
    show({ ...s, org: { ...s.org, settings: legacy } })
    await screen.findByTestId("reminder-timeline")
    expect(screen.queryByText("Before the due date")).toBeNull()
    expect(settings().reminderRules).toBeUndefined()
    expect(screen.queryByLabelText("Planning buffer")).toBeNull()
    expect(screen.queryByText(/Aim to finish|Planning target/)).toBeNull()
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
