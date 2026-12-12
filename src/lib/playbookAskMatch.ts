import { ASU_PLAYBOOK } from "../data/asuPlaybook"
import { authorOf, type CommunityQuestion } from "../data/community"
import { PLAYBOOK_CATEGORIES, playbookOf } from "../data/playbook"
import { policySourceById } from "../data/policyCatalog"
import type { DemoState } from "../data/types"
import { playbookAskContext, type PlaybookAskContext } from "./playbookAsk"
import { MAX_ASK_ITEMS } from "./playbookAskWire"
import { questionWords, similarityScore, type MatchableQuestion } from "./playbookMatch"
import { sourceName } from "./sourceNames"

/**
 * Which Playbook question an Ask message is about (AI harness, Juanxi 2026-12-12: "make sure the AI reaches all the data").
 *
 * Ask AI on a club question already hands Ask its answers (playbookAsk.ts). A question from the ASU community library, or one the
 * person types, used to reach Ask as bare text, so the AI never saw the Playbook's answers and the rule book said it had none.
 * Here the message is matched to the club's own questions and to the community library; the best match travels to /api/chat as
 * `playbookQuestion` and the assistant answers from it under the Playbook answer rules (chatSystemFor in chatCards.ts).
 *
 * Pure and deterministic; it reuses the Playbook's own word matcher (playbookMatch.ts). Loaded on first use, outside the startup
 * bundle.
 */

/** A typed message must be at least this close to a question (word overlap plus bonuses; 1 = same words). */
export const ASK_MATCH_MIN = 0.6

const categoryLabel = (id: string) => PLAYBOOK_CATEGORIES.find(c => c.id === id)?.label ?? id
const normal = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()

/** A community question's answers as an Ask context: rule summaries with their source, and the shared tips. No dates, no votes. */
export function communityAskContext(q: CommunityQuestion): PlaybookAskContext {
  return {
    kind: "playbook-question",
    questionId: q.id,
    question: q.text,
    category: categoryLabel(q.category),
    rules: q.answers.filter(a => a.kind === "rule").slice(0, MAX_ASK_ITEMS).map(a => ({
      policyId: a.policyId ?? "", sourceName: a.policyId ? sourceName(a.policyId) : authorOf(a),
      sourceUrl: a.policyId ? policySourceById(a.policyId)?.sourceUrl ?? null : null, text: a.text,
    })),
    clubRules: [],
    tips: q.answers.filter(a => a.kind === "experience").slice(0, MAX_ASK_ITEMS).map(a => ({ answerId: a.id, text: a.text, author: authorOf(a), on: "", likes: 0, dislikes: 0 })),
  }
}

/** The Ask context for a question id: the club's own question first, then the community library. */
export function playbookContextById(s: DemoState, id: string, community: readonly CommunityQuestion[] = ASU_PLAYBOOK): PlaybookAskContext | null {
  const club = playbookAskContext(s, id)
  if (club) return club
  const shared = community.find(q => q.id === id)
  return shared ? communityAskContext(shared) : null
}

/** True when `id` names one of the club's own Playbook questions (merged ones included). */
export const isClubQuestion = (s: DemoState, id: string) => playbookOf(s).questions.some(q => q.id === id)

/**
 * The Playbook question a message asks, or null. The same wording (ignoring case and punctuation) wins outright; otherwise the
 * closest question at ASK_MATCH_MIN or above. The club's own question wins a tie with the community's, because its answers
 * include the club's rules.
 */
export function matchPlaybookAsk(s: DemoState, message: string, community: readonly CommunityQuestion[] = ASU_PLAYBOOK): PlaybookAskContext | null {
  const words = questionWords(message)
  if (!words.size) return null
  type Candidate = MatchableQuestion & { club: boolean }
  const candidates: Candidate[] = [
    ...playbookOf(s).questions.filter(q => !q.mergedInto).map(q => ({ id: q.id, text: q.text, category: q.category, policyIds: q.policyIds, club: true })),
    ...community.map(q => ({ id: q.id, text: q.text, category: q.category, policyIds: q.policyIds, club: false })),
  ]
  const typed = normal(message)
  const exact = candidates.find(q => normal(q.text) === typed)
  const best = exact ?? candidates
    .map((q, i) => ({ q, i, score: similarityScore(words, q) }))
    .filter(x => x.score >= ASK_MATCH_MIN)
    .sort((a, b) => b.score - a.score || Number(b.q.club) - Number(a.q.club) || a.i - b.i)[0]?.q
  if (!best) return null
  return best.club ? playbookAskContext(s, best.id) : playbookContextById(s, best.id, community)
}
