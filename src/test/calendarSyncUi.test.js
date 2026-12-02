import { jsx as _jsx } from "react/jsx-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { seedDemo } from "../data/seed";
import { StoreProvider, useStore } from "../data/store";
import CalendarSync from "../components/settings/CalendarSync";
import { availableAt, mondayOf } from "../engine/team";
import { readCalendarLink } from "../lib/calendarSync";
/** Settings → My preferences → Calendar sync (calendar option C). Fictional seed club; the server is mocked. */
let current;
function Harness() { current = useStore().state; return _jsx(CalendarSync, {}); }
const LINK = "https://calendar.google.com/calendar/ical/fictional/private-x/basic.ics";
afterEach(() => { cleanup(); localStorage.clear(); vi.unstubAllGlobals(); });
describe("Calendar sync in Settings", () => {
    it("marks busy half-hours not free, keeps the link in this browser only, and can undo", async () => {
        const state = seedDemo(undefined, "v2");
        const monday = mondayOf(state.today);
        // 10:00–11:00 club time on the Monday of the demo week.
        const start = Date.parse(monday + "T17:00:00Z");
        const f = vi.fn().mockResolvedValue(new Response(JSON.stringify({ busy: [{ start, end: start + 3600000 }] }), { status: 200 }));
        vi.stubGlobal("fetch", f);
        render(_jsx(StoreProvider, { initial: state, children: _jsx(Harness, {}) }));
        fireEvent.change(screen.getByLabelText("Calendar link"), { target: { value: LINK } });
        fireEvent.click(screen.getByRole("button", { name: "Mark busy times" }));
        await screen.findByText(/Marked 2 busy half-hours/);
        const me = () => current.people.find(p => p.id === current.viewerId);
        expect(availableAt(me(), monday, 10 * 60)).toBe(false);
        expect(availableAt(me(), monday, 10 * 60 + 30)).toBe(false);
        expect(readCalendarLink(current.viewerId)).toBe(LINK);
        expect(JSON.stringify(current)).not.toContain("private-x");
        expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ url: LINK, from: monday, days: 28 });
        fireEvent.click(screen.getByRole("button", { name: "Undo" }));
        await waitFor(() => expect(me().availabilityOverrides?.[`${monday}:4`]).toBeUndefined());
    });
    it("keeps no event details anywhere: only that the time is taken (Juanxi, 2026-12-02)", async () => {
        const state = seedDemo(undefined, "v2");
        const start = Date.parse(mondayOf(state.today) + "T17:00:00Z");
        // Even if a reply carried event details, none may reach the page, the demo state or this browser's storage.
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ busy: [{ start, end: start + 1800000, summary: "Doctor visit", location: "Clinic", attendees: ["x@y.z"] }] }), { status: 200 })));
        const { container } = render(_jsx(StoreProvider, { initial: state, children: _jsx(Harness, {}) }));
        fireEvent.change(screen.getByLabelText("Calendar link"), { target: { value: LINK } });
        fireEvent.click(screen.getByRole("button", { name: "Mark busy times" }));
        await screen.findByText(/Marked 1 busy half-hours/);
        const everywhere = container.innerHTML + JSON.stringify(current) + JSON.stringify({ ...localStorage });
        for (const detail of ["Doctor visit", "Clinic", "x@y.z"])
            expect(everywhere).not.toContain(detail);
    });
    it("does not send a link from another site", () => {
        const f = vi.fn();
        vi.stubGlobal("fetch", f);
        render(_jsx(StoreProvider, { initial: seedDemo(undefined, "v2"), children: _jsx(Harness, {}) }));
        fireEvent.change(screen.getByLabelText("Calendar link"), { target: { value: "https://example.com/cal.ics" } });
        expect(screen.getByRole("button", { name: "Mark busy times" }).disabled).toBe(true);
        expect(f).not.toHaveBeenCalled();
    });
});
