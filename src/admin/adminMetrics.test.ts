// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import adminMetrics from "../../netlify/functions/admin-metrics.mts"
import { handleAdminMetrics, type AdminMetricsDb, type DemoReader } from "../../netlify/lib/adminMetrics.mts"
import { SupabaseError } from "../../netlify/lib/supabase.mts"

const ADMIN = { id: "00000000-0000-4000-8000-000000000001", verifiedEmail: "operator@example.test" }
const NOW = Date.parse("2026-12-19T12:00:00Z")
const empty = { rows: [], truncated: false }

function fakeDb(over: Partial<AdminMetricsDb> = {}): AdminMetricsDb {
  return {
    userFromToken: vi.fn(async (token: string) => token === "admin-token" ? ADMIN : token === "member-token" ? { id: "member", verifiedEmail: "m@example.test" } : null),
    isPilotAdmin: vi.fn(async (id: string) => id === ADMIN.id),
    clubs: vi.fn(async () => ({ rows: [{ id: "c1", name: "Fictional Robotics Club", is_test: false, created_at: "2026-12-01T10:00:00Z", school_id: null,
      setup: null, people: [{ id: "p1", name: "Fictional Person", email: "person@example.test" }], events: [], nodes: [], cheers: null, nudges: [],
      handoff_roles: [], playbook_answers: [], feedback: [] }], truncated: false })),
    members: vi.fn(async () => empty),
    audit: vi.fn(async () => empty),
    emails: vi.fn(async () => empty),
    schools: vi.fn(async () => []),
    accounts: vi.fn(async () => ({ rows: [], truncated: false })),
    pilot: vi.fn(async () => null),
    ...over,
  }
}
const demo: DemoReader = { usage: vi.fn(async () => null) }

describe("business view: handler", () => {
  it("answers only a verified pilot admin, and reads no club for anyone else", async () => {
    for (const [token, status] of [["nobody", 401], ["member-token", 403]] as const) {
      const db = fakeDb()
      expect((await handleAdminMetrics(token, db, demo, NOW)).status).toBe(status)
      expect(db.clubs).not.toHaveBeenCalled()
    }
    const unverified = fakeDb({ userFromToken: vi.fn(async () => ({ ...ADMIN, verifiedEmail: null })) })
    expect((await handleAdminMetrics("admin-token", unverified, demo, NOW)).status).toBe(403)
    expect(unverified.clubs).not.toHaveBeenCalled()
  })

  it("returns aggregates without names or emails, and still answers when accounts, pilot and demo reads fail", async () => {
    const db = fakeDb({ accounts: vi.fn(async () => { throw new Error("auth down") }), pilot: vi.fn(async () => { throw new Error("no table") }) })
    const failingDemo: DemoReader = { usage: vi.fn(async () => { throw new Error("blobs down") }) }
    const reply = await handleAdminMetrics("admin-token", db, failingDemo, NOW)
    expect(reply.status).toBe(200)
    const body = reply.body as { state: string; metrics: { real: { clubs: { total: number } }; accounts: unknown; demo: unknown } }
    expect(body.state).toBe("ready")
    expect(body.metrics.real.clubs.total).toBe(1)
    expect(body.metrics.accounts).toBeNull()
    expect(body.metrics.demo).toBeNull()
    const text = JSON.stringify(body)
    expect(text).not.toContain("person@example.test")
    expect(text).not.toContain("Fictional Person")
    expect(text).not.toContain(ADMIN.verifiedEmail)
  })

  it("says not set up when pilot_admins is missing, and marks a capped read as truncated", async () => {
    const missing = fakeDb({ isPilotAdmin: vi.fn(async () => { throw new SupabaseError("Supabase REST 404", "PGRST205") }) })
    expect(await handleAdminMetrics("admin-token", missing, demo, NOW)).toEqual({ status: 200, body: { state: "not_set_up" } })
    const capped = fakeDb({ audit: vi.fn(async () => ({ rows: [], truncated: true })) })
    const reply = await handleAdminMetrics("admin-token", capped, demo, NOW)
    expect((reply.body as { metrics: { truncated: boolean } }).metrics.truncated).toBe(true)
  })
})

describe("business view: endpoint", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals() })
  const get = (auth = "Bearer admin-token") => new Request("https://platypus.example.test/api/admin-metrics", { headers: { authorization: auth } })

  it("is unavailable without server storage, refuses other methods, and needs a sign-in", async () => {
    vi.stubEnv("SUPABASE_URL", "")
    expect((await adminMetrics(get())).status).toBe(404)
    expect((await adminMetrics(new Request("https://platypus.example.test/api/admin-metrics", { method: "POST" }))).status).toBe(405)
    vi.stubEnv("SUPABASE_URL", "https://fictional-project.supabase.co")
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fictional")
    expect((await adminMetrics(get(""))).status).toBe(401)
  })

  it("checks the operator list before reading any club", async () => {
    vi.stubEnv("SUPABASE_URL", "https://fictional-project.supabase.co")
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fictional")
    const fetcher = vi.fn(async (url: string) => url.includes("/auth/v1/user")
      ? Response.json({ id: "someone", email: "someone@example.test", email_confirmed_at: "2026-12-01T00:00:00Z" })
      : Response.json([]))
    vi.stubGlobal("fetch", fetcher)
    const res = await adminMetrics(get())
    expect(res.status).toBe(403)
    expect(fetcher.mock.calls.some(([url]) => String(url).includes("/rest/v1/clubs"))).toBe(false)
  })
})
