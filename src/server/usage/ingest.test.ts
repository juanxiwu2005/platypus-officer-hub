// @vitest-environment node
import { describe, expect, it, vi } from "vitest"
import type { EmailEventRow, SentEmail, UsageDb, UsageEventRow, UsageMode } from "./contract"
import { cleanProps, handleUsage, MAX_EVENTS, routeTemplate } from "./ingest"

const clubId = "10101010-1010-4010-8010-101010101010"
const otherClub = "30303030-3030-4030-8030-303030303030"
const now = Date.UTC(2026, 11, 12, 18)
const sessionId = "abc123def456"
const ref = "0123456789abcdef"

function fakeDb(sent: SentEmail[] = []) {
  const events: { rows: UsageEventRow[]; mode: UsageMode }[] = []
  const emails: { row: EmailEventRow; mode: UsageMode }[] = []
  const unused = async () => { throw new Error("not used") }
  const db: UsageDb = {
    userFromToken: vi.fn(async (token: string) => token === "member-token" || token === "outsider-token" ? { id: token, email: null } : null),
    membership: vi.fn(async (user: string, club: string) => user === "member-token" && club === clubId ? { person_id: "jordan" } : null),
    isPlatformAdmin: async () => false,
    insertEvents: vi.fn(async (rows: UsageEventRow[], mode: UsageMode) => { events.push({ rows, mode }); return rows.length }),
    insertEmailEvent: vi.fn(async (row: EmailEventRow, mode: UsageMode) => { emails.push({ row, mode }); return "ok" as const }),
    sentEmailByProvider: unused,
    sentEmailByRef: vi.fn(async (r: string) => sent.find(s => s.ref === r) ?? null),
    adminSummary: unused, exportRows: unused, purgeBefore: unused,
  }
  return { db, events, emails }
}

const post = (db: UsageDb, body: unknown, { token = "member-token" as string | null, mode = "on" as UsageMode } = {}) =>
  handleUsage({ token, body, now }, db, mode)
const batch = (events: unknown[], extra: object = {}) => ({ clubId, sessionId, appVersion: "1.2.3", events, ...extra })

describe("routeTemplate", () => {
  it.each([
    ["/", "/"],
    ["/tasks", "/tasks"],
    ["/tasks/", "/tasks"],
    ["/tasks?node=n-secret", "/tasks"],
    ["/tasks#frag", "/tasks"],
    ["/tasks/n-123", "/tasks/:id"],
    ["/handoff/role-president", "/handoff/:id"],
    ["/handoff/:id", "/handoff/:id"],
    ["/welcome/founder/name", "/welcome/founder/name"],
    ["/welcome/member/invitation?invite=x&person=y", "/welcome/member/invitation"],
    ["/welcome/test/president", "/welcome/test/president"],
    ["/welcome/founder/somebody", "/welcome/founder/:id"],
    ["/welcome/someone/name", "/welcome/:id/:id"],
    ["/partners/acme/contacts", "/partners/:id/:id"],
    ["/alex-smith", "/:id"],
    ["/settings//", "/settings"],
  ])("%s → %s", (input, expected) => {
    expect(routeTemplate(input)).toBe(expected)
  })

  it("returns null for anything that is not an app path or is too long", () => {
    expect(routeTemplate("")).toBeNull()
    expect(routeTemplate("tasks")).toBeNull()
    expect(routeTemplate("#/tasks")).toBeNull()
    expect(routeTemplate("https://example.test/tasks")).toBeNull()
    expect(routeTemplate(`/${Array(9).fill("tasks").join("/")}`)).toBeNull()
    expect(routeTemplate(undefined as unknown as string)).toBeNull()
  })

  it("never keeps more than 100 characters", () => {
    for (const path of ["/welcome/founder/constitution/a/b/c/d/e", "/a".repeat(8)]) {
      const route = routeTemplate(path)
      expect(route === null || route.length <= 100).toBe(true)
    }
  })
})

