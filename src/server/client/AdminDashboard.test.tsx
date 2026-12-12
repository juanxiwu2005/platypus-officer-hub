import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest"
import type { AdminSummary } from "../usage/contract"
import { AdminDashboard } from "./AdminDashboard"
import { serverCopy } from "./copy"

const c = serverCopy.admin
const token = async () => "fictional-admin-token"

const summary: AdminSummary = {
  range: { from: "2026-11-15", to: "2026-12-12" },
  totals: { clubs: 3, activeUsers: 42, sessions: 120, activeMinutes: 900, medianSessionActiveMinutes: 6.5, tasksDone: 30, tasksDoneWithDeadline: 20, tasksDoneOnTime: 15 },
  weekly: [{ week: "2026-11-30", activeUsers: 20, sessions: 50, activeMinutes: 300, tasksDone: 10 }],
  clubs: [
    { clubId: "c-1", name: "Fictional Robotics Club", isTest: false, members: 12, activeUsers: 9, sessions: 40, activeMinutes: 200, tasksDone: 8, tasksDoneOnTime: 6, tasksDoneWithDeadline: 8, lastSeen: "2026-12-11T20:00:00Z" },
    { clubId: "c-2", name: "Sandbox", isTest: true, members: 2, activeUsers: 1, sessions: 3, activeMinutes: 5, tasksDone: 0, tasksDoneOnTime: 0, tasksDoneWithDeadline: 0, lastSeen: null },
  ],
  pages: [{ route: "/tasks", views: 80, users: 30 }, { route: "/events", views: 40, users: 20 }],
  features: [{ name: "ask_ai", uses: 12, users: 7 }],
  actions: [{ type: "task_done", count: 30, users: 15 }],
  taskFlow: { assignToClaimHoursMedian: 5.25, claimToDoneHoursMedian: 48, gapBetweenActionsMinutesMedian: null, steps: [{ templateId: "tpl", stepKey: "room", done: 4, medianHoursToDone: 12 }] },
  email: { sent: 100, delivered: 98, opened: 60, clicked: 30, landed: 25, actedWithin48h: 20, bounced: 2, complained: 0 },
  retention: { cohortUsers: 10, day1: 8, day7: 5, day14: 3 },
  hours: [{ dow: 2, hour: 19, events: 40 }, { dow: 0, hour: 9, events: 4 }],
  devices: [{ device: "mobile", users: 25 }, { device: "desktop", users: 20 }],
  onboarding: { clubsCreated: 3, membersJoined: 20, joinedAndClaimed: 15, joinedAndDone: 10 },
}

const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers })

