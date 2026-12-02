import { describe, expect, it } from "vitest";
import { escapeIcsText, foldIcsLine, icsDataUrl, icsFileName, meetingIcs, phoenixToUtcStamp } from "../lib/ics";
describe("calendar option A: .ics file for a picked meeting time", () => {
    it("converts Phoenix time to UTC at a fixed seven hours, crossing midnight", () => {
        expect(phoenixToUtcStamp("2026-10-22", "09:00")).toBe("20261022T160000Z");
        expect(phoenixToUtcStamp("2026-10-22", "18:30")).toBe("20261023T013000Z");
        expect(phoenixToUtcStamp("2026-12-31", "21:30")).toBe("20270101T043000Z");
    });
    it("writes one event with CRLF line ends, the times and an escaped title", () => {
        const ics = meetingIcs({ date: "2026-10-22", from: "18:30", to: "19:00", title: "Plan, review; check", details: "Line one\nLine two", stampDate: "2026-10-22" });
        expect(ics.endsWith("\r\n")).toBe(true);
        expect(ics.split("\r\n").filter(l => l && !l.startsWith(" ")).every(l => /^[A-Z-]+[:;]/.test(l))).toBe(true);
        expect(ics).toContain("BEGIN:VEVENT\r\n");
        expect(ics).toContain("DTSTART:20261023T013000Z\r\n");
        expect(ics).toContain("DTEND:20261023T020000Z\r\n");
        expect(ics).toContain("DTSTAMP:20261022T070000Z\r\n");
        expect(ics).toContain("SUMMARY:Plan\\, review\\; check\r\n");
        expect(ics).toContain("DESCRIPTION:Line one\\nLine two\r\n");
        expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    });
    it("leaves out DESCRIPTION when there are no details and keeps the same UID for the same slot", () => {
        const a = meetingIcs({ date: "2026-10-22", from: "18:30", to: "19:00", title: "T", stampDate: "2026-10-01" });
        const b = meetingIcs({ date: "2026-10-22", from: "18:30", to: "19:00", title: "T", stampDate: "2026-10-05" });
        expect(a).not.toContain("DESCRIPTION");
        expect(a.match(/UID:.*/)?.[0]).toBe(b.match(/UID:.*/)?.[0]);
    });
    it("folds long lines at 75 bytes without splitting a character", () => {
        const folded = foldIcsLine("DESCRIPTION:" + "é".repeat(60));
        const enc = new TextEncoder();
        for (const part of folded.split("\r\n"))
            expect(enc.encode(part).length).toBeLessThanOrEqual(75);
        expect(folded.split("\r\n").map((p, i) => i ? p.slice(1) : p).join("")).toBe("DESCRIPTION:" + "é".repeat(60));
        expect(foldIcsLine("SHORT:line")).toBe("SHORT:line");
    });
    it("escapes backslashes and builds a data URL and file name", () => {
        expect(escapeIcsText("a\\b")).toBe("a\\\\b");
        expect(icsDataUrl("A B").startsWith("data:text/calendar;charset=utf-8,")).toBe(true);
        expect(decodeURIComponent(icsDataUrl("A B").split(",")[1])).toBe("A B");
        expect(icsFileName("2026-10-22", "18:30")).toBe("platypus-meeting-2026-10-22-1830.ics");
    });
});
