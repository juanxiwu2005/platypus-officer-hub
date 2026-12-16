import { describe, expect, it, vi } from "vitest"
const chat = vi.hoisted(() => vi.fn())
const call = vi.hoisted(() => vi.fn())
vi.mock("../../netlify/lib/ai.mts", async importOriginal => ({ ...await importOriginal<object>(), chatJSON: chat }))
vi.mock("../lib/api", async importOriginal => ({ ...await importOriginal<object>(), callApi: call }))
import chatFn from "../../netlify/functions/chat.mts"
import { headcountIn, isCateringQuestion, searchCatering } from "../../netlify/lib/knowledge.mts"
import { cateringPassages } from "../../netlify/lib/catering-data.mts"
import { CATERING_CAVEAT, CATERING_CAVEAT_ZH, CHAT_SYSTEM, DEFAULT_CLOSING, sanitizeCards, sentences } from "../lib/chatCards"
import type { CommandContext } from "../lib/commands"
import { respond } from "../lib/assistant"
import { seedDemo } from "../data/seed"

// Juanxi, 2026-12-12: "Every AI reply must have a basis and carry source links … one source, one link; two, two. Make it a hard rule.
// The shape: one opening sentence with the conclusion, points, a closing sentence with what we may have missed (risks, the AI's or
// the rule's limits), then the source links." And: "the restaurant data we collected should be in the AI" (pizza, food for 50).

const ctx: CommandContext = { people: [], events: [{ id: "e-night", name: "Networking Night" }], nodes: [{ id: "n-usg", title: "Submit USG form" }], contacts: [] }

describe("the answer card", () => {
  it("keeps the conclusion, points, closing and the sources that were shown, and drops the rest", () => {
    const cards = sanitizeCards([{ kind: "answer", conclusion: "Alex has the USG form.", points: ["It is at risk."], closing: "Dates move with the event.", sources: ["n-usg", "e-night", "R08", "ASU-R-026", "made-up"] }], ctx, new Set(), { policyIds: new Set(["ASU-R-026"]), dates: new Set() })
    expect(cards).toEqual([{ kind: "answer", conclusion: "Alex has the USG form.", points: ["It is at risk."], closing: "Dates move with the event.", sources: ["n-usg", "e-night", "R08", "ASU-R-026"] }])
  })
  it("is dropped when no source it names was shown (hard rule: no answer without a source)", () => {
    expect(sanitizeCards([{ kind: "answer", conclusion: "Yes, you can.", points: [], closing: "", sources: ["ASU-R-050", "x"] }], ctx)).toEqual([])
    expect(sanitizeCards([{ kind: "answer", conclusion: "Yes, you can.", points: [], closing: "" }], ctx)).toEqual([])
  })
  it("gets the default closing when the AI wrote none, and masks an invented date", () => {
    const [card] = sanitizeCards([{ kind: "answer", conclusion: "Submit by December 25, 2026.", sources: ["n-usg"] }], ctx)
    expect(card).toMatchObject({ kind: "answer", closing: DEFAULT_CLOSING, points: [] })
    expect((card as { conclusion: string }).conclusion).toContain("[date in plan]")
  })
  it("always says catering prices may have changed, in the answer's language", () => {
    const check = { policyIds: new Set<string>(), dates: new Set<string>(), cateringIds: new Set(["TPL-00028"]) }
    const [en] = sanitizeCards([{ kind: "answer", conclusion: "Venezia's fits 50 people.", closing: "Check diets.", sources: ["TPL-00028"] }], ctx, new Set(), check)
    expect((en as { closing: string }).closing).toBe(`Check diets. ${CATERING_CAVEAT}`)
    const [zh] = sanitizeCards([{ kind: "answer", conclusion: "Venezia's 的套餐适合 50 人。", closing: "注意饮食需求。", sources: ["TPL-00028"] }], ctx, new Set(), check)
    expect((zh as { closing: string }).closing).toBe(`注意饮食需求。 ${CATERING_CAVEAT_ZH}`)
    const [said] = sanitizeCards([{ kind: "answer", conclusion: "Venezia's fits.", closing: "Prices may have changed since November.", sources: ["TPL-00028"] }], ctx, new Set(), check)
    expect((said as { closing: string }).closing).toBe("Prices may have changed since November.")
  })
  it("text cards stay short, so a long answer cannot travel without sources", () => {
    const [card] = sanitizeCards([{ kind: "text", text: "x".repeat(900) }], ctx)
    expect((card as { text: string }).text.length).toBeLessThanOrEqual(320)
  })
  it("splits English and Chinese sentences, keeping a source tag with its sentence", () => {
    expect(sentences("Homemade food may not be served. [Handbook]\nTiming: 14 days before.")).toEqual(["Homemade food may not be served. [Handbook]", "Timing: 14 days before."])
    expect(sentences("只有前三位干部可以提交。顾问不能提交。")).toEqual(["只有前三位干部可以提交。", "顾问不能提交。"])
  })
  it("the prompt asks for answer cards with every source", () => {
    expect(CHAT_SYSTEM).toMatch(/"kind":"answer","conclusion"/)
    expect(CHAT_SYSTEM).toMatch(/One source used, one id; three used, three ids/)
    expect(CHAT_SYSTEM).toMatch(/kind "catering"/)
  })
})

