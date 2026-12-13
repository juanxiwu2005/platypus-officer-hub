// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import { ClubApiError, clubApi } from "./api"

// Server mode stays signed in: an expired token is refreshed and the request sent again, so only a 401 on a fresh token, or a
// session that is gone, reaches the screens as "sign in again". A refresh that cannot reach Supabase is a network error.
const ok = (body: unknown) => new Response(JSON.stringify({ ok: true, ...body as object }), { status: 200 })
const unauthorized = () => new Response(JSON.stringify({ ok: false, reason: "signin", message: "Sign in again to continue." }), { status: 401 })
const previewLocked = () => new Response("<html>Login Redirect</html>", { status: 401, headers: { "content-type": "text/html" } })
const tokenFor = (sessionId: string, version: number) => `header.${btoa(JSON.stringify({ session_id: sessionId, version }))}.signature`

function stub(...answers: Response[]) {
  const seen: { url: string; auth: string | null }[] = []
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    seen.push({ url, auth: new Headers(init.headers).get("authorization") })
    return answers.shift() ?? ok({})
  }))
  return seen
}

afterEach(() => { vi.unstubAllGlobals() })

describe("clubApi", () => {
  it("distinguishes preview access from an expired Platypus session, even for anonymous seats", async () => {
    const seen = stub(previewLocked(), new Response(JSON.stringify({ reason: "signin" }), { status: 401 }))
    const refresh = vi.fn(async () => "ok" as const)
    await expect(clubApi(async () => "fixture-token", "/api/club", refresh).me()).rejects.toMatchObject({ reason: "locked", status: 401 })
    const seats = clubApi(async () => null, "/api/club", refresh).seats("12345678-1234-4234-8234-123456789abc")
    await expect(seats).rejects.toMatchObject({ reason: "locked", status: 401 })
    expect(seen).toHaveLength(2)
    expect(refresh).not.toHaveBeenCalled()
  })

  it("keeps the session if the preview denies the request after a genuine token refresh", async () => {
    const seen = stub(unauthorized(), previewLocked())
    const refresh = vi.fn(async () => "ok" as const)
    await expect(clubApi(async () => "fixture-token", "/api/club", refresh).me()).rejects.toMatchObject({ reason: "locked", status: 401 })
    expect(seen).toHaveLength(2)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("refreshes the token once after a 401 and sends the request again", async () => {
    const seen = stub(unauthorized(), ok({ userId: "u", email: null, clubs: [] }))
    const before = tokenFor("fictional-session", 1), after = tokenFor("fictional-session", 2)
    let token = before
    const refresh = vi.fn(async () => { token = after; return "ok" as const })
    const me = await clubApi(async () => token, "/api/club", refresh).me()
    expect(me.clubs).toEqual([])
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenCalledWith(before)
    expect(seen.map(s => s.auth)).toEqual([`Bearer ${before}`, `Bearer ${after}`])
  })

  it.each([tokenFor("different-session", 1), null])("does not replay a write if the original session is replaced or cleared (%s)", async next => {
    const before = tokenFor("fictional-session", 1)
    let token: string | null = before
    const seen = stub(unauthorized())
    const refresh = vi.fn(async () => { token = next; return "ok" as const })
    const api = clubApi(async () => token, "/api/club", refresh)

    await expect(api.actions("club-id", [{ type: "setAi", enabled: false }], undefined, { expectedPersonId: "seat-id" })).rejects.toMatchObject({ reason: "signin", status: 401 })
    expect(seen.map(request => request.auth)).toEqual([`Bearer ${before}`])
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("reports sign-in only when the fresh token is refused too, or the session is gone", async () => {
    stub(unauthorized(), unauthorized())
    const twice = clubApi(async () => "token-aaaaaaaaaaaaaaaaaaaa", "/api/club", async () => "ok")
    await expect(twice.me()).rejects.toMatchObject({ reason: "signin", status: 401 })
    stub(unauthorized())
    const gone = clubApi(async () => "token-aaaaaaaaaaaaaaaaaaaa", "/api/club", async () => "gone")
    await expect(gone.me()).rejects.toMatchObject({ reason: "signin" })
  })

  it("treats a refresh that cannot reach Supabase as a network error, not a sign-out", async () => {
    const seen = stub()
    const api = clubApi(async () => null, "/api/club", async () => "offline")
    const e = await api.me().catch(err => err as ClubApiError)
    expect(e).toBeInstanceOf(ClubApiError)
    expect((e as ClubApiError).reason).toBe("network")
    expect(seen).toEqual([])
  })

  it("bootstraps with the authenticated request and a remembered club hint", async () => {
    const seen = stub(ok({ email: "officer@example.test", snapshot: null }))
    const api = clubApi(async () => "token-aaaaaaaaaaaaaaaaaaaa")
    expect(await api.bootstrap("remembered club")).toEqual({ ok: true, email: "officer@example.test", snapshot: null })
    expect(seen).toEqual([{ url: "/api/club/bootstrap?club=remembered%20club", auth: "Bearer token-aaaaaaaaaaaaaaaaaaaa" }])
  })

  it("does not refresh credentials or send a second request after a startup request is cancelled", async () => {
    const controller = new AbortController()
    const refresh = vi.fn(async () => "ok" as const)
    const fetcher = vi.fn(async () => { controller.abort(); return unauthorized() })
    vi.stubGlobal("fetch", fetcher)
    const api = clubApi(async () => "token-aaaaaaaaaaaaaaaaaaaa", "/api/club", refresh)
    await expect(api.bootstrap(undefined, controller.signal)).rejects.toMatchObject({ reason: "network" })
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(refresh).not.toHaveBeenCalled()
  })

  it.each([400, 413])("treats a permanent HTTP %i write refusal as invalid even without a club reason", async status => {
    stub(new Response(JSON.stringify({ error: "bad_request", message: "Request is too large." }), { status }))
    const api = clubApi(async () => "token-aaaaaaaaaaaaaaaaaaaa")
    await expect(api.actions("club-id", [{ type: "setAi", enabled: false }], undefined, { expectedPersonId: "seat-id" })).rejects.toMatchObject({ reason: "invalid", status })
  })

  it("reads the open seats without a token", async () => {
    const seen = stub(ok({ club: "Fictional Guild", seats: [] }))
    const refresh = vi.fn(async () => "gone" as const)
    const seats = await clubApi(async () => null, "/api/club", refresh).seats("12345678-1234-4234-8234-123456789abc")
    expect(seats.club).toBe("Fictional Guild")
    expect(seen).toEqual([{ url: "/api/club/seats?invite=12345678-1234-4234-8234-123456789abc", auth: null }])
    expect(refresh).not.toHaveBeenCalled()
  })

  it("uploads file bytes without a filename in the URL and accepts only a download response", async () => {
    const payload = new Blob(["fictional"])
    const attachment = { id: "aaaaaaaa-0000-4000-8000-000000000001", name: "club note.txt", size: payload.size, storage: "club" as const }
    const headers = { "content-type": "application/octet-stream", "content-disposition": "attachment" }
    const fetcher = vi.fn(async (_url: string, options: RequestInit) =>
      options.method === "POST" ? ok({ attachment }) : new Response(payload, { headers }))
    vi.stubGlobal("fetch", fetcher)
    const api = clubApi(async () => "token-aaaaaaaaaaaaaaaaaaaa")
    expect(await api.uploadTaskFile!("club", "task", 2, attachment, payload)).toEqual(attachment)
    const [requestUrl, params] = fetcher.mock.calls[0]
    expect(requestUrl).not.toContain("note")
    expect(new Headers(params.headers).get("x-task-file-name")).toBe("club%20note.txt")
    expect(params.body).toBe(payload)
    expect(await (await api.downloadTaskFile!("club", "task", attachment.id)).text()).toBe("fictional")
    fetcher.mockResolvedValueOnce(new Response("<html>Sign in</html>", { headers: { "content-type": "text/html" } }))
    await expect(api.downloadTaskFile!("club", "task", attachment.id)).rejects.toMatchObject({ reason: "unavailable" })
  })

  it("posts the test tools to /test/<tool> with the club and, for the clock, the date", async () => {
    const bodies: unknown[] = []
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      bodies.push({ url, method: init.method, body: JSON.parse(String(init.body)) })
      return ok({ snapshot: {} })
    }))
    const api = clubApi(async () => "token-aaaaaaaaaaaaaaaaaaaa")
    const club = "aaaaaaaa-0000-4000-8000-000000000001"
    await api.test("reset", club)
    await api.test("clock", club, "2026-12-10", "test-member")
    expect(bodies).toEqual([
      { url: "/api/club/test/reset", method: "POST", body: { clubId: club } },
      { url: "/api/club/test/clock", method: "POST", body: { clubId: club, date: "2026-12-10", actAs: "test-member" } },
    ])
  })
})
