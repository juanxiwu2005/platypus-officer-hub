import { ASU_PLAYBOOK } from "../data/asuPlaybook"
import type { CommunityQuestion } from "../data/community"
import { playbookOf } from "../data/playbook"
import type { DemoState } from "../data/types"
import { playbookAskContext, type PlaybookAskContext } from "./playbookAsk"
import { communityAskContext } from "./playbookAskMatch"
import { buildIndex, searchPassages, type Passage } from "./knowledgeSearch"

/**
 * The club's Playbook as searchable passages for Ask (AI harness, 2026-12-12). Every live question of the club and of the ASU
 * community library becomes one passage: the question, then its school rules (with source names), the club's own rules and the
 * officers' tips, in the same words the Playbook shows. The AI gets the few passages closest to the message, beside the club data
 * and the policy archive passages (netlify/functions/chat.mts). Loaded on first use, outside the startup bundle.
 */

/** A Playbook passage, as it travels to /api/chat (`playbookHits`) and into the AI's sources. */
export interface PlaybookHit { id: string; source: string; text: string; policyIds: string[] }

/** At most this many Playbook passages go with one message, each at most this long. */
export const MAX_PLAYBOOK_HITS = 3
export const MAX_PLAYBOOK_HIT_CHARS = 1_500

function contextText(c: PlaybookAskContext): string {
  const lines = [`Question: ${c.question}`]
  for (const r of c.rules) lines.push(`School rule (${r.sourceName || "school source"}): ${r.text}`)
  for (const r of c.clubRules) lines.push(`Club rule${r.author ? ` · ${r.author}` : ""}: ${r.text}`)
  for (const t of c.tips) lines.push(`Officer's tip${t.author ? ` (${t.author})` : ""}${t.likes ? `, ${t.likes} likes` : ""}: ${t.text}`)
  return lines.join("\n").slice(0, MAX_PLAYBOOK_HIT_CHARS)
}

/**
 * Every Playbook question the club can read (its own first, then the community library's), as passages. With no club (`null`: a
 * club whose data may not reach the AI yet), only the community library's.
 */
export function playbookPassages(s: DemoState | null, community: readonly CommunityQuestion[] = ASU_PLAYBOOK): (Passage & { policyIds: string[] })[] {
  const club = !s ? [] : playbookOf(s).questions.filter(q => !q.mergedInto).flatMap(q => {
    const c = playbookAskContext(s, q.id)
    return c && (c.rules.length || c.clubRules.length || c.tips.length) ? [{ id: q.id, source: "Club Playbook", text: contextText(c), policyIds: q.policyIds.slice(0, 5) }] : []
  })
  const clubTexts = new Set(club.map(p => p.text.split("\n")[0].toLowerCase()))
  const shared = community.map(q => ({ id: q.id, source: "ASU community Playbook", text: contextText(communityAskContext(q)), policyIds: q.policyIds.slice(0, 5) }))
    // A question the club already copied into its own Playbook is read from the club's copy.
    .filter(p => !clubTexts.has(p.text.split("\n")[0].toLowerCase()))
  return [...club, ...shared]
}

/** The Playbook passages closest to a message, best first (none when nothing shares a search word with it). */
export function searchPlaybook(s: DemoState | null, message: string, community: readonly CommunityQuestion[] = ASU_PLAYBOOK): PlaybookHit[] {
  return searchPassages(buildIndex(playbookPassages(s, community)), message, { limit: MAX_PLAYBOOK_HITS, perSource: MAX_PLAYBOOK_HITS, maxChars: MAX_PLAYBOOK_HITS * MAX_PLAYBOOK_HIT_CHARS })
    .map(p => ({ id: p.id, source: p.source, text: p.text, policyIds: (p as Passage & { policyIds?: string[] }).policyIds ?? [] }))
}

/** Checks Playbook hits sent by the browser (demo mode only; a server reads the club's own Playbook): known fields, capped. */
export function cleanPlaybookHits(v: unknown): PlaybookHit[] {
  if (!Array.isArray(v)) return []
  const text = (x: unknown, max: number) => typeof x === "string" ? x.trim().slice(0, max) : ""
  return v.slice(0, MAX_PLAYBOOK_HITS).flatMap(h => {
    const r = h && typeof h === "object" ? h as Record<string, unknown> : {}
    const policyIds = (Array.isArray(r.policyIds) ? r.policyIds : []).filter((x): x is string => typeof x === "string" && /^ASU-R-\d{3}$/.test(x)).slice(0, 5)
    const hit = { id: text(r.id, 120), source: text(r.source, 60), text: text(r.text, MAX_PLAYBOOK_HIT_CHARS), policyIds }
    return hit.id && hit.text ? [hit] : []
  })
}