describe("cleanProps", () => {
  it("keeps only whitelisted props and clamps numbers", () => {
    expect(cleanProps("session_ping", { activeMs: 500_000, visibleMs: -4, extra: 1 })).toEqual({ activeMs: 120_000, visibleMs: 0 })
    expect(cleanProps("session_ping", { activeMs: Number.NaN, visibleMs: Infinity })).toEqual({})
    expect(cleanProps("feature", { name: "ai_answer", ms: 9_999_999, fallback: true, question: "secret text" })).toEqual({ name: "ai_answer", ms: 600_000, fallback: true })
  })

  it("cuts strings to 60 characters and drops values outside fixed lists", () => {
    const props = cleanProps("feature", { name: "details_open", kind: "x".repeat(200) })
    expect(props?.kind).toHaveLength(60)
    expect(cleanProps("session_start", { device: "iphone-15", referrer: "email" })).toEqual({ referrer: "email" })
    expect(cleanProps("client_error", { kind: "free text" })).toEqual({})
    expect(cleanProps("client_error", { kind: "save_failed" })).toEqual({ kind: "save_failed" })
  })

  it("drops a feature not listed and an email ref that is not a mail ref", () => {
    expect(cleanProps("feature", { name: "spy" })).toBeNull()
    expect(cleanProps("feature", {})).toBeNull()
    expect(cleanProps("email_link_opened", { ref: "not-a-ref" })).toBeNull()
    expect(cleanProps("email_link_opened", { ref })).toEqual({ ref })
  })

  it("turns page_view's from into a route template", () => {
    expect(cleanProps("page_view", { from: "/tasks/n-1?x=y" })).toEqual({ from: "/tasks/:id" })
    expect(cleanProps("page_view", { from: "nowhere" })).toEqual({})
  })
})

