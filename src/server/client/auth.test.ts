import { AuthRefreshDiscardedError } from "@supabase/auth-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AUTH_STORAGE_KEY, createAuth } from "./auth"
import { SESSION_IDLE_MS } from "./sessionLifetime"

/** `fake`: replace the SDK's refresh and session reads with mocks; false runs the pinned SDK against a stubbed fetch. */
const sdk = vi.hoisted(() => ({ fake: true, refreshSession: vi.fn(), getSession: vi.fn() }))

vi.mock("@supabase/auth-js", async original => {
  const real = await original<typeof import("@supabase/auth-js")>()
  return {
    ...real,
    AuthClient: class extends real.AuthClient {
      constructor(...args: ConstructorParameters<typeof real.AuthClient>) {
        super(...args)
        if (sdk.fake) Object.assign(this, { refreshSession: sdk.refreshSession, getSession: sdk.getSession, onAuthStateChange() {} })
      }
    },
  }
})

const config = { url: "https://fictional.supabase.co", publishableKey: "sb_publishable_test" }
const discarded = () => ({ data: { session: null }, error: new AuthRefreshDiscardedError() })
const token = (id: string, version: number) => `header.${btoa(JSON.stringify({ session_id: id, version }))}.signature`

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
  vi.resetAllMocks()
  vi.unstubAllGlobals()
  sdk.fake = true
  window.localStorage.clear()
  window.sessionStorage.clear()
})

describe("browser auth refresh races", () => {
  it("accepts a concurrent token rotation only for the same named session", async () => {
    const auth = createAuth(config)
    sdk.refreshSession.mockResolvedValue(discarded())
    sdk.getSession.mockResolvedValue({ data: { session: { access_token: token("fictional-session", 2) } }, error: null })

    expect(await auth.refresh(token("fictional-session", 1))).toBe("ok")
    expect(sdk.getSession).toHaveBeenCalledTimes(1)
  })

  it("ends the session when a concurrent sign-out cleared the saved session", async () => {
    const auth = createAuth(config)
    sdk.refreshSession.mockResolvedValue(discarded())
    sdk.getSession.mockResolvedValue({ data: { session: null }, error: null })

    expect(await auth.refresh(token("fictional-session", 1))).toBe("gone")
    expect(sdk.getSession).toHaveBeenCalledTimes(1)
  })

  it("cannot recover an unbound request or a request for a different session", async () => {
    const auth = createAuth(config)
    sdk.refreshSession.mockResolvedValue(discarded())
    sdk.getSession.mockResolvedValue({ data: { session: { access_token: token("other-session", 1) } }, error: null })

    expect(await auth.refresh()).toBe("gone")
    expect(sdk.getSession).not.toHaveBeenCalled()
    expect(await auth.refresh(token("fictional-session", 1))).toBe("gone")
    expect(sdk.getSession).toHaveBeenCalledTimes(1)
  })
})

describe("token renewal with the pinned SDK", () => {
  beforeEach(() => { sdk.fake = false })

  it("keeps the session when another renewal replaced the tokens while this one was on its way", async () => {
    const saved = session()
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(saved))
    const fromOtherRenewal = session()
    vi.stubGlobal("fetch", vi.fn(async () => {
      // Another tab (or this tab's own timer) saves its renewed session first; auth-js then discards this renewal's result.
      window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(fromOtherRenewal))
      return json(session())
    }))
    const auth = createAuth(config)
    await auth.start()

    // The refused request carried the first token; the tokens that replaced it belong to the same session.
    expect(await auth.refresh(saved.access_token)).toBe("ok")
    expect(await auth.token()).toBe(fromOtherRenewal.access_token)
  })

  // Audit A12: past the 14-day limit the sign-in screen showed, but the session and its refresh token stayed in storage.
  it("an idle-expired session is removed from storage", async () => {
    const saved = session()
    window.localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(saved))
    window.localStorage.setItem("platypus.server.sessionActivity", JSON.stringify({ id: "session-1", at: Date.now() - SESSION_IDLE_MS - 1 }))
    const fetcher = vi.fn(async () => new Response(null, { status: 204 }))
    vi.stubGlobal("fetch", fetcher)
    const auth = createAuth(config)
    const signedOut = vi.fn()
    const off = auth.onSignedOut(signedOut)

    const started = await auth.start()

    expect(started.signedIn).toBe(false)
    expect(window.localStorage.getItem(AUTH_STORAGE_KEY)).toBeNull()
    expect(await auth.token()).toBeNull()
    expect(fetcher).toHaveBeenCalledWith(expect.stringContaining("/auth/v1/logout?scope=local"), expect.anything())
    // Ending it at start-up is not a sign-out from an open workspace.
    expect(signedOut).not.toHaveBeenCalled()
    off()
  })

  it("reports a session with nothing saved as gone", async () => {
    vi.stubGlobal("fetch", vi.fn())
    const auth = createAuth(config)
    await auth.start()

    expect(await auth.refresh()).toBe("gone")
  })
})
