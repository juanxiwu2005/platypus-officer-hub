import type { DemoState } from "../types"
import type { LearningAction, LearningBook, LearningProgress, ReadingId } from "./types"
import { handoverReadingIds, isReadingId, isSchoolReadingId, READING_IDS } from "./readings"

/**
 * Saved learning-path progress (option B, Juanxi 2026-11-28): which readings and which rule cards each person has marked, and
 * (2026-11-30) which reading links they opened. Ids only, so nothing a person wrote is ever stored here, and `learning` is never
 * sent to the AI (src/lib/aiContext.ts builds its snapshot field by field and has no learning field; src/test/learningProgress.test.ts
 * proves it).
 *
 * This module is in the store's entry chunk (the reducer and loading use it). It must not import the card content
 * (src/data/learning/content.ts), which loads with the learning screens only.
 */

/** The six school readings, in reading order (the default list; the club's own list is `handoverReadingIds`). */
export { READING_IDS }
/** A rule card id: chapter c1–c9, a dash, two digits ("c4-07"). */
export const CARD_ID = /^c[1-9]-\d{2}$/
/** At most this many known card ids per person: a guard against a hostile import, far above the real card count. */
export const KNOWN_MAX = 500
/** At most this many read or opened reading ids per person (club ids are never reused, so old ones may stay saved). */
export const READ_MAX = 200
/** Required rule cards are chapters c1–c6 (75 cards; Juanxi kept all 75 on 2026-11-29). The Handoff steps count them without loading the content. */
export const REQUIRED_CARD = /^c[1-6]-\d{2}$/
export const REQUIRED_CARD_COUNT = 75

const EMPTY: LearningProgress = Object.freeze({ read: Object.freeze([]) as unknown as ReadingId[], known: Object.freeze([]) as unknown as string[] })

const isCardId = (v: unknown): v is string => typeof v === "string" && CARD_ID.test(v)
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
/** Valid, unique values in first-seen order. */
const uniqueOf = <T extends string>(v: unknown, ok: (x: unknown) => x is T, max: number): T[] =>
  Array.isArray(v) ? [...new Set(v.filter(ok))].slice(0, max) : []
/** An entry; `opened` only when it has ids, so an entry without opened links keeps its older shape. */
const entryOf = (read: ReadingId[], known: string[], opened: ReadingId[] = []): LearningProgress => ({ read, known, ...(opened.length ? { opened } : {}) })
const isEmpty = (e: LearningProgress) => !e.read.length && !e.known.length && !e.opened?.length

