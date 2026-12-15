// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest"
import pilotAnalytics from "../../netlify/functions/pilot-analytics.mts"

const userId = "00000000-0000-4000-8000-000000000001"
const usage = (token?: string) => new Request("https://club.example.test/api/pilot-analytics?view=usage", {
  headers: token ? { authorization: `Bearer ${token}` } : {},
})

function switchOn() {
  vi.stubEnv("PLATYPUS_PILOT_ANALYTICS", "on")
  vi.stubEnv("PLATYPUS_PILOT_PSEUDONYM_KEY", "k".repeat(40))
  vi.stubEnv("SUPABASE_URL", "https://fictional.supabase.co")
  vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture")
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("pilot analytics function", () => {
  it("answers \"not started\" while the switch is off, before any token or account check", async () => {
    vi.stubEnv("PLATYPUS_PILOT_ANALYTICS", "")
    vi.stubEnv("PLATYPUS_PILOT_PSEUDONYM_KEY", "k".repeat(40))
    vi.stubEnv("SUPABASE_URL", "https://fictional.supabase.co")
    vi.stubEnv("SUPABASE_SECRET_KEY", "sb_secret_fixture")
    const fetcher = vi.fn<typeof fetch>()
    vi.stubGlobal("fetch", fetcher)
    for (const request of [usage(), usage("fixture-token")]) {
      const response = await pilotAnalytics(request)
      expect(response.status).toBe(404)
      expect(await response.json()).toEqual({ message: "Pilot measurement has not been started on this server.", reason: "off" })
    }
    // A switch that is on without a long enough pseudonym key is still off.
    vi.stubEnv("PLATYPUS_PILOT_ANALYTICS", "on")
    vi.stubEnv("PLATYPUS_PILOT_PSEUDONYM_KEY", "short")
    expect(await (await pilotAnalytics(usage("fixture-token"))).json()).toMatchObject({ reason: "off" })
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("asks for sign-in without a token once the switch is on", async () => {
    switchOn()
    const fetcher = vi.fn<typeof fetch>()
    vi.stubGlobal("fetch", fetcher)
    const response = await pilotAnalytics(usage())
    expect(response.status).toBe(401)
    expect(fetcher).not.toHaveBeenCalled()
  })

  it("tells a signed-in account outside the pilot admins that the view is unavailable for this account", async () => {
    switchOn()
    const fetcher = vi.fn<typeof fetch>(async input => {
      const url = String(input)
      if (url.endsWith("/auth/v1/user")) return Response.json({ id: userId, email: "member@members.fixture.edu", email_confirmed_at: "2026-12-01T00:00:00Z" })
      if (url.endsWith("/rpc/pilot_report")) return Response.json(null)
      throw new Error("Unexpected request")
    })
    vi.stubGlobal("fetch", fetcher)
    const response = await pilotAnalytics(usage("fixture-token"))
    expect(response.status).toBe(404)
    expect(await response.json()).toEqual({ message: "Pilot analytics is unavailable for this account." })
    expect(fetcher.mock.calls.map(([url]) => String(url).split("/").at(-1))).toEqual(["user", "pilot_report"])
  })
})
