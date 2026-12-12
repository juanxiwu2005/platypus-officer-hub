import { cleanup, render } from "@testing-library/react"
import { createElement } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { emitUi } from "../../lib/uiLog"
import { UsageTracking } from "./Workspace"
import { ACTIVE_WINDOW_MS, deviceOf, FLUSH_MS, PING_MS, QUEUE_MAX, SESSION_IDLE_MS, startUsageTracker, usageSender, type UsageBatch, type UsageSend } from "./usageTracker"

vi.mock("../../App", () => ({ default: () => null }))
vi.mock("../../components/UiLogger", () => ({ UiLogger: () => null }))

const CLUB = "10101010-1010-4010-8010-101010101010"
const REF = "0123456789abcdef"
let visibility: DocumentVisibilityState = "visible"
let stop: (() => void) | null = null

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(Date.UTC(2026, 11, 12, 18))
  visibility = "visible"
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility })
  window.history.replaceState(null, "", "/#/tasks")
})
afterEach(() => {
  stop?.()
  stop = null
  vi.useRealTimers()
  vi.restoreAllMocks()
})

// The tests send every 15 seconds so a send lands before the 30-second ping.
const TEST_FLUSH_MS = 15_000

function tracker({ club = CLUB as string | null, paused = false, reply = { status: 200, recording: true } as { status: number; recording?: boolean } } = {}) {
  const batches: { batch: UsageBatch; keepalive: boolean }[] = []
  const send = vi.fn<UsageSend>(async (batch, keepalive) => { batches.push({ batch: structuredClone(batch), keepalive }); return reply })
  const state = { club, paused }
  stop = startUsageTracker({ send, clubId: () => state.club, paused: () => state.paused, appVersion: "0.1.0", now: () => Date.now(), flushMs: TEST_FLUSH_MS })
  const events = () => batches.flatMap(b => b.batch.events)
  return { send, batches, events, state }
}
const flushTimers = async (ms = TEST_FLUSH_MS) => { await vi.advanceTimersByTimeAsync(ms) }
const hide = () => { visibility = "hidden"; document.dispatchEvent(new Event("visibilitychange")) }
const show = () => { visibility = "visible"; document.dispatchEvent(new Event("visibilitychange")) }

