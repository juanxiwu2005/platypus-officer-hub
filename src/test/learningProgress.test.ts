import { afterEach, beforeEach, describe, expect, it } from "vitest"
import type { DemoState, LogEntry } from "../data/types"
import type { LearningAction, LearningBook } from "../data/learning/types"
import { SCHEMA_VERSION, seedDemo } from "../data/seed"
import { loadStateWithNotice, loggedReducer, reducer, STORAGE_KEY } from "../data/store"
import { CARD_ID, changeLearning, KNOWN_MAX, progressOf, READING_IDS, withSanitizedLearning } from "../data/learning/progress"
import { aiSnapshot, formSnapshot } from "../lib/aiContext"
import { commandContext, parseCommand } from "../lib/commands"
import { clubDraft, startWorkspace } from "../data/settings"
import { reviewPayload } from "../lib/eventReview"
import { handbookSources } from "../lib/handbook"

/**
 * Learning path saved progress (option B, Juanxi 2026-11-28): ids only, one entry per person, changed only by that person,
 * cleaned on load and import, and never sent to the AI. Every rule goes through the real exported reducer.
 */
const seed = (): DemoState => seedDemo(undefined, "v2")
const as = (s: DemoState, viewerId: string): DemoState => ({ ...s, viewerId })
const learn = (s: DemoState, action: LearningAction) => reducer(s, { type: "learnAction", action })

beforeEach(() => window.localStorage.clear())
afterEach(() => window.localStorage.clear())

describe("Learning progress: reading and cards", () => {
  it("reads an older save without learning as empty, and keeps SCHEMA_VERSION 23", () => {
    const s = seed()
    expect(s.learning).toBeUndefined()
    expect(progressOf(s, "maya")).toEqual({ read: [], known: [] })
    expect(progressOf(s, "nobody")).toEqual({ read: [], known: [] })
    expect(SCHEMA_VERSION).toBe(23)
  })

  it("marks and unmarks a required reading, kept in reading order, and an empty entry leaves no learning field", () => {
    const base = as(seed(), "maya")
    let s = learn(base, { kind: "read", readingId: "funding", read: true })
    s = learn(s, { kind: "read", readingId: "handbook", read: true })
    expect(progressOf(s, "maya").read).toEqual(["handbook", "funding"])
    s = learn(s, { kind: "read", readingId: "handbook", read: false })
    s = learn(s, { kind: "read", readingId: "funding", read: false })
    expect(s.learning).toBeUndefined()
    expect(s).not.toHaveProperty("learning")
  })

  it("marks and unmarks a card", () => {
    let s = learn(as(seed(), "maya"), { kind: "card", cardId: "c4-07", known: true })
    s = learn(s, { kind: "card", cardId: "c1-01", known: true })
    expect(progressOf(s, "maya").known).toEqual(["c4-07", "c1-01"])
    s = learn(s, { kind: "card", cardId: "c4-07", known: false })
    expect(progressOf(s, "maya").known).toEqual(["c1-01"])
  })

  it("is idempotent: marking twice or unmarking something unmarked returns the same state", () => {
    const s = learn(as(seed(), "maya"), { kind: "read", readingId: "outdoor", read: true })
    expect(learn(s, { kind: "read", readingId: "outdoor", read: true })).toBe(s)
    expect(learn(s, { kind: "read", readingId: "foodSafety", read: false })).toBe(s)
    const c = learn(s, { kind: "card", cardId: "c2-03", known: true })
    expect(learn(c, { kind: "card", cardId: "c2-03", known: true })).toBe(c)
    expect(learn(c, { kind: "card", cardId: "c2-04", known: false })).toBe(c)
    expect(progressOf(c, "maya")).toEqual({ read: ["outdoor"], known: ["c2-03"] })
  })

  it("resets a chapter: removes only the given ids, and returns the same state when none is known", () => {
    let s = as(seed(), "maya")
    for (const cardId of ["c3-01", "c3-02", "c4-01"]) s = learn(s, { kind: "card", cardId, known: true })
    const reset = learn(s, { kind: "resetChapter", cardIds: ["c3-01", "c3-02", "c3-03", "bad", 7 as unknown as string] })
    expect(progressOf(reset, "maya").known).toEqual(["c4-01"])
    expect(learn(reset, { kind: "resetChapter", cardIds: ["c3-01"] })).toBe(reset)
    expect(learn(reset, { kind: "resetChapter", cardIds: "c4-01" as unknown as string[] })).toBe(reset)
  })

  it("refuses unknown readings, malformed card ids, non-boolean flags and unknown kinds", () => {
    const s = as(seed(), "maya")
    const refused: unknown[] = [
      { kind: "read", readingId: "constitution", read: true },
      { kind: "read", readingId: "handbook", read: "yes" },
      { kind: "card", cardId: "c0-01", known: true },
      { kind: "card", cardId: "c10-01", known: true },
      { kind: "card", cardId: "c4-7", known: true },
      { kind: "card", cardId: "c4-007", known: true },
      { kind: "card", cardId: " c4-07", known: true },
      { kind: "card", cardId: 407, known: true },
      { kind: "card", cardId: "c4-07", known: 1 },
      { kind: "resetChapter" },
      { kind: "forget", personId: "maya" },
      null, "read", 42,
    ]
    for (const action of refused) expect(learn(s, action as LearningAction), JSON.stringify(action)).toBe(s)
    expect(CARD_ID.test("c9-99")).toBe(true)
    expect(READING_IDS).toEqual(["handbook", "eventGuidelines", "funding", "reservations", "outdoor", "foodSafety"])
  })

  it(`caps the known list at ${KNOWN_MAX}`, () => {
    const full: LearningBook = { maya: { read: [], known: Array.from({ length: KNOWN_MAX }, (_, i) => `c${1 + Math.floor(i / 100)}-${String(i % 100).padStart(2, "0")}`) } }
    const s = { ...as(seed(), "maya"), learning: full }
    expect(new Set(full.maya.known).size).toBe(KNOWN_MAX)
    expect(learn(s, { kind: "card", cardId: "c9-01", known: true })).toBe(s)
    // Unmarking still works at the cap.
    expect(progressOf(learn(s, { kind: "card", cardId: "c1-00", known: false }), "maya").known).toHaveLength(KNOWN_MAX - 1)
  })
})

