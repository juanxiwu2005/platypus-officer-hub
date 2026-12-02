import { calendarFeedIcs } from "../../src/lib/calendarFeed.ts";
import { json, rateLimit, TooManyRequests } from "../lib/http.mts";
import { hashFeedToken, isFeedToken, meetingStore } from "../lib/meeting-store.mts";
/**
 * GET /api/calendar-feed/<token>.ics (calendar option B): the subscription feed Google Calendar and Apple Calendar fetch.
 * Connection only for now (Juanxi, 2026-12-02): with no meeting store plugged in it answers 503 and says so.
 * The token is never logged; an unknown token gets the same 404 as a malformed one.
 */
export default async (req, context) => {
    try {
        rateLimit(req);
    }
    catch (e) {
        if (e instanceof TooManyRequests)
            return new Response("Too many requests.", { status: 429, headers: { "retry-after": String(e.retryAfter) } });
        throw e;
    }
    const token = (context.params?.token ?? "").replace(/\.ics$/i, "");
    if (!isFeedToken(token))
        return json({ error: "not_found", message: "No calendar at this address." }, 404);
    const store = meetingStore();
    if (!store)
        return json({ error: "not_available", message: "Calendar subscriptions start once Platypus runs on a server." }, 503);
    const feed = await store.feedFor(await hashFeedToken(token));
    if (!feed)
        return json({ error: "not_found", message: "No calendar at this address." }, 404);
    return new Response(calendarFeedIcs(feed.meetings, { name: feed.name }), {
        status: 200,
        headers: {
            "content-type": "text/calendar; charset=utf-8",
            "content-disposition": 'inline; filename="platypus-meetings.ics"',
            "cache-control": "private, max-age=300",
            "x-robots-tag": "noindex",
        },
    });
};
export const config = { path: "/api/calendar-feed/:token", method: "GET" };
