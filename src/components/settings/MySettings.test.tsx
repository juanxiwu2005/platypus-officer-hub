import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { base, current, show, withAdvisor, withFormer, withIncoming } from "../../test/roleViewsFixtures"
import MySettings, { AFTER_HANDOVER } from "./MySettings"

beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); localStorage.clear() })
const mine = () => screen.getByTestId("my-settings")
const heading = (name: string | RegExp) => within(mine()).queryByRole("heading", { name, level: 3 })

describe("Settings › My preferences by status", () => {
  // DECISIONS §9a, §9b, §11.4: no channel or busy weeks here; their stored values are kept on save. The reminder time (§11.19)
  // came back on 2026-12-12 as Schedule's "My daily reminder email arrives".
  it("a current officer sees About Me first; changes save for real, with Undo, and keep the stored channel, time and busy weeks", async () => {
    show(base("maya"), <MySettings />)
    const before = current.people.find(p => p.id === "maya")!
    expect(within(mine()).getAllByRole("heading", { level: 3 }).map(h => h.textContent)).toEqual(["About Me", "Schedule", "Data"])
    expect(screen.queryByTestId("calendar-sync")).toBeNull()
    expect(within(mine()).queryByRole("button", { name: "Connect calendar" })).toBeNull()
    expect(within(mine()).getByTestId("role-card").textContent).toContain("Treasurer · reports to President")
    fireEvent.change(within(mine()).getByLabelText("Demo phone (optional)"), { target: { value: "480-555-0199" } })
    await waitFor(() => expect(current.people.find(p => p.id === "maya")!.phone).toBe("480-555-0199"))
    const saved = current.people.find(p => p.id === "maya")!
    expect([saved.channels, saved.remindAt, saved.busyWeeks]).toEqual([before.channels, before.remindAt, before.busyWeeks])
    const status = screen.getAllByRole("status").find(e => /Saved/.test(e.textContent ?? ""))!
    fireEvent.click(within(status).getByRole("button", { name: "Undo" }))
    expect(current.people.find(p => p.id === "maya")!.phone).toBe(before.phone)
    for (const gone of ["Preferred channel", "Reminder time"]) expect(within(mine()).queryByLabelText(gone)).toBeNull()
    expect(heading(/^Notifications/)).toBeNull()
    expect(screen.queryByTestId("busy-weeks")).toBeNull()
    expect(screen.queryByTestId("my-club-reminders")).toBeNull()
    // Schedule holds two plain settings (Juanxi 2026-12-12): extra working days and when the daily email arrives; the old margin, delay and free-times lines are gone.
    const early = within(mine()).getByLabelText("Remind me to start this many working days early") as HTMLInputElement
    expect([early.type, early.min, early.max, early.value]).toEqual(["number", "0", "10", String(before.daysEarly ?? 0)])
    expect(within(mine()).getByText("0 means on the last day you can still start.")).toBeTruthy()
    for (const gone of [/Planning margin/i, /Latest-start reminder delay/i, /Customize planning margin/i, /If a task is due Friday/i]) expect(within(mine()).queryByLabelText(gone)).toBeNull()
    expect(screen.queryByTestId("my-free-times")).toBeNull()
    fireEvent.change(early, { target: { value: "3" } })
    await waitFor(() => expect(current.people.find(p => p.id === "maya")!.daysEarly).toBe(3))
    const time = within(mine()).getByLabelText("My daily reminder email arrives") as HTMLSelectElement
    expect([...time.options].map(o => o.textContent)).toEqual(["In the morning", "In the evening"])
    // The choice is remindAt, the field onboarding sets; Maya's seed time is the evening.
    expect([before.remindAt, time.value]).toEqual(["evening", "evening"])
    fireEvent.change(time, { target: { value: "morning" } })
    await waitFor(() => expect(current.people.find(p => p.id === "maya")!.remindAt).toBe("morning"))
    fireEvent.change(time, { target: { value: "evening" } })
    await waitFor(() => expect(current.people.find(p => p.id === "maya")!.remindAt).toBe("evening"))
    expect(current.people.find(p => p.id === "maya")!.daysEarly).toBe(3)
  })

  it("an incoming officer reads Profile with one note, without Calendar sync, and never sees Saved", () => {
    show(withIncoming(base("riley")), <MySettings />)
    expect(screen.getByTestId("my-read-only").textContent).toBe(AFTER_HANDOVER)
    expect(within(mine()).getByTestId("role-card").textContent).toContain("Incoming Treasurer · from Wed, Nov 25")
    const name = within(mine()).getByLabelText("Fictional name")
    expect(name.matches(":disabled")).toBe(true)
    fireEvent.change(name, { target: { value: "Riley Changed" } })
    expect(screen.queryByText(/Saved/)).toBeNull()
    expect(current.people.find(p => p.id === "riley")!.name).toBe("Riley Example")
    expect(heading("Schedule")).toBeNull()
    expect(screen.queryByTestId("calendar-sync")).toBeNull()
    expect(screen.queryByTestId("my-early-days")).toBeNull()
    expect((screen.getByTestId("export-data") as HTMLButtonElement).matches(":disabled")).toBe(false)
  })

  it("a former officer sees Profile and Data only, read-only, with until when", () => {
    show(withFormer(base("casey")), <MySettings />)
    expect(screen.getByTestId("my-read-only").textContent).toBe("Only current officers can change preferences.")
    expect(within(mine()).getByTestId("role-card").textContent).toBe("Former Secretary · until Tue, Oct 20")
    expect(within(mine()).getAllByRole("heading", { level: 3 }).map(h => h.textContent)).toEqual(["About Me", "Data"])
    expect(screen.queryByTestId("settings-appearance")).toBeNull()
    expect(within(mine()).getByLabelText("Fictional name").matches(":disabled")).toBe(true)
    expect(screen.getByTestId("export-data").matches(":disabled")).toBe(false)
  })

  it("an advisor has the days-early question, without calendar import, busy weeks or Notifications", () => {
    show(withAdvisor(base("lee")), <MySettings />)
    expect(screen.queryByTestId("my-read-only")).toBeNull()
    expect(heading("Schedule")).toBeTruthy()
    expect(screen.queryByTestId("calendar-sync")).toBeNull()
    expect(heading(/^Notifications/)).toBeNull()
    expect(screen.getByTestId("my-early-days")).toBeTruthy()
    expect(screen.queryByTestId("busy-weeks")).toBeNull()
    expect(within(mine()).getByLabelText("Fictional name").matches(":disabled")).toBe(false)
  })
})