/** One saved entry cleaned: well-formed reading and card ids, each once. Ids no longer on the club's list stay (counts skip them). */
const cleanEntry = (raw: unknown): LearningProgress => {
  const x = isRecord(raw) ? raw : {}
  return entryOf(uniqueOf(x.read, isReadingId, READ_MAX), uniqueOf(x.known, isCardId, KNOWN_MAX), uniqueOf(x.opened, isReadingId, READ_MAX))
}
const same = (a: LearningProgress, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
/** The saved book, or an empty one when it is absent or not an object. */
const bookOf = (s: DemoState): LearningBook => isRecord(s.learning) ? s.learning as LearningBook : {}

/** One person's progress; empty when they have none. A malformed entry (a save that was not cleaned) is read clean and never throws. */
export function progressOf(state: DemoState, personId: string): LearningProgress {
  const book = bookOf(state)
  if (typeof personId !== "string" || !Object.prototype.hasOwnProperty.call(book, personId)) return EMPTY
  const raw: unknown = book[personId]
  const clean = cleanEntry(raw)
  if (isEmpty(clean)) return EMPTY
  return same(clean, raw) ? raw as LearningProgress : clean
}

/** The state with one person's entry replaced. An empty entry is removed, and an empty book removes `learning`, so a save stays tidy. */
function withEntry(state: DemoState, personId: string, entry: LearningProgress): DemoState {
  const rest = Object.fromEntries(Object.entries(bookOf(state)).filter(([id]) => id !== personId))
  const book: LearningBook = isEmpty(entry) ? rest : { ...rest, [personId]: entry }
  if (Object.keys(book).length) return { ...state, learning: book }
  const { learning: _gone, ...without } = state
  void _gone
  return without
}

/**
 * The reducer case (`learnAction`). A person changes only their own entry: the store passes `state.viewerId` as `actorId`, and the
 * action names no person. Anyone in the club may study, a next officer who has not taken the role yet included (READ_ONLY_OK).
 * Open first (2026-11-30): a reading can be opened, and then marked read, only while it is on the club's list, and marking it read
 * needs its link opened first; unmarking is always allowed. Returns `state` itself when the action is invalid or changes nothing.
 */
export function changeLearning(state: DemoState, action: LearningAction, actorId: string): DemoState {
  if (!isRecord(action) || typeof actorId !== "string" || !actorId) return state
  if (!Array.isArray(state.people) || !state.people.some(p => p?.id === actorId)) return state
  const mine = progressOf(state, actorId)
  const opened = mine.opened ?? []
  const listed = (id: ReadingId) => handoverReadingIds(state).includes(id)
  switch (action.kind) {
    case "open": {
      if (!isReadingId(action.readingId) || !listed(action.readingId) || opened.includes(action.readingId) || opened.length >= READ_MAX) return state
      return withEntry(state, actorId, entryOf([...mine.read], [...mine.known], [...opened, action.readingId]))
    }
    case "read": {
      if (!isReadingId(action.readingId) || typeof action.read !== "boolean") return state
      const has = mine.read.includes(action.readingId)
      if (has === action.read) return state
      if (action.read && (!listed(action.readingId) || !opened.includes(action.readingId) || mine.read.length >= READ_MAX)) return state
      // School readings stay in reading order, whatever order they were marked in; club readings follow in the order marked.
      const marked = [...mine.read, action.readingId]
      const read = action.read ? [...READING_IDS.filter(id => marked.includes(id)), ...marked.filter(id => !isSchoolReadingId(id))] : mine.read.filter(id => id !== action.readingId)
      return withEntry(state, actorId, entryOf(read, [...mine.known], [...opened]))
    }
    case "card": {
      if (!isCardId(action.cardId) || typeof action.known !== "boolean") return state
      const has = mine.known.includes(action.cardId)
      if (has === action.known) return state
      if (action.known && mine.known.length >= KNOWN_MAX) return state
      const known = action.known ? [...mine.known, action.cardId] : mine.known.filter(id => id !== action.cardId)
      return withEntry(state, actorId, entryOf([...mine.read], known, [...opened]))
    }
    case "resetChapter": {
      if (!Array.isArray(action.cardIds)) return state
      const drop = new Set(action.cardIds.filter(isCardId))
      if (!mine.known.some(id => drop.has(id))) return state
      return withEntry(state, actorId, entryOf([...mine.read], mine.known.filter(id => !drop.has(id)), [...opened]))
    }
    default: return state
  }
}

/**
 * Clean the learning book of a loaded, reset or imported state: entries only for people in the club, well-formed reading and card
 * ids only, each once, at most READ_MAX readings (read and opened) and KNOWN_MAX cards; empty entries are dropped. A reading id no
 * longer on the club's list is kept (the list may change back; counts skip it). A book that is not an object is removed.
 * Returns `s` itself when nothing changes (an absent book included).
 */
export function withSanitizedLearning(s: DemoState): DemoState {
  const raw: unknown = s.learning
  if (raw === undefined) return s
  const people = new Set(Array.isArray(s.people) ? s.people.map(p => p?.id).filter((id): id is string => typeof id === "string") : [])
  const kept: [string, LearningProgress][] = []
  for (const [personId, entry] of isRecord(raw) ? Object.entries(raw) : []) {
    if (!people.has(personId)) continue
    const clean = cleanEntry(entry)
    if (!isEmpty(clean)) kept.push([personId, clean])
  }
  // fromEntries defines own properties, so even a person id such as "__proto__" cannot reach the prototype.
  const book: LearningBook = Object.fromEntries(kept)
  if (!Object.keys(book).length) {
    const { learning: _gone, ...without } = s
    void _gone
    return without
  }
  return JSON.stringify(book) === JSON.stringify(raw) ? s : { ...s, learning: book }
}
