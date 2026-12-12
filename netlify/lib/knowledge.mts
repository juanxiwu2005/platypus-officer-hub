import { buildIndex, chunkText, searchPassages, type PassageIndex, type ScoredPassage, type SearchOptions } from "../../src/lib/knowledgeSearch.ts"
import { policyArchive } from "./policy-archive.mts"

/**
 * The 64-record ASU policy archive as searchable passages (AI harness, 2026-12-12). Server only: the archive text never enters the
 * browser bundle. Each record is cut into passages of about 900 characters (src/lib/knowledgeSearch.ts), so a question reaches the
 * paragraph that answers it, not the start of the page. The index is built once per function instance.
 */

let archiveIndex: PassageIndex | null = null

export function policyArchiveIndex(): PassageIndex {
  if (archiveIndex) return archiveIndex
  archiveIndex = buildIndex(policyArchive().flatMap(record => chunkText(record.detail).map(text => ({
    id: record.recordId, source: record.officialName, url: record.sourceUrl, text,
  }))))
  return archiveIndex
}

/** The archive passages that best answer a question: by default at most 5, at most 2 from one record, about 7,000 characters. */
export function searchArchive(question: string, opts: SearchOptions = {}): ScoredPassage[] {
  return searchPassages(policyArchiveIndex(), question, opts)
}

/** The passages of one record that best answer a question, or its opening passages when none matches. */
export function searchRecord(recordId: string, question: string, limit = 3): ScoredPassage[] {
  const index = policyArchiveIndex()
  const items = index.items.filter(i => i.passage.id === recordId)
  if (!items.length) return []
  const hits = searchPassages(index, question, { limit, perSource: limit, maxChars: 6_000, minShare: 0, only: p => p.id === recordId })
  return hits.length ? hits : items.slice(0, limit).map(i => ({ ...i.passage, score: 0 }))
}

/** One source passage the Ask AI may read and cite: an archive passage (`policy`) or a Playbook question (`playbook`). */
export interface AskSource { id: string; kind: "policy" | "playbook"; source: string; url?: string | null; text: string }

/** At most this many policy passages go with one Ask message, together at most this many characters. */
export const MAX_POLICY_PASSAGES = 6
export const MAX_POLICY_CHARS = 7_500

/**
 * The sources for one Ask message: the Playbook questions closest to it, the passages of the archive records those questions cite
 * (the Playbook's own link to the rule), then the archive passages that best match the message. No passage twice.
 */
export function askSources(question: string, playbook: readonly { id: string; source: string; text: string; policyIds: string[] }[]): AskSource[] {
  // In a record a Playbook question cites, look for the passage that backs that question's answers (the question plus its answers).
  const linked = playbook.slice(0, 2).flatMap(h => h.policyIds.map(id => ({ id, query: `${question}\n${h.text}` })))
    .filter((l, i, all) => all.findIndex(x => x.id === l.id) === i).slice(0, 3)
  const candidates = [...linked.flatMap(l => searchRecord(l.id, l.query, 1)), ...searchArchive(question, { limit: MAX_POLICY_PASSAGES, maxChars: MAX_POLICY_CHARS })]
  const policy: AskSource[] = []
  const seen = new Set<string>()
  let used = 0
  for (const p of candidates) {
    if (policy.length >= MAX_POLICY_PASSAGES || seen.has(p.text)) continue
    if (policy.length && used + p.text.length > MAX_POLICY_CHARS) continue
    seen.add(p.text); used += p.text.length
    policy.push({ id: p.id, kind: "policy", source: p.source, url: p.url ?? null, text: p.text })
  }
  return [...playbook.map(h => ({ id: h.id, kind: "playbook" as const, source: h.source, text: h.text })), ...policy]
}
