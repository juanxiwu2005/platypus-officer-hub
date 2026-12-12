import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const chat = vi.hoisted(() => vi.fn())
const fakeDb = vi.hoisted(() => ({ current: null as unknown }))
vi.mock("../../netlify/lib/ai.mts", async importOriginal => ({ ...await importOriginal<object>(), chatJSON: chat }))
vi.mock("../../netlify/lib/supabase.mts", async importOriginal => ({
  ...await importOriginal<object>(),
  supabaseConfig: () => ({ url: "https://example.supabase.co", key: "test" }),
  supabaseClubDb: () => fakeDb.current,
}))
import constitutionFn from "../../netlify/functions/constitution.mts"
import { resetAccountLimit } from "../../netlify/lib/aiAccess.mts"
import { resetRateLimit } from "../../netlify/lib/http.mts"
import { seedDemo } from "../data/seed"
import { clubDraft } from "../data/settings"
import { setApiToken } from "../lib/api"
import { readLocally, relevantExcerpt, requestExcerpt, sanitizeRead, structureFromRead } from "../lib/constitution"
import type { OnboardingDraft } from "../onboarding/draft"
import { onboardingCopy } from "../onboarding/copy"
import { bindDraft, runReading, stopReading } from "../onboarding/founder/constitution/useReading"

// Launch check (2026-12-12): a real constitution, uploaded by a signed-in founder in server mode, is read by AI when it can be and in
// the browser when it cannot. Every text here is invented.
const copy = onboardingCopy.founder.constitution
const TOKEN = "t".repeat(40)
const CONSTITUTION = `Constitution of the Mesa Robotics Guild

Article II - Purpose
Section 1 The purpose of this organization shall be to help students build robots for regional competitions.

Article V - Description of Executive Board Duties
Section 1 President
A. Provide overall leadership and direction to the
organization.
B. Coordinate and preside over executive board
meetings.
Section 2 Vice President of Build
A. Plan the weekly build nights and keep the
workshop safe.
B. Order parts with the Vice President of Finance.
Section 3 Vice President of Finance
A. Manage the budget and the
sponsorship money.

Article VIII - Advisors
Section 1 There shall be one advisor, who shall oversee the funding and academic functions of the club.

Sam Rivera, President 9/1/26
Jo Park, Build Intern 9/2/2026`

const REPLY = { mission: "Help students build competition robots.", roles: [
  { title: "President", reportsTo: null, isAdvisor: false },
  { title: "Vice President of Build", reportsTo: "The President", isAdvisor: false },
  { title: "Vice President of Finance", reportsTo: "president", isAdvisor: false },
  { title: "Advisor", reportsTo: null, isAdvisor: true },
], notes: ["The advisor has no title beyond Advisor."] }
const DUTIES = { items: [{ name: "President", duties: "Leads the guild." }, { name: "Vice President of Build", duties: "Runs build nights." }] }

const post = (body: unknown, token: string | null = TOKEN) => new Request("https://example.org/api/setup/constitution", {
  method: "POST",
  headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body),
})
/** A signed-in account that belongs to no club yet: the founder during setup. */
const noClubYet = () => ({
  userFromToken: vi.fn(async (token: string) => token === TOKEN ? { id: "founder-1", email: null } : null),
  memberships: vi.fn(async () => []),
  loadClub: vi.fn(async () => null),
})

describe("the constitution endpoint in server mode", () => {
  beforeEach(() => { vi.stubEnv("VITE_PLATYPUS_SERVER", "on") })
  afterEach(() => { vi.unstubAllEnvs(); chat.mockReset(); resetRateLimit(); resetAccountLimit(); fakeDb.current = null })

  it("refuses a request without a sign-in before the model is called", async () => {
    fakeDb.current = noClubYet()
    const res = await constitutionFn(post({ part: "structure", text: CONSTITUTION }, null))
    expect(res.status).toBe(401)
    expect(chat).not.toHaveBeenCalled()
  })
  it("reads for a signed-in founder whose club does not exist yet, structure and then duties", async () => {
    fakeDb.current = noClubYet()
    chat.mockResolvedValueOnce({ data: REPLY, model: "m", provider: "p" }).mockResolvedValueOnce({ data: DUTIES, model: "m", provider: "p" })
    const structure = await constitutionFn(post({ part: "structure", text: CONSTITUTION }))
    expect(structure.status).toBe(200)
    expect((await structure.json()).roles.map((r: { reportsTo: string | null }) => r.reportsTo)).toEqual([null, "President", "President", null])
    const duties = await constitutionFn(post({ part: "duties", text: CONSTITUTION, items: [{ name: "President" }, { name: "Vice President of Build" }] }))
    expect(await duties.json()).toMatchObject({ items: [{ name: "president", duties: "Leads the guild." }, { name: "vice president of build", duties: "Runs build nights." }] })
    expect(chat).toHaveBeenCalledTimes(2)
  })
  it("a long constitution outside ASCII is cut to a request the endpoint accepts", async () => {
    fakeDb.current = noClubYet()
    chat.mockResolvedValue({ data: REPLY, model: "m", provider: "p" })
    // Invented text in a script that takes three bytes a character (generated, so this file stays in English).
    const words = (n: number, seed: number) => Array.from({ length: n }, (_, i) => String.fromCharCode(0x4e00 + (seed * 31 + i * 7) % 2000)).join("")
    const long = Array.from({ length: 300 }, (_, i) => `Section ${i} The President ${words(120, i)}.`).join("\n\n")
    expect(long.length).toBeGreaterThan(40_000)
    const before = await constitutionFn(post({ part: "structure", text: relevantExcerpt(long, 40_000) }))   // what the browser used to send
    expect(before.status).toBe(400)
    const sent = requestExcerpt(long)
    expect(sent.length).toBeLessThanOrEqual(24_000)
    expect(new TextEncoder().encode(JSON.stringify({ text: sent, part: "duties", items: Array(6).fill({ name: "x".repeat(60) }) })).length).toBeLessThan(64_000)
    expect((await constitutionFn(post({ part: "structure", text: sent }))).status).toBe(200)
  })
  it("a short constitution goes whole, except the signature lines with officers' names", () => {
    const sent = requestExcerpt(CONSTITUTION)
    expect(sent).toBe(CONSTITUTION.replace(/\n\nSam Rivera[\s\S]*$/, "\n"))
    expect(sent).not.toMatch(/Rivera|Park|9\/1\/26/)
  })
})

