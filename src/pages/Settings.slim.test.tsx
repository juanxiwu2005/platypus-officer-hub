import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter, useLocation } from "react-router-dom"
import Settings from "./Settings"
import { seedDemo } from "../data/seed"
import { StoreProvider, useStore } from "../data/store"
import type { DemoState } from "../data/types"
import { personalBuffer } from "../engine/schedule"

// S6: Settings keeps fewer controls. What it no longer edits stays stored and readable.
// Settings overhaul ⑥B (2026-12-02): tabs cut by concern, the open tab in ?tab=, and the Club tab's rules moved to Reminders & deadlines.
let current: ReturnType<typeof useStore>
let where = ""
function Probe() { current = useStore(); const l = useLocation(); where = `${l.pathname}${l.search}`; return null }
const show = (state: DemoState, entry = "/settings") => render(<MemoryRouter initialEntries={[entry]}><StoreProvider initial={state}><Probe /><Settings /></StoreProvider></MemoryRouter>)
const nav = () => screen.getByRole("navigation", { name: "Settings sections" })
const tab = (name: string) => within(nav()).getByRole("button", { name })
const open = () => within(nav()).getAllByRole("button").find(b => b.getAttribute("aria-current") === "page")?.textContent
const ALL_TABS = ["Club", "People & roles", "Reminders & deadlines", "Permissions", "Workflow", "Onboarding & handover", "Playbook", "My preferences"]
beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); localStorage.clear(); delete document.documentElement.dataset.theme })

