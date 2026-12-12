// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import type { Context } from "@netlify/functions"
import clubFunction from "../../netlify/functions/club.mts"
import { seedDemo } from "../data/seed"
import { supabaseClubDb, supabaseConfig } from "../../netlify/lib/supabase.mts"
import type { DemoState } from "../data/types"

// The Supabase REST adapter behind /api/club/* (server migration step 1), against a recorded fetch.
const URL_ = "https://abcdefghijklmnopqrst.supabase.co"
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
const header = (call: Call, name: string) => (call.init.headers as Record<string, string>)[name]

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe("Supabase club adapter", () => {
  it("needs a Supabase address and a server key", () => {
    const env = (values: Record<string, string>) => (name: string) => values[name]
    expect(supabaseConfig(env({}))).toBeNull()
    expect(supabaseConfig(env({ SUPABASE_URL: "https://evil.example.com", SUPABASE_SECRET_KEY: "k" }))).toBeNull()
    expect(supabaseConfig(env({ SUPABASE_URL: `${URL_}/`, SUPABASE_SECRET_KEY: " sb_secret_x " }))).toEqual({ url: URL_, key: "sb_secret_x" })
    expect(supabaseConfig(env({ SUPABASE_URL: URL_, SUPABASE_SERVICE_ROLE_KEY: "eyJlegacy" }))?.key).toBe("eyJlegacy")
  })

  it("sends a new secret key only as apikey, and a legacy key also as the bearer", async () => {
    let calls = recordFetch([[]])
    await supabaseClubDb({ url: URL_, key: "sb_secret_x" }).membership("u1", "c1")
    expect(header(calls[0], "apikey")).toBe("sb_secret_x")
    expect(header(calls[0], "authorization")).toBeUndefined()
    calls = recordFetch([[]])
    await supabaseClubDb({ url: URL_, key: "eyJlegacy" }).membership("u1", "c1")
    expect(header(calls[0], "authorization")).toBe("Bearer eyJlegacy")
  })

  it("reads a lead's backup records: creation time, seats with sign-in emails, and history pages oldest first", async () => {
    const calls = recordFetch([
      [{ created_at: "2026-12-01T00:00:00Z" }],
      [{ user_id: "u1", person_id: "p1", is_admin: true, joined_at: "2026-12-01T00:00:00Z" }, { user_id: "u2", person_id: "p2", is_admin: false, joined_at: null }],
      { id: "u1", email: "lead@example.test" }, new Response("{}", { status: 404 }),
      [{ created_at: "2026-12-01T00:00:00Z", kind: "club_created", person_id: "p1", detail: {} }],
    ])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" })
    expect(await db.clubExportRecords!("c1")).toEqual({ createdAt: "2026-12-01T00:00:00Z", accountEmails: true, members: [
      { personId: "p1", isAdmin: true, joinedAt: "2026-12-01T00:00:00Z", accountEmail: "lead@example.test" },
      { personId: "p2", isAdmin: false, joinedAt: null, accountEmail: null },
    ] })
    expect(calls[0].url).toBe(`${URL_}/rest/v1/clubs?select=created_at&id=eq.c1`)
    expect(calls[1].url).toBe(`${URL_}/rest/v1/club_members?select=user_id,person_id,is_admin,joined_at&club_id=eq.c1&order=joined_at.asc`)
    expect(calls.slice(2, 4).map(call => call.url).sort()).toEqual([`${URL_}/auth/v1/admin/users/u1`, `${URL_}/auth/v1/admin/users/u2`])
    expect(header(calls[2], "apikey")).toBe("sb_secret_x")
    // A slow Auth read is cut short, so the backup still answers within the function's time limit.
    expect(calls[2].init.signal).toBeInstanceOf(AbortSignal)
    expect(await db.clubHistory!("c1", 1000)).toHaveLength(1)
    expect(calls[4].url).toBe(`${URL_}/rest/v1/audit_events?select=created_at,kind,person_id,detail&club_id=eq.c1&order=created_at.asc,id.asc&limit=1000&offset=1000`)
  })

  it("checks a person's token with Supabase Auth and treats 401 as signed out", async () => {
    const calls = recordFetch([{ id: "u1", email: "a@example.test" }, new Response("{}", { status: 401 })])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" })
    expect(await db.userFromToken("tok")).toEqual({ id: "u1", email: "a@example.test" })
    expect(calls[0].url).toBe(`${URL_}/auth/v1/user`)
    expect(header(calls[0], "authorization")).toBe("Bearer tok")
    expect(await db.userFromToken("expired")).toBeNull()
  })

  it("joins the verified account membership to its initial state or lightweight version fields", async () => {
    const member = { club_id: "c1", person_id: "p1", is_admin: true }
    const club = { id: "c1", name: "Fictional Guild", version: 9, timezone: "America/Phoenix", state: { today: "2026-12-07", nodes: [] } }
    const meta = { version: 9, timezone: "America/Phoenix", today: "2026-12-07" }
    const calls = recordFetch([[{ ...member, clubs: club }], [{ ...member, clubs: meta }]])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" })
    expect(await db.bootstrapMemberships!("u1")).toEqual([{ ...member, club }])
    expect(await db.memberClubVersion!("u1", "c1")).toEqual({ ...member, club: meta })
    expect(calls[0].url).toContain("clubs!inner(id,name,invite_code,state,version,timezone)")
    expect(calls[0].url).toContain("user_id=eq.u1")
    expect(calls[1].url).toContain("clubs!inner(version,timezone,today:state->>today)")
    expect(calls[1].url).toContain("user_id=eq.u1&club_id=eq.c1")
  })

  it("reads assembled data through one service request and keeps the heartbeat lightweight", async () => {
    const member = { club_id: "c1", person_id: "p1", is_admin: true }
    const club = { id: "c1", name: "Fictional Guild", version: 9, timezone: "America/Phoenix", state: { today: "2026-12-07", nodes: [{ id: "restored-task" }] } }
    const meta = { version: 9, timezone: "America/Phoenix", today: "2026-12-07" }
    const calls = recordFetch([[{ ...member, club }], club, club, [{ ...member, clubs: meta }]])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" }, { assembledStorage: true })
    expect(await db.bootstrapMemberships!("u1")).toEqual([{ ...member, club }])
    expect(await db.loadClub("c1")).toEqual(club)
    expect(await db.clubByInvite("invite")).toEqual(club)
    expect(await db.memberClubVersion!("u1", "c1")).toEqual({ ...member, club: meta })
    expect(calls.slice(0, 3).map(c => [c.url, c.init.method, JSON.parse(String(c.init.body))])).toEqual([
      [`${URL_}/rest/v1/rpc/club_workspace_for_member`, "POST", { p_user: "u1" }],
      [`${URL_}/rest/v1/rpc/club_workspace_by_id`, "POST", { p_club: "c1" }],
      [`${URL_}/rest/v1/rpc/club_workspace_by_invite`, "POST", { p_invite: "invite" }],
    ])
    expect(calls[3].url).toContain("clubs!inner(version,timezone,today:state->>today)")
  })

  it("fails closed when a deployment opts into an unavailable migration", async () => {
    const calls = recordFetch([new Response(JSON.stringify({ code: "PGRST202" }), { status: 404 })])
    vi.stubEnv("PLATYPUS_STORAGE_READS", "assembled")
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" })
    await expect(db.loadClub("c1")).rejects.toThrow("Supabase REST 404")
    expect(calls).toHaveLength(1)
  })

  it("fails closed if the legacy adapter receives a compact club", async () => {
    const club = { id: "c1", name: "Fictional Guild", version: 9, timezone: "America/Phoenix", state: { today: "2026-12-07" } }
    recordFetch([[club]])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" }, { assembledStorage: false })
    await expect(db.loadClub("c1")).rejects.toThrow("Club storage requires assembled reads")
  })

  it("returns a terminal refusal for a normalized document rejected as invalid data", async () => {
    vi.stubEnv("SUPABASE_URL", URL_)
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_x")
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-07T19:00:00Z"))
    const state = seedDemo("2026-12-07", "v2")
    const id = "aaaaaaaa-0000-4000-8000-000000000001"
    const club = { id, state, version: 1, name: "Fictional Guild", timezone: "America/Phoenix" }
    recordFetch([{ id: "u1", email: "officer@example.test" }, [{ club_id: id, person_id: state.viewerId, is_admin: true }], [club],
      new Response(JSON.stringify({ code: "22023" }), { status: 400 })])
    const reply = await clubFunction(new Request(`${URL_}/api/club/actions`, {
      method: "POST", headers: { authorization: `Bearer ${"x".repeat(32)}`, "content-type": "application/json" },
      body: JSON.stringify({ clubId: id, expectedPersonId: state.viewerId, actions: [{ type: "saveClubProfile", profile: { name: "Another fictional name" } }] }),
    }))
    expect(reply.status).toBe(400)
    expect(await reply.json()).toMatchObject({ ok: false, reason: "invalid" })
  })

  it("turns off both test switches in the production function context", async () => {
    vi.stubEnv("SUPABASE_URL", URL_)
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_x")
    vi.stubEnv("PLATYPUS_TEST_TOOLS", "on")
    vi.stubEnv("PLATYPUS_TEST_VIEW_AS", "on")
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date("2026-12-07T19:00:00Z"))
    const state = seedDemo("2026-12-07", "v2")
    const id = "aaaaaaaa-0000-4000-8000-000000000001"
    const row = { id, name: "Fictional Guild", version: 1, is_test: true, timezone: "America/Phoenix", state }
    const membership = { club_id: id, person_id: state.viewerId, is_admin: true, clubs: row }
    const auth = { id: "u1", email: "officer@example.test" }
    const calls = recordFetch([auth, [membership], auth, [membership]])
    const request = () => new Request("https://launch.example.test/api/club/bootstrap", {
      headers: { authorization: "Bearer fictional-auth-token-for-tests" },
    })
    const context = (deploy: string) => ({ deploy: { context: deploy } }) as Context

    const production = await (await clubFunction(request(), context("production"))).json()
    const preview = await (await clubFunction(request(), context("deploy-preview"))).json()
    expect(production.snapshot).not.toHaveProperty("testViewAs")
    expect(production.snapshot).not.toHaveProperty("testTools")
    expect(preview.snapshot).toMatchObject({ testViewAs: true, testTools: true })
    expect(calls[1].url).not.toContain("is_test")
    expect(calls[3].url).toContain("is_test")
  })

  it("requests scoped pages from the history RPC and falls back only when the schema is missing", async () => {
    const absent = new Response(JSON.stringify({ code: "PGRST202" }), { status: 404 })
    const forbidden = new Response(JSON.stringify({ code: "42501" }), { status: 403 })
    const found = { ownerId: "p1", authority: { people: [], roles: [] }, revision: 2, anchorFound: true, entries: [], file: null }
    const calls = recordFetch([found, absent, forbidden])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" })
    const read = { nodeId: "history-task", revision: 2, scope: "stamp", after: "submission-1" }
    expect(await db.taskSubmissionSource!("u1", "c1", read)).toEqual(found)
    expect(calls[0].url).toBe(`${URL_}/rest/v1/rpc/club_task_submission_history`)
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      p_user: "u1", p_club: "c1", p_node: "history-task", p_revision: 2, p_actor: null, p_after: "submission-1", p_submission: null, p_file: null,
    })
    expect(await db.taskSubmissionSource!("u1", "c1", read)).toBeUndefined()
    await expect(db.taskSubmissionSource!("u1", "c1", read)).rejects.toThrow("Supabase REST 403")
  })

  it("saves through the database function with the version and an audit note (compare and swap)", async () => {
    const calls = recordFetch([5, null])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" })
    const state = { org: { name: "Guild" } } as DemoState
    const audit = { userId: "u1", personId: "p1", actions: ["saveProfile", "toggleStep"] }
    expect(await db.saveClub("c1", 4, state, "Guild", audit)).toBe(true)
    expect(calls[0].url).toBe(`${URL_}/rest/v1/rpc/save_club`)
    expect(calls[0].init.method).toBe("POST")
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ p_club: "c1", p_from: 4, p_state: state, p_name: "Guild", p_actor: "u1", p_person: "p1", p_actions: ["saveProfile", "toggleStep"] })
    expect(await db.saveClub("c1", 4, state, "Guild", audit)).toBe(false)
  })

  it("sends the acted-as seat to save_club only during test-mode member switching", async () => {
    const calls = recordFetch([6])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" })
    const state = { org: { name: "Guild" } } as DemoState
    expect(await db.saveClub("c1", 5, state, "Guild", { userId: "u1", personId: "p1", actions: ["setAi"], actingAs: "p2" })).toBe(true)
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ p_actor: "u1", p_person: "p1", p_acting_as: "p2" })
  })

  it("reads memberships with the club name, and runs create and join through the database functions", async () => {
    const calls = recordFetch([[{ club_id: "c1", person_id: "p1", is_admin: true, clubs: { name: "Guild" } }], [{ club_id: "c9", club_version: 1 }], [{ club_id: "c9", outcome: "seat_taken" }]])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" })
    expect(await db.memberships("u1")).toEqual([{ club_id: "c1", person_id: "p1", is_admin: true, name: "Guild" }])
    expect(await db.createClub("u1", "Guild", "inv", "p1", {} as DemoState)).toEqual({ outcome: "created", clubId: "c9" })
    expect(calls[1].url).toBe(`${URL_}/rest/v1/rpc/create_club`)
    expect(await db.joinClub("u2", "inv", "p2")).toBe("seat_taken")
  })

  it("passes on the one-club-per-account refusals from create_club and join_club", async () => {
    recordFetch([
      [{ club_id: "c9", club_version: 1, outcome: "created" }],
      [{ club_id: null, club_version: null, outcome: "already_in_other_club" }],
      [{ club_id: "c9", outcome: "already_in_other_club" }],
      [{ club_id: "c9", outcome: "already_member" }],
      [{ club_id: "c9", outcome: "something_else" }],
    ])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" })
    expect(await db.createClub("u1", "Guild", "inv", "p1", {} as DemoState)).toEqual({ outcome: "created", clubId: "c9" })
    expect(await db.createClub("u1", "Guild", "inv", "p1", {} as DemoState)).toEqual({ outcome: "already_in_other_club" })
    expect(await db.joinClub("u1", "inv", "p2")).toBe("already_in_other_club")
    expect(await db.joinClub("u1", "inv", "p2")).toBe("already_member")
    await expect(db.joinClub("u1", "inv", "p2")).rejects.toThrow("join_club returned no outcome")
  })

  it("fails without passing Supabase's own error text on", async () => {
    recordFetch([new Response("relation secret_table does not exist", { status: 500 })])
    await expect(supabaseClubDb({ url: URL_, key: "sb_secret_x" }).loadClub("c1")).rejects.toThrow("Supabase REST 500")
  })

  it("reads is_test only while the test tools are on, so a database without the test migration keeps working", async () => {
    let calls = recordFetch([[]])
    await supabaseClubDb({ url: URL_, key: "sb_secret_x" }).loadClub("c1")
    expect(calls[0].url).toBe(`${URL_}/rest/v1/clubs?select=id,name,invite_code,state,version,timezone&id=eq.c1`)
    calls = recordFetch([[], []])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" }, { testTools: true })
    await db.loadClub("c1")
    await db.clubByInvite("inv")
    expect(calls.map(c => c.url)).toEqual([
      `${URL_}/rest/v1/clubs?select=id,name,invite_code,state,version,timezone,is_test&id=eq.c1`,
      `${URL_}/rest/v1/clubs?select=id,name,invite_code,state,version,timezone,is_test&invite_code=eq.inv`,
    ])
  })

  it("saves a test tool's change through save_club_test_change, which backs up and audits in one transaction", async () => {
    const calls = recordFetch([7, null])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" }, { testTools: true })
    const state = { org: { name: "Guild" } } as DemoState
    expect(await db.saveTestChange("c1", 6, state, "Guild", { userId: "u1", personId: "p1", tool: "clock", date: "2026-12-10" })).toBe(true)
    expect(calls[0].url).toBe(`${URL_}/rest/v1/rpc/save_club_test_change`)
    expect(JSON.parse(String(calls[0].init.body))).toEqual({ p_club: "c1", p_from: 6, p_state: state, p_name: "Guild", p_actor: "u1", p_person: "p1", p_tool: "clock", p_date: "2026-12-10" })
    expect(await db.saveTestChange("c1", 6, state, "Guild", { userId: "u1", personId: "p1", tool: "reset" })).toBe(false)
    expect(JSON.parse(String(calls[1].init.body))).toMatchObject({ p_tool: "reset", p_date: null })
  })
})
