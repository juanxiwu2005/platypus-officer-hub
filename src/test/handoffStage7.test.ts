import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { loggedReducer } from "../data/store"
import { firstQuestions, MAX_FIRST_QUESTIONS } from "../lib/firstQuestions"
import { handbookSources, sanitizeHandbook, sourceFingerprint } from "../lib/handbook"
import { oldSeason, withRecord } from "./handoverHelpers"
import type { Action } from "../data/store"
import type { DemoState, LogEntry } from "../data/types"

/**
 * Handoff stage 7 (docs/HANDOFF_EXECUTION_PLAN.md §8). Juanxi (Q3): the product's question record and the research log are one; nothing new is
 * recorded. Since the launch cleanup (2026-12-12) Ask questions are no longer logged, so firstQuestions only reads "ui.ask" entries an
 * older log still holds; these tests write entries of that stored shape.
 */
type Root = Parameters<typeof loggedReducer>[0]
/** Every source file under a folder (none while it does not exist yet). */
const filesIn = (dir: string): string[] => existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).filter(f => /\.(ts|tsx|mts)$/.test(f)).map(f => join(dir, f)).sort() : []
const T = 1_800_000_000_000
const handoff = (action: object): Action => ({ type: "handoffAction", action } as unknown as Action)

/**
 * A log with real entries: a club-wide season whose Treasurer record holds an old saved handbook (no action drafts one since the
 * five-step handover), then the president names Taylor and people ask Ask questions.
 */
function story() {
  let s: DemoState = oldSeason({ ...seedDemo(), handoff: null, handoffRoles: [] })
  const src = handbookSources(s, "r-fin")
  s = withRecord(s, "r-fin", { entries: sanitizeHandbook({ entries: src.slice(0, 8).map(x => ({ sourceId: x.id })) }, src), sources: src, fingerprint: sourceFingerprint(src), confirmed: true, approved: true })
  let root: Root = { app: s, log: [] }
  let t = T
  const run = (action: Action, viewer?: string) => { root = loggedReducer({ ...root, app: viewer ? { ...root.app, viewerId: viewer } : root.app }, { action, at: (t += 1000) }) }
  const ask = (actor: string, question: string) => { const at = (t += 1000); root = { ...root, log: [...root.log, { seq: (root.log.at(-1)?.seq ?? 0) + 1, at, actor, type: "ui.ask", payload: { question, via: "typed", route: "/" }, applied: true }] } }
  return { root: () => root, log: () => root.log, run, ask }
}

function named() {
  const h = story()
  const { run, ask } = h
  ask("alex", "An old question before anyone was named")
  run(handoff({ kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } }), "alex")
  const taylor = h.root().app.handoffRoles.find(r => r.roleId === "r-fin")!.incomingId!
  return { ...h, taylor, record: () => h.root().app.handoffRoles.find(r => r.roleId === "r-fin")! }
}

