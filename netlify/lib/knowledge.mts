import { buildIndex, chunkText, searchPassages, type PassageIndex, type ScoredPassage, type SearchOptions } from "../../src/lib/knowledgeSearch.ts"
import { policyArchive } from "./policy-archive.mts"
import { cateringPassages } from "./catering-data.mts"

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
export interface AskSource { id: string; kind: "policy" | "playbook" | "catering"; source: string; url?: string | null; text: string }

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

/*
 * Catering (Juanxi 2026-12-12: "我想要吃披萨" or "50 个人的餐食有没有套餐推荐" should be answered from the planner's restaurant data).
 * Restaurants, their catering menus and planning packages from netlify/lib/catering-data.mts, searched only when the message is
 * about food to order, so a rule question such as "Can we bring homemade food?" is not crowded with menus.
 */
let cateringIndex: PassageIndex | null = null
let packageBands: Map<string, [number, number]> | null = null
function cateringIndexOnce(): PassageIndex {
  if (cateringIndex) return cateringIndex
  const all = cateringPassages()
  packageBands = new Map(all.filter(p => p.band).map(p => [p.id, p.band!]))
  cateringIndex = buildIndex(all.map(p => ({ id: p.id, source: p.label, url: p.url, text: p.text })))
  return cateringIndex
}

/** Words that make a message about ordering food. A bare "food" or "meal" counts only with a headcount or an ask for a suggestion. */
const CATERING_WORDS = /\b(?:cater\w*|restaurants?|menus?|packages?|takeout|delivery|pizzas?|burgers?|tacos?|burritos?|sandwich\w*|subs|wraps?|salads?|bowls?|chicken|wings|bbq|barbecue|pasta|italian|mexican|indian|asian|chinese|thai|sushi|mediterranean|desserts?|cookies?|bagels?|coffee|donuts?|vegan|vegetarian|halal|gluten[- ]free|trays?|platters?|chick-fil-a|chipotle|domino'?s|subway|jimmy john'?s|jersey mike'?s|aramark)\b|吃|套餐|外卖|餐厅|菜单|披萨|比萨|汉堡|三明治|素食|清真|甜点|咖啡|早餐|午餐|晚餐|订餐|点餐/i
const FOOD_WITH_ASK = /\b(?:food|meals?|lunch|dinner|breakfast|snacks?)\b|食物|餐食|饭/i
const SUGGEST = /\b(?:recommend|suggest|where|which|what should|order|buy|get|options?|cheap|budget)\b|推荐|建议|哪家|哪里|便宜|预算/i
/** Chinese food words, with the English words the planner's data uses. */
const ZH_FOOD: [RegExp, string][] = [
  [/披萨|比萨/, "pizza"], [/汉堡/, "burger"], [/三明治|潜艇堡/, "sandwich sub"], [/沙拉/, "salad"], [/炸鸡|鸡翅|鸡/, "chicken wings"],
  [/墨西哥|塔可|卷饼/, "mexican taco burrito"], [/印度/, "indian"], [/中餐|中国菜|亚洲|日料|寿司|泰国|越南/, "asian"],
  [/意大利|意面/, "italian pasta"], [/地中海|中东/, "mediterranean"], [/烧烤/, "bbq"], [/甜点|甜品|蛋糕|饼干/, "dessert cookie"],
  [/早餐|贝果/, "breakfast bagel"], [/咖啡/, "coffee"], [/纯素/, "vegan"], [/素食|吃素/, "vegetarian"], [/清真/, "halal"],
  [/无麸质|麸质/, "gluten free"], [/套餐/, "package"], [/餐厅|饭店/, "restaurant"], [/外卖|送餐/, "delivery"],
  [/便宜|实惠|省钱/, "economy"], [/高档|豪华/, "luxury"], [/午餐|晚餐|餐食|订餐|点餐/, "catering meal"],
]

/** Is this message about food to order (so the catering data should be searched)? */
export function isCateringQuestion(message: string): boolean {
  return CATERING_WORDS.test(message) || (FOOD_WITH_ASK.test(message) && (SUGGEST.test(message) || headcountIn(message) !== null))
}

/** The number of people a message plans for ("50 people", "for 40 guests", "50 个人", "30人"), or null. */
export function headcountIn(message: string): number | null {
  const m = message.match(/(\d{1,4})\s*(?:people|persons?|guests?|attendees?|members?|ppl|students?|pax|个?人|位)/i) ?? message.match(/\bfor\s+(\d{1,4})\b/i)
  const n = m ? Number(m[1]) : NaN
  return Number.isFinite(n) && n > 0 && n <= 2000 ? n : null
}

/** At most this many catering passages go with one message, together at most this many characters. */
export const MAX_CATERING_PASSAGES = 5
export const MAX_CATERING_CHARS = 5_500

/**
 * The catering passages for a message: up to 3 restaurants or menu parts that match it, then up to 3 planning packages (for the
 * headcount it names, when it names one). Empty when the message is not about food to order.
 */
export function searchCatering(message: string): AskSource[] {
  if (!isCateringQuestion(message)) return []
  const index = cateringIndexOnce()
  const query = [message, ...ZH_FOOD.filter(([re]) => re.test(message)).map(([, en]) => en)].join(" ")
  const n = headcountIn(message)
  const isPackage = (id: string) => id.startsWith("TPL-")
  const fits = (id: string) => { const band = packageBands?.get(id); return !n || !band || (n >= band[0] && n <= band[1]) || (n > 200 && band[1] === 200) }
  const places = searchPassages(index, query, { limit: 3, perSource: 1, maxChars: 3_200, only: p => !isPackage(p.id) })
  const wantsPackage = n !== null || /\b(?:packages?|cater\w*|order|trays?)\b|套餐|订餐|点餐/i.test(message)
  // With a headcount the package search reads "package" plus the food words, so a band always has candidates.
  // One package per restaurant, so the person can compare places, not three price options of one place.
  const packages = (wantsPackage ? searchPassages(index, `${query} package`, { limit: 12, perSource: 1, maxChars: 40_000, minShare: 0.2, only: p => isPackage(p.id) && fits(p.id) }) : [])
    .filter((p, i, all) => all.findIndex(x => x.source.split(" package")[0] === p.source.split(" package")[0]) === i).slice(0, 3)
  const out: AskSource[] = []
  let used = 0
  for (const p of [...places, ...packages]) {
    if (out.length >= MAX_CATERING_PASSAGES || (out.length && used + p.text.length > MAX_CATERING_CHARS)) continue
    used += p.text.length
    out.push({ id: p.id, kind: "catering", source: p.source, url: p.url ?? null, text: p.text })
  }
  return out
}
