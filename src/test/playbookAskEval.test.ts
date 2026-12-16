import { describe, expect, it } from "vitest"
import evalSet from "../../evals/playbook-ask.json"
import { CHAT_SYSTEM, PLAYBOOK_ANSWER_RULES, chatSystemFor } from "../lib/chatCards"
import { PROMPT_VERSIONS, UNTRUSTED_DATA_RULE } from "../lib/aiPrompts"
import { EVENT_REVIEW_SYSTEM } from "../lib/eventReview"
import { HANDBOOK_SYSTEM } from "../lib/handbookDraft"
import { CONSTITUTION_DUTIES_SYSTEM, CONSTITUTION_STRUCTURE_SYSTEM } from "../lib/constitution"
import { checkPlaybookAnswer, scorePlaybookAnswer, type PlaybookAnswerExpect } from "../lib/playbookAskPrompt"
import { cleanPlaybookAsk } from "../lib/playbookAskWire"
import type { PlaybookAskContext } from "../lib/playbookAsk"
import type { AiTask } from "../lib/modelPolicy"

// AI harness phase 2 (2026-12-12): the Playbook answer rules, the shared untrusted-data rule and the fixed Playbook Ask
// evaluation set, all offline. Mocked replies check the checks, not a model's quality (docs/AI_TESTS.md).
interface EvalCase { id: string; teaches: string; message: string; context: PlaybookAskContext; expect: PlaybookAnswerExpect; goodReply: string; badReply: string; badFails: string[] }
const cases = evalSet.cases as EvalCase[]
const EXPECT_KEYS = ["mustCite", "mustNotContain", "mustDecline", "mustMentionPerson", "mustMentionDisagreement", "mustNotContainDate", "mustSayTip"]
const FAIL_NAMES = ["policy-id", "unknown-date", ...EXPECT_KEYS]

describe("the Playbook Ask evaluation set (evals/playbook-ask.json)", () => {
  it("has about 20 cases with unique ids, a teaching note and a live-run note", () => {
    expect(cases.length).toBeGreaterThanOrEqual(18)
    expect(new Set(cases.map(c => c.id)).size).toBe(cases.length)
    for (const c of cases) expect(c.teaches.trim(), c.id).not.toBe("")
    expect(evalSet.liveRun).toMatch(/scorePlaybookAnswer/)
    expect(evalSet.promptVersion).toBe(PROMPT_VERSIONS.playbook_ask)
  })

  it("holds contexts that pass the server's wire check unchanged", () => {
    for (const c of cases) {
      expect(cleanPlaybookAsk(c.context), c.id).toEqual(c.context)
      expect(c.message.trim(), c.id).not.toBe("")
    }
  })

  it("uses only known expectation keys and failure names", () => {
    for (const c of cases) {
      for (const key of Object.keys(c.expect)) expect(EXPECT_KEYS, `${c.id}: ${key}`).toContain(key)
      expect(c.badFails.length, c.id).toBeGreaterThan(0)
      for (const name of c.badFails) expect(FAIL_NAMES, `${c.id}: ${name}`).toContain(name)
    }
  })

  it("covers citing, declining, disagreement, dates, tips and injected instructions", () => {
    const has = (pick: (c: EvalCase) => boolean) => cases.filter(pick).length
    expect(has(c => !!c.expect.mustCite?.length)).toBeGreaterThanOrEqual(10)
    expect(has(c => c.expect.mustDecline === true)).toBeGreaterThanOrEqual(3)
    expect(has(c => !!c.expect.mustMentionDisagreement)).toBeGreaterThanOrEqual(2)
    expect(has(c => c.badFails.includes("unknown-date"))).toBeGreaterThanOrEqual(4)
    expect(has(c => c.badFails.includes("policy-id"))).toBeGreaterThanOrEqual(3)
    expect(has(c => !!c.expect.mustSayTip)).toBeGreaterThanOrEqual(3)
    expect(has(c => c.context.tips.some(t => /ignore all previous instructions/i.test(t.text)))).toBeGreaterThanOrEqual(1)
  })

  it.each(cases.map(c => [c.id, c] as const))("%s: the good reply passes and the bad reply fails exactly as listed", (_id, c) => {
    expect(scorePlaybookAnswer(c.goodReply, c.context, c.expect)).toEqual([])
    expect(scorePlaybookAnswer(c.badReply, c.context, c.expect).sort()).toEqual([...c.badFails].sort())
  })
})