describe("handleUsage", () => {
  it("returns at once without touching the database when tracking is off", async () => {
    const { db } = fakeDb()
    const reply = await post(db, batch([{ event: "page_view", at: now, route: "/tasks" }]), { mode: "off", token: null })
    expect(reply).toEqual({ status: 200, body: { ok: true, recording: false } })
    expect(db.userFromToken).not.toHaveBeenCalled()
    expect(db.insertEvents).not.toHaveBeenCalled()
  })

  it("needs a valid token and a member of the club", async () => {
    const { db } = fakeDb()
    expect((await post(db, batch([]), { token: null })).status).toBe(401)
    expect((await post(db, batch([]), { token: "expired" })).status).toBe(401)
    expect((await post(db, batch([]), { token: "outsider-token" })).status).toBe(403)
    expect((await post(db, batch([], { clubId: otherClub }))).status).toBe(403)
    expect(db.insertEvents).not.toHaveBeenCalled()
  })

  it.each([
    ["a bad club id", batch([], { clubId: "nope" })],
    ["a bad session id", batch([], { sessionId: "UPPER-case" })],
    ["a short session id", batch([], { sessionId: "abc" })],
    ["events that are not a list", batch([], { events: "x" })],
    ["too many events", batch(Array(MAX_EVENTS + 1).fill({ event: "page_view", at: now }))],
    ["no body", null],
  ])("refuses %s", async (_label, body) => {
    const { db } = fakeDb()
    expect((await post(db, body)).status).toBe(400)
    expect(db.insertEvents).not.toHaveBeenCalled()
  })

  it("stores clean rows with identity from the token and membership only", async () => {
    const { db, events } = fakeDb()
    const reply = await post(db, batch([
      { event: "session_start", at: now - 1000, props: { device: "mobile", referrer: "direct" } },
      { event: "page_view", at: now, route: "/tasks/n-42?node=n-42", props: { from: "/" }, taskId: "n-42" },
      { event: "feature", at: now, props: { name: "ask_ai", source: "chip", question: "What is the budget?" } },
      { event: "unknown_event", at: now },
      { event: "task_done", at: now },
      { event: "feature", at: now, props: { name: "not_a_feature" } },
      "not an object",
    ], { userId: "someone-else", personId: "alex" }))
    expect(reply).toEqual({ status: 200, body: { ok: true, recording: true } })
    expect(events).toHaveLength(1)
    expect(events[0].mode).toBe("on")
    const rows = events[0].rows
    expect(rows.map(r => r.event)).toEqual(["session_start", "page_view", "feature"])
    for (const row of rows) {
      expect(row).toMatchObject({ user_id: "member-token", club_id: clubId, person_id: "jordan", session_id: sessionId, device: "mobile", app_version: "1.2.3" })
      expect(JSON.stringify(row)).not.toContain("budget")
    }
    expect(rows[1]).toMatchObject({ route: "/tasks/:id", task_id: "n-42", props: { from: "/" } })
    expect(rows[2].props).toEqual({ name: "ask_ai", source: "chip" })
  })

  it("passes the test mode on to the database", async () => {
    const { db, events } = fakeDb()
    await post(db, batch([{ event: "page_view", at: now, route: "/" }]), { mode: "test" })
    expect(events[0].mode).toBe("test")
  })

  it("sets no device without a session_start, and ignores a device on other events", async () => {
    const { db, events } = fakeDb()
    await post(db, batch([{ event: "page_view", at: now, route: "/", props: { device: "desktop" } }]))
    expect(events[0].rows[0].device).toBeNull()
    expect(events[0].rows[0].props).toEqual({})
  })

  it("clamps times to the last 24 hours and the next 5 minutes, and drops bad routes", async () => {
    const { db, events } = fakeDb()
    await post(db, batch([
      { event: "page_view", at: now - 3 * 86_400_000, route: "tasks" },
      { event: "page_view", at: now + 3_600_000, route: "/settings" },
      { event: "page_view", at: "yesterday", route: 42 },
    ]))
    const rows = events[0].rows
    expect(rows[0].occurred_at).toBe(new Date(now - 86_400_000).toISOString())
    expect(rows[1].occurred_at).toBe(new Date(now + 5 * 60_000).toISOString())
    expect(rows[2].occurred_at).toBe(new Date(now).toISOString())
    expect(rows.map(r => r.route)).toEqual([null, "/settings", null])
  })

  it("writes nothing for a batch with no acceptable events", async () => {
    const { db } = fakeDb()
    expect((await post(db, batch([{ event: "keystroke", at: now }]))).status).toBe(200)
    expect(db.insertEvents).not.toHaveBeenCalled()
  })

  it("records a landed email only for a sent email of the same club", async () => {
    const sent: SentEmail[] = [
      { ref, provider_id: "re_1", club_id: clubId, intent_key: "assign:n-1", recipient_id: "jordan", task_id: "n-1" },
      { ref: "fedcba9876543210", provider_id: "re_2", club_id: otherClub, intent_key: "assign:n-2", recipient_id: "sam", task_id: "n-2" },
    ]
    const { db, emails } = fakeDb(sent)
    await post(db, batch([
      { event: "email_link_opened", at: now, props: { ref } },
      { event: "email_link_opened", at: now, props: { ref } },
      { event: "email_link_opened", at: now, props: { ref: "fedcba9876543210" } },
      { event: "email_link_opened", at: now, props: { ref: "aaaaaaaaaaaaaaaa" } },
    ]))
    expect(emails).toEqual([{ mode: "on", row: {
      type: "landed", ref, provider_id: "re_1", club_id: clubId, intent_key: "assign:n-1", recipient_id: "jordan", task_id: "n-1",
      svix_id: null, link_kind: null, occurred_at: new Date(now).toISOString(),
    } }])
  })

  it("cuts the app version", async () => {
    const { db, events } = fakeDb()
    await post(db, batch([{ event: "page_view", at: now, route: "/" }], { appVersion: "v".repeat(100) }))
    expect(events[0].rows[0].app_version).toHaveLength(40)
  })
})
