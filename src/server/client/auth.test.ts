import { afterEach, describe, expect, it, vi } from "vitest"
import { AUTH_STORAGE_KEY, createAuth } from "./auth"

const config = { url: "https://fictional.supabase.co", publishableKey: "sb_publishable_test" }
const part = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
let issued = 0
/** A fictional saved session; each one has its own access token. */
const session = () => {
  issued += 1
  const now = Math.floor(Date.now() / 1000)
  const access = `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: "user-1", exp: now + 3600, iat: now, n: issued, session_id: "session-1" })}.signature`
  return {
    access_token: access, token_type: "bearer", expires_in: 3600, expires_at: now + 3600,
    refresh_token: `fictional-refresh-${issued}`, user: { id: "user-1", aud: "authenticated", email: "officer@example.org", app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" },
  }
}
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })

afterEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.unstubAllGlobals()
})

describe("token renewal", () => {
  it("keeps the session when another renewal replaced the tokens while this one was on its way", async () => {
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session()))
    const fromOtherRenewal = session()
    vi.stubGlobal("fetch", vi.fn(async () => {
      // Another tab (or this tab's own timer) saves its renewed session first; auth-js then discards this renewal's result.
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(fromOtherRenewal))
      return json(session())
    }))
    const auth = createAuth(config)
    await auth.start()

    expect(await auth.refresh()).toBe("ok")
    expect(await auth.token()).toBe(fromOtherRenewal.access_token)
  })

  it("reports a session with nothing saved as gone", async () => {
    vi.stubGlobal("fetch", vi.fn())
    const auth = createAuth(config)
    await auth.start()

    expect(await auth.refresh()).toBe("gone")
  })
})
