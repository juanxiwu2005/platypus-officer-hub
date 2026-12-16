/**
 * Passage search for Ask (AI harness, Juanxi 2026-12-12: "the AI should search the rules file and the club's other data, not only
 * the Playbook"). Pure and deterministic, no packages: the texts are cut into passages, and a question is matched to them with
 * BM25 (rare words count more than common ones) plus a bonus when two of the question's words stand side by side in the passage.
 *
 * It replaces a title-weighted word count that ranked short "how to" pages above the policy that held the answer, and that sent the
 * AI 4,000 characters around the first place the word "who" appeared instead of the sentence that answers the question.
 * The server indexes the 64-record ASU policy archive with it (netlify/lib/knowledge.mts); the club's Playbook is indexed the same
 * way (src/lib/clubKnowledge.ts).
 */

export interface Passage {
  /** The id the answer cites: an archive record id (ASU-R-026) or a Playbook question id. */
  id: string
  /** Where it comes from, as people read it (the official source name, or "Club Playbook"). */
  source: string
  url?: string | null
  text: string
}
export interface ScoredPassage extends Passage { score: number }

const STOP = new Set([
  "a", "about", "after", "all", "also", "an", "and", "any", "are", "as", "at", "be", "been", "before", "by", "can", "could", "do",
  "does", "did", "for", "from", "get", "has", "have", "how", "i", "if", "in", "into", "is", "it", "its", "may", "me", "my", "of",
  "on", "or", "our", "should", "so", "that", "the", "their", "them", "then", "there", "these", "this", "to", "us", "was", "we",
  "were", "what", "when", "where", "which", "will", "with", "would", "you", "your",
])
const NUMBER_WORDS: Record<string, string> = { "1": "one", "2": "two", "3": "three", "4": "four", "5": "five", "6": "six", "7": "seven", "8": "eight", "9": "nine", "10": "ten" }

/** A word's search form: lower case, numbers as words, a plural "s" dropped ("requests" → "request", "officers" → "officer"). */
function stem(word: string): string {
  const w = NUMBER_WORDS[word] ?? word
  if (w.length > 4 && w.endsWith("ies")) return `${w.slice(0, -3)}y`
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) return w.slice(0, -1)
  return w
}

/**
 * The search words of a text, in order. "USG-T", "USGT" and "USG Tempe" all read as usg + tempe, so the hyphenated short form in a
 * question finds the long form in the archive.
 */
export function searchWords(text: string): string[] {
  const t = text.toLowerCase()
    .replace(/\busg\s*[-‐–]?\s*t\b/g, "usg tempe")
    .replace(/\busgt\b/g, "usg tempe")
    .replace(/\basasu\b/g, "asasu usg")
  return (t.match(/[a-z0-9]+/g) ?? []).filter(w => !STOP.has(w)).map(stem).filter(w => w.length > 1)
}

/**
 * Cuts a long text into passages of about `size` characters at line breaks, each repeating the last line of the one before
 * (so a sentence split across two passages is still whole in one of them). A single line longer than `size` is cut at sentence ends.
 */
export function chunkText(text: string, size = 900): string[] {
  const lines = text.split(/\n+/).map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean)
    .flatMap(l => l.length <= size ? [l] : (l.match(/[^.!?]+[.!?]*\s*/g) ?? [l]).reduce<string[]>((acc, s) => {
      const last = acc.at(-1)
      if (last !== undefined && last.length + s.length <= size) acc[acc.length - 1] = last + s
      else acc.push(s.slice(0, size * 2))
      return acc
    }, []).map(s => s.trim()))
  const out: string[] = []
  let current: string[] = []
  let length = 0
  for (const line of lines) {
    if (length && length + line.length > size) {
      out.push(current.join("\n"))
      const carry = current.at(-1)!
      current = carry.length < size / 3 ? [carry] : []
      length = current.reduce((n, l) => n + l.length + 1, 0)
    }
    current.push(line); length += line.length + 1
  }
  if (current.length) out.push(current.join("\n"))
  return out
}

interface IndexedPassage { passage: Passage; words: string[]; counts: Map<string, number>; pairs: Set<string> }
export interface PassageIndex { items: IndexedPassage[]; df: Map<string, number>; avgLength: number }

