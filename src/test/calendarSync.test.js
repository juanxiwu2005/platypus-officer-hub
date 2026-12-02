import { describe, expect, it } from "vitest";
import { busyKeys, looksLikeCalendarLink } from "../lib/calendarSync";
import { availabilityKey } from "../engine/team";
describe("calendar option C in the browser: busy times become not-free half-hours", () => {
    it("marks every Meeting time half-hour that overlaps a busy range, in club time", () => {
        // Mon 2026-10-19 9:00–10:15 Phoenix = 16:00–17:15 UTC: covers 9:00, 9:30 and 10:00.
        const keys = busyKeys([{ start: Date.parse("2026-10-19T16:00:00Z"), end: Date.parse("2026-10-19T17:15:00Z") }], "2026-10-19", 7);
        expect(keys).toEqual([availabilityKey("2026-10-19", 9 * 60), availabilityKey("2026-10-19", 9 * 60 + 30), availabilityKey("2026-10-19", 10 * 60)]);
    });
    it("ignores busy time outside 8:00–22:00 and outside the window", () => {
        const night = { start: Date.parse("2026-10-20T06:00:00Z"), end: Date.parse("2026-10-20T13:00:00Z") }; // 23:00–6:00 Phoenix
        const later = { start: Date.parse("2026-12-01T16:00:00Z"), end: Date.parse("2026-12-01T17:00:00Z") };
        expect(busyKeys([night, later], "2026-10-19", 7)).toEqual([]);
    });
    it("accepts only Google secret addresses and iCloud links", () => {
        expect(looksLikeCalendarLink("https://calendar.google.com/calendar/ical/a/private-b/basic.ics")).toBe(true);
        expect(looksLikeCalendarLink("webcal://p52-caldav.icloud.com/published/2/x")).toBe(true);
        expect(looksLikeCalendarLink("https://calendar.google.com/calendar/u/0/r")).toBe(false);
        expect(looksLikeCalendarLink("https://outlook.com/cal.ics")).toBe(false);
    });
});
