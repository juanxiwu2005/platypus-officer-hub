// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import { supabaseClubDb, supabaseConfig } from "../../netlify/lib/supabase.mts"
import type { DemoState } from "../data/types"

// The Supabase REST adapter behind /api/club/* (server migration step 1), against a recorded fetch.
const URL_ = "https://kvfekliclfnxfszgkspb.supabase.co"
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

afterEach(() => vi.unstubAllGlobals())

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

  it("checks a person's token with Supabase Auth and treats 401 as signed out", async () => {
    const calls = recordFetch([{ id: "u1", email: "a@example.test" }, new Response("{}", { status: 401 })])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" })
    expect(await db.userFromToken("tok")).toEqual({ id: "u1", email: "a@example.test" })
    expect(calls[0].url).toBe(`${URL_}/auth/v1/user`)
    expect(header(calls[0], "authorization")).toBe("Bearer tok")
    expect(await db.userFromToken("expired")).toBeNull()
  })

  it("saves with the version in the filter (compare and swap)", async () => {
    const calls = recordFetch([[{ id: "c1" }], []])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" })
    const state = { org: { name: "Guild" } } as DemoState
    expect(await db.saveClub("c1", 4, state, "Guild")).toBe(true)
    expect(calls[0].url).toBe(`${URL_}/rest/v1/clubs?id=eq.c1&version=eq.4&select=id`)
    expect(calls[0].init.method).toBe("PATCH")
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ version: 5, name: "Guild", state })
    expect(await db.saveClub("c1", 4, state, "Guild")).toBe(false)
  })

  it("reads memberships with the club name, and runs create and join through the database functions", async () => {
    const calls = recordFetch([[{ club_id: "c1", person_id: "p1", is_admin: true, clubs: { name: "Guild" } }], [{ club_id: "c9", club_version: 1 }], [{ club_id: "c9", outcome: "seat_taken" }]])
    const db = supabaseClubDb({ url: URL_, key: "sb_secret_x" })
    expect(await db.memberships("u1")).toEqual([{ club_id: "c1", person_id: "p1", is_admin: true, name: "Guild" }])
    expect(await db.createClub("u1", "Guild", "inv", "p1", {} as DemoState)).toBe("c9")
    expect(calls[1].url).toBe(`${URL_}/rest/v1/rpc/create_club`)
    expect(await db.joinClub("u2", "inv", "p2")).toBe("seat_taken")
  })

  it("fails without passing Supabase's own error text on", async () => {
    recordFetch([new Response("relation secret_table does not exist", { status: 500 })])
    await expect(supabaseClubDb({ url: URL_, key: "sb_secret_x" }).loadClub("c1")).rejects.toThrow("Supabase REST 500")
  })
})