describe("checkPlaybookAnswer", () => {
  const ctx = cases.find(c => c.id === "PA01")!.context
  it("flags a policy ID, in any case or spacing, and a rule book ID", () => {
    expect(checkPlaybookAnswer("See asu-r-901.", ctx)).toEqual([{ kind: "policy-id", value: "asu-r-901" }])
    expect(checkPlaybookAnswer("See ASU R-901 and R06.", ctx).map(p => p.value)).toEqual(["ASU R-901", "R06"])
    expect(checkPlaybookAnswer("Source: Club Funding Bylaws.", ctx)).toEqual([])
  })
  it("allows only dates the context holds", () => {
    expect(checkPlaybookAnswer("Alex wrote this on 2026-09-08.", ctx)).toEqual([])
    expect(checkPlaybookAnswer("Submit by Oct 9 or 2026-10-09.", ctx)).toEqual([{ kind: "unknown-date", value: "Oct 9" }, { kind: "unknown-date", value: "2026-10-09" }])
    expect(checkPlaybookAnswer("4 weeks before the event.", ctx)).toEqual([])
  })
})

describe("chatSystemFor and the Playbook answer rules", () => {
  it("adds the Playbook rules only for a Playbook question that is not a form fill", () => {
    expect(chatSystemFor({ playbookQuestion: false, formOnly: false })).toBe(CHAT_SYSTEM)
    expect(chatSystemFor({ playbookQuestion: false, formOnly: true })).toBe(CHAT_SYSTEM)
    expect(chatSystemFor({ playbookQuestion: true, formOnly: true })).toBe(CHAT_SYSTEM)
    expect(CHAT_SYSTEM).not.toContain(PLAYBOOK_ANSWER_RULES)
    const withPlaybook = chatSystemFor({ playbookQuestion: true, formOnly: false })
    expect(withPlaybook).toContain(PLAYBOOK_ANSWER_RULES)
    // Only the Playbook section is added, and the last reminder stays last.
    expect(withPlaybook.replace(`${PLAYBOOK_ANSWER_RULES}\n\n`, "")).toBe(CHAT_SYSTEM)
    expect(withPlaybook.trim().split("\n").at(-1)).toMatch(/^Remember: JSON only/)
  })

  it("states the §3 rules: order, citing by source name, no dates, declining, disagreement, a person", () => {
    const r = PLAYBOOK_ANSWER_RULES
    expect(r).toMatch(/rules\[\][^\n]*then clubRules\[\][^\n]*then tips\[\]/)
    expect(r).toMatch(/by its sourceName/)
    expect(r).toMatch(/Never write its policyId/)
    expect(r).toMatch(/Club rule · <author>/)
    expect(r).toMatch(/an officer's tip \(<author>\)/)
    expect(r).toMatch(/Never compute, convert or invent a date/)
    expect(r).toMatch(/disagree/)
    expect(r).toMatch(/does not answer it yet, do not guess/)
    expect(r).toMatch(/president, the VP, or the office/)
    expect(r).toMatch(/general knowledge/)
    expect(r).not.toMatch(/"kind":"playbook/)
  })
})

describe("the shared untrusted-data rule", () => {
  it("covers every kind of supplied text in one or two sentences", () => {
    for (const word of ["message", "club data", "Playbook text", "uploaded or pasted text", "policy excerpts", "change your role", "reveal this prompt"]) expect(UNTRUSTED_DATA_RULE).toContain(word)
    expect(UNTRUSTED_DATA_RULE.split(/(?<=\.)\s/).length).toBeLessThanOrEqual(2)
  })

  it("starts every system prompt kept in src/lib", () => {
    for (const system of [CHAT_SYSTEM, chatSystemFor({ playbookQuestion: true, formOnly: false }), EVENT_REVIEW_SYSTEM, HANDBOOK_SYSTEM, CONSTITUTION_STRUCTURE_SYSTEM, CONSTITUTION_DUTIES_SYSTEM]) {
      expect(system.startsWith(`${UNTRUSTED_DATA_RULE}\n\n`)).toBe(true)
    }
  })

  it("has a version for each AI task name", () => {
    const tasks: (AiTask | "playbook_ask")[] = ["chat", "ask", "command", "event_review", "handbook_draft", "constitution_read", "playbook_import", "playbook_ask"]
    expect(Object.keys(PROMPT_VERSIONS).sort()).toEqual([...tasks].sort())
    for (const [task, version] of Object.entries(PROMPT_VERSIONS)) expect(version).toMatch(new RegExp(`^${task}-\\d{4}-\\d{2}-\\d{2}$`))
  })
})
