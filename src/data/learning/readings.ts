import type { DemoState, HandoverReading } from "../types"
import type { ReadingId, SchoolReadingId } from "./types"
import { sameJson } from "../../lib/sameJson"

/**
 * The club's handover reading list (Juanxi 2026-11-30): ids and limits only, so the store, the step model and the loader can check a
 * list without the titles, links or card content (entry budget, HANDOFF_FIVE_STEP_CONTRACT.md §7). The titles and catalog links
 * of the default list live with the pages (src/data/learning/readingList.ts).
 */

/** The six school documents, in reading order: the default list when `org.handoverReadings` is absent. */
export const READING_IDS: readonly SchoolReadingId[] = ["handbook", "eventGuidelines", "funding", "reservations", "outdoor", "foodSafety"]
/** A club reading's id: "club-1" to "club-9999". */
export const CLUB_READING_ID = /^club-[1-9]\d{0,3}$/
export const READINGS_MAX = 12
export const READING_TITLE_MAX = 100
export const READING_URL_MAX = 500
export const READING_WHY_MAX = 160

export const isSchoolReadingId = (v: unknown): v is SchoolReadingId => typeof v === "string" && (READING_IDS as readonly string[]).includes(v)
export const isReadingId = (v: unknown): v is ReadingId => isSchoolReadingId(v) || (typeof v === "string" && CLUB_READING_ID.test(v))

/** An https address with a dotted host and no spaces or user name, at most READING_URL_MAX characters. */
export function isHttpsUrl(v: unknown): v is string {
  if (typeof v !== "string" || !v || v.length > READING_URL_MAX || /\s/.test(v)) return false
  try {
    const u = new URL(v)
    return u.protocol === "https:" && u.hostname.includes(".") && !u.username && !u.password
  } catch { return false }
}

const line = (v: unknown) => typeof v === "string" ? v.replace(/\s+/g, " ").trim() : null

/** One reading cleaned (trimmed, one line), or null when any part is not allowed. A school id must be kind "school", a club id "club". */
export function cleanReading(raw: unknown): HandoverReading | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const x = raw as Record<string, unknown>
  const title = line(x.title), url = typeof x.url === "string" ? x.url.trim() : null, why = x.why === undefined ? "" : line(x.why)
  if (!isReadingId(x.id)) return null
  const kind = isSchoolReadingId(x.id) ? "school" : "club"
  if (x.kind !== kind || !title || title.length > READING_TITLE_MAX || !isHttpsUrl(url) || why === null || why.length > READING_WHY_MAX) return null
  return { id: x.id, title, url, ...(why ? { why } : {}), kind }
}

/** A list to save (Settings): 1–12 readings, every one allowed, ids unique. Null when anything is wrong, so a save never drops a row silently. */
export function validHandoverReadings(raw: unknown): HandoverReading[] | null {
  if (!Array.isArray(raw) || !raw.length || raw.length > READINGS_MAX) return null
  const out = raw.map(cleanReading)
  if (out.some(r => !r)) return null
  return new Set(out.map(r => r!.id)).size === out.length ? out as HandoverReading[] : null
}

/** A loaded or imported list: allowed readings only, each id once, at most 12; null when none is left (the default list then). */
export function sanitizeHandoverReadings(raw: unknown): HandoverReading[] | null {
  if (!Array.isArray(raw)) return null
  const seen = new Set<string>()
  const out = raw.map(cleanReading).filter((r): r is HandoverReading => !!r && !seen.has(r.id) && !!seen.add(r.id)).slice(0, READINGS_MAX)
  return out.length ? out : null
}

/** The ids on the club's reading list, in order: the saved list, or the six school documents when there is none. */
export function handoverReadingIds(s: DemoState): ReadingId[] {
  const list: unknown = s.org?.handoverReadings
  const ids = Array.isArray(list) ? [...new Set(list.map(r => r?.id).filter(isReadingId))] : []
  return ids.length ? ids : [...READING_IDS]
}

/** Loading, reset and import: a damaged list is cleaned, and one with nothing usable is removed (the default list then). */
export function withSanitizedReadings(s: DemoState): DemoState {
  const raw: unknown = s.org?.handoverReadings
  if (raw === undefined) return s
  const clean = sanitizeHandoverReadings(raw)
  if (clean && sameJson(clean, raw)) return s
  const { handoverReadings: _drop, ...org } = s.org
  void _drop
  return { ...s, org: clean ? { ...org, handoverReadings: clean } : org }
}
