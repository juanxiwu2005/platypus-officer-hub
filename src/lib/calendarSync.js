/**
 * Calendar option C (Juanxi, 2026-12-01), browser side: an officer pastes their own calendar link in
 * Settings → My preferences → Calendar sync, and the half-hours they are busy there become "not free" in Meeting time.
 *
 * The link is a secret (anyone with it can read the calendar), so it stays in this browser in its own key, outside the
 * demo state: it is not exported, not shown to other officers and not sent to AI. /api/calendar-busy reads it once and
 * answers with start and end times only.
 */
import { callApi } from "./api";
import { addDays } from "./dates";
import { GRID_FROM, GRID_STEP, GRID_TO, availabilityKey } from "../engine/team";
/** Four weeks from the Monday of the demo's current week: the furthest Meeting time looks ahead. */
export const SYNC_DAYS = 28;
const PHOENIX_OFFSET_MS = 7 * 3600000;
/** Under the "platypus." prefix every key this app writes uses, so resetting the demo (src/main.tsx clearSavedDemo) removes it too. */
export const linkKey = (personId) => `platypus.calendar-link.${personId}`;
/** The key the first builds used (2026-12-01). Read once and moved to linkKey. */
export const oldLinkKey = (personId) => `platypus-calendar-link:${personId}`;
const local = () => { try {
    return window.localStorage;
}
catch {
    return null;
} };
export function readCalendarLink(personId) {
    try {
        const store = local();
        if (!store)
            return "";
        const link = store.getItem(linkKey(personId));
        if (link !== null)
            return link;
        const old = store.getItem(oldLinkKey(personId));
        if (old === null)
            return "";
        // Move it once; if this browser will not take the new key, keep using the old one.
        try {
            store.setItem(linkKey(personId), old);
            store.removeItem(oldLinkKey(personId));
        }
        catch { /* storage full or blocked */ }
        return old;
    }
    catch {
        return "";
    }
}
/** False when this browser cannot keep it (private window, storage full); the link then lasts until reload. */
export function saveCalendarLink(personId, link) {
    try {
        const store = local();
        if (!store)
            return false;
        if (link)
            store.setItem(linkKey(personId), link);
        else
            store.removeItem(linkKey(personId));
        store.removeItem(oldLinkKey(personId));
        return true;
    }
    catch {
        return false;
    }
}
/** The same check the server makes, so a wrong link is caught before anything is sent. */
export function looksLikeCalendarLink(raw) {
    const text = raw.trim().replace(/^webcals?:/i, "https:");
    try {
        const url = new URL(text);
        if (url.protocol !== "https:")
            return false;
        const host = url.hostname.toLowerCase();
        return (host === "calendar.google.com" && url.pathname.startsWith("/calendar/ical/")) || host === "icloud.com" || host.endsWith(".icloud.com");
    }
    catch {
        return false;
    }
}
/**
 * The Meeting time half-hours (8:00–22:00, club time) that overlap a busy range, as availability-override keys.
 * Pure, so it is tested without a server.
 */
export function busyKeys(busy, from, days) {
    const keys = [];
    for (let i = 0; i < days; i++) {
        const date = addDays(from, i);
        const midnight = Date.parse(date + "T00:00:00Z") + PHOENIX_OFFSET_MS;
        for (let at = GRID_FROM; at < GRID_TO; at += GRID_STEP) {
            const start = midnight + at * 60000, end = start + GRID_STEP * 60000;
            if (busy.some(r => r.start < end && r.end > start))
                keys.push(availabilityKey(date, at));
        }
    }
    return keys;
}
/** Ask the server for busy times; throws ApiError with a plain message when the calendar cannot be read. */
export async function readBusyTimes(link, from, days = SYNC_DAYS) {
    const data = await callApi("/calendar-busy", { url: link.trim(), from, days }, 15000);
    // Privacy rule (Juanxi, 2026-12-02): others may see only that a time is taken, never what it is. Keep start and end
    // only, even if a reply ever carried more.
    return (Array.isArray(data.busy) ? data.busy : [])
        .filter((r) => !!r && typeof r === "object" && Number.isFinite(r.start) && Number.isFinite(r.end))
        .map(r => ({ start: r.start, end: r.end }));
}
