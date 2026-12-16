import { ASU_PLAYBOOK } from "./asuPlaybook"
import type { PlaybookCategory } from "./types"
import { similarIn, type SimilarOptions } from "../lib/playbookMatch"
import type { CommunityEntry } from "../server/community/contract"

/**
 * The ASU community library (Juanxi, 2026-12-11): questions and answers that every club can read, next to the club's own
 * Playbook. The page's scope menu picks what the list shows: only the club's own questions, only the community's, or both.
 *
 * The community holds the preset ASU Playbook (src/data/asuPlaybook.ts) and, on the server, the answers clubs submitted that a
 * community admin approved (src/server/community/handler.ts, Juanxi approved the table on 2026-12-12). A club's President can
 * mark a new question's first answer "Submit to the community"; it is kept in the club's Playbook as `share: "pending"`, sent to
 * the server's review list, and other clubs read it only after an admin approves it. Without the server (the demo) the
 * community is the preset alone. Everything in the community is read-only to clubs.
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

/**
 * The "Show" choice is a viewer preference, not club data (Juanxi, 2026-12-12): every Playbook visit starts at "Our club + Our
 * community" until the viewer picks another, and then at their last pick. Kept per browser and per person in localStorage.
 */
export const SCOPE_KEY_PREFIX = "platypus.v1.playbookScope."
const scopeStorage = (): Pick<Storage, "getItem" | "setItem"> | null => { try { return window.localStorage } catch { return null } }

export function readScope(personId: string, storage = scopeStorage()): PlaybookScope {
  try {
    const stored = storage?.getItem(SCOPE_KEY_PREFIX + personId)
    return isScope(stored) ? stored : DEFAULT_SCOPE
  } catch { return DEFAULT_SCOPE }
}

export function saveScope(personId: string, scope: PlaybookScope, storage = scopeStorage()) {
  try { storage?.setItem(SCOPE_KEY_PREFIX + personId, scope) } catch { /* Unavailable storage: the pick lasts for this visit. */ }
}

export interface CommunityAnswer {
  id: string
  /** "rule": a summary of an ASU policy record; "experience": general advice from the Platypus team or an approved club. */
  kind: "rule" | "experience"
  /** At most 400 characters. */
  text: string
  /** For rule answers: the policy record it summarises (src/data/policyCatalog.ts). */
  policyId?: string
  /** "club": an approved answer a club submitted. The list never names the club. */
  from?: "club"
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
export const CLUB_AUTHOR = "An ASU club"
export const authorOf = (a: CommunityAnswer) => a.from === "club" ? CLUB_AUTHOR : COMMUNITY_AUTHOR[a.kind]

/** A shared question's id in the list; a President who reuses it sends this id as the question's communityId. */
export const sharedQuestionId = (entryId: string) => `shared-${entryId}`

/**
 * The preset plus the approved entries. An entry whose question reused a community question adds its answer under that question;
 * any other entry becomes a question of its own after the preset, oldest approval first.
 */
export function mergeCommunity(entries: readonly CommunityEntry[], preset: readonly CommunityQuestion[] = ASU_PLAYBOOK): CommunityQuestion[] {
  if (!entries.length) return preset as CommunityQuestion[]
  const list = preset.map(q => ({ ...q, answers: [...q.answers] }))
  const byId = new Map(list.map(q => [q.id, q]))
  const ordered = [...entries].sort((a, b) => a.approvedOn.localeCompare(b.approvedOn) || a.id.localeCompare(b.id))
  const later: CommunityEntry[] = []
  const answer = (e: CommunityEntry): CommunityAnswer => ({ id: e.id, kind: "experience", text: e.answer, from: "club" })
  for (const entry of ordered) {
    if (entry.communityId) { later.push(entry); continue }
    const q: CommunityQuestion = { id: sharedQuestionId(entry.id), text: entry.question, category: entry.category, policyIds: [], answers: [answer(entry)] }
    list.push(q)
    byId.set(q.id, q)
  }
  // Answers to a reused question attach once every shared question exists; an unknown target becomes its own question.
  for (const entry of later) {
    const target = byId.get(entry.communityId as string)
    if (target) target.answers.push(answer(entry))
    else list.push({ id: sharedQuestionId(entry.id), text: entry.question, category: entry.category, policyIds: [], answers: [answer(entry)] })
  }
  return list
}

/** The community's questions, optionally of one category, in the library's order. */
export function communityQuestions(category?: string | null, list: readonly CommunityQuestion[] = ASU_PLAYBOOK): CommunityQuestion[] {
  return (category ? list.filter(q => q.category === category) : list) as CommunityQuestion[]
}

export const communityQuestion = (id: string | null | undefined, list: readonly CommunityQuestion[] = ASU_PLAYBOOK) => (id ? list.find(q => q.id === id) : undefined)

/** Up to three community questions most like `text` (same rules as the club's own suggestions). */
export const similarCommunityQuestions = (text: string, opts: SimilarOptions = {}, list: readonly CommunityQuestion[] = ASU_PLAYBOOK) => similarIn(list, text, opts)