describe("usage tracker", () => {
  it("starts a session with the device, the referrer and the first page, and flushes on its timer", async () => {
    const { send, batches, events } = tracker()
    expect(send).not.toHaveBeenCalled()
    await flushTimers()
    expect(batches).toHaveLength(1)
    expect(batches[0].batch).toMatchObject({ clubId: CLUB, appVersion: "0.1.0" })
    expect(batches[0].batch.sessionId).toMatch(/^[a-z0-9]{8,40}$/)
    expect(events().map(e => e.event)).toEqual(["session_start", "page_view"])
    expect(events()[0].props).toEqual({ device: "desktop", referrer: "direct" })
    expect(events()[1].route).toBe("/tasks")
  })

  it("reads an assignment email's ref, records it, and removes ?m from the address while keeping the hash", async () => {
    window.history.replaceState(null, "", `/?keep=1&m=${REF}#/tasks?node=n-1`)
    const { events } = tracker()
    expect(window.location.search).toBe("?keep=1")
    expect(window.location.hash).toBe("#/tasks?node=n-1")
    await flushTimers()
    expect(events()[0].props).toMatchObject({ referrer: "email" })
    expect(events()[1]).toMatchObject({ event: "email_link_opened", props: { ref: REF } })
  })

  it("removes an invalid ?m without recording it", async () => {
    window.history.replaceState(null, "", "/?m=not-a-ref#/")
    const { events } = tracker()
    expect(window.location.search).toBe("")
    await flushTimers()
    expect(events().map(e => e.event)).toEqual(["session_start", "page_view"])
  })

  it("records page views as route templates, and feature uses without any typed text", async () => {
    const { events } = tracker()
    emitUi("ui.navigate", { from: null, to: "/tasks" })   // the first entry, already recorded at start
    emitUi("ui.navigate", { from: "/tasks", to: "/handoff/role-secret" })
    emitUi("ui.ask", { question: "Private question about Jordan", via: "typed", route: "/tasks", focus: "task" })
    emitUi("ui.answer", { answer: "ai-answer", source: "ASU AIR", fallback: false, ms: 1234.4, cards: ["ai-answer"] })
    emitUi("ui.answer", { answer: "error", ms: 50 }, false)
    emitUi("ui.details", { action: "open", kind: "task", id: "n-secret" })
    emitUi("ui.details", { action: "close" })
    emitUi("ui.reminder", { action: "open", nodeId: "n-secret", channel: "email" })
    emitUi("ui.export", { entries: 3 })
    emitUi("ui.click", { name: "Some button" })
    await flushTimers()
    const all = events()
    expect(all.filter(e => e.event === "page_view").map(e => [e.route, e.props])).toEqual([["/tasks", undefined], ["/handoff/:id", { from: "/tasks" }]])
    expect(all.filter(e => e.event === "feature").map(e => e.props)).toEqual([
      { name: "ask_ai", source: "typed" },
      { name: "ai_answer", source: "ASU AIR", fallback: false, ms: 1234 },
      { name: "ai_answer", fallback: true, ms: 50 },
      { name: "details_open", kind: "task" },
      { name: "reminder", action: "open", channel: "email" },
      { name: "export" },
    ])
    const text = JSON.stringify(all)
    for (const secret of ["Private question", "Jordan", "n-secret", "role-secret", "Some button"]) expect(text).not.toContain(secret)
  })

  it("counts active time only while visible and within two minutes of input", async () => {
    const { events } = tracker()
    await vi.advanceTimersByTimeAsync(PING_MS)
    document.dispatchEvent(new Event("pointerdown"))
    await vi.advanceTimersByTimeAsync(PING_MS * 2)
    await flushTimers()
    const pings = events().filter(e => e.event === "session_ping").map(e => e.props)
    expect(pings[0]).toEqual({ activeMs: PING_MS, visibleMs: PING_MS })
    const sum = (key: "activeMs" | "visibleMs") => pings.reduce<number>((total, p) => total + Number(p?.[key] ?? 0), 0)
    expect(sum("visibleMs")).toBe(PING_MS * 3)
    expect(sum("activeMs")).toBe(PING_MS * 3)

    // Two minutes after the last input, time is visible but no longer active.
    await vi.advanceTimersByTimeAsync(ACTIVE_WINDOW_MS * 2)
    hide()
    const after = events().filter(e => e.event === "session_ping").map(e => e.props!)
    const active = after.reduce((sum, p) => sum + Number(p.activeMs), 0)
    expect(active).toBe(PING_MS + ACTIVE_WINDOW_MS)
  })

  it("sends a final ping and flushes with keepalive when the page is hidden, and counts nothing while hidden", async () => {
    const { batches, events } = tracker()
    await vi.advanceTimersByTimeAsync(10_000)
    hide()
    await vi.advanceTimersByTimeAsync(0)
    expect(batches.at(-1)!.keepalive).toBe(true)
    expect(events().find(e => e.event === "session_ping")!.props).toEqual({ activeMs: 10_000, visibleMs: 10_000 })
    await vi.advanceTimersByTimeAsync(PING_MS * 4)
    show()
    window.dispatchEvent(new Event("pagehide"))
    await vi.advanceTimersByTimeAsync(0)
    expect(events().filter(e => e.event === "session_ping")).toHaveLength(1)
  })

  it("starts a new session after 30 minutes without activity", async () => {
    const { events, batches } = tracker()
    hide()
    await vi.advanceTimersByTimeAsync(SESSION_IDLE_MS + 1000)
    show()
    await flushTimers()
    const starts = events().filter(e => e.event === "session_start")
    expect(starts).toHaveLength(2)
    const sessions = new Set(batches.map(b => b.batch.sessionId))
    expect(sessions.size).toBe(2)
  })

  it("keeps events until the club exists, and drops them while viewing as another member", async () => {
    const { send, events, state } = tracker({ club: null })
    await flushTimers()
    expect(send).not.toHaveBeenCalled()
    state.club = CLUB
    state.paused = true
    emitUi("ui.export", {})
    await flushTimers()
    expect(events().map(e => e.event)).toEqual(["session_start", "page_view"])
  })

  it("stops sending for this page load when the server says it is not recording", async () => {
    const { send } = tracker({ reply: { status: 200, recording: false } })
    await flushTimers()
    expect(send).toHaveBeenCalledTimes(1)
    emitUi("ui.export", {})
    await flushTimers(TEST_FLUSH_MS * 3)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("retries a batch the server could not take, sends at most 50 events at once and drops a queue over 500", async () => {
    const { send, batches, events } = tracker({ reply: { status: 503 } })
    await flushTimers()
    await flushTimers()
    expect(send).toHaveBeenCalledTimes(2)
    expect(batches[1].batch.events.slice(0, batches[0].batch.events.length)).toEqual(batches[0].batch.events)
    for (let i = 0; i < 120; i++) emitUi("ui.export", {})
    send.mockImplementation(async (batch, keepalive) => { batches.push({ batch: structuredClone(batch), keepalive }); return { status: 200, recording: true } })
    await flushTimers()
    const sizes = batches.slice(2).map(b => b.batch.events.length)
    expect(sizes.slice(0, 2)).toEqual([50, 50])
    expect(sizes.every(n => n <= 50)).toBe(true)
    expect(batches.slice(2).flatMap(b => b.batch.events).filter(e => e.event === "feature")).toHaveLength(120)
    for (let i = 0; i < QUEUE_MAX + 1; i++) emitUi("ui.export", {})
    const before = events().filter(e => e.event === "feature").length
    await flushTimers()
    expect(events().filter(e => e.event === "feature").length).toBe(before)
  })

  it("never throws into the app when sending fails or a getter throws", async () => {
    const send = vi.fn<UsageSend>(async () => { throw new Error("offline") })
    stop = startUsageTracker({ send, clubId: () => { throw new Error("no club") }, now: () => Date.now() })
    await flushTimers()
    expect(() => emitUi("ui.export", {})).not.toThrow()
    expect(() => window.dispatchEvent(new Event("pagehide"))).not.toThrow()
  })

  it("stops listening when stopped", async () => {
    const { send } = tracker()
    stop!()
    stop = null
    await vi.advanceTimersByTimeAsync(0)
    const calls = send.mock.calls.length
    emitUi("ui.export", {})
    await flushTimers(TEST_FLUSH_MS * 2)
    expect(send.mock.calls.length).toBe(calls)
  })
})

describe("UsageTracking", () => {
  it("sends the member's events with their token and stops on unmount; nothing while viewing as another member", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ ok: true, recording: true }), { status: 200 }))
    const sync = { clubId: CLUB as string | null, actingAs: null as string | null }
    const view = render(createElement(UsageTracking, { sync, token: async () => "member-token" }))
    await flushTimers(FLUSH_MS)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("/api/usage")
    expect(init).toMatchObject({ headers: { authorization: "Bearer member-token" } })
    expect(JSON.parse(String(init!.body))).toMatchObject({ clubId: CLUB })
    sync.actingAs = "p-other"
    emitUi("ui.export", {})
    await flushTimers(FLUSH_MS)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    view.unmount()
    cleanup()
    const calls = fetchMock.mock.calls.length
    sync.actingAs = null
    emitUi("ui.export", {})
    await flushTimers(FLUSH_MS * 2)
    expect(fetchMock.mock.calls.length).toBe(calls)
  })
})

