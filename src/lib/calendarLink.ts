/**
 * The officer's own calendar link (calendar option C, Juanxi 2026-12-01), without the network code of calendarSync.ts, so the store can
 * check and move a link without loading the calendar service client.
 *
 * Since the Settings redesign (DECISIONS.md §9c, REVIEW.md §7) the link is kept on the person in the club's state (`Person.calendarLink`),
 * so in server mode it follows the account to any device; the server sends each member only their own link (server/core.ts personalize).
 * Earlier builds kept it in this browser under linkKey; the store moves such a link into the state once (withLocalCalendarLinks), and
 * these helpers stay for that move.
 */

/** The longest link the store keeps. A Google secret address is about 120 characters. */
export const MAX_CALENDAR_LINK = 2048

/** The same check the server makes, so a wrong link is caught before anything is sent. */
export function looksLikeCalendarLink(raw: string): boolean {
  if (typeof raw !== "string" || raw.length > MAX_CALENDAR_LINK) return false
  const text = raw.trim().replace(/^webcals?:/i, "https:")
  try {
    const url = new URL(text)
    if (url.protocol !== "https:") return false
    const host = url.hostname.toLowerCase()
    return (host === "calendar.google.com" && url.pathname.startsWith("/calendar/ical/")) || host === "icloud.com" || host.endsWith(".icloud.com")
  } catch { return false }
}

/** Which calendar a link is from, for the status line; null when it is not a calendar link. */
export function calendarProvider(raw: string): "Google Calendar" | "iCloud Calendar" | null {
  if (!looksLikeCalendarLink(raw)) return null
  return new URL(raw.trim().replace(/^webcals?:/i, "https:")).hostname.toLowerCase() === "calendar.google.com" ? "Google Calendar" : "iCloud Calendar"
}

/** Under the "platypus." prefix every key this app writes uses, so resetting the demo (src/main.tsx clearSavedDemo) removes it too. */
export const linkKey = (personId: string) => `platypus.calendar-link.${personId}`
/** The key the first builds used (2026-12-01). Read once and moved to linkKey. */
export const oldLinkKey = (personId: string) => `platypus-calendar-link:${personId}`
const local = (): Storage | null => { try { return window.localStorage } catch { return null } }

/** A link an earlier build kept in this browser for this person, or "". */
export function readCalendarLink(personId: string): string {
  try {
    const store = local()
    if (!store) return ""
    const link = store.getItem(linkKey(personId))
    if (link !== null) return link
    const old = store.getItem(oldLinkKey(personId))
    if (old === null) return ""
    // Move it once; if this browser will not take the new key, keep using the old one.
    try { store.setItem(linkKey(personId), old); store.removeItem(oldLinkKey(personId)) } catch { /* storage full or blocked */ }
    return old
  } catch { return "" }
}
/** Keep (or with "" remove) the browser copy. False when this browser cannot (private window, storage full). */
export function saveCalendarLink(personId: string, link: string): boolean {
  try {
    const store = local()
    if (!store) return false
    if (link) store.setItem(linkKey(personId), link)
    else store.removeItem(linkKey(personId))
    store.removeItem(oldLinkKey(personId))
    return true
  } catch { return false }
}
