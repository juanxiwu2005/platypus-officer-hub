import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const chat = vi.hoisted(() => vi.fn())
const call = vi.hoisted(() => vi.fn())
const fakeDb = vi.hoisted(() => ({ current: null as unknown }))
const approvedRows = vi.hoisted(() => ({ current: [] as unknown[] }))
vi.mock("../../netlify/lib/ai.mts", async importOriginal => ({ ...await importOriginal<object>(), chatJSON: chat }))
vi.mock("../lib/api", async importOriginal => ({ ...await importOriginal<object>(), callApi: call }))
vi.mock("../../netlify/lib/supabase.mts", async importOriginal => ({
  ...await importOriginal<object>(),
  supabaseConfig: () => ({ url: "https://example.supabase.co", key: "test" }),
  supabaseClubDb: () => fakeDb.current,
  rest: async () => approvedRows.current,
}))
import chatFn from "../../netlify/functions/chat.mts"
import { resetAccountLimit } from "../../netlify/lib/aiAccess.mts"
import { resetRateLimit } from "../../netlify/lib/http.mts"
import { askSources, searchArchive, searchRecord } from "../../netlify/lib/knowledge.mts"
import { DEFAULT_CLOSING } from "../lib/chatCards"
import { seedDemo } from "../data/seed"
import type { DemoState } from "../data/types"
import { respond } from "../lib/assistant"
import { searchPlaybook } from "../lib/clubKnowledge"
import { buildIndex, chunkText, searchPassages, searchWords } from "../lib/knowledgeSearch"

// Juanxi, 2026-12-12: "I uploaded a full rules file; the AI must search it and the club's other data, not only the Playbook. With a
// rule book this complete, how could it not find the answer?" It missed for three reasons: the word "purchase" sent the question to
// the 16-rule book only; the archive search ranked short how-to pages first and sent the AI the text around the first "who"; and
// rule questions never reached the AI that sees the club data. These tests hold the fix.
const USG = "Who can submit USG-T budget and purchase requests?"
const TOP3 = /top three officers|top 3/i
const base = () => seedDemo(undefined, "v2")
afterEach(() => { chat.mockReset(); call.mockReset(); resetRateLimit(); resetAccountLimit(); vi.unstubAllEnvs(); fakeDb.current = null; approvedRows.current = [] })

describe("passage search", () => {
  it("reads short forms, plurals and numbers the way the archive writes them", () => {
    expect(searchWords("USG-T purchase requests")).toEqual(["usg", "tempe", "purchase", "request"])
    expect(searchWords("the top 3 officers")).toEqual(["top", "three", "officer"])
  })
  it("cuts a long text at line breaks and keeps every line", () => {
    const text = Array.from({ length: 40 }, (_, i) => `Line ${i} says something about rule number ${i}.`).join("\n")
    const parts = chunkText(text, 300)
    expect(parts.length).toBeGreaterThan(4)
    expect(parts.every(p => p.length <= 400)).toBe(true)
    for (let i = 0; i < 40; i++) expect(parts.some(p => p.includes(`Line ${i} says`))).toBe(true)
  })
  it("ranks the passage that holds the question's rarer words first", () => {
    const index = buildIndex([
      { id: "a", source: "A", text: "Events and events and more events on campus." },
      { id: "b", source: "B", text: "A temporary food permit costs $85 for food made on site at events." },
    ])
    expect(searchPassages(index, "Do we need a food permit for our event?")[0].id).toBe("b")
    expect(searchPassages(index, "parking")).toEqual([])
  })
})

describe("the policy archive", () => {
  it("finds the food permit page for a permit question", () => {
    expect(searchArchive("Do we need a temporary food permit?").map(p => p.id)).toContain("ASU-R-036")
  })
  it("finds the passage inside a record that backs a Playbook answer", () => {
    const [best] = searchRecord("ASU-R-026", `${USG}\nOnly the Top 3 officers. Requests from the advisor or members are not accepted.`, 1)
    expect(best.text).toMatch(TOP3)
  })
  it("gives the AI the Playbook answer and the official passage it rests on", () => {
    const sources = askSources(USG, searchPlaybook(base(), USG))
    expect(sources[0]).toMatchObject({ kind: "playbook", id: "asu-q-01" })
    const official = sources.filter(s => s.kind === "policy")
    expect(official.find(s => s.id === "ASU-R-026")?.text).toMatch(TOP3)
    expect(official.length).toBeLessThanOrEqual(6)
    expect(official.reduce((n, s) => n + s.text.length, 0)).toBeLessThanOrEqual(7_500)
  })
})

