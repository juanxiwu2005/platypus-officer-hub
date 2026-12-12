// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import retention from "../../../netlify/functions/usage-retention.mts"
import { supabaseUsageDb, usageKeepDays, usageNotSetUp } from "../../../netlify/lib/usageStorage.mts"
import { SupabaseError } from "../../../netlify/lib/supabase.mts"
import type { AdminSummary, EmailEventRow, UsageEventRow } from "./contract"

// The Supabase adapter for usage tracking (netlify/lib/usageStorage.mts), against a recorded fetch.
const URL_ = "https://abcdefghijklmnopqrst.supabase.co"
const CONFIG = { url: URL_, key: "sb_secret_x" }
type Call = { url: string; init: RequestInit }

function recordFetch(responses: unknown[]) {
  const calls: Call[] = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init })
    const next = responses.shift()
    if (next instanceof Response) return next
    return new Response(JSON.stringify(next ?? []), { status: 200 })
  }))
  return calls
}
const body = (call: Call) => JSON.parse(String(call.init.body)) as Record<string, unknown>
const missing = (code: string) => new Response(JSON.stringify({ code }), { status: 404 })

const event = (n: number): UsageEventRow => ({
  occurred_at: "2026-12-01T17:00:00.000Z", user_id: "u1", club_id: "c1", person_id: "p1", session_id: "sessionaaa1",
  event: "page_view", route: `/r${n}`, task_id: null, template_id: null, step_key: null, from_status: null, to_status: null,
  props: {}, device: null, app_version: null,
})
const email: EmailEventRow = {
  type: "delivered", ref: "0123456789abcdef", provider_id: "prov-1", club_id: "c1", intent_key: "k1", recipient_id: "p2",
  task_id: "t1", svix_id: "msg_1", link_kind: null, occurred_at: "2026-12-01T17:06:00.000Z",
}
const query = { from: "2026-11-01T07:00:00.000Z", to: "2026-12-01T07:00:00.000Z", includeTest: false, clubId: null }

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("Supabase usage adapter", () => {
  it("reuses the club adapter for the token and seat, and reads the admin list", async () => {
    const calls = recordFetch([{ id: "u1", email: null }, [{ club_id: "c1", person_id: "p1", is_admin: false }], [{ user_id: "u1" }], []])
    const db = supabaseUsageDb(CONFIG)
    expect(await db.userFromToken("tok")).toEqual({ id: "u1", email: null })
    expect(await db.membership("u1", "c1")).toEqual({ person_id: "p1" })
    expect(await db.isPlatformAdmin("u1")).toBe(true)
    expect(await db.isPlatformAdmin("u2")).toBe(false)
    expect(calls[0].url).toBe(`${URL_}/auth/v1/user`)
    expect(calls[2].url).toBe(`${URL_}/rest/v1/platform_admins?select=user_id&user_id=eq.u1&limit=1`)
  })

  it("stores usage rows through the database function in parts of 100, and sends nothing when off", async () => {
    let calls = recordFetch([])
    const db = supabaseUsageDb(CONFIG)
    expect(await db.insertEvents([event(1)], "off")).toBe(0)
    expect(await db.insertEvents([], "on")).toBe(0)
    expect(calls).toHaveLength(0)
    calls = recordFetch([100, 30])
    const rows = Array.from({ length: 130 }, (_, n) => event(n))
    expect(await db.insertEvents(rows, "test")).toBe(130)
    expect(calls.map(c => c.url)).toEqual([`${URL_}/rest/v1/rpc/record_usage_events`, `${URL_}/rest/v1/rpc/record_usage_events`])
    expect(calls[0].init.method).toBe("POST")
    expect(body(calls[0])).toEqual({ p_rows: rows.slice(0, 100), p_mode: "test" })
    expect((body(calls[1]).p_rows as unknown[]).length).toBe(30)
  })

  it("stores an email event and passes the database's outcome through", async () => {
    let calls = recordFetch(["ok", "duplicate", "skipped"])
    const db = supabaseUsageDb(CONFIG)
    expect(await db.insertEmailEvent(email, "on")).toBe("ok")
    expect(await db.insertEmailEvent(email, "on")).toBe("duplicate")
    expect(await db.insertEmailEvent(email, "test")).toBe("skipped")
    expect(calls[0].url).toBe(`${URL_}/rest/v1/rpc/record_email_event`)
    expect(body(calls[0])).toEqual({ p_row: email, p_mode: "on" })
    calls = recordFetch([])
    expect(await db.insertEmailEvent(email, "off")).toBe("skipped")
    expect(await db.insertEmailEvent({ ...email, ref: "NOT-A-REF" }, "on")).toBe("skipped")
    expect(calls).toHaveLength(0)
    recordFetch([null])
    await expect(db.insertEmailEvent(email, "on")).rejects.toThrow(SupabaseError)
  })

  it("finds the sent row by provider id or by ref", async () => {
    const sent = { ref: "0123456789abcdef", provider_id: "prov 1", club_id: "c1", intent_key: "k1", recipient_id: "p2", task_id: "t1" }
    const calls = recordFetch([[sent], [], [sent]])
    const db = supabaseUsageDb(CONFIG)
    expect(await db.sentEmailByProvider("prov 1")).toEqual(sent)
    expect(await db.sentEmailByProvider("prov-2")).toBeNull()
    expect(await db.sentEmailByRef("0123456789abcdef")).toEqual(sent)
    expect(calls[0].url).toBe(`${URL_}/rest/v1/email_events?select=ref,provider_id,club_id,intent_key,recipient_id,task_id&type=eq.sent&provider_id=eq.prov%201&order=id.asc&limit=1`)
    expect(calls[2].url).toContain("&type=eq.sent&ref=eq.0123456789abcdef&limit=1")
    expect(await db.sentEmailByRef("../../etc")).toBeNull()
    expect(await db.sentEmailByProvider("")).toBeNull()
    expect(calls).toHaveLength(3)
  })

  it("asks for the summary with the query's range, test flag and club", async () => {
    const summary = { range: { from: query.from, to: query.to }, totals: { clubs: 0 } } as unknown as AdminSummary
    const calls = recordFetch([summary, null])
    const db = supabaseUsageDb(CONFIG)
    expect(await db.adminSummary({ ...query, includeTest: true, clubId: "c1" })).toEqual(summary)
    expect(calls[0].url).toBe(`${URL_}/rest/v1/rpc/admin_usage_summary`)
    expect(body(calls[0])).toEqual({ p_from: query.from, p_to: query.to, p_include_test: true, p_club: "c1" })
    await expect(db.adminSummary(query)).rejects.toThrow(SupabaseError)
  })

  it("pages exports by key and caps a page at 5000 rows", async () => {
    const calls = recordFetch([{ rows: [{ id: 7, event: "page_view" }], next: "7" }, { rows: [], next: null }, null])
    const db = supabaseUsageDb(CONFIG)
    expect(await db.exportRows("events", query, null, 25_000)).toEqual({ rows: [{ id: 7, event: "page_view" }], next: "7" })
    expect(body(calls[0])).toEqual({ p_kind: "events", p_from: query.from, p_to: query.to, p_include_test: false, p_club: null, p_after: null, p_limit: 5000 })
    expect(await db.exportRows("sessions", query, "sessionaaa1", 0)).toEqual({ rows: [], next: null })
    expect(body(calls[1])).toMatchObject({ p_kind: "sessions", p_after: "sessionaaa1", p_limit: 1 })
    expect(await db.exportRows("emails", query, null, 10)).toEqual({ rows: [], next: null })
  })

  it("purges through the database function and keeps Supabase's error code", async () => {
    const calls = recordFetch([42, missing("PGRST202")])
    const db = supabaseUsageDb(CONFIG)
    expect(await db.purgeBefore("2025-11-01T00:00:00.000Z")).toBe(42)
    expect(body(calls[0])).toEqual({ p_before: "2025-11-01T00:00:00.000Z" })
    const error = await db.purgeBefore("2025-11-01T00:00:00.000Z").catch(e => e)
    expect(error).toBeInstanceOf(SupabaseError)
    expect(usageNotSetUp(error)).toBe(true)
    expect(usageNotSetUp(new SupabaseError("x", "42501"))).toBe(false)
  })
})

