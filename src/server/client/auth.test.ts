import { AuthRefreshDiscardedError } from "@supabase/auth-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import { createAuth } from "./auth"

const sdk = vi.hoisted(() => ({ refreshSession: vi.fn(), getSession: vi.fn() }))

vi.mock("@supabase/auth-js", async original => ({
  ...await original<typeof import("@supabase/auth-js")>(),
  AuthClient: class {
    refreshSession = sdk.refreshSession
    getSession = sdk.getSession
    onAuthStateChange() {}
  },
}))

const config = { url: "https://fictional.supabase.co", publishableKey: "sb_publishable_test" }
const discarded = () => ({ data: { session: null }, error: new AuthRefreshDiscardedError() })
const token = (id: string, version: number) => `header.${btoa(JSON.stringify({ session_id: id, version }))}.signature`

afterEach(() => { vi.resetAllMocks(); window.localStorage.clear(); window.sessionStorage.clear() })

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
