import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter, useLocation } from "react-router-dom"
import Settings from "./Settings"
import { seedDemo } from "../data/seed"
import { StoreProvider, useStore } from "../data/store"
import type { DemoState } from "../data/types"
import { personalBuffer } from "../engine/schedule"
import { RailProvider } from "../components/rail/RailContext"

// S6: Settings keeps fewer controls. What it no longer edits stays stored and readable.
// Settings overhaul ⑥B (2026-12-02): tabs cut by concern, the open tab in ?tab=, and the Club tab's rules moved to Reminders.
// Settings redesign (DECISIONS.md §2, §3, 2026-12-05): three groups, renamed labels, Start here first and opened by default;
// Club profile shows no goals and no "Start a new club".
let current: ReturnType<typeof useStore>
let where = ""
function Probe() { current = useStore(); const l = useLocation(); where = `${l.pathname}${l.search}`; return null }
const show = (state: DemoState, entry = "/settings") => render(<MemoryRouter initialEntries={[entry]}><StoreProvider initial={state}><RailProvider><Probe /><Settings /></RailProvider></StoreProvider></MemoryRouter>)
const nav = () => screen.getByRole("navigation", { name: "Settings sections" })
const tab = (name: string) => within(nav()).getByRole("button", { name })
const open = () => within(nav()).getAllByRole("button").find(b => b.getAttribute("aria-current") === "page")?.textContent
const ALL_TABS = ["Start here", "Club profile", "People & teams", "Permissions", "Event workflows", "Reminders", "Playbook", "My preferences"]
const groups = () => within(nav()).getAllByRole("group").map(g => [g.getAttribute("aria-labelledby") && document.getElementById(g.getAttribute("aria-labelledby")!)?.textContent, within(g).getAllByRole("button").map(b => b.textContent)])
beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); localStorage.clear(); delete document.documentElement.dataset.theme })

