import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import Settings from "./Settings"
import { seedDemo } from "../data/seed"
import { StoreProvider, useStore } from "../data/store"
import type { DemoState } from "../data/types"
import { changePlaybook, pendingPlaybookReviewCount, playbookOf, playbookSettings } from "../data/playbook"

// The Playbook tab shows reports for authorized reviewers. Its author-permission switch lives in Permissions.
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
  it("the president changes and undoes the author permission in Permissions", async () => {
    show(seedDemo(undefined, "v2"))
    const page = await screen.findByTestId("playbook-settings")
    expect(within(page).queryByTestId("playbook-own-tips")).toBeNull()
    fireEvent.click(within(nav()).getByRole("button", { name: "Permissions" }))
    const permissions = await screen.findByTestId("permissions-settings")
    fireEvent.click(within(permissions).getByRole("switch", { name: "Officers can edit their own tips" }))
    expect(playbookSettings(current.state)).toEqual({ managers: "lead", ownTips: false })
    expect(within(permissions).getByText(/Off: only the president or VP can edit tips/)).toBeTruthy()
    expect(within(permissions).getByRole("status").textContent).toBe("Saved·Undo")
    fireEvent.click(within(permissions).getByRole("button", { name: "Undo" }))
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

  it("the VP can review reports but the Tips switch is disabled, and ordinary officers cannot review", async () => {
    const vp = show(withReport(as(withVp(), "jordan")))
    const page = await screen.findByTestId("playbook-settings")
    const reports = within(page).getByTestId("reported-answers")
    expect(within(reports).getByRole("heading", { name: "Reported answers" })).toBeTruthy()
    const review = within(reports).getByRole("button", { name: "Mark reviewed" })
    expect(review.matches(":disabled")).toBe(false)
    fireEvent.click(review)
    expect(current.state.feedback[0].resolved).toBe(true)
    fireEvent.click(within(nav()).getByRole("button", { name: "Permissions" }))
    const permissions = await screen.findByTestId("permissions-settings")
    expect(within(permissions).getByRole("switch", { name: "Officers can edit their own tips" }).matches(":disabled")).toBe(true)
    vp.unmount()
    show(withReport(as(seedDemo(undefined, "v2"), "maya")))
    expect(within(nav()).getByRole("button", { name: "Playbook" }).getAttribute("aria-current")).toBe("page")
    const read = await screen.findByTestId("playbook-settings")
    expect(within(read).getByTestId("settings-read-only")).toBeTruthy()
    expect(within(read).queryByTestId("playbook-own-tips")).toBeNull()
    expect(within(read).queryByTestId("reported-answers")).toBeNull()
  })
})