describe("the catering planner data", () => {
  it("holds the restaurants, their menus and the planning packages, with no calendar day in any text", () => {
    const all = cateringPassages()
    expect(all.filter(p => p.kind === "restaurant").length).toBe(77)
    expect(all.filter(p => p.kind === "package").length).toBe(132)
    expect(all.some(p => /\b\d{4}-\d{2}-\d{2}\b/.test(p.text))).toBe(false)
  })
  it("is searched only for food to order, not for a food rule", () => {
    expect(isCateringQuestion("I want pizza")).toBe(true)
    expect(isCateringQuestion("我想要吃披萨")).toBe(true)
    expect(isCateringQuestion("Food for 50 people?")).toBe(true)
    expect(isCateringQuestion("Can we bring homemade food?")).toBe(false)
    expect(isCateringQuestion("Who can submit USG-T budget requests?")).toBe(false)
  })
  it("reads a headcount in English or Chinese", () => {
    expect(headcountIn("food for 50 people")).toBe(50)
    expect(headcountIn("我想订购 50 个人的餐食")).toBe(50)
    expect(headcountIn("for 40 guests")).toBe(40)
    expect(headcountIn("pizza please")).toBeNull()
  })
  it("finds pizza places for a Chinese question, and packages that fit 50 people from more than one restaurant", () => {
    expect(searchCatering("我想要吃披萨").every(s => /pizza/i.test(s.text))).toBe(true)
    const fifty = searchCatering("我想订购 50 个人的餐食，有没有什么套餐推荐")
    const packages = cateringPassages().filter(p => p.kind === "package")
    const shown = fifty.filter(s => s.id.startsWith("TPL-"))
    expect(shown.length).toBeGreaterThanOrEqual(2)
    for (const s of shown) expect(packages.find(p => p.id === s.id)?.band).toEqual([21, 50])
    expect(new Set(shown.map(s => s.source.split(" package")[0])).size).toBe(shown.length)
  })
})

