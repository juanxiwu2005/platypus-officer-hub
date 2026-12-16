import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { seedDemo } from "../data/seed"
import { StoreProvider, buildExport, useStore } from "../data/store"
import type { DemoState } from "../data/types"
import CalendarSync from "../components/settings/CalendarSync"
import { availableAt, mondayOf } from "../engine/team"
import { linkKey, readCalendarLink } from "../lib/calendarSync"

/** Settings → My preferences → Calendar sync (calendar option C). Fictional seed club; the server is mocked. */
let current: DemoState
function Harness() { current = useStore().state; return <CalendarSync /> }
const LINK = "https://calendar.google.com/calendar/ical/fictional/private-x/basic.ics"
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals() })
/** Connect first (DECISIONS.md §9c): the link is saved with the person, then "Mark busy times" reads it. */
const connect = (link = LINK) => {
  fireEvent.change(screen.getByLabelText("Calendar link"), { target: { value: link } })
  fireEvent.click(screen.getByRole("button", { name: "Connect calendar" }))
}

describe("Calendar sync in Settings", () => {
  // REVIEW.md §7: the link now lives with the person (and the server), not in this browser; the study export leaves it out.
  it("marks busy half-hours not free, keeps the link with the person only, and can undo", async () => {
    const state = seedDemo(undefined, "v2")
    const monday = mondayOf(state.today)
    // 10:00–11:00 club time on the Monday of the demo week.
    const start = Date.parse(monday + "T17:00:00Z")
    const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ busy: [{ start, end: start + 3_600_000 }] }), { status: 200 }))
    vi.stubGlobal("fetch", f)
    render(<StoreProvider initial={state}><Harness /></StoreProvider>)
    connect()
    fireEvent.click(screen.getByRole("button", { name: "Mark busy times" }))
    await screen.findByText(/Marked 2 busy half-hours/)
    const me = () => current.people.find(p => p.id === current.viewerId)!
    expect(availableAt(me(), monday, 10 * 60)).toBe(false)
    expect(availableAt(me(), monday, 10 * 60 + 30)).toBe(false)
    expect(me().calendarLink).toBe(LINK)
    expect(screen.getByTestId("calendar-state").textContent).toBe("Connected · Google Calendar")
    expect(readCalendarLink(current.viewerId)).toBe("")
    // In the browser demo it is saved with the demo state; the separate browser-only key is gone.
    expect(localStorage.getItem(linkKey(current.viewerId))).toBeNull()
    expect(JSON.stringify(buildExport(current, [], 5_000, { attempts: [] }, { sessions: [], seqCleared: 0 }))).not.toContain("private-x")
    expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ url: LINK, from: monday, days: 28 })
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    await waitFor(() => expect(me().availabilityOverrides?.[`${monday}:4`]).toBeUndefined())
  })

  it("keeps no event details anywhere: only that the time is taken (Juanxi, 2026-12-02)", async () => {
    const state = seedDemo(undefined, "v2")
    const start = Date.parse(mondayOf(state.today) + "T17:00:00Z")
    // Even if a reply carried event details, none may reach the page, the demo state or this browser's storage.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ busy: [{ start, end: start + 1_800_000, summary: "Doctor visit", location: "Clinic", attendees: ["x@y.z"] }] }), { status: 200 })))
    const { container } = render(<StoreProvider initial={state}><Harness /></StoreProvider>)
    connect()
    fireEvent.click(screen.getByRole("button", { name: "Mark busy times" }))
    await screen.findByText(/Marked 1 busy half-hours/)
    const everywhere = container.innerHTML + JSON.stringify(current) + JSON.stringify({ ...localStorage })
    for (const detail of ["Doctor visit", "Clinic", "x@y.z"]) expect(everywhere).not.toContain(detail)
  })

  it.each([
    ["an HTML response", "<h1>Service unavailable</h1>"],
    ["a missing busy array", "{}"],
    ["a malformed busy range", JSON.stringify({ busy: [{ start: 10, end: 5 }] })],
    ["a null response", "null"],
  ])("keeps existing availability after %s and distinguishes a successful empty read", async (_label, body) => {
    const state = seedDemo(undefined, "v2")
    const me = () => current.people.find(p => p.id === state.viewerId)!
    const date = mondayOf(state.today)
    state.people.find(p => p.id === state.viewerId)!.availabilityOverrides = { [`${date}:4`]: false }
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(new Response(body, { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ busy: [] }), { status: 200 })))
    render(<StoreProvider initial={state}><Harness /></StoreProvider>)
    connect()
    fireEvent.click(screen.getByRole("button", { name: "Mark busy times" }))
    expect((await screen.findByText(/calendar service returned unreadable|calendar service returned an unreadable/)).classList.contains("err")).toBe(true)
    expect(screen.queryByText(/No busy times/)).toBeNull()
    expect(me().availabilityOverrides).toEqual({ [`${date}:4`]: false })
    fireEvent.click(screen.getByRole("button", { name: "Mark busy times" }))
    expect((await screen.findByText(/No busy times/)).classList.contains("ok")).toBe(true)
    expect(me().availabilityOverrides).toEqual({ [`${date}:4`]: false })
  })

  it("gives actionable feedback when the service cannot be reached", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")))
    render(<StoreProvider initial={seedDemo(undefined, "v2")}><Harness /></StoreProvider>)
    connect()
    fireEvent.click(screen.getByRole("button", { name: "Mark busy times" }))
    expect(await screen.findByText("Could not reach the calendar service. Check your connection and try again.")).toBeTruthy()
    expect((screen.getByRole("button", { name: "Mark busy times" }) as HTMLButtonElement).disabled).toBe(false)
  })

  it("does not keep or send a link from another site", () => {
    const f = vi.fn()
    vi.stubGlobal("fetch", f)
    render(<StoreProvider initial={seedDemo(undefined, "v2")}><Harness /></StoreProvider>)
    connect("https://example.com/cal.ics")
    expect(screen.getByRole("alert").textContent).toBe("Use a Google secret iCal address or an iCloud link.")
    expect(screen.queryByRole("button", { name: "Mark busy times" })).toBeNull()
    expect(screen.getByTestId("calendar-state").textContent).toBe("Not connected")
    expect(current.people.find(p => p.id === current.viewerId)!.calendarLink).toBeUndefined()
    expect(f).not.toHaveBeenCalled()
  })

  it("disconnects with Undo, and an empty link is not taken back from an old copy in this browser", () => {
    render(<StoreProvider initial={seedDemo(undefined, "v2")}><Harness /></StoreProvider>)
    connect()
    const me = () => current.people.find(p => p.id === current.viewerId)!
    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }))
    expect(me().calendarLink).toBe("")
    expect(screen.getByTestId("calendar-state").textContent).toBe("Not connected")
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(me().calendarLink).toBe(LINK)
    expect(localStorage.getItem(linkKey(current.viewerId))).toBeNull()
  })

  it("is read-only when disabled", () => {
    render(<StoreProvider initial={seedDemo(undefined, "v2")}><CalendarSync disabled /></StoreProvider>)
    expect((screen.getByRole("button", { name: "Connect calendar" }) as HTMLButtonElement).matches(":disabled")).toBe(true)
  })
})
