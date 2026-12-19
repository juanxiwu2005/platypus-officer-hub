// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ServerSessionContext, type ServerSession } from "../server/session"
import PilotDashboard from "./Dashboard"
import type { AnswerReport } from "./reports"

const session: ServerSession = { email: "operator@example.test", menu: null }
const report = (over: Partial<AnswerReport>): AnswerReport => ({ clubName: "Fictional Robotics Club", isTest: false, source: "ask",
  key: Math.random().toString(36), on: "2026-12-10", done: false, question: null, answer: null, reason: null, note: null, reporter: null, ...over })

const pilotOff = () => Response.json({ message: "Pilot measurement has not been started on this server.", reason: "off" }, { status: 404 })
function stubApi(reports: (url: string) => Response, pilot: () => Response = pilotOff) {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.startsWith("/api/admin-metrics")) return Response.json({ state: "not_set_up" })
    return url.startsWith("/api/pilot-reports") ? reports(url) : pilot()
  })
  vi.stubGlobal("fetch", fetcher)
  return fetcher
}
function open(value: ServerSession | null = session) {
  render(<MemoryRouter><ServerSessionContext.Provider value={value}><PilotDashboard /></ServerSessionContext.Provider></MemoryRouter>)
}

describe("admin page: reported answers", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })

  it("shows open reports from every club with question, answer, reason and note, even when pilot analytics is off", async () => {
    const fetcher = stubApi(() => Response.json({ state: "ready", truncated: false, reports: [
      report({ source: "playbook", question: "Who books rooms?", answer: "The VP.", reason: "outdated", note: "It moved to the events lead.", reporter: "a1b2c3" }),
      report({ clubName: "Fictional Chess Club", isTest: true, question: "When is the budget due?", answer: "Friday." }),
      report({ done: true, question: "Old question", answer: "Old answer" }),
    ] }))
    open()
    // The page opens on Business (2026-12-19); Reported answers still works while the pilot is off.
    expect(screen.getByRole("button", { name: "Business" }).getAttribute("aria-pressed")).toBe("true")
    fireEvent.click(screen.getByRole("button", { name: "Reported answers" }))
    expect((await screen.findByTestId("admin-reports-count")).textContent).toBe("2 open of 3.")
    fireEvent.click(screen.getByRole("button", { name: "Pilot usage" }))
    expect(await screen.findByText("Pilot measurement has not been started on this server.", { exact: false })).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Reported answers" }))
    expect((await screen.findByTestId("admin-reports-count")).textContent).toBe("2 open of 3.")
    expect(screen.getByText("Who books rooms?")).toBeTruthy()
    expect(screen.getByText("Outdated: It moved to the events lead.")).toBeTruthy()
    expect(screen.getByText("Fictional Chess Club (test)")).toBeTruthy()
    expect(screen.getByText("a1b2c3")).toBeTruthy()
    expect(screen.queryByText("Old question")).toBeNull()
    fireEvent.click(screen.getByTestId("admin-reports-done"))
    expect(screen.getByText("Old question")).toBeTruthy()
    expect(fetcher.mock.calls.some(([url]) => String(url) === "/api/pilot-reports")).toBe(true)
  })

  it("says pilot measurement has not started, as a status without Retry, while the pilot is off", async () => {
    stubApi(() => Response.json({ state: "not_set_up" }))
    open()
    fireEvent.click(screen.getByRole("button", { name: "Pilot usage" }))
    const notice = await screen.findByText("Pilot measurement has not been started on this server.")
    expect(notice.getAttribute("role")).toBe("status")
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull()
    expect(screen.queryByText("Pilot analytics is unavailable for this account.", { exact: false })).toBeNull()
  })

  it("tells an account outside the pilot admins so, with Retry", async () => {
    stubApi(() => Response.json({ state: "not_set_up" }),
      () => Response.json({ message: "Pilot analytics is unavailable for this account." }, { status: 404 }))
    open()
    fireEvent.click(screen.getByRole("button", { name: "Pilot usage" }))
    expect((await screen.findByText("Pilot analytics is unavailable for this account.", { exact: false })).getAttribute("role")).toBe("alert")
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy()
  })

  it("says the view is not set up when the pilot tables are missing", async () => {
    stubApi(() => Response.json({ state: "not_set_up" }))
    open()
    fireEvent.click(screen.getByRole("button", { name: "Reported answers" }))
    expect((await screen.findByTestId("admin-reports-not-set-up")).textContent).toContain("not set up")
  })

  it("tells a non-admin the view is unavailable", async () => {
    stubApi(() => Response.json({ message: "Reported answers are unavailable for this account." }, { status: 403 }))
    open()
    fireEvent.click(screen.getByRole("button", { name: "Reported answers" }))
    expect((await screen.findByText("Reported answers are unavailable for this account.", { exact: false })).getAttribute("role")).toBe("alert")
  })

  it("opens nothing without a server session or while acting as another member", () => {
    const fetcher = stubApi(() => Response.json({ state: "not_set_up" }))
    open(null)
    expect(screen.getByRole("status").textContent).toBe("Pilot analytics is unavailable.")
    cleanup()
    open({ ...session, test: { testViewAs: true, testTools: true, ownPersonId: "p1", actingAs: "p2", actAs: async () => ({ ok: true }) } })
    expect(screen.queryByRole("button", { name: "Reported answers" })).toBeNull()
    expect(fetcher).not.toHaveBeenCalled()
  })
})
