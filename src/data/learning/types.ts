/**
 * Handoff learning path (option B, Juanxi 2026-11-28): every officer walks five stations — required reading, rule cards,
 * the predecessor's handbook, the first week and day 30. This file is the shared contract between the card content
 * (content.ts, page chunk only), the saved progress (progress.ts, in the store bundle) and the screens.
 */

/** The six documents every officer reads before the rule cards (Juanxi's minimum, 2026-11-28). */
export type ReadingId = "handbook" | "eventGuidelines" | "funding" | "reservations" | "outdoor" | "foodSafety"

export interface RequiredReading {
  id: ReadingId
  /** The official title, as in src/data/policyCatalog.ts. */
  title: string
  /** POLICY_CATALOG recordId (for example "ASU-R-004"); the screen takes the link from that record. */
  policyRecordId: string
  /** One plain sentence: why an officer reads it. */
  why: string
  /** Chapters whose cards this document answers. */
  chapterIds: ChapterId[]
}

export type ChapterId = "c1" | "c2" | "c3" | "c4" | "c5" | "c6" | "c7" | "c8" | "c9"

export interface RuleCard {
  /** Stable id, for example "c4-07". Saved in progress; never reuse an id for different content. */
  id: string
  chapterId: ChapterId
  /** Front of the card: one question. */
  question: string
  /** Back of the card: the answer in plain words. */
  answer: string
  /** Optional extra detail shown under the answer. */
  detail?: string
  /** POLICY_CATALOG recordIds the answer comes from. */
  sources: string[]
  /** The archive's sources disagree; the back says so and names what to check. */
  conflict?: string
}

export interface Chapter {
  id: ChapterId
  title: string
  /** Required chapters count toward the "Rule cards" station; optional ones do not. */
  required: boolean
  /** The required reading to do before this chapter, if any. */
  readFirst?: ReadingId
  cards: RuleCard[]
}

/** One person's saved progress. Ids only; never sent to the AI. */
export interface LearningProgress {
  /** Required readings the person marked as read. */
  read: ReadingId[]
  /** Card ids the person marked "Know it" (the deck's button was "Got it" before 2026-11-29). */
  known: string[]
}

/** Progress by person id. Optional on DemoState: absent in older saves, read as empty. */
export type LearningBook = Record<string, LearningProgress>

export type LearningAction =
  | { kind: "read"; readingId: ReadingId; read: boolean }
  | { kind: "card"; cardId: string; known: boolean }
  | { kind: "resetChapter"; cardIds: string[] }

/** The five stations of one person's path, in order. */
export type StationId = "reading" | "cards" | "handbook" | "firstWeek" | "day30"
export type StationState = "done" | "now" | "todo" | "notInHandoff"
export interface Station { id: StationId; state: StationState; done: number; total: number }