/** Builds the search index once; reuse it for every question. */
export function buildIndex(passages: readonly Passage[]): PassageIndex {
  const df = new Map<string, number>()
  const items = passages.map(passage => {
    const words = searchWords(`${passage.source}\n${passage.text}`)
    const counts = new Map<string, number>()
    for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1)
    for (const w of counts.keys()) df.set(w, (df.get(w) ?? 0) + 1)
    const pairs = new Set(words.slice(1).map((w, i) => `${words[i]} ${w}`))
    return { passage, words, counts, pairs }
  })
  const avgLength = items.reduce((n, i) => n + i.words.length, 0) / Math.max(1, items.length)
  return { items, df, avgLength }
}

export interface SearchOptions {
  /** At most this many passages. */
  limit?: number
  /** At most this many passages from one source id (so one long page cannot fill every slot). */
  perSource?: number
  /** The passages' text together stays under this many characters. */
  maxChars?: number
  /** A passage must reach this share of the best passage's score (0–1) to be kept, so weak matches do not crowd the answer. */
  minShare?: number
  /** Only passages this accepts are ranked (word weights still come from the whole index). */
  only?: (p: Passage) => boolean
}

/**
 * Words that answers to a kind of question usually contain, though the question does not: "Who can submit…" is answered by
 * "Only the top three officers…". They count for less than the question's own words and never decide a match alone.
 */
const QUESTION_KINDS: [RegExp, string[]][] = [
  [/^\s*who\b|\bwho (?:can|may|must|should|is allowed|approves|signs|submits)\b|谁/i, ["only", "officer", "advisor", "member", "president", "three", "eligible", "allowed"]],
  [/^\s*(?:when|how (?:far|long|soon|early|late))\b|\bdeadline\b|\bdue\b|\bhow many (?:days|weeks)\b|什么时候|截止|提前/i, ["before", "day", "week", "deadline", "due", "least", "advance"]],
  [/\bhow much\b|\bcost\b|\bfee\b|\bprice\b|\bcap\b|\bmaximum\b|多少钱|上限/i, ["fee", "cost", "amount", "maximum", "per", "cap", "up"]],
]
const EXPANSION_WEIGHT = 0.4

/** The passages that best answer `question`, best first. Empty when no passage shares a search word with it. */
export function searchPassages(index: PassageIndex, question: string, opts: SearchOptions = {}): ScoredPassage[] {
  const { limit = 5, perSource = 2, maxChars = 7_000, minShare = 0.35, only } = opts
  const query = searchWords(question)
  const unique = [...new Set(query)]
  if (!unique.length || !index.items.length) return []
  const n = index.items.length, k1 = 1.2, b = 0.75
  const idf = new Map(unique.map(w => { const d = index.df.get(w) ?? 0; return [w, Math.log(1 + (n - d + 0.5) / (d + 0.5))] }))
  const queryPairs = [...new Set(query.slice(1).map((w, i) => `${query[i]} ${w}`))]
  const expansion = [...new Set(QUESTION_KINDS.filter(([re]) => re.test(question)).flatMap(([, words]) => words.map(stem)))].filter(w => !unique.includes(w))
  for (const w of expansion) { const d = index.df.get(w) ?? 0; idf.set(w, Math.log(1 + (n - d + 0.5) / (d + 0.5))) }
  const scored = (only ? index.items.filter(i => only(i.passage)) : index.items).map(item => {
    let score = 0, matched = 0
    for (const w of unique) {
      const tf = item.counts.get(w) ?? 0
      if (!tf) continue
      matched++
      score += idf.get(w)! * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * item.words.length / index.avgLength))
    }
    if (!matched) return { item, score: 0 }
    for (const w of expansion) {
      const tf = item.counts.get(w) ?? 0
      if (tf) score += EXPANSION_WEIGHT * idf.get(w)! * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * item.words.length / index.avgLength))
    }
    // Words of the question that stand together in the passage ("budget request", "top three") are worth more.
    for (const pair of queryPairs) if (item.pairs.has(pair)) score += 1.5
    // A passage that holds more of the question's different words beats one that repeats a single word.
    score *= 0.5 + 0.5 * matched / unique.length
    return { item, score }
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score || a.item.passage.id.localeCompare(b.item.passage.id))
  if (!scored.length) return []
  const floor = scored[0].score * minShare
  const out: ScoredPassage[] = []
  const perId = new Map<string, number>()
  let used = 0
  for (const { item, score } of scored) {
    if (out.length >= limit || score < floor) break
    const p = item.passage
    if ((perId.get(p.id) ?? 0) >= perSource) continue
    if (out.length && used + p.text.length > maxChars) continue
    out.push({ ...p, score: Math.round(score * 100) / 100 })
    perId.set(p.id, (perId.get(p.id) ?? 0) + 1)
    used += p.text.length
  }
  return out
}