describe("slimmer Settings", () => {
  it("has no Links & files tab; ?tab=links opens Club, where Planning notes saves and the stored links stay", async () => {
    const s = seedDemo(undefined, "v2")
    show(s, "/settings?tab=links")
    expect(within(nav()).getAllByRole("button").map(b => b.textContent)).toEqual(ALL_TABS)
    expect(screen.getByRole("heading", { name: "Club", level: 2 })).toBeTruthy()
    expect(screen.queryByLabelText(/Calendar link|Drive folder|messaging channel|planning files/i)).toBeNull()
    expect(screen.queryByText("Semester goals")).toBeNull()
    fireEvent.change(screen.getByLabelText("Planning notes"), { target: { value: "We book rooms first." } })
    await waitFor(() => expect(current.state.org.workspace.planningNotes).toBe("We book rooms first."))
    expect(current.state.org.workspace.calendarUrl).toBe(s.org.workspace.calendarUrl)
    expect(current.state.org.workspace.files).toEqual(s.org.workspace.files)
    expect(current.state.org.goals).toEqual(s.org.goals)
  })

  it("Club holds identity only; Reminders & deadlines shows every reminder stage at once, with no More and no event creators", async () => {
    show(seedDemo(undefined, "v2"))
    const club = screen.getByTestId("club-settings")
    expect(within(club).queryByTestId("settings-reminder-mode")).toBeNull()
    expect(within(club).queryByLabelText("Days early before ASU deadlines")).toBeNull()
    // The school is a value set elsewhere, not a field.
    expect(within(club).queryByRole("textbox", { name: "School" })).toBeNull()
    expect(within(club).getByText("Set by your school")).toBeTruthy()
    fireEvent.click(tab("Reminders & deadlines"))
    const rules = await screen.findByTestId("reminder-settings")
    expect(rules.querySelector("details")).toBeNull()
    // DECISIONS §7b: the reminder numbers are the timeline's handles and the list's number fields, all shown at once.
    expect(within(rules).getAllByRole("slider").map(h => h.getAttribute("aria-label"))).toEqual(["Start reminder", "Nudge", "Club deadline", "Check-in", "Overdue"])
    expect(within(rules).getAllByRole("spinbutton")).toHaveLength(5)
    for (const label of ["Reminder limit per task", "Private check day", "Temporary owner day", "Recovery day"]) expect(within(rules).queryByLabelText(label)).toBeNull()
    expect(within(rules).getByTestId("settings-reminder-mode")).toBeTruthy()
    expect(within(rules).queryByText("Who can create events")).toBeNull()
    // Only the chosen sending mode shows its line, and the line is not part of the radio's name (DECISIONS §7a: two modes).
    const chosen = within(rules).getByRole("radio", { name: "I review, then Platypus sends" }) as HTMLInputElement
    expect(chosen.checked).toBe(true)
    expect(within(rules).getAllByRole("radio").map(r => (r as HTMLInputElement).getAttribute("aria-describedby") !== null)).toEqual([false, true])
  })

  it("keeps the open tab in ?tab= and maps old links to the tab that now holds their content", async () => {
    show(seedDemo(undefined, "v2"))
    expect(open()).toBe("Club")
    expect(where).toBe("/settings")
    fireEvent.click(tab("Reminders & deadlines"))
    expect(where).toBe("/settings?tab=reminders")
    expect(open()).toBe("Reminders & deadlines")
    cleanup()
    for (const [id, label] of [["roles", "People & roles"], ["admin", "Playbook"], ["links", "Club"], ["tasks", "Club"], ["workflow", "Workflow"]] as const) {
      show(seedDemo(undefined, "v2"), `/settings?tab=${id}`)
      expect(open(), id).toBe(label)
      cleanup()
    }
    show(seedDemo(undefined, "v2"), "/settings?reminders=1")
    expect(open()).toBe("Reminders & deadlines")
    await screen.findByTestId("reminder-settings")
  })

  it("saves an edit that is still waiting when the officer switches tab at once (no lost edits)", async () => {
    show(seedDemo(undefined, "v2"))
    fireEvent.change(screen.getByLabelText("Club name"), { target: { value: "Fictional Quick Club" } })
    expect(current.state.org.name).not.toBe("Fictional Quick Club")
    fireEvent.click(tab("Permissions"))
    await screen.findByTestId("permissions-settings")
    // Well inside the 500 ms wait: the save came from leaving the tab, not from its timer.
    expect(current.state.org.name).toBe("Fictional Quick Club")
  })

  it("keeps a pending edit on the current tab when storage fails and retries that edit from the banner", async () => {
    const initial = seedDemo(undefined, "v2")
    show(initial)
    const write = Storage.prototype.setItem
    let block = true
    const mock = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (block && key === "platypus.v1.demo") throw new DOMException("Fictional storage limit", "QuotaExceededError")
      return write.call(this, key, value)
    })
    try {
      fireEvent.change(screen.getByLabelText("Club name"), { target: { value: "Fictional Retry Club" } })
      fireEvent.click(tab("Permissions"))
      expect(open()).toBe("Club")
      expect(current.getState().org.name).toBe(initial.org.name)
      expect((screen.getByLabelText("Club name") as HTMLInputElement).value).toBe("Fictional Retry Club")

      const retry = within(screen.getByTestId("storage-banner")).getByRole("button", { name: "Retry browser saving" })
      fireEvent.click(retry)
      expect(screen.getByTestId("storage-banner")).toBeTruthy()
      block = false
      fireEvent.click(retry)
      expect(screen.queryByTestId("storage-banner")).toBeNull()
      fireEvent.click(tab("Permissions"))
      await screen.findByTestId("permissions-settings")
      expect(current.getState().org.name).toBe("Fictional Retry Club")
      expect(JSON.parse(localStorage.getItem("platypus.v1.demo")!).org.name).toBe("Fictional Retry Club")
    } finally {
      mock.mockRestore()
    }
  })

  it("edits up to three goals, and Undo puts the last change back", async () => {
    const s = seedDemo(undefined, "v2")
    show(s)
    const goals = within(screen.getByTestId("club-goals"))
    expect(goals.getAllByRole("listitem")).toHaveLength(s.org.goals.length)
    fireEvent.change(goals.getByLabelText("Goal 1"), { target: { value: "Speaker nights" } })
    await waitFor(() => expect(current.state.org.goals[0].label).toBe("Speaker nights"))
    fireEvent.change(goals.getByLabelText("Goal 1: target"), { target: { value: "" } })
    expect(await screen.findByText(/Give each goal a name, a positive target/)).toBeTruthy()
    expect(current.state.org.goals[0].target).toBe(s.org.goals[0].target)
    fireEvent.change(goals.getByLabelText("Goal 1: target"), { target: { value: "9" } })
    await waitFor(() => expect(current.state.org.goals[0].target).toBe(9))
    fireEvent.click(goals.getByRole("button", { name: "Remove goal 1" }))
    expect(current.state.org.goals).toHaveLength(s.org.goals.length - 1)
    if (s.org.goals.length >= 3) expect(goals.getByRole("button", { name: "Add goal" })).toBeTruthy()
    fireEvent.click(within(screen.getByTestId("club-settings")).getByRole("button", { name: "Undo" }))
    expect(current.state.org.goals).toHaveLength(s.org.goals.length)
    expect(current.state.org.goals[0]).toMatchObject({ label: "Speaker nights", target: 9 })
  })

  it("Start a new club asks twice, and leaves Club unchanged until then", () => {
    show(seedDemo(undefined, "v2"))
    const box = within(screen.getByTestId("start-new-club"))
    expect(box.getByText("Starting a new club replaces this club's events, tasks and Playbook.")).toBeTruthy()
    fireEvent.click(box.getByRole("button", { name: "Start a new club…" }))
    fireEvent.click(box.getByRole("button", { name: "Cancel" }))
    expect(where).toBe("/settings")
    fireEvent.click(box.getByRole("button", { name: "Start a new club…" }))
    act(() => { fireEvent.click(box.getByRole("button", { name: "Yes, start a new club" })) })
    expect(where).toBe("/welcome/setup")
  })

  it("an officer who is not president or VP reads Club, without Workflow or Start a new club", () => {
    show({ ...seedDemo(undefined, "v2"), viewerId: "maya" })
    expect(within(nav()).getAllByRole("button").map(b => b.textContent)).toEqual(ALL_TABS.filter(t => t !== "Workflow"))
    const club = screen.getByTestId("club-settings")
    expect(within(club).getByTestId("settings-read-only").textContent).toBe("Managed by Alex Rivera (President).")
    expect(screen.getByLabelText("Club name").matches(":disabled")).toBe(true)
    expect(within(club).queryByTestId("start-new-club")).toBeNull()
    expect(within(club).queryByRole("button", { name: /^(Remove goal \d|Add goal)$/ })).toBeNull()
    cleanup()
    show({ ...seedDemo(undefined, "v2"), viewerId: "maya" }, "/settings?tab=workflow")
    expect(open()).toBe("Club")
  })

  it("My preferences: plain labels, no career fields, and the private buffer from the engine", async () => {
    const s = seedDemo(undefined, "v2")
    show(s, "/settings?tab=me")
    const mine = await screen.findByTestId("my-settings")
    expect(mine.textContent).not.toMatch(/\d · /)
    expect(within(mine).queryByLabelText("Career goal")).toBeNull()
    expect(within(mine).queryByLabelText("Interests")).toBeNull()
    expect(within(mine).queryByLabelText("Expectations for this role")).toBeNull()
    expect(mine.textContent).not.toContain("Use a fictional 555-01xx number")
    const viewer = s.people.find(p => p.id === s.viewerId)!
    const days = personalBuffer(s, viewer).days
    expect(screen.getByTestId("my-buffer").textContent).toBe(`Private: ${days} extra ${days === 1 ? "day" : "days"}.`)
    fireEvent.change(within(mine).getByLabelText("Fictional name"), { target: { value: `${viewer.name} Jr` } })
    await waitFor(() => expect(current.state.people.find(p => p.id === viewer.id)!.name).toBe(`${viewer.name} Jr`))
    const saved = current.state.people.find(p => p.id === viewer.id)!
    expect([saved.careerGoal, saved.interests, saved.expectations]).toEqual([viewer.careerGoal, viewer.interests, viewer.expectations])
  })

  it("My preferences: Appearance starts on Follow system and applies a choice at once, outside the demo state", async () => {
    show(seedDemo(undefined, "v2"), "/settings?tab=me")
    const box = within(await screen.findByTestId("settings-appearance"))
    expect(box.getAllByRole("radio").map(r => r.closest("label")!.textContent)).toEqual(["Follow system", "Always light", "Always dark"])
    expect((box.getByRole("radio", { name: "Follow system" }) as HTMLInputElement).checked).toBe(true)
    expect(document.documentElement.dataset.theme).toBeUndefined()
    const before = JSON.stringify(current.state)
    fireEvent.click(box.getByRole("radio", { name: "Always dark" }))
    expect(document.documentElement.dataset.theme).toBe("dark")
    expect(localStorage.getItem("platypus.v1.appearance")).toBe("dark")
    fireEvent.click(box.getByRole("radio", { name: "Always light" }))
    expect(document.documentElement.dataset.theme).toBe("light")
    fireEvent.click(box.getByRole("radio", { name: "Follow system" }))
    expect(document.documentElement.dataset.theme).toBeUndefined()
    expect(localStorage.getItem("platypus.v1.appearance")).toBeNull()
    expect(JSON.stringify(current.state)).toBe(before)
  })
})