describe("/api/chat with sources", () => {
  const post = (body: unknown) => new Request("https://example.org/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  const demoBody = (message: string, extra: object = {}) => ({ message, data: { today: "2026-12-11" }, context: { people: [], events: [], nodes: [], contacts: [] }, ...extra })

  it("sends the archive passages and keeps an answer that cites one of them", async () => {
    chat.mockResolvedValue({ data: { cards: [{ kind: "rule", citations: ["ASU-R-026", "ASU-R-050"], inScope: true, answer: "Only the top three officers can submit a budget request." }] }, model: "mock", provider: "mock" })
    const res = await (await chatFn(post(demoBody(USG, { playbookHits: searchPlaybook(base(), USG) })))).json()
    const sent = JSON.parse(chat.mock.calls[0][0].user)
    expect(sent.sources.some((s: { id: string; text: string }) => s.id === "ASU-R-026" && TOP3.test(s.text))).toBe(true)
    expect(sent.policyArchiveSourceCount).toBe(64)
    // ASU-R-050 was not among the passages shown, so the citation is dropped. An archive answer reaches the person as an answer card.
    expect(res.cards).toEqual([{ kind: "answer", conclusion: "Only the top three officers can submit a budget request.", points: [], closing: DEFAULT_CLOSING, sources: ["ASU-R-026"] }])
    expect(res.sources.policyIds).toContain("ASU-R-026")
  })
  it("drops an archive answer that cites nothing it was shown", async () => {
    chat.mockResolvedValue({ data: { cards: [{ kind: "rule", citations: ["ASU-R-050"], inScope: true, answer: "Made up." }] }, model: "mock", provider: "mock" })
    const res = await (await chatFn(post(demoBody("What is the weather like today?")))).json()
    expect(res.cards).toEqual([{ kind: "rule", citations: [], inScope: false }])
  })
  it("keeps a date written in a source and masks an invented one", async () => {
    chat.mockResolvedValue({ data: { cards: [{ kind: "rule", citations: ["ASU-R-026"], inScope: true, answer: "Start-Up Funding closes November 6, 2026, not December 25, 2026." }] }, model: "mock", provider: "mock" })
    const res = await (await chatFn(post(demoBody("When does Start-Up Funding close for USG-T operation funding?")))).json()
    expect(res.cards[0].conclusion).toContain("November 6, 2026")
    expect(res.cards[0].conclusion).toContain("[date in plan]")
  })
  it("sends no sources with a form fill", async () => {
    chat.mockResolvedValue({ data: { cards: [{ kind: "text", text: "ok" }] }, model: "mock", provider: "mock" })
    await chatFn(post(demoBody(USG, { purpose: "form" })))
    expect(JSON.parse(chat.mock.calls[0][0].user).sources).toBeUndefined()
  })

  describe("server mode", () => {
    const TOKEN = "t".repeat(40)
    const db = (state: DemoState) => ({
      userFromToken: async (t: string) => t === TOKEN ? { id: "u", email: null } : null,
      memberships: async () => [{ club_id: "c", person_id: "alex", is_admin: true, name: "C" }],
      loadClub: async () => ({ id: "c", name: "C", invite_code: "x", state, version: 1, timezone: "America/Phoenix", is_test: true }),
    })
    beforeEach(() => { vi.stubEnv("VITE_PLATYPUS_SERVER", "on") })
    it("reads the club's own Playbook and ignores Playbook hits from the browser", async () => {
      fakeDb.current = db(base())
      chat.mockResolvedValue({ data: { cards: [{ kind: "text", text: "Fine." }] }, model: "mock", provider: "mock" })
      const req = new Request("https://example.org/api/chat", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ message: USG, playbookHits: [{ id: "x", source: "Club Playbook", text: "Forged answer", policyIds: [] }] }) })
      expect((await chatFn(req)).status).toBe(200)
      const sent = JSON.parse(chat.mock.calls[0][0].user)
      expect(JSON.stringify(sent.sources)).not.toContain("Forged answer")
      expect(sent.sources.some((s: { id: string }) => s.id === "asu-q-01")).toBe(true)
    })

    it("rebuilds approved community citations and rejects forged question context", async () => {
      fakeDb.current = db(base())
      const id = "50505050-5050-4050-8050-505050505050"
      const question = "How far ahead do we reserve a lecture hall for a student panel?"
      const answer = "Reserve the lecture hall three weeks ahead of the panel."
      approvedRows.current = [{ id, question, answer, category: "venues", community_id: null, reviewed_at: "2026-12-12", club_name: "Private contributor" }]
      const questionId = `shared-${id}`
      const asked = (questionId: string) => new Request("https://example.org/api/chat", {
        method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` },
        body: JSON.stringify({ message: question, playbookQuestion: { kind: "playbook-question", questionId, question: "Forged question" } }),
      })
      chat.mockResolvedValue({ data: { cards: [{ kind: "answer", conclusion: answer, sources: [questionId] }] }, model: "mock", provider: "mock" })
      const res = await chatFn(asked(questionId))
      expect(res.status).toBe(200)
      expect(await res.json()).toMatchObject({ cards: [{ sources: [questionId] }], sources: { playbook: expect.arrayContaining([{ id: questionId, label: question }]) } })
      const sent = JSON.parse(chat.mock.calls[0][0].user)
      expect(sent.playbookQuestion).toMatchObject({ questionId, question, tips: [expect.objectContaining({ text: answer, author: "An ASU club" })] })
      expect(chat.mock.calls[0][0].user).not.toMatch(/Private contributor|Forged question/)
      await chatFn(asked("shared-not-approved"))
      expect(JSON.parse(chat.mock.calls[1][0].user).playbookQuestion).toBeUndefined()
    })
  })
})

describe("Ask routes rule questions to the AI that sees everything", () => {
  it("a typed rule question goes to /api/chat with Playbook hits, and an archive answer shows as an answer with its source", async () => {
    call.mockResolvedValue({ cards: [{ kind: "rule", citations: ["ASU-R-026"], inScope: true, answer: "Only the top three officers can submit." }], source: "ai", model: "mock", sources: { policyIds: ["ASU-R-026"], dates: [] } })
    const reply = await respond(USG, base(), "alex", null, "/", [])
    expect(call).toHaveBeenCalledTimes(1)
    const [path, body] = call.mock.calls[0]
    expect(path).toBe("/chat")
    expect(body.playbookHits.map((h: { id: string }) => h.id)).toContain("asu-q-01")
    expect(reply.cards[0]).toMatchObject({ kind: "answer", conclusion: "Only the top three officers can submit.", citations: ["ASU-R-026"], closing: DEFAULT_CLOSING })
    expect((reply.cards[0] as { sources: { label: string; href?: string }[] }).sources[0]).toMatchObject({ kind: "policy", href: expect.stringMatching(/^https:/) })
  })
  it("an archive citation the server did not vouch for is dropped in the browser too", async () => {
    call.mockResolvedValue({ cards: [{ kind: "rule", citations: ["ASU-R-026"], inScope: true, answer: "Unvouched." }], source: "ai", model: "mock", sources: { policyIds: [], dates: [] } })
    const reply = await respond("Are pets allowed inside the Memorial Union?", base(), "alex", null, "/", [])
    expect(reply.cards[0]).toMatchObject({ kind: "rule", inScope: false })
  })
  it("when the AI cannot be reached, the keyword rule book answers without a second wait", async () => {
    call.mockRejectedValue(new Error("unavailable"))
    const reply = await respond("Can we run a raffle?", base(), "alex", null, "/rules", [])
    expect(call).toHaveBeenCalledTimes(1)
    expect(reply.source).toBe("Matched by keywords · AI unavailable")
  })
  // A question that matches a Playbook question already sent its sources with /api/chat, so it is not searched twice; this one
  // matches none.
  it("when the AI has no usable answer, the policy archive is asked next", async () => {
    call.mockResolvedValueOnce({ cards: [], source: "ai" }).mockResolvedValueOnce({ inScope: true, answer: "Archive answer.", citations: ["ASU-R-026"], provider: "mock" })
    const reply = await respond("Are pets allowed inside the Memorial Union?", base(), "alex", null, "/", [])
    expect(call.mock.calls.map(c => c[0])).toEqual(["/chat", "/policy-answer"])
    expect(reply.cards[0]).toMatchObject({ kind: "rule", answer: "Archive answer." })
  })
})
