import { afterEach, describe, expect, it, vi } from "vitest"
import { AUTH_STORAGE_KEY, SIGN_IN_DAYS, createAuth, lapsed, signedInAt } from "./auth"
import { serverCopy } from "./copy"

const DAY = 24 * 60 * 60 * 1000
const config = { url: "https://fictional.supabase.co", publishableKey: "sb_publishable_test" }
const part = (o: object) => btoa(JSON.stringify(o)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
/** A fictional access token whose sign-in (amr) happened `signedInMsAgo` ago. */
const token = (signedInMsAgo: number, n = 0) => {
  const now = Math.floor(Date.now() / 1000)
  return `${part({ alg: "HS256", typ: "JWT" })}.${part({ sub: "user-1", exp: now + 3600, iat: now, n, amr: [{ method: "password", timestamp: Math.floor((Date.now() - signedInMsAgo) / 1000) }] })}.signature`
}
let issued = 0
const session = (signedInMsAgo = 0) => {
  issued += 1
  return {
    access_token: token(signedInMsAgo, issued), token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: `fictional-refresh-${issued}`, user: { id: "user-1", aud: "authenticated", email: "officer@example.org", app_metadata: {}, user_metadata: {}, created_at: "2026-12-01T00:00:00Z" },
  }
}
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })

afterEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.unstubAllGlobals()
})

describe("sign-in length", () => {
  it("reads the sign-in time that token renewals keep", () => {
    expect(signedInAt(token(2 * DAY))).toBeGreaterThan(Date.now() - 2 * DAY - 2000)
    expect(signedInAt("not-a-token")).toBeNull()
    expect(lapsed(token((SIGN_IN_DAYS - 1) * DAY))).toBe(false)
    expect(lapsed(token((SIGN_IN_DAYS + 1) * DAY))).toBe(true)
  })

  it(`signs a session out ${SIGN_IN_DAYS} days after its sign-in and says why`, async () => {
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session((SIGN_IN_DAYS + 1) * DAY)))
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }))
    vi.stubGlobal("fetch", fetcher)
    const auth = createAuth(config)

    const started = await auth.start()

    expect(started).toMatchObject({ signedIn: false, linkError: serverCopy.signIn.lapsed })
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull()
    expect(await auth.token()).toBeNull()
  })

  it("keeps a session that is within its sign-in days", async () => {
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session((SIGN_IN_DAYS - 1) * DAY)))
    vi.stubGlobal("fetch", vi.fn())
    const auth = createAuth(config)

    expect(await auth.start()).toMatchObject({ signedIn: true, linkError: null })
    expect(await auth.token()).toMatch(/\.signature$/)
  })
})

describe("token renewal", () => {
  it("keeps the session when another renewal replaced the tokens while this one was on its way", async () => {
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session()))
    const fromOtherRenewal = session()
    vi.stubGlobal("fetch", vi.fn(async () => {
      // Another tab (or this tab's own timer) saves its renewed session first; auth-js then drops this renewal's result.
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
