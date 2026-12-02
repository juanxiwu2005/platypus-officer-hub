import { afterEach, describe, expect, it } from "vitest";
import calendarFeed from "../../netlify/functions/calendar-feed.mts";
import { hashFeedToken, isFeedToken, newFeedToken, setMeetingStore } from "../../netlify/lib/meeting-store.mts";
import { resetRateLimit } from "../../netlify/lib/http.mts";
import { calendarFeedIcs } from "../lib/calendarFeed";
const meetings = [
    { id: "m-2", date: "2026-10-28", from: "18:30", to: "19:30", title: "Fictional officer sync", updatedOn: "2026-10-20", sequence: 2 },
    { id: "m-1", date: "2026-10-21", from: "09:00", to: "09:30", title: "Budget, check", details: "Bring the draft", updatedOn: "2026-10-19", cancelled: true },
];
const get = (token) => calendarFeed(new Request(`https://example.org/api/calendar-feed/${token}.ics`), { params: { token: `${token}.ics` } });
afterEach(() => { setMeetingStore(null); resetRateLimit(); });
describe("calendar option B: subscription feed (connection only until server hosting)", () => {
    it("writes one event per meeting with a stable UID, sequence and status, oldest first", () => {
        const ics = calendarFeedIcs(meetings, { name: "Platypus meetings" });
        expect(ics).toContain("X-WR-CALNAME:Platypus meetings\r\n");
        expect(ics).toContain("REFRESH-INTERVAL;VALUE=DURATION:PT1H\r\n");
        expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(2);
        expect(ics.indexOf("UID:meeting-m-1@")).toBeLessThan(ics.indexOf("UID:meeting-m-2@"));
        expect(ics).toContain("DTSTART:20261029T013000Z\r\n");
        expect(ics).toContain("SEQUENCE:2\r\nSTATUS:CONFIRMED");
        expect(ics).toContain("SUMMARY:Budget\\, check\r\n");
        expect(ics).toContain("STATUS:CANCELLED");
    });
    it("makes 43-character URL-safe tokens and stores only their hash", async () => {
        const t = newFeedToken();
        expect(isFeedToken(t)).toBe(true);
        expect(newFeedToken()).not.toBe(t);
        expect(await hashFeedToken(t)).toMatch(/^[0-9a-f]{64}$/);
        expect(isFeedToken("short")).toBe(false);
    });
    it("answers 503 while no store is plugged in, and 404 for a malformed token", async () => {
        const t = newFeedToken();
        expect((await get(t)).status).toBe(503);
        expect((await get("../../etc")).status).toBe(404);
    });
    it("serves the feed from a plugged-in store, looked up by token hash", async () => {
        const t = newFeedToken();
        const hash = await hashFeedToken(t);
        const seen = [];
        setMeetingStore({ feedFor: async (h) => { seen.push(h); return h === hash ? { name: "Club", meetings } : null; } });
        const ok = await get(t);
        expect(ok.status).toBe(200);
        expect(ok.headers.get("content-type")).toMatch(/^text\/calendar/);
        expect(await ok.text()).toContain("BEGIN:VCALENDAR");
        expect(seen).toEqual([hash]);
        expect((await get(newFeedToken())).status).toBe(404);
    });
});