describe("Usage retention", () => {
  it("keeps 395 days unless PLATYPUS_USAGE_KEEP_DAYS is a whole number of at least 30", () => {
    const env = (value?: string) => () => value
    expect(usageKeepDays(env())).toBe(395)
    expect(usageKeepDays(env("90"))).toBe(90)
    expect(usageKeepDays(env(" 30 "))).toBe(30)
    expect(usageKeepDays(env("29"))).toBe(395)
    expect(usageKeepDays(env("-5"))).toBe(395)
    expect(usageKeepDays(env("12.5"))).toBe(395)
    expect(usageKeepDays(env("forever"))).toBe(395)
  })

  it("does nothing without Supabase", async () => {
    vi.stubEnv("SUPABASE_URL", "")
    const calls = recordFetch([])
    expect((await retention()).status).toBe(204)
    expect(calls).toHaveLength(0)
  })

  it("deletes rows older than the retention window, and is quiet before the migration", async () => {
    vi.stubEnv("SUPABASE_URL", URL_)
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_x")
    vi.stubEnv("PLATYPUS_USAGE_KEEP_DAYS", "60")
    const errors = vi.spyOn(console, "error").mockImplementation(() => {})
    const calls = recordFetch([3, missing("PGRST202"), missing("PGRST205"), new Response("{}", { status: 500 })])
    const before = Date.now()
    expect((await retention()).status).toBe(204)
    const after = Date.now()
    const cutoff = Date.parse(String(body(calls[0]).p_before))
    expect(calls[0].url).toBe(`${URL_}/rest/v1/rpc/purge_usage_before`)
    expect(cutoff).toBeGreaterThanOrEqual(before - 60 * 86_400_000)
    expect(cutoff).toBeLessThanOrEqual(after - 60 * 86_400_000)
    await retention()
    await retention()
    expect(errors).not.toHaveBeenCalled()
    await retention()
    expect(errors).toHaveBeenCalledTimes(1)
    errors.mockRestore()
  })
})
