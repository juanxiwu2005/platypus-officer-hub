import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { seedDemo } from "../data/seed"
import { StoreProvider, useStore } from "../data/store"
import type { DemoState } from "../data/types"
import CalendarSync from "../components/settings/CalendarSync"
import { availableAt, mondayOf } from "../engine/team"
import { readCalendarLink } from "../lib/calendarSync"

/** Settings → My preferences → Calendar sync (calendar option C). Fictional seed club; the server is mocked. */
let current: DemoState
function Harness() { current = useStore().state; return <CalendarSync /> }
const LINK = "https://calendar.google.com/calendar/ical/fictional/private-x/basic.ics"
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals() })

describe("Calendar sync in Settings", () => {
  it("marks busy half-hours not free, keeps the link in this browser only, and can undo", async () => {
    const state = seedDemo(undefined, "v2")
    const monday = mondayOf(state.today)
    // 10:00–11:00 club time on the Monday of the demo week.
    const start = Date.parse(monday + "T17:00:00Z")
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ busy: [{ start, end: start + 3_600_000 }] }), { status: 200 }))
    vi.stubGlobal("fetch", f)
    render(<StoreProvider initial={state}><Harness /></StoreProvider>)
    fireEvent.change(screen.getByLabelText("Calendar link"), { target: { value: LINK } })
    fireEvent.click(screen.getByRole("button", { name: "Mark busy times" }))
    await screen.findByText(/Marked 2 busy half-hours/)
    const me = () => current.people.find(p => p.id === current.viewerId)!
    expect(availableAt(me(), monday, 10 * 60)).toBe(false)
    expect(availableAt(me(), monday, 10 * 60 + 30)).toBe(false)
    expect(readCalendarLink(current.viewerId)).toBe(LINK)
    expect(JSON.stringify(current)).not.toContain("private-x")
    expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ url: LINK, from: monday, days: 28 })
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    await waitFor(() => expect(me().availabilityOverrides?.[`${monday}:4`]).toBeUndefined())
  })

  it("does not send a link from another site", () => {
    const f = vi.fn()
    vi.stubGlobal("fetch", f)
    render(<StoreProvider initial={seedDemo(undefined, "v2")}><Harness /></StoreProvider>)
    fireEvent.change(screen.getByLabelText("Calendar link"), { target: { value: "https://example.com/cal.ics" } })
    expect((screen.getByRole("button", { name: "Mark busy times" }) as HTMLButtonElement).disabled).toBe(true)
    expect(f).not.toHaveBeenCalled()
  })
})