function adminFetch(extra?: (url: URL) => Response | undefined) {
  return vi.fn(async (input: string) => {
    const url = new URL(input, "https://platypus.example.test")
    const handled = extra?.(url)
    if (handled) return handled
    if (url.searchParams.get("view") === "me") return reply({ ok: true, admin: true, email: "owner@example.test" })
    return reply({ ok: true, summary })
  })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe("admin dashboard", () => {
  it("shows a short refusal to anyone who is not the admin", async () => {
    const fetcher = vi.fn(async () => reply({ ok: false, reason: "not_admin", message: "x" }, 403))
    vi.stubGlobal("fetch", fetcher)
    render(<AdminDashboard token={token} />)
    expect((await screen.findByTestId("admin-denied")).textContent).toBe(c.notAdmin)
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(screen.getByTestId("admin-back").getAttribute("href")).toBe("#/")
  })

  it("loads the summary with the bearer token and the last 28 days", async () => {
    const fetcher = adminFetch()
    vi.stubGlobal("fetch", fetcher)
    render(<AdminDashboard token={token} />)
    await screen.findByRole("heading", { name: c.overview })
    const calls = fetcher.mock.calls as unknown as [string, RequestInit][]
    expect(calls[0][1].headers).toEqual({ authorization: "Bearer fictional-admin-token" })
    const summaryUrl = calls.map(([u]) => new URL(u, "https://platypus.example.test")).find(u => u.searchParams.get("view") === "summary")!
    expect(summaryUrl.searchParams.get("view")).toBe("summary")
    const from = Date.parse(`${summaryUrl.searchParams.get("from")}T00:00:00Z`)
    const to = Date.parse(`${summaryUrl.searchParams.get("to")}T00:00:00Z`)
    expect((to - from) / 86_400_000).toBe(27)
    expect(summaryUrl.searchParams.has("test")).toBe(false)
  })

  it("lays out the numbers: tiles, tables, bars, funnel and heat map", async () => {
    vi.stubGlobal("fetch", adminFetch())
    render(<AdminDashboard token={token} />)
    const overview = (await screen.findByRole("heading", { name: c.overview })).closest("section") as HTMLElement
    expect(within(overview).getByText(c.tiles.activeUsers).nextElementSibling?.textContent).toBe("42")
    expect(within(overview).getByText(c.tiles.onTime).nextElementSibling?.textContent).toBe("75%")
    expect(within(overview).getByText(c.tiles.medianSession).nextElementSibling?.textContent).toBe("6.5")
    expect(screen.getByRole("rowheader", { name: "Fictional Robotics Club" })).toBeTruthy()
    expect(screen.getByRole("rowheader", { name: "Sandbox (test)" })).toBeTruthy()
    expect(screen.getByText("/tasks")).toBeTruthy()
    expect(screen.getByText(c.funnel.acted)).toBeTruthy()
    expect(screen.getByText(new RegExp(c.opensNote))).toBeTruthy()
    expect(screen.getByTestId("admin-heat").getAttribute("aria-label")).toContain("Tue 19:00")
    expect(screen.getByText(c.gap).nextElementSibling?.textContent).toBe("—")
    // The club picker lists the clubs from the summary.
    expect(within(screen.getByTestId("admin-club")).getAllByRole("option").map(o => o.textContent)).toEqual([c.allClubs, "Fictional Robotics Club", "Sandbox (test)"])
  })

  it("asks again with test clubs and a chosen club", async () => {
    const fetcher = adminFetch()
    vi.stubGlobal("fetch", fetcher)
    render(<AdminDashboard token={token} />)
    await screen.findByRole("heading", { name: c.overview })
    fireEvent.click(screen.getByTestId("admin-test"))
    fireEvent.change(screen.getByTestId("admin-club"), { target: { value: "c-1" } })
    await waitFor(() => {
      const last = new URL((fetcher.mock.calls.at(-1) as unknown as [string])[0], "https://platypus.example.test")
      expect(last.searchParams.get("test")).toBe("1")
      expect(last.searchParams.get("club")).toBe("c-1")
    })
  })

  it("downloads a CSV through a blob link and says when it was cut short", async () => {
    const fetcher = adminFetch(url => url.searchParams.get("view") === "export"
      ? reply("a,b\r\n1,2\r\n", 200, { "content-disposition": 'attachment; filename="platypus-usage-events-2026-11-15_2026-12-12.csv"', "x-truncated": "1" })
      : undefined)
    vi.stubGlobal("fetch", fetcher)
    const createObjectURL = vi.fn(() => "blob:fictional")
    const revokeObjectURL = vi.fn()
    const original = { createObjectURL: URL.createObjectURL, revokeObjectURL: URL.revokeObjectURL }
    Object.assign(URL, { createObjectURL, revokeObjectURL })
    onTestFinished(() => { Object.assign(URL, original) })
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe("platypus-usage-events-2026-11-15_2026-12-12.csv")
      expect(this.href).toBe("blob:fictional")
    })
    render(<AdminDashboard token={token} />)
    await screen.findByRole("heading", { name: c.overview })
    fireEvent.click(screen.getByTestId("admin-csv-events"))
    await screen.findByText(/only the first 25,000 rows/)
    expect(click).toHaveBeenCalledTimes(1)
    const call = fetcher.mock.calls.find(([u]) => String(u).includes("view=export")) as unknown as [string, RequestInit]
    expect(new URL(call[0], "https://platypus.example.test").searchParams.get("kind")).toBe("events")
    expect(call[1].headers).toEqual({ authorization: "Bearer fictional-admin-token" })
  })

  it("says when usage tracking is not set up", async () => {
    vi.stubGlobal("fetch", adminFetch(url => url.searchParams.get("view") === "summary"
      ? reply({ ok: false, reason: "not_set_up", message: "x" }, 503) : undefined))
    render(<AdminDashboard token={token} />)
    expect((await screen.findByRole("alert")).textContent).toBe(c.notSetUp)
  })
})

describe("reported answers", () => {
  const reports = [
    { clubId: "c1", clubName: "Robotics Club", isTest: false, source: "ask", id: "f1", on: "2026-12-10", done: false, question: "When is the budget due?", answer: "Friday.", reason: null, note: null, reporter: "p_1" },
    { clubId: "c1", clubName: "Robotics Club", isTest: false, source: "playbook", id: "r1", on: "2026-12-09", done: false, question: "Who books rooms?", answer: "The VP.", reason: "outdated", note: "It moved to the events lead.", reporter: "p_2" },
    { clubId: "c2", clubName: "Chess Club", isTest: true, source: "ask", id: "f2", on: "2026-12-01", done: true, question: "Old question", answer: "Old answer", reason: null, note: null, reporter: null },
  ]
  it("lists open reports from every club and shows resolved ones on request", async () => {
    vi.stubGlobal("fetch", adminFetch(url => url.searchParams.get("view") === "reports" ? reply({ ok: true, reports, truncated: false }) : undefined))
    render(<AdminDashboard token={token} />)
    expect((await screen.findByTestId("admin-reports-count")).textContent).toBe("2 open of 3.")
    expect(screen.getByText("When is the budget due?")).toBeTruthy()
    expect(screen.getByText("Outdated: It moved to the events lead.")).toBeTruthy()
    expect(screen.queryByText("Old question")).toBeNull()
    fireEvent.click(screen.getByTestId("admin-reports-done"))
    expect(screen.getByText("Old question")).toBeTruthy()
  })
})
