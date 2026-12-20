// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { BusinessMetricsView } from "./BusinessMetrics"
import { buildBusinessMetrics, type MetricClub } from "./metrics"

const NOW = Date.parse("2026-12-19T12:00:00Z")
const club = (over: Partial<MetricClub>): MetricClub => ({
  id: "c1", name: "Fictional Robotics Club", is_test: false, created_at: "2026-12-01T10:00:00Z", school_id: null,
  setup: "2026-12-02", people: [{ id: "p1" }, { id: "p2" }], events: [], nodes: [], cheers: null, nudges: [], handoff_roles: [], playbook_answers: [], feedback: [], ...over,
})
const metrics = buildBusinessMetrics({
  clubs: [club({}), club({ id: "c2", name: "Fictional Test Club", is_test: true })],
  members: [{ club_id: "c1", joined_at: "2026-12-01T10:00:00Z" }], audit: [], accounts: [], emails: [], schools: [],
  pilot: null, demo: { days: [{ day: "2026-12-19", answers: 3 }], visitors: 2 }, truncated: false,
}, NOW)

function stub(reply: () => Response) {
  const fetcher = vi.fn(async () => reply())
  vi.stubGlobal("fetch", fetcher)
  return fetcher
}

describe("admin page: business view", () => {
  afterEach(() => { cleanup(); vi.unstubAllGlobals() })

  it("shows real clubs by default and adds test clubs when asked", async () => {
    const fetcher = stub(() => Response.json({ state: "ready", metrics }))
    render(<BusinessMetricsView />)
    expect((await screen.findByTestId("admin-business-clubs")).textContent).toContain("1Real clubs")
    expect(screen.getByText("Fictional Robotics Club")).toBeTruthy()
    expect(screen.queryByText("Fictional Test Club (test)")).toBeNull()
    expect(screen.getAllByText("1 / 2").length).toBe(2)
    expect(screen.getByText("Free period")).toBeTruthy()
    fireEvent.click(screen.getByTestId("admin-business-test"))
    expect(screen.getByTestId("admin-business-clubs").textContent).toContain("2Clubs")
    expect(screen.getByText("Fictional Test Club (test)")).toBeTruthy()
    expect(String((fetcher.mock.calls[0] as unknown[])[0])).toBe("/api/admin-metrics")
  })

  it("says when the view is not set up, and offers Retry when it is unavailable", async () => {
    stub(() => Response.json({ state: "not_set_up" }))
    render(<BusinessMetricsView />)
    expect((await screen.findByTestId("admin-business-not-set-up")).textContent).toContain("not set up")
    cleanup()
    stub(() => Response.json({ message: "The business view is unavailable for this account." }, { status: 403 }))
    render(<BusinessMetricsView />)
    expect((await screen.findByText("The business view is unavailable for this account.", { exact: false })).getAttribute("role")).toBe("alert")
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy()
  })
})
