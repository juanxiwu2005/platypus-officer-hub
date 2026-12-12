import type { ClubExportReader, ClubHistoryEntry } from "../server/clubExportContracts"

/** Guard against a server that never stops paging: 500 pages of 1,000 rows. */
const MAX_HISTORY_PAGES = 500

/**
 * A club lead's backup in server mode (Preview 24, 2026-12-12): the server's club export with every page of the change history,
 * oldest first. Loaded only when a lead exports. Null when any part cannot be read, so the caller can fall back to the personal file.
 */
export async function readClubBackup(open: () => ClubExportReader): Promise<Record<string, unknown> | null> {
  try {
    const reader = open()
    const { export: club } = await reader.first()
    const entries: ClubHistoryEntry[] = [...club.history.entries]
    const seen = new Set<number>()
    let next = club.history.next
    for (let pages = 0; next !== null; pages++) {
      if (pages >= MAX_HISTORY_PAGES || seen.has(next)) return null
      seen.add(next)
      const page = await reader.page(next)
      entries.push(...page.entries)
      next = page.next
    }
    const { next: _next, ...history } = club.history
    void _next
    return { ...club, history: { ...history, complete: club.history.complete || club.history.next !== null, count: entries.length, entries } }
  } catch {
    return null
  }
}
