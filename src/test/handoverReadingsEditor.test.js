import { jsx as _jsx } from "react/jsx-runtime";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { seedDemo } from "../data/seed";
import { StoreProvider, useStore } from "../data/store";
import { READING_IDS } from "../data/learning/readings";
import { DEFAULT_HANDOVER_READINGS } from "../data/learning/readingList";
import HandoverReadings from "../components/settings/HandoverReadings";
/** Settings → Onboarding → Handover readings (2026-11-30): the lead's editor for the handover's reading list. Fictional seed club only. */
let current;
let dispatch;
function Harness() {
    const store = useStore();
    current = store.state;
    dispatch = store.dispatch;
    return _jsx(HandoverReadings, {});
}
/** Mounts the editor and opens it from its heading (it starts closed, so the checklist under it keeps its place). */
const show = (state = seedDemo(undefined, "v2")) => {
    const r = render(_jsx(StoreProvider, { initial: state, children: _jsx(Harness, {}) }));
    fireEvent.click(screen.getByRole("button", { name: "Handover readings" }));
    return r;
};
const rows = () => screen.getAllByTestId("handover-reading-row");
const ids = () => rows().map(r => r.getAttribute("data-reading-id"));
const savedIds = () => current.org.handoverReadings?.map(r => r.id);
const field = (name) => screen.getByLabelText(name);
const status = () => screen.getByTestId("handover-readings-status");
afterEach(() => { cleanup(); localStorage.clear(); });
describe("Handover readings editor", () => {
    it("starts closed, one line with the count; its heading button opens and closes it", () => {
        const s = seedDemo(undefined, "v2");
        render(_jsx(StoreProvider, { initial: s, children: _jsx(Harness, {}) }));
        const toggle = screen.getByRole("button", { name: "Handover readings" });
        expect(toggle.getAttribute("aria-expanded")).toBe("false");
        expect(screen.getByTestId("handover-readings-summary").textContent).toBe("6 documents from the school");
        expect(screen.queryByTestId("handover-reading-rows")).toBeNull();
        fireEvent.click(toggle);
        expect(toggle.getAttribute("aria-expanded")).toBe("true");
        expect(document.getElementById(toggle.getAttribute("aria-controls"))).toBeTruthy();
        act(() => dispatch({ type: "saveHandoverReadings", readings: [{ id: "club-1", title: "Fictional club wiki", url: "https://example.org/wiki", kind: "club" }] }));
        expect(screen.getByTestId("handover-readings-summary").textContent).toBe("1 document, 1 from the club");
        fireEvent.click(toggle);
        expect(screen.queryByTestId("handover-reading-rows")).toBeNull();
    });
    it("shows the six school documents by default, each tagged School, with no Restore button", () => {
        show();
        expect(screen.getByRole("heading", { name: "Handover readings" })).toBeTruthy();
        expect(ids()).toEqual([...READING_IDS]);
        expect(rows().every(r => within(r).getByText("School"))).toBe(true);
        expect(screen.queryByRole("button", { name: "Restore the school documents" })).toBeNull();
        expect(current.org.handoverReadings).toBeUndefined();
    });
    it("adds the club's own link: validation first, then saved as a club reading at the end, with Undo", () => {
        show();
        fireEvent.click(screen.getByRole("button", { name: "Add a link" }));
        expect(document.activeElement).toBe(field("Title"));
        fireEvent.click(screen.getByRole("button", { name: "Add" }));
        expect(screen.getByRole("alert").textContent).toBe("Add a title.");
        fireEvent.change(field("Title"), { target: { value: "Platypus Club website" } });
        fireEvent.change(field("Link"), { target: { value: "http://example.org/club" } });
        fireEvent.click(screen.getByRole("button", { name: "Add" }));
        expect(screen.getByRole("alert").textContent).toBe("Use a full link that starts with https://.");
        expect(current.org.handoverReadings).toBeUndefined();
        fireEvent.change(field("Link"), { target: { value: "https://example.org/club" } });
        fireEvent.change(field("Why read it (optional)"), { target: { value: "Our events and contacts." } });
        fireEvent.click(screen.getByRole("button", { name: "Add" }));
        expect(savedIds()).toEqual([...READING_IDS, "club-1"]);
        expect(current.org.handoverReadings[6]).toEqual({ id: "club-1", title: "Platypus Club website", url: "https://example.org/club", why: "Our events and contacts.", kind: "club" });
        const added = rows()[6];
        expect(within(added).getByText("Club")).toBeTruthy();
        expect(document.activeElement).toBe(within(added).getByRole("button", { name: "Edit: Platypus Club website" }));
        expect(status().textContent).toContain("Saved.");
        fireEvent.click(within(status()).getByRole("button", { name: "Undo" }));
        expect(current.org.handoverReadings).toBeUndefined();
        expect(ids()).toEqual([...READING_IDS]);
    });
    it("edits a school item's link in place and keeps its id and kind; Escape cancels without saving", () => {
        show();
        fireEvent.click(screen.getByRole("button", { name: `Edit: ${DEFAULT_HANDOVER_READINGS[0].title}` }));
        fireEvent.change(field("Link"), { target: { value: "https://example.org/handbook-mirror" } });
        fireEvent.keyDown(field("Link"), { key: "Escape" });
        expect(current.org.handoverReadings).toBeUndefined();
        expect(document.activeElement?.getAttribute("aria-label")).toBe(`Edit: ${DEFAULT_HANDOVER_READINGS[0].title}`);
        fireEvent.click(screen.getByRole("button", { name: `Edit: ${DEFAULT_HANDOVER_READINGS[0].title}` }));
        fireEvent.change(field("Title"), { target: { value: "Club handbook (school)" } });
        fireEvent.change(field("Link"), { target: { value: "https://example.org/handbook-mirror" } });
        fireEvent.click(screen.getByRole("button", { name: "Save" }));
        expect(current.org.handoverReadings[0]).toMatchObject({ id: "handbook", kind: "school", title: "Club handbook (school)", url: "https://example.org/handbook-mirror" });
        expect(screen.getByRole("button", { name: "Restore the school documents" })).toBeTruthy();
    });
    it("moves rows up and down with buttons (focus stays with the moved row) and removes one; the last row cannot go", () => {
        show();
        const down = screen.getByRole("button", { name: `Move down: ${DEFAULT_HANDOVER_READINGS[0].title}` });
        expect(screen.getByRole("button", { name: `Move up: ${DEFAULT_HANDOVER_READINGS[0].title}` }).disabled).toBe(true);
        down.focus();
        fireEvent.click(down);
        expect(savedIds()).toEqual(["eventGuidelines", "handbook", "funding", "reservations", "outdoor", "foodSafety"]);
        expect(document.activeElement?.getAttribute("aria-label")).toBe(`Move down: ${DEFAULT_HANDOVER_READINGS[0].title}`);
        fireEvent.click(screen.getByRole("button", { name: `Move up: ${DEFAULT_HANDOVER_READINGS[0].title}` }));
        expect(savedIds()).toEqual([...READING_IDS]);
        // Reaching the top disables Move up, so focus moves to Move down of the same row.
        expect(document.activeElement?.getAttribute("aria-label")).toBe(`Move down: ${DEFAULT_HANDOVER_READINGS[0].title}`);
        for (const r of DEFAULT_HANDOVER_READINGS.slice(1))
            fireEvent.click(screen.getByRole("button", { name: `Remove: ${r.title}` }));
        expect(savedIds()).toEqual(["handbook"]);
        expect(screen.getByRole("button", { name: `Remove: ${DEFAULT_HANDOVER_READINGS[0].title}` }).disabled).toBe(true);
    });
    it("restores the school documents, and Undo brings the club's list back", () => {
        const s = seedDemo(undefined, "v2");
        show({ ...s, org: { ...s.org, handoverReadings: [{ id: "club-3", title: "Fictional club wiki", url: "https://example.org/wiki", kind: "club" }] } });
        expect(ids()).toEqual(["club-3"]);
        fireEvent.click(screen.getByRole("button", { name: "Restore the school documents" }));
        expect(current.org.handoverReadings).toBeUndefined();
        expect(ids()).toEqual([...READING_IDS]);
        fireEvent.click(within(status()).getByRole("button", { name: "Undo" }));
        expect(savedIds()).toEqual(["club-3"]);
        // A new link never reuses club-3, even after it was removed.
        fireEvent.click(screen.getByRole("button", { name: "Restore the school documents" }));
        fireEvent.click(screen.getByRole("button", { name: "Add a link" }));
        fireEvent.change(field("Title"), { target: { value: "Fictional club site" } });
        fireEvent.change(field("Link"), { target: { value: "https://example.org/site" } });
        fireEvent.click(screen.getByRole("button", { name: "Add" }));
        expect(savedIds()).toEqual([...READING_IDS, "club-4"]);
    });
    it("stops at 12 readings, and an outside change (Reset demo) clears the Undo history", () => {
        const s = seedDemo(undefined, "v2");
        const twelve = Array.from({ length: 12 }, (_, i) => ({ id: `club-${i + 1}`, title: `Fictional link ${i + 1}`, url: `https://example.org/${i + 1}`, kind: "club" }));
        show({ ...s, org: { ...s.org, handoverReadings: twelve } });
        expect(screen.getByRole("button", { name: "Add a link" }).disabled).toBe(true);
        fireEvent.click(screen.getByRole("button", { name: "Remove: Fictional link 12" }));
        expect(savedIds()).toHaveLength(11);
        expect(within(status()).getByRole("button", { name: "Undo" })).toBeTruthy();
        act(() => dispatch({ type: "reset" }));
        expect(screen.queryByTestId("handover-readings-status")).toBeNull();
        expect(ids()).toEqual([...READING_IDS]);
    });
    it("gives the research log fixed names, never the club's titles or links", () => {
        const s = seedDemo(undefined, "v2");
        show({ ...s, org: { ...s.org, handoverReadings: [{ id: "club-1", title: "Fictional secret plan", url: "https://example.org/secret", kind: "club" }] } });
        const row = rows()[0];
        expect(within(row).getByRole("link").getAttribute("data-log-href")).toBe("omit");
        for (const el of [within(row).getByRole("link"), ...within(row).getAllByRole("button")])
            expect(el.getAttribute("data-log-name") ?? "", el.outerHTML).not.toMatch(/secret/i);
    });
});