describe("/api/chat and the panel with catering sources", () => {
  const post = (body: unknown) => new Request("https://example.org/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  it("sends catering passages, lets the answer cite them, and returns their names and links", async () => {
    const message = "We need pizza for about 50 people"
    const ids = searchCatering(message).map(s => s.id)
    chat.mockResolvedValue({ data: { cards: [{ kind: "answer", conclusion: "A pizza package fits.", points: ["About $15 each."], closing: "Check diets.", sources: [ids[0], "TPL-99999"] }] }, model: "mock", provider: "mock" })
    const res = await (await chatFn(post({ message, data: { today: "2026-12-11" }, context: { people: [], events: [], nodes: [], contacts: [] } }))).json()
    const sent = JSON.parse(chat.mock.calls.at(-1)![0].user)
    expect(sent.sources.filter((s: { kind: string }) => s.kind === "catering").map((s: { id: string }) => s.id)).toEqual(ids)
    expect(res.cards[0]).toMatchObject({ kind: "answer", sources: [ids[0]] })
    expect(res.cards[0].closing).toContain(CATERING_CAVEAT)
    expect(res.sources.catering[0]).toMatchObject({ id: ids[0], label: expect.any(String) })
  })
  it("the panel names each source and links it: a task opens in the app, a restaurant on its own site", async () => {
    const s = seedDemo()
    const node = s.nodes[0]
    call.mockResolvedValue({ cards: [{ kind: "answer", conclusion: "Order from Venezia's.", points: [], closing: "Check diets.", sources: [node.id, "TPL-00028"] }], source: "ai", model: "mock", sources: { policyIds: [], dates: [], playbook: [], catering: [{ id: "TPL-00028", label: "Venezia's package, Economy, 21-50 people", url: "https://example.org/menu" }] } })
    const reply = await respond("Which restaurant should we order from for 50 people?", s, "alex", null, "/", [])
    expect(reply.cards[0]).toMatchObject({ kind: "answer", citations: [node.id, "TPL-00028"] })
    expect((reply.cards[0] as { sources: unknown[] }).sources).toEqual([
      { id: node.id, kind: "task", label: node.title },
      { id: "TPL-00028", kind: "catering", label: "Venezia's package, Economy, 21-50 people", href: "https://example.org/menu" },
    ])
  })
})

describe("a warmer, shorter answer (Juanxi 2026-12-12)", () => {
  it("drops a point that repeats the conclusion or an earlier point, and keeps points that add something", async () => {
    const { distinctPoints } = await import("../lib/chatCards")
    const conclusion = "Only the club's top three officers listed on Sun Devil Central can submit USG-T budget and purchase requests."
    expect(distinctPoints([
      "Only the top three officers listed on Sun Devil Central can submit budget and purchase requests.",
      "Requests from the advisor or members are not accepted.",
      "Requests from members or the advisor are not accepted.",
      "Update Sun Devil Central the same day the officers change.",
    ], conclusion)).toEqual([
      "Requests from the advisor or members are not accepted.",
      "Update Sun Devil Central the same day the officers change.",
    ])
  })
  it("the prompt asks for a friendly voice, one point per fact and disagreements in the closing", () => {
    expect(CHAT_SYSTEM).toMatch(/friendly officer/)
    expect(CHAT_SYSTEM).toMatch(/Never write one point per source/)
    expect(CHAT_SYSTEM).toMatch(/sources disagree .* closing sentence/)
  })
  it("the app writes the opening with the real number of sources, in the language of the answer", async () => {
    const { answerLead } = await import("../components/rail/AnswerCard")
    expect(answerLead(3, "Only the top three can submit.")).toBe("I checked 3 sources, and here's what I found: ")
    expect(answerLead(1, "Yes.")).toBe("I checked one source, and here's what I found: ")
    expect(answerLead(2, "只有前三名干部可以提交。")).toBe("我查了 2 个来源，结论是：")
  })
  it("says why the AI gave no answer instead of \"AI unavailable\"", async () => {
    const { aiRefusal } = await import("../lib/assistantLocal")
    const { ApiError } = await import("../lib/api")
    expect(aiRefusal(new ApiError("off", 403))).toBe("AI can't read this club's data yet")
    expect(aiRefusal(new ApiError("signin", 401))).toBe("sign in again to use AI")
    expect(aiRefusal(new ApiError("slow down", 429))).toMatch(/too many/)
    expect(aiRefusal(new ApiError("late", 504))).toBe("AI didn't answer in time")
    expect(aiRefusal(new Error("x"))).toBe("AI unavailable")
  })
})
