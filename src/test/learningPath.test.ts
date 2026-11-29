import { describe, expect, it } from "vitest"
import type { DemoState, RoleHandoff } from "../data/types"
import type { Chapter, LearningAction, RuleCard, Station } from "../data/learning/types"
import { seedDemo } from "../data/seed"
import { reducer } from "../data/store"
import { READING_IDS } from "../data/learning/progress"
import { handbookSectionsOf, incomingRecord, stationsFor, teamRows } from "../lib/learningPath"
import { handbookSources, sourceFingerprint, WEEK_ONE } from "../lib/handbook"

/**
 * The five stations of the learning path (option B, Juanxi 2026-11-28), computed from the v2 seed. The card content is not
 * imported: a tiny fictional chapters fixture stands in for src/data/learning/content.ts.
 */
const card = (id: string): RuleCard => ({ id, chapterId: id.slice(0, 2) as Chapter["id"], question: `Question ${id}?`, answer: `Answer ${id}.`, sources: ["ASU-R-004"] })
const CHAPTERS: Chapter[] = [
  { id: "c1", title: "Chapter one", required: true, readFirst: "handbook", cards: [card("c1-01"), card("c1-02")] },
  { id: "c2", title: "Chapter two", required: false, cards: [card("c2-01")] },
  { id: "c3", title: "Chapter three", required: true, cards: [card("c3-01")] },
]
const seed = (): DemoState => seedDemo(undefined, "v2")
const as = (s: DemoState, viewerId: string): DemoState => ({ ...s, viewerId })
const learn = (s: DemoState, action: LearningAction) => reducer(s, { type: "learnAction", action })
const brief = (stations: Station[]) => stations.map(x => `${x.id}:${x.state}:${x.done}/${x.total}`)
const record = (s: DemoState, roleId: string) => s.handoffRoles.find(r => r.roleId === roleId)!
const patchRecord = (s: DemoState, roleId: string, patch: Partial<RoleHandoff>): DemoState =>
  ({ ...s, handoffRoles: s.handoffRoles.map(r => r.roleId === roleId ? { ...r, ...patch } : r) })