describe("Learning progress: whose entry", () => {
  it("changes only the viewer's own entry; the action names no one else", () => {
    let s = learn(as(seed(), "jordan"), { kind: "card", cardId: "c5-01", known: true })
    s = learn(as(s, "maya"), { kind: "read", readingId: "funding", read: true, personId: "jordan" } as LearningAction)
    expect(progressOf(s, "jordan")).toEqual({ read: [], known: ["c5-01"] })
    expect(progressOf(s, "maya")).toEqual({ read: ["funding"], known: [] })
    expect(Object.keys(s.learning ?? {})).toEqual(["jordan", "maya"])
    // A reset by Maya never touches Jordan's cards.
    expect(learn(s, { kind: "resetChapter", cardIds: ["c5-01"] })).toBe(s)
  })

  it("does nothing for a viewer who is not a person in the club", () => {
    const s = as(seed(), "ghost")
    expect(learn(s, { kind: "read", readingId: "handbook", read: true })).toBe(s)
    const one = seed()
    expect(changeLearning(one, { kind: "read", readingId: "handbook", read: true }, "")).toBe(one)
  })

  it("lets a next officer who has not taken the role yet study (read-only viewer)", () => {
    const named = reducer(as(seed(), "alex"), { type: "handoffAction", action: { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Nora Example" } } })
    const nora = named.people.find(p => p.incomingFor === "r-fin")!
    expect(nora).toBeDefined()
    const viewing = as(named, nora.id)
    // Read-only: a change to settings is refused for them.
    expect(reducer(viewing, { type: "contacted", id: viewing.contacts[0].id })).toBe(viewing)
    const s = learn(learn(viewing, { kind: "read", readingId: "handbook", read: true }), { kind: "card", cardId: "c1-02", known: true })
    expect(progressOf(s, nora.id)).toEqual({ read: ["handbook"], known: ["c1-02"] })
  })
})

describe("Learning progress: sanitizing loaded and imported data", () => {
  it("returns the same state when there is nothing to clean", () => {
    const none = seed()
    expect(withSanitizedLearning(none)).toBe(none)
    const clean = { ...seed(), learning: { maya: { read: ["handbook" as const], known: ["c4-07"] } } }
    expect(withSanitizedLearning(clean)).toBe(clean)
  })

  it("drops unknown reading ids, malformed card ids, duplicates, unknown people and malformed entries", () => {
    const hostile = {
      maya: { read: ["handbook", "handbook", "constitution", 3, "funding"], known: ["c4-07", "c4-07", "c4-7", "", null, "c10-01", "c9-99"], extra: "x".repeat(5000) },
      jordan: { read: "handbook", known: { c1: true } },
      sam: null,
      priya: "everything",
      ghost: { read: ["handbook"], known: ["c1-01"] },
      alex: { read: [], known: Array.from({ length: KNOWN_MAX + 50 }, (_, i) => `c${1 + Math.floor(i / 100)}-${String(i % 100).padStart(2, "0")}`) },
    }
    const s = { ...seed(), learning: hostile as unknown as LearningBook }
    const clean = withSanitizedLearning(s)
    expect(clean).not.toBe(s)
    expect(Object.keys(clean.learning ?? {})).toEqual(["maya", "alex"])
    expect(clean.learning!.maya).toEqual({ read: ["handbook", "funding"], known: ["c4-07", "c9-99"] })
    expect(clean.learning!.alex.known).toHaveLength(KNOWN_MAX)
    expect(withSanitizedLearning(clean)).toBe(clean)
  })

  it("removes a book that is not a book, or one left empty", () => {
    for (const bad of ["everything", 7, null, [], { ghost: { read: ["handbook"], known: [] } }, { maya: { read: [], known: [] } }]) {
      const cleaned = withSanitizedLearning({ ...seed(), learning: bad as unknown as LearningBook })
      expect(cleaned, JSON.stringify(bad)).not.toHaveProperty("learning")
    }
  })

  it("cannot reach the prototype through a hostile person id", () => {
    const people = [...seed().people, { ...seed().people[0], id: "__proto__", name: "Proto Example" }]
    const raw = JSON.parse(`{"__proto__":{"read":["handbook"],"known":["c1-01"]}}`) as LearningBook
    const clean = withSanitizedLearning({ ...seed(), people, learning: raw })
    expect(Object.getPrototypeOf(clean.learning)).toBe(Object.prototype)
    expect(({} as Record<string, unknown>).read).toBeUndefined()
    expect(Object.prototype.hasOwnProperty.call(clean.learning, "__proto__")).toBe(true)
  })

  it("read helpers and the reducer read an unsanitized save clean instead of throwing", () => {
    const raw = { ...as(seed(), "maya"), learning: { maya: { read: ["handbook", "nope"], known: "c1-01" } } as unknown as LearningBook }
    expect(progressOf(raw, "maya")).toEqual({ read: ["handbook"], known: [] })
    expect(progressOf({ ...raw, learning: "junk" as unknown as LearningBook }, "maya")).toEqual({ read: [], known: [] })
    expect(progressOf(raw, "toString")).toEqual({ read: [], known: [] })
    const next = learn(raw, { kind: "card", cardId: "c1-01", known: true })
    expect(next.learning!.maya).toEqual({ read: ["handbook"], known: ["c1-01"] })
  })

  it("cleans a loaded save", () => {
    const saved = { ...seed(), learning: { maya: { read: ["handbook", "bogus"], known: ["c2-01", "zzz"] }, ghost: { read: ["funding"], known: [] } } }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved))
    const { state, notice } = loadStateWithNotice()
    expect(notice).toBeNull()
    expect(state.learning).toEqual({ maya: { read: ["handbook"], known: ["c2-01"] } })
  })

  it("keeps a clean saved book through loading unchanged", () => {
    const learning = { maya: { read: ["funding" as const], known: ["c4-07"] }, jordan: { read: [], known: ["c1-01"] } }
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...seed(), learning }))
    expect(loadStateWithNotice().state.learning).toEqual(learning)
  })

  it("cleans an imported file and a reset through the reducer", () => {
    const file = { ...seed(), learning: { maya: { read: ["handbook"], known: ["c1-01", "bad"] } } as unknown as LearningBook }
    const imported = reducer(seed(), { type: "replace", state: file })
    expect(imported.learning).toEqual({ maya: { read: ["handbook"], known: ["c1-01"] } })
  })

  it("does not carry learning into a new club made in setup", () => {
    const CODE = "12345678-1234-1234-1234-123456789abc"
    const s = learn(as(seed(), "alex"), { kind: "read", readingId: "handbook", read: true })
    expect(s.learning).toBeDefined()
    const mixer = parseCommand("Plan Welcome Mixer on Nov 19, 30 people", s)[0]
    expect(startWorkspace(s, clubDraft(s), mixer, "2026-11-19", CODE)).not.toHaveProperty("learning")
    const next = reducer(s, { type: "completeSetup", draft: clubDraft(s), event: mixer, date: "2026-11-19", inviteCode: CODE })
    expect(next.org.setupCompletedOn).toBe(s.today)
    expect(next).not.toHaveProperty("learning")
  })
})