describe("what the next officer asked, read from the study log", () => {
  it("only their questions, only after they were named, newest last", () => {
    const h = named()
    h.ask(h.taylor, "Where do I find the USG form?")
    h.ask("jordan", "Somebody else's question")
    h.ask(h.taylor, "Who signs the reimbursement?")
    const q = firstQuestions(h.log(), h.record())
    expect(q.map(x => x.text)).toEqual(["Where do I find the USG form?", "Who signs the reimbursement?"])
    expect(q[0].at).toBeLessThan(q[1].at)
  })

  it("marks a question covered when the handbook shares a meaningful word with it, and flags the rest", () => {
    const h = named()
    const covered = h.record().entries.map(e => e.text).join(" ").match(/[A-Za-z]{7,}/)![0]
    h.ask(h.taylor, `Tell me about ${covered}`)
    h.ask(h.taylor, "Quokkas zeppelin xylophone?")
    expect(firstQuestions(h.log(), h.record()).map(x => x.covered)).toEqual([true, false])
  })

  it("is empty when nobody is named yet, or the log has no sign of the naming", () => {
    const h = story()
    h.ask("taylor", "Anything")
    expect(firstQuestions(h.log(), h.root().app.handoffRoles.find(r => r.roleId === "r-fin")!)).toEqual([]) // nobody named
    const n = named()
    n.ask(n.taylor, "A question")
    expect(firstQuestions([], n.record())).toEqual([])
  })

  it("counts from the latest naming, ignores refused namings and other roles", () => {
    const h = named()
    h.ask(h.taylor, "First round question")
    h.run(handoff({ kind: "clearIncoming", roleId: "r-fin" }), "alex")
    h.run(handoff({ kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: h.taylor } }), "alex") // Taylor's person was removed: refused
    h.run(handoff({ kind: "setIncoming", roleId: "r-mkt", successor: { kind: "new", name: "Riley Example" } }), "alex") // another role
    h.run(handoff({ kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } }), "alex")
    h.ask("sam", "Sam's question as the next Treasurer")
    expect(firstQuestions(h.log(), h.record()).map(x => x.text)).toEqual(["Sam's question as the next Treasurer"])
  })

  it("keeps the latest questions up to a limit and skips entries with no question text", () => {
    const h = named()
    for (let i = 0; i < MAX_FIRST_QUESTIONS + 5; i++) h.ask(h.taylor, `Question number ${i}`)
    const log: LogEntry[] = [...h.log(), { seq: 9_999, at: T, actor: h.taylor, type: "ui.ask", payload: { question: 42 }, applied: true }, { seq: 10_000, at: T, actor: h.taylor, type: "ui.ask", payload: null, applied: true }]
    const q = firstQuestions(log, h.record())
    expect(q).toHaveLength(MAX_FIRST_QUESTIONS)
    expect(q[q.length - 1].text).toBe(`Question number ${MAX_FIRST_QUESTIONS + 4}`)
  })

  it("does not change the log or the club's data", () => {
    const h = named()
    h.ask(h.taylor, "Where is the form?")
    const log = JSON.stringify(h.log()), state = JSON.stringify(h.root().app)
    firstQuestions(h.log(), h.record())
    expect(JSON.stringify(h.log())).toBe(log)
    expect(JSON.stringify(h.root().app)).toBe(state)
  })
})

describe("the log stays out of the handoff data and the AI (hard rule: no research data in prompts)", () => {
  // These files build what is stored, shown in a handbook or dossier, or sent to the AI. None may read the log.
  const FILES = [
    "src/data/handoff.ts", "src/data/roleChanges.ts", "src/data/roleTerms.ts", "src/data/permissions.ts",
    "src/lib/handbook.ts", "src/lib/handbookDraft.ts", "src/lib/roleDossier.ts", "src/lib/handoffQuestions.ts",
    "netlify/functions/handbook-draft.mts",
    // The five-step handover (2026-11-29): its step model decides what the page shows and what the reducer allows; the role
    // page and the next officer's steps show it. Every other file under src/pages/handover joins as it is added.
    "src/lib/handoverSteps.ts", "src/pages/handover/RolePage.tsx", "src/pages/handover/LearnSteps.tsx",
    ...filesIn("src/pages/handover").filter(f => !/[\\/](RolePage|LearnSteps)\.tsx$/.test(f)),
    // The club checklist inside the handover (2026-11-30): copied into the record and stored there, so it never reads the log.
    "src/lib/handoverChecklist.ts",
    // Playbook (phase 1): the library is stored club data and later feeds Ask, so it never reads the log either.
    "src/data/playbook.ts", "src/data/playbookStarter.ts", "src/lib/playbookMatch.ts", "src/data/playbookSeed.ts", "src/pages/Playbook.tsx",
    // The Ask AI context (2026-11-26) is sent to the AI as `playbookQuestion`.
    "src/lib/playbookAsk.ts", "src/lib/playbookAskWire.ts",
    ...filesIn("src/components/playbook"),
  ]
  it.each(FILES)("%s does not use the log", file => {
    const text = readFileSync(file, "utf8")
    expect(text).not.toMatch(/\bgetLog\b|interactionLog|firstQuestions|\buiLog\b|LogEntry|loadLog|"ui\.ask"/)
  })

  it("nothing in src imports firstQuestions since the five-step handover (2026-11-29) but its own tests", () => {
    // Static imports, re-exports and lazy imports of the module, anywhere under src/ (not only the handoff screens).
    const importsIt = /(?:from\s*|import\s*\(\s*|import\s+)["'][^"']*firstQuestions(?:\.tsx?)?["']/
    const users = filesIn("src").filter(f => importsIt.test(readFileSync(f, "utf8")))
    const tests = users.filter(f => /^src[\\/]test[\\/]|\.test\.tsx?$/.test(f))
    expect(users.filter(f => !tests.includes(f))).toEqual([])
    expect(tests).toContain(join("src", "test", "handoffStage7.test.ts"))
    expect(existsSync("src/lib/firstQuestions.ts")).toBe(true)
  })
})
