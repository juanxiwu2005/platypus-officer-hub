import { ASU_PLAYBOOK } from "./asuPlaybook"
import type { PlaybookCategory } from "./types"
import { similarIn, type SimilarOptions } from "../lib/playbookMatch"

/**
 * The ASU community library (Juanxi, 2026-12-11): questions and answers that every club can read, next to the club's own
 * Playbook. The page's scope menu picks what the list shows: only the club's own questions, only the community's, or both.
 *
 * Phase 1 (this file): the community holds the preset ASU Playbook (src/data/asuPlaybook.ts), read-only. A club's President can
 * mark a new question's first answer "Submit to the community"; it is kept in the club's Playbook as `share: "pending"`
 * until an admin approves it. The shared server table and the admin review list come with the database change described in
 * docs/settings-redesign/PROGRESS.md; until then nothing a club writes reaches another club.
 *
 * Duplicates (Juanxi's choice "A", 2026-12-11): while someone types a new question the form suggests similar questions from
 * the club and from the community, so they can add their answer there. Admins do not merge questions at review.
 */

export type PlaybookScope = "club" | "community" | "both"
export const PLAYBOOK_SCOPES: { id: PlaybookScope; label: string }[] = [
  { id: "club", label: "Our club" },
  { id: "community", label: "Our community" },
  { id: "both", label: "Our club + Our community" },
]
/** Where a club with no questions of its own starts, so it can read the preset ASU Playbook at once (src/pages/Playbook.tsx). */
export const DEFAULT_SCOPE: PlaybookScope = "both"
export const isScope = (value: unknown): value is PlaybookScope => PLAYBOOK_SCOPES.some(scope => scope.id === value)

export interface CommunityAnswer {
  id: string
  /** "rule": a summary of an ASU policy record; "experience": general advice from the Platypus team or an approved club. */
  kind: "rule" | "experience"
  /** At most 400 characters. */
  text: string
  /** For rule answers: the policy record it summarises (src/data/policyCatalog.ts). */
  policyId?: string
}
export interface CommunityQuestion {
  id: string
  /** At most 100 characters. */
  text: string
  category: PlaybookCategory
  policyIds: string[]
  answers: CommunityAnswer[]
}

/** Who wrote a community answer, as the list shows it. */
export const COMMUNITY_AUTHOR: Record<CommunityAnswer["kind"], string> = { rule: "ASU rule book", experience: "Platypus team" }

/** The community's questions, optionally of one category, in the library's order. */
export function communityQuestions(category?: string | null): CommunityQuestion[] {
  return category ? ASU_PLAYBOOK.filter(q => q.category === category) : ASU_PLAYBOOK
}

export const communityQuestion = (id: string | null | undefined) => (id ? ASU_PLAYBOOK.find(q => q.id === id) : undefined)

/** Up to three community questions most like `text` (same rules as the club's own suggestions). */
export const similarCommunityQuestions = (text: string, opts: SimilarOptions = {}) => similarIn(ASU_PLAYBOOK, text, opts)
