import { Fragment as _Fragment, jsx as _jsx } from "react/jsx-runtime";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useEffect, useState } from "react";
import { StoreProvider, STORAGE_KEY, useStore } from "../data/store";
import { seedDemo } from "../data/seed";
import { RailProvider } from "../components/rail/RailContext";
import { POLICY_CATALOG } from "../data/policyCatalog";
import { CHAPTERS } from "../data/learning/content";
import Rules from "../pages/Rules";
/** Switches the viewer before the page mounts, the way "View as" does. */
function As({ viewerId, children }) {
    const { state, dispatch } = useStore();
    const [ready, setReady] = useState(false);
    useEffect(() => { dispatch({ type: "setViewer", viewerId }); }, [dispatch, viewerId]);
    useEffect(() => { if (state.viewerId === viewerId)
        setReady(true); }, [state.viewerId, viewerId]);
    return ready ? _jsx(_Fragment, { children: children }) : null;
}
const page = (url = "/rules?view=study", viewerId = "maya") => render(_jsx(MemoryRouter, { initialEntries: [url], children: _jsx(StoreProvider, { children: _jsx(RailProvider, { children: _jsx("main", { children: _jsx(As, { viewerId: viewerId, children: _jsx(Rules, {}) }) }) }) }) }));
const count = (testId) => screen.getByTestId(testId).textContent;
describe("Rules → Study: readings first, then rule cards", () => {
    beforeEach(() => localStorage.clear());
    afterEach(cleanup);
    it("keeps the agreed card set: 75 required cards and 18 optional, and every source is in the catalog", () => {
        const cards = (required) => CHAPTERS.filter(c => c.required === required).flatMap(c => c.cards);
        expect(cards(true)).toHaveLength(75);
        expect(cards(false)).toHaveLength(18);
        const known = new Set(POLICY_CATALOG.map(p => p.recordId));
        expect(CHAPTERS.flatMap(c => c.cards.flatMap(card => card.sources)).filter(id => !known.has(id))).toEqual([]);
    });
    it("shows the six readings, then the chapters, under one heading structure, with a way back to the catalog", async () => {
        page();
        expect(await screen.findByRole("heading", { level: 1, name: "Study the rules" })).toBeTruthy();
        expect(screen.getAllByRole("heading", { level: 2 }).map(h => h.textContent)).toEqual(["1. Read first", "2. Rule cards"]);
        expect(within(screen.getByTestId("study-reading")).getAllByRole("button", { name: /^Mark read:/ })).toHaveLength(6);
        // Readings come before the cards in the page order.
        const reading = screen.getByTestId("study-reading"), cards = screen.getByTestId("study-cards");
        expect(reading.compareDocumentPosition(cards) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(screen.getByRole("link", { name: "Back to rules" }).getAttribute("href")).toBe("/rules");
        expect(screen.queryByRole("group", { name: "Policy category" })).toBeNull();
        // No five-station path or team table any more.
        expect(screen.queryByTestId("path-stations")).toBeNull();
        expect(screen.queryByTestId("team-learning")).toBeNull();
    });
    it("marking a reading saves it to the viewer's own progress and updates the count", async () => {
        page();
        expect(await screen.findByTestId("study-reading-count")).toBeTruthy();
        expect(count("study-reading-count")).toBe("0/6 read");
        // Open first, as in the handover (2026-11-30): Mark read waits for the link.
        const mark = () => screen.getByRole("button", { name: /^Mark read: Event Registry/ });
        expect(mark().disabled).toBe(true);
        expect(document.getElementById(mark().getAttribute("aria-describedby"))?.textContent).toBe("Open it first");
        fireEvent.click(screen.getByRole("link", { name: /^Event Registry Event Guidelines/ }));
        fireEvent.click(mark());
        expect(mark().getAttribute("aria-pressed")).toBe("true");
        expect(count("study-reading-count")).toBe("1/6 read");
    });
    it("uses the club's reading list: a club link is listed, and a chapter's read-first hint goes with its school document", async () => {
        const s = seedDemo();
        const handoverReadings = [
            { id: "funding", title: "ASASU Funding Handbook 2026-2027", url: "https://www.asuusgt.org/funding", kind: "school" },
            { id: "club-1", title: "Platypus Club website", url: "https://example.org/platypus-club", kind: "club" },
        ];
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...s, org: { ...s.org, handoverReadings } }));
        page();
        expect(await screen.findByTestId("study-reading-count")).toBeTruthy();
        expect(count("study-reading-count")).toBe("0/2 read");
        expect(within(screen.getByTestId("study-reading")).getAllByRole("button", { name: /^Mark read:/ }).map(b => b.getAttribute("aria-label"))).toEqual(["Mark read: ASASU Funding Handbook 2026-2027", "Mark read: Platypus Club website"]);
        // c1's document (the handbook) is off the list, so its hint is gone; c4's (funding) stays while it is unread.
        expect(within(screen.getByTestId("chapter-c1")).queryByTestId("chapter-read-first")).toBeNull();
        expect(within(screen.getByTestId("chapter-c4")).getByTestId("chapter-read-first").textContent).toBe("Read ASASU Funding Handbook 2026-2027 first");
        fireEvent.click(screen.getByRole("link", { name: "Platypus Club website (opens in a new tab)" }));
        fireEvent.click(screen.getByRole("button", { name: "Mark read: Platypus Club website" }));
        expect(count("study-reading-count")).toBe("1/2 read");
    });
    it("each chapter keeps its read-first hint, and optional chapters show on request", async () => {
        page();
        const list = await screen.findByTestId("chapter-list");
        expect(within(list).getAllByTestId("chapter-read-first").length).toBeGreaterThan(0);
        const required = within(list).getAllByRole("button").length;
        fireEvent.click(screen.getByRole("button", { name: "Show optional" }));
        expect(within(screen.getByTestId("chapter-list")).getAllByRole("button").length).toBeGreaterThan(required);
        expect(screen.getByRole("button", { name: "Hide optional" }).getAttribute("aria-pressed")).toBe("true");
    });
    it("opening a chapter and pressing Know it updates the chapter count; the card back names its sources, never their ids", async () => {
        page();
        const chapter = await screen.findByTestId("chapter-c1");
        const total = CHAPTERS.find(c => c.id === "c1").cards.length;
        expect(chapter.textContent).toContain(`0/${total}`);
        fireEvent.click(chapter);
        const deck = await screen.findByRole("dialog");
        fireEvent.click(within(deck).getByTestId("deck-card"), { detail: 1 });
        const sources = within(deck).getByTestId("deck-sources").textContent;
        expect(sources).toBe("Sources: Club Requirements, How to Register a Club");
        expect(sources).not.toMatch(/ASU-R-\d/);
        fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Know it" }));
        expect(screen.getByTestId("chapter-c1").textContent).toContain(`1/${total}`);
        expect(count("study-cards-count")).toBe("1/75 known");
    });
    it("the catalog's Study cards link goes to the study view", () => {
        page("/rules", "alex");
        expect(screen.getByRole("link", { name: "Study cards" }).getAttribute("href")).toBe("/rules?view=study");
        expect(screen.queryByTestId("study-reading")).toBeNull();
    });
});
