/**
 * Handoff learning path (option B, Juanxi 2026-11-28): every officer walks five stations — required reading, rule cards,
 * the predecessor's handbook, the first week and day 30. This file is the shared contract between the card content
 * (content.ts, page chunk only), the saved progress (progress.ts, in the store bundle) and the screens.
 */

/** The six school documents every officer reads before the rule cards (Juanxi's minimum, 2026-11-28): the default reading list. */
export type SchoolReadingId = "handbook" | "eventGuidelines" | "funding" | "reservations" | "outdoor" | "foodSafety"
/** A reading the club added in Settings → Onboarding (2026-11-30): "club-1", "club-2" …, never reused for another link. */
export type ClubReadingId = `club-${number}`
/** Any reading on a club's handover reading list (`org.handoverReadings`; default: the six school documents). */
export type ReadingId = SchoolReadingId | ClubReadingId

export interface RequiredReading {
  id: SchoolReadingId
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
  /** The school document to read before this chapter, if any. Its hint shows only while that document is on the club's list. */
  readFirst?: SchoolReadingId
  cards: RuleCard[]
}

/** One person's saved progress. Ids only; never sent to the AI. */
export interface LearningProgress {
  /** Readings the person marked as read. Ids that left the club's list stay saved; counts use the current list only. */
  read: ReadingId[]
  /** Card ids the person marked "Know it" (the deck's button was "Got it" before 2026-11-29). */
  known: string[]
  /**
   * Readings whose link the person opened (2026-11-30): "I read this" is allowed only after that. Absent when none (older saves
   * have none); a reading already marked read stays read.
   */
  opened?: ReadingId[]
}

/** Progress by person id. Optional on DemoState: absent in older saves, read as empty. */
export type LearningBook = Record<string, LearningProgress>

export type LearningAction =
  | { kind: "open"; readingId: ReadingId }
  | { kind: "read"; readingId: ReadingId; read: boolean }
  | { kind: "card"; cardId: string; known: boolean }
  | { kind: "resetChapter"; cardIds: string[] }
