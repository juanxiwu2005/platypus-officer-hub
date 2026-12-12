import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { base, current, show, withAdvisor, withFormer, withIncoming } from "../../test/roleViewsFixtures"
import MySettings, { AFTER_HANDOVER } from "./MySettings"
import { SIGN_IN_EMAIL } from "./MyPreferencesForm"

beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); localStorage.clear() })
const mine = () => screen.getByTestId("my-settings")
const heading = (name: string | RegExp) => within(mine()).queryByRole("heading", { name, level: 3 })

describe("Settings › My preferences by status", () => {
  // DECISIONS §9a, §9b, §11.4, §11.19: no channel, busy weeks or reminder time here; their stored values are kept on save.
  it("a current officer sees About Me first; changes save for real, with Undo, and keep the stored channel, time and busy weeks", async () => {
    show(base("maya"), <MySettings />)
    const before = current.people.find(p => p.id === "maya")!
    expect(within(mine()).getAllByRole("heading", { level: 3 }).map(h => h.textContent)).toEqual(["About Me", "Schedule", "Data"])
    expect(screen.queryByTestId("calendar-sync")).toBeNull()
    expect(within(mine()).queryByRole("button", { name: "Connect calendar" })).toBeNull()
    expect(within(mine()).getByTestId("role-card").textContent).toContain("Treasurer · reports to President")
    fireEvent.change(within(mine()).getByLabelText("Phone (optional)"), { target: { value: "480-555-0199" } })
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
    expect(within(mine()).getByRole("heading", { level: 4, name: /Personal planning margin/i })).toBeTruthy()
    expect(within(mine()).getByLabelText("Latest-start reminder delay")).toBeTruthy()
    expect(within(screen.getByTestId("my-extra-days")).getByTestId("my-buffer").textContent).toMatch(/^Private: \d extra days?\.$/)
    expect(within(screen.getByTestId("my-extra-days")).queryByLabelText(/Keep my extra days when I hand off/)).toBeNull()
    // Free weekly times are set in Team › Meeting time.
    expect(screen.getByTestId("my-free-times").getAttribute("href")).toBe("/team")
  })

  it("an incoming officer reads Profile with one note, without Calendar sync, and never sees Saved", () => {
    show(withIncoming(base("riley")), <MySettings />)
    expect(screen.getByTestId("my-read-only").textContent).toBe(AFTER_HANDOVER)
    expect(within(mine()).getByTestId("role-card").textContent).toContain("Incoming Treasurer · from Wed, Nov 25")
    const name = within(mine()).getByLabelText("Name")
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
    expect(within(mine()).getByLabelText("Name").matches(":disabled")).toBe(true)
    expect(screen.getByTestId("export-data").matches(":disabled")).toBe(false)
  })

  it("an advisor has a schedule without calendar import, extra days, busy weeks or Notifications", () => {
    show(withAdvisor(base("lee")), <MySettings />)
    expect(screen.queryByTestId("my-read-only")).toBeNull()
    expect(heading("Schedule")).toBeTruthy()
    expect(screen.queryByTestId("calendar-sync")).toBeNull()
    expect(heading(/^Notifications/)).toBeNull()
    expect(screen.queryByTestId("my-buffer")).toBeNull()
    expect(screen.queryByTestId("busy-weeks")).toBeNull()
    expect(screen.queryByLabelText(/Keep my extra days/)).toBeNull()
    expect(within(mine()).getByLabelText("Name").matches(":disabled")).toBe(false)
  })
})

describe("Settings › My preferences on the server", () => {
  it("shows the sign-in email read-only, and a save leaves the stored email alone", async () => {
    show(base("maya"), <MySettings />, { email: "maya.real@gmail.com", menu: null })
    const field = within(mine()).getByLabelText(SIGN_IN_EMAIL) as HTMLInputElement
    expect(field.value).toBe("maya.real@gmail.com")
    expect(field.readOnly).toBe(true)
    expect(within(mine()).queryByLabelText("Email")).toBeNull()
    const before = current.people.find(p => p.id === "maya")!.email
    fireEvent.change(within(mine()).getByLabelText("Phone (optional)"), { target: { value: "480-965-0199" } })
    await waitFor(() => expect(current.people.find(p => p.id === "maya")!.phone).toBe("480-965-0199"))
    expect(current.people.find(p => p.id === "maya")!.email).toBe(before)
  })
  it("keeps the editable email field outside server mode", () => {
    show(base("maya"), <MySettings />)
    expect(within(mine()).getByLabelText("Email")).toBeTruthy()
    expect(within(mine()).queryByTestId("sign-in-email")).toBeNull()
  })
})