describe("Learning progress: never sent to the AI or written as text to the log", () => {
  const withLearning = (): DemoState => {
    let s = as(seed(), "maya")
    for (const readingId of READING_IDS) s = learn(s, { kind: "read", readingId, read: true })
    for (const cardId of ["c1-01", "c4-07", "c9-99"]) s = learn(s, { kind: "card", cardId, known: true })
    return s
  }

  it("every payload the browser sends to the server is the same with or without learning", () => {
    const s = withLearning()
    expect(s.learning).toBeDefined()
    const { learning: _l, ...plain } = s
    void _l
    const without = plain as DemoState
    for (const viewer of ["maya", "alex", "jordan"]) {
      const a = aiSnapshot(as(s, viewer)), b = aiSnapshot(as(without, viewer))
      expect(JSON.stringify(a), viewer).toBe(JSON.stringify(b))
      expect(JSON.stringify(formSnapshot(a))).toBe(JSON.stringify(formSnapshot(b)))
      expect(JSON.stringify(a)).not.toMatch(/learning|c4-07|c9-99|eventGuidelines|foodSafety/)
    }
    expect(JSON.stringify(commandContext(s))).toBe(JSON.stringify(commandContext(without)))
    for (const e of s.events) expect(JSON.stringify(reviewPayload(s, e.id))).toBe(JSON.stringify(reviewPayload(without, e.id)))
    for (const r of s.roles) expect(JSON.stringify(handbookSources(s, r.id))).toBe(JSON.stringify(handbookSources(without, r.id)))
  })

  it("for a named next officer, learning reaches the AI only as the handover's step id, never as counts or ids (H5 review, finding 12)", () => {
    // Maya is named as the next Secretary: her readings move her handover from step 2 ("read") to step 3 ("cards").
    const named = reducer(as(withLearning(), "alex"), { type: "handoffAction", action: { kind: "setIncoming", roleId: "r-sec", successor: { kind: "existing", personId: "maya" } } })
    const { learning: _l, ...plain } = named
    void _l
    for (const viewer of ["alex", "maya", "priya"]) {
      const a = aiSnapshot(as(named, viewer)), b = aiSnapshot(as(plain as DemoState, viewer))
      const sec = (x: typeof a) => x.handoff?.roles.find(r => r.roleId === "r-sec")
      expect(sec(a)).toMatchObject({ roleId: "r-sec", outgoing: "Priya Nair", incoming: "Maya Chen", completed: false, step: "cards" })
      expect(sec(b)?.step).toBe("read")
      // Apart from that one step id, the payloads are the same; the old six-step flags are gone.
      expect(JSON.stringify(a).replace('"step":"cards"', '"step":"read"')).toBe(JSON.stringify(b))
      expect(Object.keys(sec(a)!).sort()).toEqual(["completed", "incoming", "outgoing", "roleId", "step"])
      expect(JSON.stringify(a)).not.toMatch(/learning|c4-07|c9-99|eventGuidelines|foodSafety|"read":\d|"cards":\d|"known"/)
    }
    // Only the roles the viewer can see on the board: Maya sees Treasurer (hers) and Secretary (her next role), not Marketing.
    expect(aiSnapshot(as(named, "maya")).handoff?.roles.map(r => r.roleId).sort()).toEqual(["r-fin", "r-sec"])
    expect(aiSnapshot(as(named, "sam")).handoff?.roles.map(r => r.roleId)).toEqual(["r-mkt"])
  })

  it("records ids only in the research log, and no activity event", () => {
    let root = { app: as(seed(), "maya"), log: [] as LogEntry[] }
    root = loggedReducer(root, { action: { type: "learnAction", action: { kind: "read", readingId: "funding", read: true } }, at: 1 })
    root = loggedReducer(root, { action: { type: "learnAction", action: { kind: "card", cardId: "c4-07", known: true } }, at: 2 })
    root = loggedReducer(root, { action: { type: "learnAction", action: { kind: "resetChapter", cardIds: ["c4-07", "c4-08"] } }, at: 3 })
    expect(root.log.map(e => e.payload)).toEqual([
      { kind: "read", readingId: "funding", read: true },
      { kind: "card", cardId: "c4-07", known: true },
      { kind: "resetChapter", cards: 2 },
    ])
    const before = seed().activity?.length ?? 0
    expect(root.app.activity?.length ?? 0).toBe(before)
  })
})
