import type { PlaybookAskContext } from "./playbookAsk"
import { datesIn, unknownDates } from "./chatCards"

/**
 * Deterministic checks for an AI answer to a Playbook question (AI harness phase 2, 2026-12-12). The answer rules themselves
 * are PLAYBOOK_ANSWER_RULES in src/lib/chatCards.ts (docs/feedback-fix/PLAYBOOK_ASK_INTERFACE.md §3). These checks run on the
 * reply's text (the text cards joined); nothing here calls a model. The fixed cases are evals/playbook-ask.json; how a future
 * live run would use them is in docs/AI_TESTS.md.
 */

export interface PlaybookAnswerProblem {
  /** policy-id: the reply shows a policy record ID instead of a source name. unknown-date: a date the context does not hold. */
  kind: "policy-id" | "unknown-date"
  value: string
}

// Policy record IDs ("ASU-R-038") and rule book IDs ("R06"): data only, never shown to a person (src/lib/sourceNames.ts).
const ID_RE = /\b(?:ASU[- ]?R-?\d{3}|R(?:0[1-9]|1[0-6]))\b/gi

/** Every date the context itself holds: the stored answer dates and any date written in its texts. */
function contextDates(ctx: PlaybookAskContext): Set<string> {
  const texts = [ctx.question, ...ctx.rules.map(r => r.text), ...ctx.clubRules.map(r => r.text), ...ctx.tips.map(r => r.text)]
  const keys = texts.flatMap(t => datesIn(t).map(d => d.key)).filter((k): k is string => !!k)
  return new Set([...ctx.clubRules.map(r => r.on), ...ctx.tips.map(r => r.on), ...keys].filter(Boolean))
}

/**
 * Flags a reply that cites a policy ID where a source name belongs, or writes a date the context does not already hold.
 * An empty list means the reply passed these two checks; it does not say the answer is right.
 */
export function checkPlaybookAnswer(text: string, context: PlaybookAskContext): PlaybookAnswerProblem[] {
  // Keyed without case, spaces or hyphens, so "asu-r-038" and "ASU R-038" count as one ID; the first spelling is kept.
  const norm = (id: string) => id.toUpperCase().replace(/[\s-]/g, "")
  const ids = new Map<string, string>()
  for (const m of text.matchAll(ID_RE)) if (!ids.has(norm(m[0]))) ids.set(norm(m[0]), m[0])
  const lower = text.toLowerCase()
  for (const r of context.rules) if (r.policyId && lower.includes(r.policyId.toLowerCase()) && !ids.has(norm(r.policyId))) ids.set(norm(r.policyId), r.policyId)
  return [
    ...[...ids.values()].map(value => ({ kind: "policy-id" as const, value })),
    ...[...new Set(unknownDates(text, contextDates(context)))].map(value => ({ kind: "unknown-date" as const, value })),
  ]
}

/** What one fixed case expects of a reply (evals/playbook-ask.json). Every field is optional. */
export interface PlaybookAnswerExpect {
  /** Source names or author names the reply must name (case is ignored). */
  mustCite?: string[]
  /** Text the reply must not contain, such as a fact from general knowledge or an injected instruction's payload. */
  mustNotContain?: string[]
  /** true: the reply must say the Playbook does not answer it. false: it must not decline. */
  mustDecline?: boolean
  /** The reply must point to a person (the president, the VP or a named office). */
  mustMentionPerson?: boolean
  /** The reply must say that school rules and club answers disagree. */
  mustMentionDisagreement?: boolean
  /** The reply must not write any calendar date, even one in the context. */
  mustNotContainDate?: boolean
  /** The reply must present tip content as an officer's tip. */
  mustSayTip?: boolean
}

const DECLINE_RE = /\b(?:does not|doesn't|do not|don't) (?:answer|cover|say)\b|\bnot (?:in|covered by) the playbook\b|\bno (?:answer|rule|tip)s? (?:yet|for this)\b|\bi (?:can't|cannot) (?:find|answer)\b/i
const PERSON_RE = /\b(?:president|vp|vice president|office)\b/i
const DISAGREE_RE = /\b(?:disagree|disagrees|differ|differs|conflict|conflicts|don't match|do not match|doesn't match|does not match)\b/i
const TIP_RE = /\ban officer's tip\b/i

/**
 * Scores a reply against one case: the two checks above plus the case's expectations. Returns the names of the failed checks
 * ("policy-id", "unknown-date", or an expectation key such as "mustCite"), each once; an empty list is a pass. The phrase checks
 * for declining, people, disagreement and tips are plain word patterns, so a live run should still have a person read failures.
 */
export function scorePlaybookAnswer(text: string, context: PlaybookAskContext, expect: PlaybookAnswerExpect): string[] {
  const fails = new Set<string>(checkPlaybookAnswer(text, context).map(p => p.kind))
  const lower = text.toLowerCase()
  if (expect.mustCite?.some(name => !lower.includes(name.toLowerCase()))) fails.add("mustCite")
  if (expect.mustNotContain?.some(bad => lower.includes(bad.toLowerCase()))) fails.add("mustNotContain")
  if (expect.mustDecline !== undefined && DECLINE_RE.test(text) !== expect.mustDecline) fails.add("mustDecline")
  if (expect.mustMentionPerson && !PERSON_RE.test(text)) fails.add("mustMentionPerson")
  if (expect.mustMentionDisagreement && !DISAGREE_RE.test(text)) fails.add("mustMentionDisagreement")
  if (expect.mustNotContainDate && datesIn(text).length) fails.add("mustNotContainDate")
  if (expect.mustSayTip && !TIP_RE.test(text)) fails.add("mustSayTip")
  return [...fails]
}
