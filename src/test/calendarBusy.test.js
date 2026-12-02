import { afterEach, describe, expect, it, vi } from "vitest";
import calendarBusy from "../../netlify/functions/calendar-busy.mts";
import { allowedCalendarUrl, busyRanges, fetchCalendarText } from "../../netlify/lib/calendar-busy.mts";
import { resetRateLimit } from "../../netlify/lib/http.mts";
// A fictional calendar: a weekly class with one repeat moved and one skipped, plus events that must not block time.
const ICS = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Fictional//Test//EN",
    "BEGIN:VTIMEZONE", "TZID:America/Phoenix", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:-0700", "TZOFFSETTO:-0700", "TZNAME:MST", "END:STANDARD", "END:VTIMEZONE",
    "BEGIN:VEVENT", "UID:class@x", "DTSTAMP:20261001T000000Z", "DTSTART;TZID=America/Phoenix:20261019T090000", "DTEND;TZID=America/Phoenix:20261019T103000", "RRULE:FREQ=WEEKLY;BYDAY=MO,WE", "EXDATE;TZID=America/Phoenix:20261021T090000", "SUMMARY:Secret class name", "LOCATION:Room 1", "END:VEVENT",
    "BEGIN:VEVENT", "UID:class@x", "DTSTAMP:20261001T000000Z", "RECURRENCE-ID;TZID=America/Phoenix:20261026T090000", "DTSTART;TZID=America/Phoenix:20261026T140000", "DTEND;TZID=America/Phoenix:20261026T150000", "SUMMARY:Secret class name", "END:VEVENT",
    "BEGIN:VEVENT", "UID:free@x", "DTSTAMP:20261001T000000Z", "DTSTART:20261020T180000Z", "DTEND:20261020T190000Z", "TRANSP:TRANSPARENT", "SUMMARY:Free", "END:VEVENT",
    "BEGIN:VEVENT", "UID:cancel@x", "DTSTAMP:20261001T000000Z", "DTSTART:20261020T200000Z", "DTEND:20261020T210000Z", "STATUS:CANCELLED", "SUMMARY:Off", "END:VEVENT",
    "BEGIN:VEVENT", "UID:allday@x", "DTSTAMP:20261001T000000Z", "DTSTART;VALUE=DATE:20261022", "DTEND;VALUE=DATE:20261023", "SUMMARY:Birthday", "END:VEVENT",
    "BEGIN:VEVENT", "UID:utc@x", "DTSTAMP:20261001T000000Z", "DTSTART:20261022T010000Z", "DTEND:20261022T020000Z", "SUMMARY:Evening call", "END:VEVENT",
    "BEGIN:VEVENT", "UID:float@x", "DTSTAMP:20261001T000000Z", "DTSTART:20261023T120000", "DTEND:20261023T123000", "SUMMARY:Lunch", "END:VEVENT",
    "END:VCALENDAR", "",
].join("\r\n");
const at = (iso) => Date.parse(iso);
const show = (r) => r.map(x => `${new Date(x.start).toISOString()}–${new Date(x.end).toISOString()}`);
describe("calendar option C: busy times from a pasted calendar link", () => {
    it("only reads Google secret addresses and iCloud links over https", () => {
        expect(allowedCalendarUrl("https://calendar.google.com/calendar/ical/a%40b.com/private-x/basic.ics")?.hostname).toBe("calendar.google.com");
        expect(allowedCalendarUrl("webcal://p52-caldav.icloud.com/published/2/abc")?.protocol).toBe("https:");
        for (const bad of ["http://calendar.google.com/calendar/ical/x/basic.ics", "https://calendar.google.com/other", "https://evil.com/calendar/ical/x", "https://icloud.com.evil.com/x", "https://user:pw@p1.icloud.com/x", "https://p1.icloud.com:8443/x", "file:///etc/passwd", "not a url"])
            expect(allowedCalendarUrl(bad)).toBeNull();
    });
    it("expands repeats, applies moved and skipped ones, ignores free, cancelled and all-day events", () => {
        const busy = busyRanges(ICS, at("2026-10-19T07:00:00Z"), at("2026-10-31T07:00:00Z"));
        expect(show(busy)).toEqual([
            "2026-10-19T16:00:00.000Z–2026-10-19T17:30:00.000Z", // Mon 9:00–10:30 Phoenix
            "2026-10-22T01:00:00.000Z–2026-10-22T02:00:00.000Z", // Wed 21 skipped; the UTC call
            "2026-10-23T19:00:00.000Z–2026-10-23T19:30:00.000Z", // floating lunch read as Phoenix time
            "2026-10-26T21:00:00.000Z–2026-10-26T22:00:00.000Z", // Mon 26 moved to 14:00
            "2026-10-28T16:00:00.000Z–2026-10-28T17:30:00.000Z",
        ]);
    });
    it("returns only times, clipped to the window and merged", () => {
        const ics = ICS.replace("END:VCALENDAR", ["BEGIN:VEVENT", "UID:over@x", "DTSTAMP:20261001T000000Z", "DTSTART:20261019T170000Z", "DTEND:20261019T180000Z", "END:VEVENT", "END:VCALENDAR"].join("\r\n"));
        const busy = busyRanges(ics, at("2026-10-19T16:30:00Z"), at("2026-10-20T00:00:00Z"));
        expect(show(busy)).toEqual(["2026-10-19T16:30:00.000Z–2026-10-19T18:00:00.000Z"]);
        expect(Object.keys(busy[0]).sort()).toEqual(["end", "start"]);
    });
    it("refuses text that is not a calendar", () => {
        expect(() => busyRanges("<html>sign in</html>", 0, 1)).toThrow(/did not return a calendar/);
    });
    it("follows a redirect only to another allowed host", async () => {
        const ok = vi.fn()
            .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://p9-caldav.icloud.com/published/2/abc" } }))
            .mockResolvedValueOnce(new Response(ICS, { status: 200 }));
        expect(await fetchCalendarText(new URL("https://p1-caldav.icloud.com/published/2/abc"), ok)).toBe(ICS);
        expect(String(ok.mock.calls[1][0])).toBe("https://p9-caldav.icloud.com/published/2/abc");
        const bad = vi.fn().mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest" } }));
        await expect(fetchCalendarText(new URL("https://p1-caldav.icloud.com/x"), bad)).rejects.toThrow(/somewhere Platypus does not read/);
        expect(bad).toHaveBeenCalledTimes(1);
    });
});
describe("/api/calendar-busy", () => {
    const request = (body) => new Request("https://example.org/api/calendar-busy", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    afterEach(() => { vi.unstubAllGlobals(); resetRateLimit(); });
    it("returns busy times only, with no event text", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(ICS, { status: 200 })));
        const res = await calendarBusy(request({ url: "https://calendar.google.com/calendar/ical/x/private-y/basic.ics", from: "2026-10-19", days: 7 }));
        expect(res.status).toBe(200);
        const text = await res.text();
        expect(text).not.toMatch(/Secret|Room|Lunch|Evening|google/);
        expect(JSON.parse(text).busy).toHaveLength(3);
    });
    it("refuses other hosts without fetching, and caps the window at four weeks", async () => {
        const f = vi.fn().mockResolvedValue(new Response(ICS, { status: 200 }));
        vi.stubGlobal("fetch", f);
        expect((await calendarBusy(request({ url: "https://example.com/cal.ics", from: "2026-10-19" }))).status).toBe(400);
        expect((await calendarBusy(request({ url: "https://calendar.google.com/calendar/ical/x/basic.ics", from: "soon" }))).status).toBe(400);
        expect(f).not.toHaveBeenCalled();
        const res = await calendarBusy(request({ url: "https://calendar.google.com/calendar/ical/x/basic.ics", from: "2026-10-19", days: 400 }));
        expect((await res.json()).days).toBe(28);
    });
    it("says plainly when the link no longer works", async () => {
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("gone", { status: 404 })));
        const res = await calendarBusy(request({ url: "https://calendar.google.com/calendar/ical/x/basic.ics", from: "2026-10-19" }));
        expect(res.status).toBe(502);
        expect((await res.json()).message).toMatch(/no longer works/);
    });
});
