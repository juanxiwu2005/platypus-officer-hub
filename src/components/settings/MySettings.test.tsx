import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { base, current, show, withAdvisor, withFormer, withIncoming } from "../../test/roleViewsFixtures"
import MySettings, { AFTER_HANDOVER } from "./MySettings"

beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); localStorage.clear() })
const mine = () => screen.getByTestId("my-settings")
const heading = (name: string | RegExp) => within(mine()).queryByRole("heading", { name, level: 3 })

describe("Settings › My preferences by status", () => {
  // Channel and busy weeks stay stored; reminders have a delivery window and a private start offset.
  it("a current officer sees About Me first; changes save for real, with Undo, and keep the stored channel, time and busy weeks", async () => {
    show(base("maya"), <MySettings />)
    const before = current.people.find(p => p.id === "maya")!
    expect(within(mine()).getAllByRole("heading", { level: 3 }).map(h => h.textContent)).toEqual(["About Me", "Schedule", "Reminder email", "Data"])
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
    const extra = within(mine()).getByLabelText(/How many extra workdays/)
    expect(within(mine()).getByTestId("my-reminder-date").textContent).toMatch(/would be Thursday.*still due Friday/)
    fireEvent.change(extra, { target: { value: "1" } })
    await waitFor(() => expect(current.people.find(p => p.id === "maya")!.latestStartExtraWorkdays).toBe(1))
    expect(within(mine()).getByTestId("my-reminder-date").textContent).toMatch(/would be Wednesday.*still due Friday/)
    expect(within(mine()).getByLabelText(/When would you like to receive reminders/)).toBeTruthy()
    expect(within(mine()).queryByLabelText("Latest-start reminder delay")).toBeNull()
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
    expect(screen.queryByTestId("my-buffer")).toBeNull()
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

  it("an advisor can pick an email window without an extra-workday setting", () => {
    show(withAdvisor(base("lee")), <MySettings />)
    expect(screen.queryByTestId("my-read-only")).toBeNull()
    expect(heading("Schedule")).toBeNull()
    expect(heading("Reminder email")).toBeTruthy()
    expect(screen.queryByTestId("calendar-sync")).toBeNull()
    expect(heading(/^Notifications/)).toBeNull()
    expect(screen.queryByTestId("my-buffer")).toBeNull()
    expect(screen.queryByTestId("busy-weeks")).toBeNull()
    expect(screen.queryByLabelText(/Keep my extra days/)).toBeNull()
    expect(within(mine()).getByLabelText("Fictional name").matches(":disabled")).toBe(false)
  })
})