describe("deviceOf", () => {
  const fake = (width: number, height: number, coarse: boolean) => ({ innerWidth: width, innerHeight: height, matchMedia: () => ({ matches: coarse }) }) as unknown as Window
  it("tells mobile, tablet and desktop apart", () => {
    expect(deviceOf(fake(390, 844, true))).toBe("mobile")
    expect(deviceOf(fake(844, 390, true))).toBe("mobile")
    expect(deviceOf(fake(820, 1180, true))).toBe("tablet")
    expect(deviceOf(fake(1440, 900, false))).toBe("desktop")
    expect(deviceOf(fake(500, 800, false))).toBe("mobile")
  })
})

describe("usageSender", () => {
  it("posts with the bearer token and keepalive, and reads recording", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ ok: true, recording: false }), { status: 200 }))
    const token = vi.fn(async () => "token-123")
    const send = usageSender(token)
    const batch: UsageBatch = { clubId: CLUB, sessionId: "abcdefgh12", events: [] }
    expect(await send(batch, false)).toEqual({ status: 200, recording: false })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("/api/usage")
    expect(init).toMatchObject({ method: "POST", keepalive: false, headers: { authorization: "Bearer token-123" } })
    await send(batch, true)
    expect(token).toHaveBeenCalledTimes(1)       // a closing page uses the token read last
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ keepalive: true })
  })

  it("sends nothing without a token and reports a network failure as status 0", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"))
    expect(await usageSender(async () => null)({ clubId: CLUB, sessionId: "abcdefgh12", events: [] }, false)).toEqual({ status: 401 })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(await usageSender(async () => "t")({ clubId: CLUB, sessionId: "abcdefgh12", events: [] }, false)).toEqual({ status: 0 })
  })
})