describe("slimmer Settings", () => {
  it("groups the tabs as Your club, How work runs and Just you, and opens Start here", () => {
    show(seedDemo(undefined, "v2"))
    expect(groups()).toEqual([
      ["Your club", ["Start here", "Club profile", "People & teams", "Permissions"]],
      ["How work runs", ["Event workflows", "Reminders", "Playbook"]],
      ["Just you", ["My preferences"]],
    ])
    expect(open()).toBe("Start here")
    expect(screen.getByTestId("start-here")).toBeTruthy()
  })

  it("has no Links & files tab; ?tab=links opens Club profile, where Planning notes saves and the stored links stay", async () => {
    const s = seedDemo(undefined, "v2")
    show(s, "/settings?tab=links")
    expect(within(nav()).getAllByRole("button").map(b => b.textContent)).toEqual(ALL_TABS)
    expect(await screen.findByRole("heading", { name: "Club profile", level: 2 })).toBeTruthy()
    expect(screen.queryByLabelText(/Calendar link|Drive folder|messaging channel|planning files/i)).toBeNull()
    expect(screen.queryByText("Semester goals")).toBeNull()
    fireEvent.change(screen.getByLabelText("Planning notes"), { target: { value: "We book rooms first." } })
    await waitFor(() => expect(current.state.org.workspace.planningNotes).toBe("We book rooms first."))
    expect(current.state.org.workspace.calendarUrl).toBe(s.org.workspace.calendarUrl)
    expect(current.state.org.workspace.files).toEqual(s.org.workspace.files)
    expect(current.state.org.goals).toEqual(s.org.goals)
  })

  it("Club profile holds identity only; Reminders shows every reminder stage at once, with no More and no event creators", async () => {
    show(seedDemo(undefined, "v2"), "/settings?tab=club")
    const club = await screen.findByTestId("club-settings")
    expect(within(club).queryByTestId("settings-reminder-mode")).toBeNull()
    expect(within(club).queryByLabelText("Days early before ASU deadlines")).toBeNull()
    // The school is a value set elsewhere, not a field.
    expect(within(club).queryByRole("textbox", { name: "School" })).toBeNull()
    expect(within(club).getByText("Set by your school")).toBeTruthy()
    fireEvent.click(tab("Reminders"))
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
    expect(open()).toBe("Start here")
    expect(where).toBe("/settings")
    fireEvent.click(tab("Reminders"))
    expect(where).toBe("/settings?tab=reminders")
    expect(open()).toBe("Reminders")
    cleanup()
    for (const [id, label] of [["roles", "People & teams"], ["admin", "Playbook"], ["links", "Club profile"], ["tasks", "Start here"], ["workflow", "Event workflows"], ["club", "Club profile"], ["people", "People & teams"], ["start", "Start here"], ["me", "My preferences"]] as const) {
      show(seedDemo(undefined, "v2"), `/settings?tab=${id}`)
      expect(open(), id).toBe(label)
      cleanup()
    }
    show(seedDemo(undefined, "v2"), "/settings?reminders=1")
    expect(open()).toBe("Reminders")
    await screen.findByTestId("reminder-settings")
  })

  it("New officers is a view of People & teams: the old ?tab=onboarding link opens it, and the view stays in ?view= (DECISIONS §2d, §8)", async () => {
    show(seedDemo(undefined, "v2"), "/settings?tab=onboarding")
    expect(open()).toBe("People & teams")
    expect(within(nav()).queryByRole("button", { name: "Onboarding & handover" })).toBeNull()
    const views = await screen.findByRole("group", { name: "Roles view" })
    expect(within(views).getAllByRole("button").map(b => b.textContent)).toEqual(["Chart", "Contact list", "New officers"])
    expect(within(views).getByRole("button", { name: "New officers" }).getAttribute("aria-pressed")).toBe("true")
    expect(await screen.findByTestId("handover-readings")).toBeTruthy()
    expect(await screen.findByTestId("onboarding-settings")).toBeTruthy()
    fireEvent.click(within(views).getByRole("button", { name: "Chart" }))
    expect(where).toBe("/settings?tab=people")
    expect(screen.queryByTestId("new-officers")).toBeNull()
    fireEvent.click(within(views).getByRole("button", { name: "New officers" }))
    expect(where).toBe("/settings?tab=people&view=officers")
    await screen.findByTestId("new-officers")
    // Another tab drops the view, so People & teams opens on the Chart next time.
    fireEvent.click(tab("Reminders"))
    expect(where).toBe("/settings?tab=reminders")
    cleanup()
    show(seedDemo(undefined, "v2"), "/settings?tab=people&view=officers")
    expect(await screen.findByTestId("new-officers")).toBeTruthy()
  })

  it("New officers is read-only, with its own Managed by line, for someone who cannot change onboarding", async () => {
    show({ ...seedDemo(undefined, "v2"), viewerId: "maya" }, "/settings?tab=people&view=officers")
    const view = await screen.findByTestId("new-officers")
    expect(within(view).getByTestId("new-officers-read-only").textContent).toBe("Managed by Alex Rivera (President).")
    expect(within(screen.getByTestId("people-settings")).queryByTestId("settings-read-only")).toBeNull()
    expect(within(view).getByRole("button", { name: "Add a link" }).matches(":disabled")).toBe(true)
  })

  it("saves an edit that is still waiting when the officer switches tab at once (no lost edits)", async () => {
    show(seedDemo(undefined, "v2"), "/settings?tab=club")
    fireEvent.change(await screen.findByLabelText("Club name"), { target: { value: "Fictional Quick Club" } })
    expect(current.state.org.name).not.toBe("Fictional Quick Club")
    fireEvent.click(tab("Permissions"))
    await screen.findByTestId("permissions-settings")
    // Well inside the 500 ms wait: the save came from leaving the tab, not from its timer.
    expect(current.state.org.name).toBe("Fictional Quick Club")
  })

  it("keeps a pending edit on the current tab when storage fails and retries that edit from the banner", async () => {
    const initial = seedDemo(undefined, "v2")
    show(initial, "/settings?tab=club")
    await screen.findByLabelText("Club name")
    const write = Storage.prototype.setItem
    let block = true
    const mock = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
      if (block && key === "platypus.v1.demo") throw new DOMException("Fictional storage limit", "QuotaExceededError")
      return write.call(this, key, value)
    })
    try {
      fireEvent.change(screen.getByLabelText("Club name"), { target: { value: "Fictional Retry Club" } })
      fireEvent.click(tab("Permissions"))
      expect(open()).toBe("Club profile")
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

  // DECISIONS.md §3b, §3c: Goals and "Start a new club" are not in Club profile; the stored goals stay (Ask still reads them).
  it("shows no Goals and no Start a new club, and a save keeps the stored goals", async () => {
    const s = seedDemo(undefined, "v2")
    show(s, "/settings?tab=club")
    const club = await screen.findByTestId("club-settings")
    expect(within(club).queryByTestId("club-goals")).toBeNull()
    expect(within(club).queryByText(/^Goals?$|Semester goals/)).toBeNull()
    expect(within(club).queryByTestId("start-new-club")).toBeNull()
    expect(within(club).queryByRole("button", { name: /Start a new club/ })).toBeNull()
    fireEvent.change(screen.getByLabelText("Club name"), { target: { value: "Fictional Goal Club" } })
    await waitFor(() => expect(current.state.org.name).toBe("Fictional Goal Club"))
    expect(current.state.org.goals).toEqual(s.org.goals)
    expect(s.org.goals.length).toBeGreaterThan(0)
  })

  it("an officer who is not president or VP reads Club profile, without Event workflows", async () => {
    show({ ...seedDemo(undefined, "v2"), viewerId: "maya" }, "/settings?tab=club")
    expect(within(nav()).getAllByRole("button").map(b => b.textContent)).toEqual(ALL_TABS.filter(t => t !== "Event workflows"))
    const club = await screen.findByTestId("club-settings")
    expect(within(club).getByTestId("settings-read-only").textContent).toBe("Managed by Alex Rivera (President).")
    expect(screen.getByLabelText("Club name").matches(":disabled")).toBe(true)
    expect(within(club).queryByTestId("start-new-club")).toBeNull()
    expect(within(club).queryByRole("button", { name: /^(Remove goal \d|Add goal)$/ })).toBeNull()
    cleanup()
    show({ ...seedDemo(undefined, "v2"), viewerId: "maya" }, "/settings?tab=workflow")
    expect(open()).toBe("Start here")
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
