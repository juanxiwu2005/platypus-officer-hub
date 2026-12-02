import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { seedDemo } from "../data/seed";
import { StoreProvider, useStore } from "../data/store";
import { RailProvider } from "../components/rail/RailContext";
import { MeetingFinder } from "../components/MeetingFinder";
// Meeting time v6 (Schedule a meeting) and My availability option C, as Juanxi approved them on 2026-12-02.
afterEach(() => { cleanup(); localStorage.clear(); });
let read = () => { throw new Error("not mounted"); };
function Probe() { const { getState } = useStore(); read = getState; return null; }
const mount = () => render(_jsx(MemoryRouter, { children: _jsx(StoreProvider, { initial: seedDemo("2026-10-22"), children: _jsx(RailProvider, { children: _jsxs("main", { children: [_jsx(MeetingFinder, {}), _jsx(Probe, {})] }) }) }) }));
const alex = () => read().people.find(p => p.id === "alex");
const cell = (label) => within(screen.getByTestId("my-grid")).getByRole("gridcell", { name: label });
describe("Schedule a meeting", () => {
    it("shows three suggested times with full dates that stay put when one is picked", () => {
        mount();
        const list = () => within(screen.getByTestId("mt-suggestions")).getAllByRole("button");
        expect(list().map(b => b.textContent)).toEqual(["Thu Oct 22 · 6:30–7:30 pm", "Mon Oct 26 · 6:00–7:00 pm", "Thu Oct 29 · 6:30–7:30 pm"]);
        expect(list()[0].getAttribute("aria-pressed")).toBe("true");
        fireEvent.click(list()[1]);
        expect(list().map(b => b.textContent)).toEqual(["Thu Oct 22 · 6:30–7:30 pm", "Mon Oct 26 · 6:00–7:00 pm", "Thu Oct 29 · 6:30–7:30 pm"]);
        expect(list()[1].getAttribute("aria-pressed")).toBe("true");
        expect(screen.getByTestId("mt-date").textContent).toContain("Mon Oct 26");
        expect(screen.getByTestId("mt-day-summary").textContent).toContain("Mon Oct 26 · 5 of 5 free");
    });
    it("changes length with the quick chips and puts the title on the draft only", () => {
        mount();
        const lens = within(screen.getByRole("group", { name: "Length" }));
        fireEvent.click(lens.getByRole("button", { name: "30 min" }));
        expect(lens.getByRole("button", { name: "30 min" }).getAttribute("aria-pressed")).toBe("true");
        expect(screen.getByRole("combobox", { name: "End time" }).value).toBe(String(18 * 60 + 30 + 30));
        fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Budget review" } });
        const u = new URL(screen.getByTestId("mt-draft").getAttribute("href"));
        expect(u.searchParams.get("text")).toBe("Budget review");
        expect(u.searchParams.get("ctz")).toBe("America/Phoenix");
        expect(u.searchParams.get("add")).toBe("maya.chen@example.org,jordan.patel@example.org,sam.okafor@example.org,priya.nair@example.org");
        expect(screen.getByRole("link", { name: "Draft invite" })).toBeTruthy();
    });
    it("removes and re-adds attendees, keeping You fixed", () => {
        mount();
        const att = within(screen.getByTestId("mt-attendees"));
        expect(att.queryByRole("button", { name: /Remove Alex/ })).toBeNull();
        fireEvent.click(att.getByRole("button", { name: "Remove Maya" }));
        expect(screen.queryByTestId("mt-row-maya")).toBeNull();
        expect(new URL(screen.getByTestId("mt-draft").getAttribute("href")).searchParams.get("add")).not.toContain("maya");
        fireEvent.click(att.getByRole("button", { name: /Add/ }));
        const pop = within(screen.getByRole("dialog", { name: "Add attendees" }));
        fireEvent.click(pop.getAllByRole("button", { name: /Maya/ }).find(b => !b.textContent?.startsWith("Whole team")));
        expect(screen.getByTestId("mt-row-maya")).toBeTruthy();
        fireEvent.keyDown(screen.getByTestId("mt-attendees"), { key: "Escape" });
        expect(screen.queryByRole("dialog", { name: "Add attendees" })).toBeNull();
    });
});
describe("My availability", () => {
    const open = () => { mount(); fireEvent.click(screen.getByRole("button", { name: "My availability" })); };
    it("is view-only until Edit, and Edit always starts on Every week", () => {
        open();
        expect(screen.getByTestId("my-grid").getAttribute("aria-readonly")).toBe("true");
        expect(screen.queryByRole("group", { name: "Changes apply to" })).toBeNull();
        expect(screen.queryByRole("button", { name: "Weekday evenings" })).toBeNull();
        const before = JSON.stringify(alex().freeSlots);
        fireEvent.click(cell(/^Fri Oct 23 6:00 pm/));
        expect(JSON.stringify(alex().freeSlots)).toBe(before);
        fireEvent.click(screen.getByRole("button", { name: "Edit" }));
        const sw = within(screen.getByRole("group", { name: "Changes apply to" }));
        expect(sw.getByRole("button", { name: "Every week" }).getAttribute("aria-pressed")).toBe("true");
        fireEvent.click(sw.getByRole("button", { name: "Only this week" }));
        fireEvent.click(screen.getByRole("button", { name: "Done" }));
        fireEvent.click(screen.getByRole("button", { name: "Edit" }));
        expect(within(screen.getByRole("group", { name: "Changes apply to" })).getByRole("button", { name: "Every week" }).getAttribute("aria-pressed")).toBe("true");
        expect(screen.queryByText(/Saved · only/)).toBeNull();
        expect(screen.queryByText(/Drag to mark/)).toBeNull();
    });
    it("marks every-week time in teal and only-this-week time in purple, and Undo brings it back", () => {
        open();
        fireEvent.click(screen.getByRole("button", { name: "Edit" }));
        expect(cell(/^Fri Oct 23 6:00 pm/).getAttribute("aria-label")).toMatch(/not available$/);
        fireEvent.click(cell(/^Fri Oct 23 6:00 pm/));
        expect(cell(/^Fri Oct 23 6:00 pm/).classList.contains("week")).toBe(true);
        fireEvent.click(screen.getByRole("button", { name: "↶ Undo" }));
        expect(cell(/^Fri Oct 23 6:00 pm/).getAttribute("aria-label")).toMatch(/not available$/);
        fireEvent.click(screen.getByRole("button", { name: "Only this week" }));
        expect(screen.getByText(/Changes apply to .* only/)).toBeTruthy();
        fireEvent.click(cell(/^Fri Oct 23 6:00 pm/));
        expect(cell(/^Fri Oct 23 6:00 pm/).classList.contains("once")).toBe(true);
        expect(cell(/^Fri Oct 23 6:00 pm/).getAttribute("aria-label")).toMatch(/available only this week$/);
        expect(alex().availabilityOverrides?.["2026-10-23:20"]).toBe(true);
    });
    it("lets every day of the week be edited after Edit, days before today included, and fills the width", () => {
        open();
        fireEvent.click(screen.getByRole("button", { name: "Edit" }));
        const mon = cell(/^Mon Oct 19 9:00 am/);
        expect(mon.getAttribute("aria-disabled")).toBe("false");
        expect(mon.classList.contains("past")).toBe(false);
        fireEvent.click(mon);
        expect(cell(/^Mon Oct 19 9:00 am/).getAttribute("aria-label")).toMatch(/available every week$/);
        expect(alex().freeSlots).toContainEqual({ day: 1, from: "09:00", to: "09:30" });
    });
    it("shows a usual half hour taken off one week as an empty teal-edged cell", () => {
        open();
        fireEvent.click(screen.getByRole("button", { name: "Edit" }));
        fireEvent.click(screen.getByRole("button", { name: "Only this week" }));
        const usual = within(screen.getByTestId("my-grid")).getAllByRole("gridcell").find(c => c.classList.contains("week") && c.getAttribute("aria-disabled") === "false");
        fireEvent.click(usual);
        expect(usual.classList.contains("off")).toBe(true);
        expect(usual.getAttribute("aria-label")).toMatch(/usually available, off this week$/);
    });
    it("asks before Clear, naming the hours and the scope", () => {
        open();
        fireEvent.click(screen.getByRole("button", { name: "Edit" }));
        const hours = alex().freeSlots.length;
        fireEvent.click(screen.getByRole("button", { name: "Clear" }));
        expect(screen.getByTestId("mt-clear-confirm").textContent).toMatch(/Clear your whole usual week\? This removes all \d+(\.5)? hours/);
        fireEvent.click(within(screen.getByTestId("mt-clear-confirm")).getByRole("button", { name: "Cancel" }));
        expect(alex().freeSlots.length).toBe(hours);
        fireEvent.click(screen.getByRole("button", { name: "Only this week" }));
        fireEvent.click(screen.getByRole("button", { name: "Clear" }));
        expect(screen.getByTestId("mt-clear-confirm").textContent).toMatch(/only\?.*Your usual week stays as it is/);
        fireEvent.click(screen.getByRole("button", { name: "Clear this week" }));
        expect(alex().freeSlots.length).toBe(hours);
        expect(within(screen.getByTestId("my-grid")).getAllByRole("gridcell").filter(c => c.getAttribute("aria-disabled") === "false" && c.getAttribute("aria-selected") === "true")).toHaveLength(0);
        fireEvent.click(screen.getByRole("button", { name: "↶ Undo" }));
        expect(alex().availabilityOverrides ?? {}).toEqual({});
    });
});
