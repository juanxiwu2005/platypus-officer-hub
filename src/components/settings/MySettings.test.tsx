import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { base, current, show, withAdvisor, withFormer, withIncoming } from "../../test/roleViewsFixtures"
import MySettings, { AFTER_HANDOVER } from "./MySettings"

beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); localStorage.clear() })
const mine = () => screen.getByTestId("my-settings")
const heading = (name: string | RegExp) => within(mine()).queryByRole("heading", { name, level: 3 })

describe("Settings › My preferences by status", () => {
  it("a current officer's changes save for real, with Undo; choosing a channel keeps the others", async () => {
    show(base("maya"), <MySettings />)
    expect(within(mine()).getByTestId("role-card").textContent).toContain("Treasurer · reports to President")
    fireEvent.change(within(mine()).getByLabelText("Preferred channel"), { target: { value: "email" } })
    await waitFor(() => expect(current.people.find(p => p.id === "maya")!.channels).toEqual(["email", "whatsapp"]))
    expect(screen.getByRole("status").textContent).toContain("Saved")
    fireEvent.click(within(screen.getByRole("status")).getByRole("button", { name: "Undo" }))
    expect(current.people.find(p => p.id === "maya")!.channels).toEqual(["whatsapp", "email"])
    // Busy weeks read as dates, and Extra days is one group.
    expect(within(screen.getByTestId("busy-weeks")).getByText("Week of Nov 9")).toBeTruthy()
    expect(within(mine()).getAllByText(/extra days/i).filter(e => e.tagName === "H4")).toHaveLength(1)
    expect(within(screen.getByTestId("my-extra-days")).getByTestId("my-buffer").textContent).toMatch(/^Private: \d extra days?\.$/)
    expect(within(screen.getByTestId("my-extra-days")).getByLabelText(/Keep my extra days when I hand off/)).toBeTruthy()
    // Free weekly times are set in Team › Meeting time.
    expect(screen.getByTestId("my-free-times").getAttribute("href")).toBe("/team")
    expect(screen.getByTestId("my-club-reminders").textContent).toMatch(/^Club reminders: .+ · at most 6 a week per person\.$/)
  })

  it("an incoming officer reads Profile and Notifications with one note, and never sees Saved", () => {
    show(withIncoming(base("riley")), <MySettings />)
    expect(screen.getByTestId("my-read-only").textContent).toBe(AFTER_HANDOVER)
    expect(within(mine()).getByTestId("role-card").textContent).toContain("Incoming Treasurer · from Wed, Nov 25")
    const name = within(mine()).getByLabelText("Fictional name")
    expect(name.matches(":disabled")).toBe(true)
    expect(within(mine()).getByLabelText("Preferred channel").matches(":disabled")).toBe(true)
    fireEvent.change(name, { target: { value: "Riley Changed" } })
    expect(screen.queryByText(/Saved/)).toBeNull()
    expect(current.people.find(p => p.id === "riley")!.name).toBe("Riley Example")
    expect(heading("Schedule")).toBeNull()
    expect(screen.queryByTestId("my-buffer")).toBeNull()
    expect((screen.getByTestId("export-data") as HTMLButtonElement).matches(":disabled")).toBe(false)
  })

  it("a former officer sees Profile and Data only, read-only, with until when", () => {
    show(withFormer(base("casey")), <MySettings />)
    expect(screen.getByTestId("my-read-only").textContent).toBe("Only current officers can change preferences.")
    expect(within(mine()).getByTestId("role-card").textContent).toBe("Former Secretary · until Tue, Oct 20")
    expect(within(mine()).getAllByRole("heading", { level: 3 }).map(h => h.textContent)).toEqual(["Profile", "Data"])
    expect(screen.queryByTestId("settings-appearance")).toBeNull()
    expect(within(mine()).getByLabelText("Fictional name").matches(":disabled")).toBe(true)
    expect(screen.getByTestId("export-data").matches(":disabled")).toBe(false)
  })

  it("an advisor has no extra days or busy weeks, and still changes Notifications", () => {
    show(withAdvisor(base("lee")), <MySettings />)
    expect(screen.queryByTestId("my-read-only")).toBeNull()
    expect(heading(/^Notifications/)).toBeTruthy()
    expect(screen.queryByTestId("my-buffer")).toBeNull()
    expect(screen.queryByTestId("busy-weeks")).toBeNull()
    expect(screen.queryByLabelText(/Keep my extra days/)).toBeNull()
    expect(within(mine()).getByLabelText("Reminder time").matches(":disabled")).toBe(false)
  })
})
