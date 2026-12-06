import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import Settings from "./Settings"
import { seedDemo } from "../data/seed"
import { StoreProvider, useStore } from "../data/store"
import type { DemoState } from "../data/types"
import { changePlaybook, pendingPlaybookReviewCount, playbookOf, playbookSettings } from "../data/playbook"

// Settings › Playbook (design A, Juanxi 2026-12-02): who manages club rules and whether officers edit their own tips. Since the
// Settings overhaul (③B) every current officer sees the tab, read-only unless they are the president; the former Admin tab's
// reported answers sit below it for those who review them.
let current: ReturnType<typeof useStore>
function Probe() { current = useStore(); return null }
const show = (state: DemoState) => render(<MemoryRouter initialEntries={["/settings?tab=playbook"]}><StoreProvider initial={state}><Probe /><Settings /></StoreProvider></MemoryRouter>)
const nav = () => screen.getByRole("navigation", { name: "Settings sections" })
const as = (s: DemoState, viewerId: string): DemoState => ({ ...s, viewerId })
/** Jordan (Events lead) as vice president. */
const withVp = (s = seedDemo(undefined, "v2")): DemoState => ({ ...s, roles: s.roles.map(r => r.id === "r-events" ? { ...r, fn: "vice_president" } : r) })
const withReport = (s: DemoState): DemoState => ({ ...s, feedback: [{ id: "fb-1", outputId: "out-1", text: "The answer named the wrong form.", reportedBy: "maya", on: s.today, resolved: false }] })
beforeEach(() => localStorage.clear())
afterEach(() => { cleanup(); localStorage.clear() })

describe("Settings › Playbook", () => {
  it("the president changes own tips, and Undo puts the last change back; who manages club rules links to Permissions", async () => {
    show(seedDemo(undefined, "v2"))
    const page = await screen.findByTestId("playbook-settings")
    expect(within(page).queryByTestId("playbook-settings-locked")).toBeNull()
    // Settings redesign (DECISIONS §5): managers are a right in Settings › Permissions, named here with a link there.
    const managers = within(page).getByTestId("playbook-managers")
    expect(managers.textContent).toContain("Managed by the president or VP.")
    expect(within(managers).getByRole("link", { name: "Change in Permissions" }).getAttribute("href")).toBe("/settings?tab=permissions")
    fireEvent.click(within(page).getByTestId("playbook-own-tips"))
    expect(playbookSettings(current.state)).toEqual({ managers: "lead", ownTips: false })
    expect(within(page).getByText(/Off: only the president or VP can edit tips/)).toBeTruthy()
    expect(within(page).getByRole("status").textContent).toBe("Saved·Undo")
    fireEvent.click(within(page).getByRole("button", { name: "Undo" }))
    expect(playbookSettings(current.state)).toEqual({ managers: "lead", ownTips: true })
  })

  it("shows the same submitted club report to authorized reviewers and keeps its history after review", async () => {
    const s = withVp()
    const tip = playbookOf(s).answers.find(a => a.kind === "experience")!
    const author = changePlaybook(as(s, "maya"), { kind: "report", id: "pr-reported-tip", answerId: tip.id, reason: "missing", note: "Needs the fictional room name." })
    expect(pendingPlaybookReviewCount(author)).toBe(0)
    show(as(author, "jordan"))
    await screen.findByTestId("reported-answers")
    expect(screen.getByTestId("settings-playbook-review")).toBeTruthy()
    expect(screen.getByRole("link", { name: "Open answer" }).getAttribute("href")).toBe(`/playbook?answer=${tip.id}`)
    expect(screen.getByText(/Needs the fictional room name/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Mark reviewed" }))
    expect(screen.queryByTestId("settings-playbook-review")).toBeNull()
    expect(playbookOf(current.state).reports?.[0]).toMatchObject({ id: "pr-reported-tip", reviewedOn: s.today })
    expect(changePlaybook(as(current.state, "maya"), { kind: "report", id: "pr-repeat", answerId: tip.id, reason: "other" }).playbook).toBe(current.state.playbook)
  })

  it("the VP sees the settings locked but reviews reported answers; an officer who is not president or VP reads the tab only", async () => {
    const vp = show(withReport(as(withVp(), "jordan")))
    const page = await screen.findByTestId("playbook-settings")
    expect(within(page).getByTestId("playbook-settings-locked").textContent).toBe("Managed by Alex Rivera (President).")
    expect(within(page).getByTestId("playbook-own-tips").matches(":disabled")).toBe(true)
    const reports = within(page).getByTestId("reported-answers")
    expect(within(reports).getByRole("heading", { name: "Reported answers" })).toBeTruthy()
    const review = within(reports).getByRole("button", { name: "Mark reviewed" })
    expect(review.matches(":disabled")).toBe(false)
    fireEvent.click(review)
    expect(current.state.feedback[0].resolved).toBe(true)
    vp.unmount()
    show(withReport(as(seedDemo(undefined, "v2"), "maya")))
    expect(within(nav()).getByRole("button", { name: "Playbook" }).getAttribute("aria-current")).toBe("page")
    const read = await screen.findByTestId("playbook-settings")
    expect(within(read).getByTestId("playbook-settings-locked")).toBeTruthy()
    expect(within(read).getByTestId("playbook-own-tips").matches(":disabled")).toBe(true)
    expect(within(read).queryByTestId("reported-answers")).toBeNull()
  })
})