// ---- the browser side: the token is sent, and a refusal, a busy server or a timeout ends in the browser's own reading ----
let current: OnboardingDraft
const fresh = (): OnboardingDraft => ({
  club: clubDraft(seedDemo()), doc: { fileName: "guild.pdf", text: CONSTITUTION, checksum: "guild" }, reading: { status: "idle" }, applied: false, structureTouched: false, missionTouched: false,
  steps: [], workflowTouched: false, buffer: 3, sentence: "", event: null, date: "", source: "", confirmed: false, inviteCode: "x", skipped: [], start: null, teams: [], roleTeams: {},
})
let calls: { headers: Record<string, string>; body: { part?: string } }[] = []
function mockFetch(handler: (body: { part?: string }) => { status: number; json: unknown }) {
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)); calls.push({ headers: init.headers as Record<string, string>, body })
    const r = handler(body)
    return { ok: r.status < 400, status: r.status, json: async () => r.json } as Response
  }))
}
/** Run the reading to its end, letting the pauses between tries pass at once. */
async function read() {
  vi.useFakeTimers()
  try { const job = runReading(current.doc!, { aiEnabled: true }); await vi.runAllTimersAsync(); await job } finally { vi.useRealTimers() }
}

describe("reading a constitution from the browser in server mode", () => {
  beforeEach(() => { calls = []; current = fresh(); stopReading(); bindDraft(fn => { current = fn(current) }); setApiToken(async () => TOKEN) })
  afterEach(() => { vi.unstubAllGlobals(); stopReading(); setApiToken(null) })

  it("sends the signed-in token with every request", async () => {
    mockFetch(b => ({ status: 200, json: b.part === "duties" ? DUTIES : REPLY }))
    await read()
    expect(calls.map(c => c.body.part)).toEqual(["structure", "duties"])
    for (const c of calls) expect(c.headers.authorization).toBe(`Bearer ${TOKEN}`)
    expect(JSON.stringify(calls)).not.toMatch(/Rivera|Jo Park/)        // signature lines are not sent
    expect(current.reading).toMatchObject({ status: "ready", note: copy.suggested, retry: false })
  })
  for (const [what, status, tries] of [["a refused sign-in", 401, 1], ["a club the account cannot use", 403, 1], ["a busy server", 429, 3], ["a timeout", 504, 3]] as const) {
    it(`after ${what}, reads in the browser, says so, and offers to try AI again`, async () => {
      mockFetch(() => ({ status, json: { message: "No" } }))
      await read()
      expect(calls.length).toBe(tries)                                 // a refusal is not asked again; a busy or slow server is
      expect(current.reading).toMatchObject({ status: "ready", note: copy.aiFailed, retry: true, pending: 0 })
      expect(current.applied).toBe(true)
      expect(current.club.roles.map(r => r.displayName)).toEqual(expect.arrayContaining(["President", "Vice President of Build", "Vice President of Finance"]))
    })
  }
})

describe("what the browser reading and the reply check keep from a PDF-style constitution", () => {
  it("joins duty items that a PDF wrapped onto the next line", () => {
    const local = readLocally(CONSTITUTION)
    const duty = (t: string) => local.roles.find(r => r.title === t)?.duties
    expect(duty("President")).toBe("Provide overall leadership and direction to the organization. Coordinate and preside over executive board meetings.")
    expect(duty("Vice President of Build")).toBe("Plan the weekly build nights and keep the workshop safe. Order parts with the Vice President of Finance.")
    expect(duty("Vice President of Finance")).toBe("Manage the budget and the sponsorship money.")
  })
  it("does not take a position from the signature lines at the end", () => {
    const titles = readLocally(CONSTITUTION).roles.map(r => r.title)
    expect(titles).toEqual(["President", "Vice President of Build", "Vice President of Finance", "Club Advisor"])
    expect(titles.join(" ")).not.toMatch(/Intern|Rivera|Park/)
  })
  it("keeps every role of a plausible reply and matches 'The President' as a boss", () => {
    const read = sanitizeRead(REPLY, "ai")
    expect(read.roles.map(r => [r.title, r.reportsTo, r.isAdvisor])).toEqual([
      ["President", null, false], ["Vice President of Build", "President", false], ["Vice President of Finance", "President", false], ["Advisor", null, true],
    ])
    const built = structureFromRead(read, { roles: [], people: [] })
    expect(built.roles.map(r => r.displayName)).toEqual(["President", "Vice President of Build", "Vice President of Finance", "Advisor"])
    expect(built.roles.find(r => r.displayName === "Advisor")?.fn).toBe("advisor")
  })
})
