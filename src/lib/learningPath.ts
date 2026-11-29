import type { DemoState, HandbookSource, RoleHandoff } from "../data/types"
import type { Chapter, Station, StationId, StationState } from "../data/learning/types"
import { progressOf, READING_IDS } from "../data/learning/progress"
import { HANDBOOK_SECTIONS, handbookSources, WEEK_ONE } from "./handbook"
import { sectionOf } from "./handbookDraft"

/**
 * The five stations of one person's learning path (option B, Juanxi 2026-11-28): required reading, rule cards, the predecessor's
 * handbook, the first week and day 30. Page-side only (the learning screens and the president's Team view load it lazily); the
 * card content is passed in as `chapters`, so this module never imports src/data/learning/content.ts.
 *
 * - reading: readings marked read, out of the six required readings.
 * - cards: "Know it" cards of the required chapters, out of every card in the required chapters. Optional chapters never count.
 * - handbook, firstWeek, day30: from the handoff record in which the person is the INCOMING officer (`incomingId`), the same record
 *   the Handoff page shows them. With no such record the three are "notInHandoff" (0 of 0): an officer who is staying in a role still
 *   studies the reading and the cards.
 *   - handbook: the handbook sections the person marked "Got it" (`record.reading`), out of the sections the predecessor's handbook
 *     actually has (the same sections the Handoff page lists under Reading). "Got it" is the one existing per-section completion
 *     signal; "Unclear" turns into a question for the outgoing officer, so it does not count as done. Before a handbook is drafted
 *     the station is 0 of 0: not done, waiting for the predecessor.
 *   - firstWeek: the WEEK_ONE items the person ticked (`record.checks`), out of all WEEK_ONE items.
 *   - day30: 1 of 1 once the day-30 review is recorded (`record.reviewed`).
 * State: "done" when done >= total and total > 0. The first station that applies and is not done is "now", later ones "todo".
 * Stations never block each other: reading and cards can both be in progress; only the first unfinished one is "now".
 */

const ORDER: StationId[] = ["reading", "cards", "handbook", "firstWeek", "day30"]

/** The handoff record in which this person is the incoming officer, or undefined. */
export const incomingRecord = (state: DemoState, personId: string): RoleHandoff | undefined =>
  (Array.isArray(state.handoffRoles) ? state.handoffRoles : []).find(r => !!r && !!r.incomingId && r.incomingId === personId)

/** The handbook sections the record's entries fall in, in reading order (as the Handoff page computes them). */
export function handbookSectionsOf(state: DemoState, record: RoleHandoff): string[] {
  const entries = Array.isArray(record.entries) ? record.entries : []
  if (!entries.length) return []
  const sources = record.completed ? (Array.isArray(record.sources) ? record.sources : []) : handbookSources(state, record.roleId)
  const sourceOf = (id: string, text: string): HandbookSource => sources.find(s => s.id === id) ?? { id, kind: id.split(":")[0] as HandbookSource["kind"], text }
  return HANDBOOK_SECTIONS.filter(name => entries.some(e => sectionOf(sourceOf(e.sourceId, e.text)) === name))
}

type Count = { done: number; total: number } | null

/** The five stations for one person, in order. */
export function stationsFor(state: DemoState, personId: string, chapters: Chapter[]): Station[] {
  const progress = progressOf(state, personId)
  const requiredCards = new Set((Array.isArray(chapters) ? chapters : []).filter(c => c?.required).flatMap(c => (c.cards ?? []).map(card => card.id)))
  const record = incomingRecord(state, personId)
  const sections = record ? handbookSectionsOf(state, record) : []
  const checks = record ? new Set((Array.isArray(record.checks) ? record.checks : []).filter(id => WEEK_ONE.some(item => item.id === id))) : new Set<string>()
  const counts: Record<StationId, Count> = {
    reading: { done: progress.read.length, total: READING_IDS.length },
    cards: { done: progress.known.filter(id => requiredCards.has(id)).length, total: requiredCards.size },
    handbook: record ? { done: sections.filter(name => record.reading?.[name] === "got").length, total: sections.length } : null,
    firstWeek: record ? { done: checks.size, total: WEEK_ONE.length } : null,
    day30: record ? { done: record.reviewed ? 1 : 0, total: 1 } : null,
  }
  let nowGiven = false
  return ORDER.map(id => {
    const count = counts[id]
    if (!count) return { id, state: "notInHandoff" as StationState, done: 0, total: 0 }
    const done = count.total > 0 && count.done >= count.total
    const stationState: StationState = done ? "done" : nowGiven ? "todo" : "now"
    if (!done) nowGiven = true
    return { id, state: stationState, done: count.done, total: count.total }
  })
}

export interface TeamRow { personId: string; roleId: string | null; label: string; stations: Station[] }

/**
 * The president's Team view: one row per role, in `state.roles` order. The row is the role's incoming officer when one is named,
 * otherwise its current holder; a role with nobody is skipped. The label is the role's title and the person's first name
 * ("Treasurer · Nora").
 */
export function teamRows(state: DemoState, chapters: Chapter[]): TeamRow[] {
  const person = (id: string | null | undefined) => id ? state.people.find(p => p.id === id) : undefined
  return state.roles.flatMap(role => {
    const record = (state.handoffRoles ?? []).find(h => h?.roleId === role.id)
    const who = person(record?.incomingId) ?? person(role.holderId)
    if (!who) return []
    const first = who.name.trim().split(/\s+/)[0] || who.name
    return [{ personId: who.id, roleId: role.id, label: `${role.displayName} · ${first}`, stations: stationsFor(state, who.id, chapters) }]
  })
}
