import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { aiAccess, resetAccountLimit } from "../../netlify/lib/aiAccess.mts"
import { COUNT_STORE_TIMEOUT_MS, DEMO_HEADER, DEMO_LIMITS, DemoLimitReached, demoLimit, demoVisitor, memoryCountStore } from "../../netlify/lib/demoAccess.mts"
import { AccessDenied } from "../../netlify/lib/http.mts"

// The public demo (/demo/): AI calls are counted per visitor on the server, with an address cap and a site-wide daily cap.
const VISITOR = "a".repeat(32), OTHER = "b".repeat(32)
const req = (visitor: string | null = VISITOR, ip = "203.0.113.7") => new Request("https://example.org/api/chat", {
  method: "POST",
  headers: { "content-type": "application/json", "x-nf-client-connection-ip": ip, ...(visitor !== null ? { [DEMO_HEADER]: visitor } : {}) },
  body: "{}",
})
const START = Date.parse("2026-12-18T12:00:00Z")
const MIN = 60_000
const noEnv = () => undefined

async function calls(n: number, at: (i: number) => number, opts: { store?: ReturnType<typeof memoryCountStore>; visitor?: string; ip?: string; env?: (k: string) => string | undefined } = {}) {
  const store = opts.store ?? memoryCountStore()
  const results: Array<true | Error> = []
  for (let i = 0; i < n; i++) {
    try { await demoLimit(req(opts.visitor ?? VISITOR, opts.ip), opts.visitor ?? VISITOR, { store, now: at(i), env: opts.env ?? noEnv }); results.push(true) }
    catch (e) { results.push(e as Error) }
  }
  return { store, results }
}

describe("public demo AI limits", () => {
  it("allows 10 calls in 10 minutes, then says when to try again", async () => {
    const { results } = await calls(11, i => START + i * 1000)
    expect(results.slice(0, 10).every(r => r === true)).toBe(true)
    const refused = results[10]
    expect(refused).toBeInstanceOf(DemoLimitReached)
    expect((refused as Error).message).toMatch(/^demo limit of 10 AI answers per 10 minutes reached, try again in 10 minutes$/)
  })

  it("allows at most 30 calls in an hour", async () => {
    // 9 calls every 10 minutes stays under the 10-minute limit; the 31st call within the hour is refused.
    const { results } = await calls(31, i => START + Math.floor(i / 9) * 10 * MIN + (i % 9) * 1000)
    expect(results.filter(r => r === true)).toHaveLength(30)
    expect((results[30] as Error).message).toMatch(/per hour reached/)
  })

  it("allows 100 calls in total per visitor", async () => {
    // 5 calls an hour never meets the short limits, so only the total stops the 101st.
    const { results } = await calls(101, i => START + i * 12 * MIN)
    expect(results.filter(r => r === true)).toHaveLength(DEMO_LIMITS.perVisitor)
    expect((results[100] as Error).message).toBe("this demo visitor has used all 100 AI answers")
  })

  it("caps one address per day across visitors, and the whole site per day", async () => {
    const store = memoryCountStore()
    for (let v = 0; v < 15; v++) await calls(10, i => START + i * 1000, { store, visitor: v.toString(16).padStart(32, "0") })
    const blocked = await calls(1, () => START + 5000, { store, visitor: OTHER })
    expect((blocked.results[0] as Error).message).toMatch(/used up, try again tomorrow/)
    const elsewhere = await calls(1, () => START + 5000, { store, visitor: OTHER, ip: "198.51.100.9" })
    expect(elsewhere.results[0]).toBe(true)
    const capped = await calls(2, () => START, { visitor: OTHER, env: k => k === "PLATYPUS_DEMO_AI_DAILY_CAP" ? "1" : undefined })
    expect(capped.results[0]).toBe(true)
    expect((capped.results[1] as Error).message).toMatch(/used up/)
  })

  it("can be switched off, and refuses a malformed visitor id", async () => {
    await expect(demoLimit(req(), VISITOR, { store: memoryCountStore(), env: k => k === "PLATYPUS_PUBLIC_DEMO" ? "off" : undefined })).rejects.toBeInstanceOf(AccessDenied)
    expect(demoVisitor(req(null))).toBeNull()
    expect(demoVisitor(req(VISITOR.toUpperCase()))).toBe(VISITOR)
    expect(() => demoVisitor(req("not-a-visitor"))).toThrow(AccessDenied)
  })
})

describe("aiAccess with the demo header", () => {
  beforeEach(() => { vi.stubEnv("VITE_PLATYPUS_SERVER", "on") })
  afterEach(() => { vi.unstubAllEnvs(); resetAccountLimit() })

  it("a demo visitor gets demo mode in a server build, counted against the demo limits", async () => {
    const demoStore = memoryCountStore()
    expect(await aiAccess(req(), "club", { demoStore, env: noEnv })).toEqual({ mode: "demo" })
    for (let i = 0; i < 9; i++) await aiAccess(req(), "club", { demoStore, env: noEnv })
    await expect(aiAccess(req(), "club", { demoStore, env: noEnv })).rejects.toBeInstanceOf(DemoLimitReached)
  })

  it("without the header, a server build still asks for a sign-in", async () => {
    await expect(aiAccess(req(null), "club", { demoStore: memoryCountStore() })).rejects.toBeInstanceOf(AccessDenied)
  })
})

describe("demo counter store", () => {
  it("falls back to memory when the store does not answer in time", async () => {
    vi.useFakeTimers()
    try {
      const never = { read: () => new Promise<unknown>(() => {}), write: () => new Promise<void>(() => {}) }
      const done = demoLimit(req(), VISITOR, { env: noEnv, store: never, now: START })
      await vi.advanceTimersByTimeAsync(COUNT_STORE_TIMEOUT_MS * 2 + 100)
      await expect(done).resolves.toBeUndefined()
    } finally { vi.useRealTimers() }
  })
})
