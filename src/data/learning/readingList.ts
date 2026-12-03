import type { DemoState, HandoverReading } from "../types"
import { POLICY_CATALOG } from "../policyCatalog"
import { REQUIRED_READING } from "./content"
import { CLUB_READING_ID, sanitizeHandoverReadings } from "./readings"
import type { ReadingId } from "./types"

/**
 * The club's handover reading list with its titles and links, for the screens (step 2, Rules → Study and the Settings editor).
 * Page chunks only: it brings the reading titles and the policy catalog, which stay out of the entry bundle (the store and the step
 * model use the ids in readings.ts).
 */

/** The default list: the six school documents with their catalog links, exactly as step 2 showed them before 2026-11-30. */
export const DEFAULT_HANDOVER_READINGS: readonly HandoverReading[] = REQUIRED_READING.map(r => ({
  id: r.id, title: r.title, url: POLICY_CATALOG.find(p => p.recordId === r.policyRecordId)?.sourceUrl ?? "", why: r.why, kind: "school" as const,
}))

/** One reading as the screens show it. */
export interface ListedReading extends HandoverReading {
  id: ReadingId
  /**
   * True when the club wrote any of it (a club link, or a school item whose title or link was changed). The screens then give
   * the research log a fixed name and no address for its link and buttons (src/lib/uiLog.ts).
   */
  custom: boolean
}

const DEFAULT_BY_ID = new Map(DEFAULT_HANDOVER_READINGS.map(r => [r.id, r]))
const isCustom = (r: HandoverReading) => { const d = DEFAULT_BY_ID.get(r.id); return !d || d.title !== r.title || d.url !== r.url }

/** The club's list, in order: the saved one (read clean), or the six school documents. */
export function handoverReadingList(s: DemoState): ListedReading[] {
  const list = sanitizeHandoverReadings(s.org?.handoverReadings) ?? DEFAULT_HANDOVER_READINGS
  return list.map(r => ({ ...r, id: r.id as ReadingId, custom: isCustom(r) }))
}

/**
 * The next free club id: one above every club id on the list, in `alsoUsed` (the editor's Undo history) and in anyone's saved
 * progress, so an id is not given to a new link while a person's progress or an Undo step could still mean the old one.
 */
export function nextClubReadingId(s: DemoState, list: readonly HandoverReading[], alsoUsed: readonly (readonly HandoverReading[] | null)[] = []): ReadingId {
  const ids = [
    ...list.map(r => r.id), ...alsoUsed.flatMap(l => l?.map(r => r.id) ?? []), ...(s.org?.handoverReadings ?? []).map(r => r?.id),
    ...Object.values(s.learning ?? {}).flatMap(e => [...(Array.isArray(e?.read) ? e.read : []), ...(Array.isArray(e?.opened) ? e.opened : [])]),
  ]
  const top = Math.max(0, ...ids.filter((id): id is string => typeof id === "string" && CLUB_READING_ID.test(id)).map(id => Number(id.slice(5))))
  return `club-${top + 1}`
}