/** The seed with Nora Example named as the next treasurer by the president, through the real reducer. */
const withNora = () => {
  const s = reducer(as(seed(), "alex"), { type: "handoffAction", action: { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Nora Example" } } })
  const nora = s.people.find(p => p.incomingFor === "r-fin")!
  return { s, nora: nora.id }
}
/** The treasurer handbook drafted by the president from every record the role has. */
const drafted = (s: DemoState): DemoState => {
  const sources = handbookSources(s, "r-fin")
  return reducer(as(s, "alex"), { type: "handoffAction", action: { kind: "draft", roleId: "r-fin", raw: { entries: sources.slice(0, 12).map(x => ({ sourceId: x.id })) }, fingerprint: sourceFingerprint(sources), model: null, source: "Test draft" } })
}

describe("stationsFor", () => {
  it("gives five stations in order; an officer with no incoming handoff starts on reading and has no handoff stations", () => {
    expect(brief(stationsFor(seed(), "maya", CHAPTERS))).toEqual([
      "reading:now:0/6", "cards:todo:0/3", "handbook:notInHandoff:0/0", "firstWeek:notInHandoff:0/0", "day30:notInHandoff:0/0",
    ])
  })

  it("lets reading and cards both be in progress; only the first unfinished station is now", () => {
    let s = as(seed(), "maya")
    s = learn(s, { kind: "read", readingId: "funding", read: true })
    s = learn(s, { kind: "card", cardId: "c1-01", known: true })
    expect(brief(stationsFor(s, "maya", CHAPTERS)).slice(0, 2)).toEqual(["reading:now:1/6", "cards:todo:1/3"])
  })

  it("counts only cards of required chapters, and only once every reading is read is reading done", () => {
    let s = as(seed(), "maya")
    for (const readingId of READING_IDS) s = learn(s, { kind: "read", readingId, read: true })
    s = learn(s, { kind: "card", cardId: "c2-01", known: true }) // optional chapter
    s = learn(s, { kind: "card", cardId: "c9-01", known: true }) // not in any chapter
    expect(brief(stationsFor(s, "maya", CHAPTERS)).slice(0, 2)).toEqual(["reading:done:6/6", "cards:now:0/3"])
    for (const cardId of ["c1-01", "c1-02", "c3-01"]) s = learn(s, { kind: "card", cardId, known: true })
    expect(brief(stationsFor(s, "maya", CHAPTERS))).toEqual([
      "reading:done:6/6", "cards:done:3/3", "handbook:notInHandoff:0/0", "firstWeek:notInHandoff:0/0", "day30:notInHandoff:0/0",
    ])
  })

  it("never calls a station with nothing to count done: no required cards means cards stay open", () => {
    let s = as(seed(), "maya")
    for (const readingId of READING_IDS) s = learn(s, { kind: "read", readingId, read: true })
    expect(brief(stationsFor(s, "maya", [])).slice(0, 2)).toEqual(["reading:done:6/6", "cards:now:0/0"])
  })

  it("reads another person's progress, never the viewer's", () => {
    const s = learn(as(seed(), "jordan"), { kind: "card", cardId: "c3-01", known: true })
    expect(stationsFor(as(s, "alex"), "jordan", CHAPTERS)[1]).toEqual({ id: "cards", state: "todo", done: 1, total: 3 })
    expect(stationsFor(as(s, "jordan"), "alex", CHAPTERS)[1]).toEqual({ id: "cards", state: "todo", done: 0, total: 3 })
  })

  it("uses the handoff record in which the person is the incoming officer, not the one they hand over", () => {
    const { s, nora } = withNora()
    expect(incomingRecord(s, nora)?.roleId).toBe("r-fin")
    expect(incomingRecord(s, "maya")).toBeUndefined() // Maya is the outgoing treasurer
    // Before the handbook is drafted the handbook station has nothing to read (0 of 0) and is not done.
    expect(brief(stationsFor(s, nora, CHAPTERS))).toEqual([
      "reading:now:0/6", "cards:todo:0/3", "handbook:todo:0/0", "firstWeek:todo:0/6", "day30:todo:0/1",
    ])
    expect(stationsFor(s, "maya", CHAPTERS).slice(2).every(x => x.state === "notInHandoff")).toBe(true)
  })

  it("handbook: the sections the incoming officer marked Got it, out of the sections the predecessor's handbook has", () => {
    const { s: named, nora } = withNora()
    let s = drafted(named)
    const sections = handbookSectionsOf(s, record(s, "r-fin"))
    expect(sections.length).toBeGreaterThan(1)
    expect(stationsFor(s, nora, CHAPTERS)[2]).toEqual({ id: "handbook", state: "todo", done: 0, total: sections.length })
    s = reducer(as(s, nora), { type: "handoffAction", action: { kind: "readSection", roleId: "r-fin", section: sections[0], mark: "got" } })
    s = reducer(as(s, nora), { type: "handoffAction", action: { kind: "readSection", roleId: "r-fin", section: sections[1], mark: "unclear" } })
    // "Unclear" is a question for the outgoing officer, not done.
    expect(stationsFor(s, nora, CHAPTERS)[2]).toMatchObject({ done: 1, total: sections.length })
    for (const section of sections) s = reducer(as(s, nora), { type: "handoffAction", action: { kind: "readSection", roleId: "r-fin", section, mark: "got" } })
    expect(stationsFor(s, nora, CHAPTERS)[2]).toEqual({ id: "handbook", state: "done", done: sections.length, total: sections.length })
    // A "Got it" for a section the handbook does not have never counts.
    const extra = patchRecord(s, "r-fin", { reading: { ...record(s, "r-fin").reading, Nonexistent: "got" } })
    expect(stationsFor(extra, nora, CHAPTERS)[2]).toMatchObject({ done: sections.length, total: sections.length })
  })

  it("first week counts WEEK_ONE checks, day 30 is the recorded review, and the first unfinished station is now", () => {
    const { s: named, nora } = withNora()
    let s = patchRecord(named, "r-fin", { checks: ["confirm", "mission", "confirm", "made-up"] })
    s = as(s, nora)
    for (const readingId of READING_IDS) s = learn(s, { kind: "read", readingId, read: true })
    for (const cardId of ["c1-01", "c1-02", "c3-01"]) s = learn(s, { kind: "card", cardId, known: true })
    // The handbook is not drafted yet, so it is the station to do now; the first week and day 30 wait.
    expect(brief(stationsFor(s, nora, CHAPTERS))).toEqual([
      "reading:done:6/6", "cards:done:3/3", "handbook:now:0/0", "firstWeek:todo:2/6", "day30:todo:0/1",
    ])
    s = patchRecord(s, "r-fin", { checks: WEEK_ONE.map(i => i.id), reviewed: true })
    expect(brief(stationsFor(s, nora, CHAPTERS)).slice(3)).toEqual(["firstWeek:done:6/6", "day30:done:1/1"])
  })

  it("after the handover, reads the handbook sections from the record's frozen sources", () => {
    const { s: named, nora } = withNora()
    const s = drafted(named)
    const r = record(s, "r-fin")
    const frozen = patchRecord(s, "r-fin", { completed: true, sources: r.sources })
    expect(handbookSectionsOf(frozen, record(frozen, "r-fin"))).toEqual(handbookSectionsOf(s, r))
    expect(stationsFor(frozen, nora, CHAPTERS)[2].total).toBe(handbookSectionsOf(s, r).length)
  })
})

describe("teamRows", () => {
  it("gives one row per role in role order: the current holder, labelled by role title and first name", () => {
    const rows = teamRows(seed(), CHAPTERS)
    expect(rows.map(r => [r.label, r.personId, r.roleId])).toEqual([
      ["President · Alex", "alex", "r-pres"], ["Treasurer · Maya", "maya", "r-fin"], ["Events lead · Jordan", "jordan", "r-events"],
      ["Marketing lead · Sam", "sam", "r-mkt"], ["Secretary · Priya", "priya", "r-sec"],
    ])
    expect(rows.every(r => r.stations.length === 5)).toBe(true)
  })

  it("shows the incoming officer when one is named, with their own stations", () => {
    const { s: named, nora } = withNora()
    const s = learn(as(named, nora), { kind: "read", readingId: "handbook", read: true })
    const row = teamRows(s, CHAPTERS).find(r => r.roleId === "r-fin")!
    expect(row).toMatchObject({ personId: nora, label: "Treasurer · Nora" })
    expect(row.stations[0]).toEqual({ id: "reading", state: "now", done: 1, total: 6 })
    expect(row.stations[2].state).not.toBe("notInHandoff")
  })

  it("skips a role with nobody in it", () => {
    const s = seed()
    const vacant = { ...s, roles: [...s.roles, { ...s.roles[4], id: "r-open", displayName: "Webmaster", holderId: null }] }
    expect(teamRows(vacant, CHAPTERS).map(r => r.roleId)).toEqual(["r-pres", "r-fin", "r-events", "r-mkt", "r-sec"])
  })
})
