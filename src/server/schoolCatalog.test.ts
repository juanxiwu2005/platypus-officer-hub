// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import catalog, { config } from "../../netlify/functions/school-catalog.mts"
import { resetRateLimit } from "../../netlify/lib/http.mts"

const clubId = "1d34f04a-5baa-4978-b879-fea8ce556ec9"
const otherClubId = "1daa910e-1ff9-4d66-8b59-0ab1a0098486"
const accountId = "eba60dff-325c-4f18-a134-551e3591d648"
const token = "fixture-session-token-001"
const base = "https://fixture.supabase.co"
const request = (id = clubId, access = token): Request => new Request("https://example.org/api/club/catalog?club=" + id + "&user=" + otherClubId, {
  headers: access ? { authorization: "Bearer " + access } : {},
})

describe("club-scoped school catalog reader", () => {
  beforeEach(() => {
    vi.stubEnv("SUPABASE_URL", base)
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture")
    resetRateLimit()
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  it("authenticates the caller before asking for its club binding and keeps the payload separate from scheduling", async () => {
    const bound = { status: "bound", school: { slug: "fictional-school" }, rulePack: { revision: "v1", rules: [{ id: "R01" }] } }
    const fetchRequests = vi.fn().mockResolvedValueOnce(Response.json({ id: accountId, email: "unpublished@example.org" })).mockResolvedValueOnce(Response.json(bound))
    vi.stubGlobal("fetch", fetchRequests)
    const res = await catalog(request())
    expect(config.path).toBe("/api/club/catalog")
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(await res.json()).toEqual({ ok: true, clubId, catalog: bound, appliesToScheduling: false })
    expect(fetchRequests.mock.calls[0]).toEqual([base + "/auth/v1/user", { headers: { apikey: "sb_secret_fixture", authorization: "Bearer " + token } }])
    const [rpcUrl, rpcRequest] = fetchRequests.mock.calls[1]
    expect(rpcUrl).toBe(base + "/rest/v1/rpc/read_club_school_catalog")
    expect(JSON.parse(rpcRequest.body)).toEqual({ p_user: accountId, p_club: clubId })
  })

  it("distinguishes an unbound member from an ineligible club", async () => {
    const fetchRequests = vi.fn().mockResolvedValueOnce(Response.json({ id: accountId })).mockResolvedValueOnce(Response.json({ status: "unbound" }))
      .mockResolvedValueOnce(Response.json({ id: accountId })).mockResolvedValueOnce(Response.json(null))
    vi.stubGlobal("fetch", fetchRequests)
    const unbound = await catalog(request())
    expect(await unbound.json()).toMatchObject({ ok: true, catalog: { status: "unbound" }, appliesToScheduling: false })
    const ineligible = await catalog(request(otherClubId))
    expect(ineligible.status).toBe(403)
    expect(await ineligible.json()).toMatchObject({ ok: false, reason: "not_member" })
  })

  it("refuses invalid method, invalid club id and missing or rejected session without a catalog query", async () => {
    const fetchRequests = vi.fn().mockResolvedValueOnce(Response.json({}, { status: 401 }))
    vi.stubGlobal("fetch", fetchRequests)
    const url = request().url
    expect((await catalog(new Request(url, { method: "POST" }))).status).toBe(405)
    expect((await catalog(request("fictional-id"))).status).toBe(400)
    expect((await catalog(request(clubId, ""))).status).toBe(401)
    expect(fetchRequests).not.toHaveBeenCalled()
    expect((await catalog(request())).status).toBe(401)
    expect(fetchRequests).toHaveBeenCalledTimes(1)
  })

  it("keeps startup independent of the optional migration and reports an unavailable catalog privately", async () => {
    const fetchRequests = vi.fn().mockResolvedValueOnce(Response.json({ id: accountId })).mockResolvedValueOnce(
      Response.json({ code: "PGRST202", message: "Fictional private Supabase error" }, { status: 404 }),
    )
    vi.stubGlobal("fetch", fetchRequests)
    const res = await catalog(request())
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ ok: false, reason: "unavailable", message: "The school catalog is unavailable." })
  })
})
