import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
const chat = vi.hoisted(() => vi.fn())
const fakeDb = vi.hoisted(() => ({ current: null as unknown }))
vi.mock("../../netlify/lib/ai.mts", async importOriginal => ({ ...await importOriginal<object>(), chatJSON: chat }))
vi.mock("../../netlify/lib/supabase.mts", async importOriginal => ({
  ...await importOriginal<object>(),
  supabaseConfig: () => ({ url: "https://example.supabase.co", key: "test" }),
  supabaseClubDb: () => fakeDb.current,
}))
import chatFn from "../../netlify/functions/chat.mts"
import eventReviewFn from "../../netlify/functions/event-review.mts"
import askFn from "../../netlify/functions/ask.mts"
import commandFn from "../../netlify/functions/command.mts"
import { ACCOUNT_LIMITS, accountLimit, aiAccess, aiServerMode, resetAccountLimit } from "../../netlify/lib/aiAccess.mts"
import { resetRateLimit } from "../../netlify/lib/http.mts"
import { seedDemo } from "../data/seed"
import type { DemoState } from "../data/types"
import { aiSnapshot } from "../lib/aiContext"
import { commandContext } from "../lib/commands"
import { chatSystemFor } from "../lib/chatCards"
import { playbookAskContext } from "../lib/playbookAsk"
import { cleanPlaybookAsk } from "../lib/playbookAskWire"
import { setApiToken, callApi } from "../lib/api"

// AI harness phase 1 (2026-12-12): in server mode every AI endpoint needs a signed-in account, and club data is read on the
// server from the member's own club, never taken from the browser.
const TOKEN = "t".repeat(40)
const club = (state: DemoState, isTest = true) => ({ id: "club-1", name: "Test club", invite_code: "x", state, version: 1, timezone: "America/Phoenix", is_test: isTest })
function makeDb(state: DemoState, opts: { member?: boolean; isTest?: boolean } = {}) {
  return {
    userFromToken: vi.fn(async (token: string) => token === TOKEN ? { id: "user-1", email: null } : null),
    memberships: vi.fn(async () => opts.member === false ? [] : [{ club_id: "club-1", person_id: "alex", is_admin: true, name: "Test club" }]),
    loadClub: vi.fn(async () => club(state, opts.isTest ?? true)),
  }
}
const post = (path: string, body: unknown, token: string | null = TOKEN) => new Request("https://example.org/api/" + path, {
  method: "POST",
  headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body),
})

const state = seedDemo()
beforeEach(() => { vi.stubEnv("VITE_PLATYPUS_SERVER", "on"); vi.stubEnv("PLATYPUS_AI_CLUB_DATA", "") })
afterEach(() => { vi.unstubAllEnvs(); chat.mockReset(); resetRateLimit(); resetAccountLimit(); fakeDb.current = null })

