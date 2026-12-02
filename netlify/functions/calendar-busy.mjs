import { BadRequest, fail, json, readJSON, str } from "../lib/http.mts";
import { CalendarReadError, allowedCalendarUrl, busyRanges, fetchCalendarText } from "../lib/calendar-busy.mts";
/** Longest window one request may read: four weeks, the most Meeting time shows ahead. */
export const MAX_DAYS = 28;
/** Arizona is UTC-7 all year; the window starts at midnight club time. */
const PHOENIX_OFFSET_MS = 7 * 3600000;
/**
 * POST /api/calendar-busy {url, from: "YYYY-MM-DD", days}
 * Calendar option C: returns only busy start and end times from the officer's own calendar link.
 * Nothing is stored or logged, and nothing goes to AI (see netlify/lib/calendar-busy.mts).
 */
export default async (req) => {
    try {
        const body = await readJSON(req, 4000);
        const url = allowedCalendarUrl(str(body.url, 2000));
        if (!url)
            throw new BadRequest("Paste a Google Calendar secret address or an iCloud calendar link.");
        const from = str(body.from, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || Number.isNaN(Date.parse(from + "T00:00:00Z")))
            throw new BadRequest("Missing start date.");
        const days = Math.min(MAX_DAYS, Math.max(1, Math.floor(Number(body.days) || 7)));
        const start = Date.parse(from + "T00:00:00Z") + PHOENIX_OFFSET_MS;
        const end = start + days * 86400000;
        const busy = busyRanges(await fetchCalendarText(url), start, end);
        return json({ busy, from, days });
    }
    catch (error) {
        if (error instanceof CalendarReadError)
            return json({ error: "calendar_unreadable", message: error.message }, error.status);
        return fail(error);
    }
};
export const config = { path: "/api/calendar-busy", method: "POST" };
