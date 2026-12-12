/**
 * Calendar option C (Juanxi, 2026-12-01), browser side: an officer pastes their own calendar link in
 * Settings → My preferences → Calendar sync, and the half-hours they are busy there become "not free" in Meeting time.
 *
 * The link is a secret (anyone with it can read the calendar). It is kept on the person (src/lib/calendarLink.ts): never exported,
 * never sent to other officers and never sent to AI. /api/calendar-busy reads it once and answers with start and end times only.
 */
import { ApiError, callApi } from "./api"
import { addDays } from "./dates"
import { GRID_FROM, GRID_STEP, GRID_TO, availabilityKey } from "../engine/team"

/** Four weeks from the Monday of the demo's current week: the furthest Meeting time looks ahead. */
export const SYNC_DAYS = 28
const PHOENIX_OFFSET_MS = 7 * 3_600_000

export interface BusyRange { start: number; end: number }

export { linkKey, looksLikeCalendarLink, oldLinkKey, readCalendarLink, saveCalendarLink } from "./calendarLink"

/**
 * The Meeting time half-hours (8:00–22:00, club time) that overlap a busy range, as availability-override keys.
 * Pure, so it is tested without a server.
 */
export function busyKeys(busy: BusyRange[], from: string, days: number): string[] {
  const keys: string[] = []
  for (let i = 0; i < days; i++) {
    const date = addDays(from, i)
    const midnight = Date.parse(date + "T00:00:00Z") + PHOENIX_OFFSET_MS
    for (let at = GRID_FROM; at < GRID_TO; at += GRID_STEP) {
      const start = midnight + at * 60_000, end = start + GRID_STEP * 60_000
      if (busy.some(r => r.start < end && r.end > start)) keys.push(availabilityKey(date, at))
    }
  }
  return keys
}

/** Ask the server for busy times. An empty array is a successful read only when the response includes it. */
export async function readBusyTimes(link: string, from: string, days = SYNC_DAYS): Promise<BusyRange[]> {
  const data = await callApi<{ busy?: unknown } | null>("/calendar-busy", { url: link.trim(), from, days }, 15_000).catch(error => {
    if (error instanceof ApiError) throw error
    throw new Error("Could not reach the calendar service. Check your connection and try again.")
  })
  if (!Array.isArray(data?.busy)) throw new Error("The calendar service returned an unreadable response. Try again.")
  // Privacy rule (Juanxi, 2026-12-02): others may see only that a time is taken, never what it is. Keep start and end
  // only, even if a reply ever carried more.
  return data.busy.map((range: Partial<BusyRange> | null) => {
    const { start, end } = range ?? {}
    if (typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end) || end <= start)
      throw new Error("The calendar service returned unreadable busy times. Try again.")
    return { start, end }
  })
}