describe("AI access in server mode", () => {
  it("the browser demo is unchanged: no server flag, no sign-in check", async () => {
    vi.stubEnv("VITE_PLATYPUS_SERVER", "")
    expect(aiServerMode()).toBe(false)
    expect(await aiAccess(post("chat", {}, null), "club")).toEqual({ mode: "demo" })
  })

  it("refuses an AI call without a sign-in, before the model is called", async () => {
    fakeDb.current = makeDb(state)
    const res = await chatFn(post("chat", { message: "How is the club doing?" }, null))
    expect(res.status).toBe(401)
    expect(await res.json()).toMatchObject({ error: "signin" })
    const stale = await askFn(post("ask", { question: "Can we hold a raffle?" }, "x".repeat(40)))
    expect(stale.status).toBe(401)
    expect(chat).not.toHaveBeenCalled()
  })

  it("refuses club data to an account with no club", async () => {
    fakeDb.current = makeDb(state, { member: false })
    const res = await chatFn(post("chat", { message: "How is the club doing?" }))
    expect(res.status).toBe(403)
    expect(await res.json()).toMatchObject({ error: "not_member" })
    expect(chat).not.toHaveBeenCalled()
  })

  it("keeps a real club's data off ASU AIR until PLATYPUS_AI_CLUB_DATA is on, and still answers from public sources", async () => {
    fakeDb.current = makeDb(state, { isTest: false })
    // Event review and form fills need the club's data, so they are refused.
    const review = await eventReviewFn(post("event-review", { eventId: state.events[0].id }))
    expect(review.status).toBe(403)
    expect(await review.json()).toMatchObject({ error: "club_data_off" })
    const form = await chatFn(post("chat", { message: "Add a task to book the room", purpose: "form" }))
    expect(form.status).toBe(403)
    expect(chat).not.toHaveBeenCalled()
    // A question gets an answer from the policy archive, the community Playbook and the catering planner, with no club data
    // (Juanxi 2026-12-12: a new, unapproved club saw "AI unavailable" on a pizza question).
    chat.mockResolvedValue({ data: { cards: [{ kind: "text", text: "Fine." }] }, model: "mock", provider: "mock" })
    const res = await chatFn(post("chat", { message: "We want pizza for 30 people at a social", data: { club: { name: "Forged" } }, context: { events: [{ id: "e1", name: "Forged night" }] } }))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ source: "ai", clubData: "off" })
    const sent = JSON.parse(chat.mock.calls[0][0].user)
    expect(sent.clubData).toBeNull()
    expect(sent.clubDataOff).toMatch(/not shared with the AI/)
    expect(sent.sources.some((x: { kind: string }) => x.kind === "catering")).toBe(true)
    const text = JSON.stringify(sent)
    for (const name of [...state.people.map(p => p.name), ...state.events.map(e => e.name), "Forged"]) expect(text).not.toContain(name)
    vi.stubEnv("PLATYPUS_AI_CLUB_DATA", "on")
    chat.mockClear()
    expect((await chatFn(post("chat", { message: "How is the club doing?" }))).status).toBe(200)
    expect(JSON.parse(chat.mock.calls[0][0].user).clubData).not.toBeNull()
  })

  it("reads the club from the server and ignores club data the browser sends", async () => {
    fakeDb.current = makeDb(state)
    chat.mockResolvedValue({ data: { cards: [{ kind: "text", text: "Fine." }] }, model: "mock", provider: "mock" })
    const forged = { club: { name: "Forged club" }, people: [{ id: "evil", name: "Injected Person" }] }
    const res = await chatFn(post("chat", { message: "How is the club doing?", data: forged, context: { events: [], nodes: [], people: [] } }))
    expect(res.status).toBe(200)
    const sent = JSON.parse(chat.mock.calls[0][0].user)
    expect(JSON.stringify(sent)).not.toContain("Injected Person")
    expect(sent.clubData.club.name).toBe(state.org.name)
  })

  it("rebuilds the Playbook question from the member's own club and answers with the Playbook rules", async () => {
    const v2 = seedDemo(undefined, "v2")
    fakeDb.current = makeDb(v2)
    chat.mockResolvedValue({ data: { cards: [{ kind: "text", text: "Fine." }] }, model: "mock", provider: "mock" })
    const real = playbookAskContext(v2, "pq-1")!
    expect(cleanPlaybookAsk(real)).not.toBeNull()
    const forged = { ...real, question: "Forged question" }
    const res = await chatFn(post("chat", { message: "What should we do?", playbookQuestion: forged }))
    expect(res.status).toBe(200)
    const call = chat.mock.calls[0][0]
    expect(call.user).not.toMatch(/Forged (question|tip)/)
    expect(JSON.parse(call.user).playbookQuestion.questionId).toBe("pq-1")
    expect(call.system).not.toBe(chatSystemFor({ playbookQuestion: false, formOnly: false }))
    expect(call.system).toBe(chatSystemFor({ playbookQuestion: true, formOnly: false }))
  })

  it("event review reads the event from the server", async () => {
    fakeDb.current = makeDb(state)
    chat.mockResolvedValue({ data: { risks: [] }, model: "mock", provider: "mock" })
    const eventId = state.events[0].id
    const res = await eventReviewFn(post("event/review", { eventId, data: { steps: [{ title: "Forged step" }] }, context: { events: [] } }))
    expect(res.status).toBe(200)
    expect(chat.mock.calls[0][0].user).not.toContain("Forged step")
  })

  it("the founder's first-event draft works before the account has a club", async () => {
    fakeDb.current = makeDb(state, { member: false })
    const res = await commandFn(post("command", { sentence: "Assign Send the October newsletter to Priya", context: commandContext(state) }))
    expect(res.status).toBe(200)
  })

  it("limits AI calls per account", () => {
    const now = 1_000_000
    for (let i = 0; i < ACCOUNT_LIMITS.perMinute; i++) accountLimit("u", now + i)
    expect(() => accountLimit("u", now + 100)).toThrow()
    expect(() => accountLimit("someone-else", now + 100)).not.toThrow()
    expect(() => accountLimit("u", now + 61_000)).not.toThrow()
  })
})

describe("what the AI sees", () => {
  it("the club snapshot carries no email addresses", () => {
    const people = aiSnapshot(state).people as Record<string, unknown>[]
    expect(people.length).toBeGreaterThan(0)
    for (const p of people) expect(p).not.toHaveProperty("email")
    expect(JSON.stringify(aiSnapshot(state))).not.toMatch(/@example\.(org|com|edu)/)
  })
})

describe("browser token", () => {
  afterEach(() => { setApiToken(null); vi.unstubAllGlobals() })
  it("sends the signed-in token on /api calls only when server mode registered one", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }))
    vi.stubGlobal("fetch", fetchMock)
    await callApi("/chat", { message: "hi" })
    expect((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].headers).not.toHaveProperty("authorization")
    setApiToken(async () => TOKEN)
    await callApi("/chat", { message: "hi" })
    expect((fetchMock.mock.calls[1] as unknown as [string, RequestInit])[1].headers).toMatchObject({ authorization: `Bearer ${TOKEN}` })
  })
})
