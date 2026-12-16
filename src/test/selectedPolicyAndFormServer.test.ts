import { afterEach, describe, expect, it, vi } from "vitest"
import chat from "../../netlify/functions/chat.mts"
import policyAnswer from "../../netlify/functions/policy-answer.mts"
import { chatJSON } from "../../netlify/lib/ai.mts"

vi.mock("../../netlify/lib/ai.mts", () => ({
  chatJSON: vi.fn(),
  syncAiBudgetMs: () => 26_000,
}))

const model = vi.mocked(chatJSON)
const post = (path: string, body: unknown) => new Request(`https://example.test/api/${path}`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
})
afterEach(() => model.mockReset())

describe("policy answers scoped to the selected catalog record", () => {
  it("checks only the chosen record and rejects model citations outside it", async () => {
    model.mockResolvedValue({ data: { inScope: true, answer: "Fictional archive answer.", citations: ["ASU-R-011"] }, model: "mock", provider: "mock", ms: 0 })
    const reaction = await policyAnswer(post("policy-answer", { question: "What does the Event Registry cover?", sourceId: "ASU-R-010" }))
    // The record's best passages (2026-12-12: passages, not one excerpt), all from the chosen record.
    expect([...new Set(JSON.parse(model.mock.calls[0][0].user).sources.map((source: { recordId: string }) => source.recordId))]).toEqual(["ASU-R-010"])
    expect(await reaction.json()).toMatchObject({ inScope: false, citations: [] })
  })

  it("does not fall through to general search when the submitted record is unknown", async () => {
    const reaction = await policyAnswer(post("policy-answer", { question: "What does the Event Registry cover?", sourceId: "ASU-R-000" }))
    expect(reaction.status).toBe(400)
    expect(model).not.toHaveBeenCalled()
  })
})

describe("background form requests", () => {
  it("returns form data and discards unrelated valid task commands", async () => {
    model.mockResolvedValue({ data: { cards: [
      { kind: "changes", ops: [{ op: "rename_task", nodeId: "t-one", title: "Fictional changed title" }] },
      { kind: "form", intent: "plan_event", prefill: { name: "Fictional workshop", headcount: 20 } },
    ] }, model: "mock", provider: "mock", ms: 0 })
    const request = { message: "Plan a fictional workshop.", context: { events: [], people: [], nodes: [{ id: "t-one", title: "Fictional task" }] } }
    const form = await chat(post("chat", { ...request, purpose: "form" }))
    expect((await form.json()).cards).toEqual([expect.objectContaining({ kind: "form", intent: "plan_event" })])
    const general = await chat(post("chat", request))
    expect((await general.json()).cards.map((card: { kind: string }) => card.kind)).toEqual(["changes", "form"])
  })
})
