import { afterEach, describe, expect, it, vi } from "vitest"
import { isProductionBuild, previewLocked } from "../lib/previewAccess"

// F-23: on Preview 24 the Netlify team login expired and the error page said "Check the connection". A preview build now asks for
// the page once: a refusal or a redirect means the preview is locked. Production never asks.
const PREVIEW = { context: "deploy-preview" }
const answer = (status: number, type: ResponseType = "basic") => ({ status, type })

describe("preview access check", () => {
  afterEach(() => vi.restoreAllMocks())

  it("treats 401, 403 and a redirect to Netlify's sign-in as a locked preview", async () => {
    for (const reply of [answer(401), answer(403), answer(0, "opaqueredirect")]) {
      const probe = vi.fn(async () => reply)
      expect(await previewLocked({ info: PREVIEW, probe, path: "/" })).toBe(true)
    }
  })

  it("asks for the page itself, uncached, without following redirects and with this site's cookies", async () => {
    const probe = vi.fn(async () => answer(200))
    await previewLocked({ info: PREVIEW, probe, path: "/club/" })
    expect(probe).toHaveBeenCalledWith("/club/", expect.objectContaining({ cache: "no-store", redirect: "manual", credentials: "same-origin" }))
  })

  it("is not locked when the page answers normally, with another error, or the request fails", async () => {
    expect(await previewLocked({ info: PREVIEW, probe: async () => answer(200), path: "/" })).toBe(false)
    expect(await previewLocked({ info: PREVIEW, probe: async () => answer(404), path: "/" })).toBe(false)
    expect(await previewLocked({ info: PREVIEW, probe: async () => answer(503), path: "/" })).toBe(false)
    expect(await previewLocked({ info: PREVIEW, probe: async () => { throw new TypeError("offline") }, path: "/" })).toBe(false)
  })

  it("never asks on a production build", async () => {
    const probe = vi.fn(async () => answer(401))
    expect(isProductionBuild({ context: "production" })).toBe(true)
    expect(await previewLocked({ info: { context: "production" }, probe, path: "/" })).toBe(false)
    expect(probe).not.toHaveBeenCalled()
  })

  it("uses the browser's fetch and the current page path by default", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockResolvedValue(answer(403) as Response)
    expect(await previewLocked({ info: { context: "branch-deploy" } })).toBe(true)
    expect(fetch).toHaveBeenCalledWith(window.location.pathname, expect.objectContaining({ redirect: "manual" }))
  })
})
