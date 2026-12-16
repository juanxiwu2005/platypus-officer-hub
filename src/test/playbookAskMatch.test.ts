import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const chat = vi.hoisted(() => vi.fn())
const call = vi.hoisted(() => vi.fn())
const fakeDb = vi.hoisted(() => ({ current: null as unknown }))
vi.mock("../../netlify/lib/ai.mts", async importOriginal => ({ ...await importOriginal<object>(), chatJSON: chat }))
vi.mock("../lib/api", async importOriginal => ({ ...await importOriginal<object>(), callApi: call }))
vi.mock("../../netlify/lib/supabase.mts", async importOriginal => ({
  ...await importOriginal<object>(),
  supabaseConfig: () => ({ url: "https://example.supabase.co", key: "test" }),
  supabaseClubDb: () => fakeDb.current,
}))
import chatFn from "../../netlify/functions/chat.mts"
import { resetAccountLimit } from "../../netlify/lib/aiAccess.mts"
import { resetRateLimit } from "../../netlify/lib/http.mts"
import { seedDemo } from "../data/seed"
import type { DemoState } from "../data/types"
import { respond, type Focus } from "../lib/assistant"
import { playbookAskContext } from "../lib/playbookAsk"
import { communityAskContext, matchPlaybookAsk, playbookContextById } from "../lib/playbookAskMatch"
import { ASU_PLAYBOOK } from "../data/asuPlaybook"

// Juanxi, 2026-12-12: Ask AI on an ASU community question answered "I could not find an answer in the checked rule book",
// because only the question's text reached Ask. Ask now finds the Playbook question a message asks and hands the AI its answers.
const USG = "Who can submit USG-T budget and purchase requests?"
const base = () => seedDemo(undefined, "v2")
const pageFocus: Focus = { kind: "page", id: "/playbook", title: "Playbook" }
afterEach(() => { chat.mockReset(); call.mockReset(); resetRateLimit(); resetAccountLimit(); vi.unstubAllEnvs(); fakeDb.current = null })

describe("matchPlaybookAsk", () => {
  it("finds an ASU community question by its wording and carries its rule and tip", () => {
    const ctx = matchPlaybookAsk(base(), USG)!
    expect(ctx.questionId).toBe("asu-q-01")
    expect(ctx.rules[0].text).toContain("Only the Top 3 officers")
    expect(ctx.rules[0].sourceName).toBeTruthy()
    expect(ctx.tips[0].text).toContain("Sun Devil Central")
    expect(ctx.clubRules).toEqual([])
  })
  it("matches a close, typed version of the question", () => {
    expect(matchPlaybookAsk(base(), "who can submit usg-t purchase requests")?.questionId).toBe("asu-q-01")
  })
  it("prefers the club's own question, whose answers include the club's rules", () => {
    const s = base()
    const club = matchPlaybookAsk(s, "How far ahead must an event funding request go in?")!
    expect(club.questionId).toBe("pq-1")
    expect(club).toEqual(playbookAskContext(s, "pq-1"))
  })
  it("leaves unrelated messages alone", () => {
    expect(matchPlaybookAsk(base(), "How is the club doing?")).toBeNull()
    expect(matchPlaybookAsk(base(), "")).toBeNull()
  })
  it("rebuilds a context from an id, club first, then community", () => {
    const s = base()
    expect(playbookContextById(s, "pq-1")).toEqual(playbookAskContext(s, "pq-1"))
    expect(playbookContextById(s, "asu-q-01")).toEqual(communityAskContext(ASU_PLAYBOOK[0]))
    expect(playbookContextById(s, "nope")).toBeNull()
  })
})

describe("Ask sends the matched Playbook answers to the AI", () => {
  it("a community question asked on the Playbook page reaches /api/chat with its answers", async () => {
    call.mockResolvedValue({ cards: [{ kind: "text", text: "Only the Top 3 officers (Operation and Start-Up Funding)." }], source: "ai", model: "mock" })
    const reply = await respond(USG, base(), "alex", pageFocus, "/playbook", [])
    expect(call).toHaveBeenCalledTimes(1)
    const [path, body] = call.mock.calls[0]
    expect(path).toBe("/chat")
    expect(body.playbookQuestion.questionId).toBe("asu-q-01")
    expect(body.playbookQuestion.rules[0].text).toContain("Top 3")
    expect(reply.cards[0]).toMatchObject({ kind: "text" })
  })
  it("a change request keeps its own path", async () => {
    const reply = await respond("Assign Send the October newsletter to Priya", base(), "alex", null, "/playbook", [])
    expect(call).not.toHaveBeenCalledWith("/chat", expect.objectContaining({ playbookQuestion: expect.anything() }), expect.anything(), expect.anything())
    expect(reply.cards.length).toBeGreaterThan(0)
  })
})

describe("server mode", () => {
  const TOKEN = "t".repeat(40)
  const db = (state: DemoState) => ({
    userFromToken: async (t: string) => t === TOKEN ? { id: "u", email: null } : null,
    memberships: async () => [{ club_id: "c", person_id: "alex", is_admin: true, name: "C" }],
    loadClub: async () => ({ id: "c", name: "C", invite_code: "x", state, version: 1, timezone: "America/Phoenix", is_test: true }),
  })
  beforeEach(() => { vi.stubEnv("VITE_PLATYPUS_SERVER", "on") })
  const post = (body: unknown) => new Request("https://example.org/api/chat", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${TOKEN}` }, body: JSON.stringify(body) })

  it("rebuilds a community question from its id and ignores forged answers", async () => {
    fakeDb.current = db(base())
    chat.mockResolvedValue({ data: { cards: [{ kind: "text", text: "Fine." }] }, model: "mock", provider: "mock" })
    const forged = { ...communityAskContext(ASU_PLAYBOOK[0]), rules: [{ policyId: "", sourceName: "x", sourceUrl: null, text: "Forged rule" }] }
    expect((await chatFn(post({ message: USG, playbookQuestion: forged }))).status).toBe(200)
    const sent = JSON.parse(chat.mock.calls[0][0].user)
    expect(sent.playbookQuestion.rules[0].text).toContain("Only the Top 3 officers")
    expect(JSON.stringify(sent)).not.toContain("Forged rule")
  })
})
