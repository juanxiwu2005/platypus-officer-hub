import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CardDeck, ChapterList, ReadingList, sourceLine } from "../components/learn";
import { UNKNOWN_SOURCE_NAME } from "../lib/sourceNames";
afterEach(cleanup);
// A tiny fictional fixture: three cards in a required chapter, one optional chapter.
const card = (n, extra = {}) => ({ id: `c1-0${n}`, chapterId: "c1", question: `Question ${n}?`, answer: `Answer ${n}.`, sources: [`FIC-R-00${n}`], ...extra });
const CHAPTER = { id: "c1", title: "Room bookings", required: true, readFirst: "reservations", cards: [card(1, { detail: "Detail one.", conflict: "Two guides give different lead times." }), card(2), card(3)] };
const OPTIONAL = { id: "c9", title: "Club history", required: false, cards: [{ id: "c9-01", chapterId: "c9", question: "Founded?", answer: "Long ago.", sources: [] }] };
const TITLES = { handbook: "Handbook", eventGuidelines: "Event guide", funding: "Funding", reservations: "Reservations", outdoor: "Outdoor", foodSafety: "Food safety" };
function DeckHarness({ onMark = () => { }, initialKnown = [], readFirst }) {
    const [open, setOpen] = useState(false);
    const [known, setKnown] = useState(new Set(initialKnown));
    return _jsxs("main", { children: [_jsx("button", { type: "button", onClick: () => setOpen(true), children: "Study" }), open && _jsx(CardDeck, { chapter: CHAPTER, known: known, readFirst: readFirst, onClose: () => setOpen(false), onMark: (id, k) => { onMark(id, k); setKnown(s => { const n = new Set(s); if (k)
                    n.add(id);
                else
                    n.delete(id); return n; }); } })] });
}
function openDeck() {
    const opener = screen.getByRole("button", { name: "Study" });
    opener.focus();
    fireEvent.click(opener);
    return { opener, dialog: screen.getByRole("dialog", { name: "Room bookings" }) };
}
const deckCard = () => screen.getByTestId("deck-card");
const count = () => screen.getByTestId("deck-count").textContent;
describe("CardDeck", () => {
    it("is a modal dialog portalled outside <main>, labelled by the chapter and focused on the card", () => {
        render(_jsx(DeckHarness, {}));
        const { dialog } = openDeck();
        expect(dialog.getAttribute("aria-modal")).toBe("true");
        expect(document.querySelector("main").contains(dialog)).toBe(false);
        expect(document.body.contains(dialog)).toBe(true);
        expect(document.querySelector("main").textContent).not.toContain("Question 1?");
        expect(document.activeElement).toBe(deckCard());
        expect(count()).toBe("Card 1 of 3");
    });
    it("flips on click and on Space or Enter, showing answer, detail, conflict warning and sources", () => {
        render(_jsx(DeckHarness, {}));
        openDeck();
        expect(deckCard().textContent).toContain("Question 1?");
        expect(screen.queryByRole("button", { name: "Know it" })).toBeNull();
        fireEvent.click(deckCard(), { detail: 1 });
        expect(screen.getByRole("button", { name: "Know it" })).toBeTruthy();
        expect(screen.getByRole("button", { name: "Again" })).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Got it" })).toBeNull();
        expect(deckCard().getAttribute("data-side")).toBe("back");
        expect(deckCard().textContent).toContain("Answer 1.");
        expect(deckCard().textContent).toContain("Detail one.");
        expect(screen.getByTestId("deck-conflict").textContent).toContain("different lead times");
        // The fixture's id is not in the catalog: the back shows a neutral name, never the id.
        expect(screen.getByTestId("deck-sources").textContent).toBe(`Source: ${UNKNOWN_SOURCE_NAME}`);
        expect(deckCard().textContent).not.toContain("FIC-R-001");
        fireEvent.keyDown(deckCard(), { key: " " });
        expect(deckCard().getAttribute("data-side")).toBe("front");
        // The click a browser sends for the same key press does not flip the card back.
        fireEvent.click(deckCard(), { detail: 0 });
        expect(deckCard().getAttribute("data-side")).toBe("front");
        fireEvent.keyDown(deckCard(), { key: "Enter" });
        expect(deckCard().getAttribute("data-side")).toBe("back");
    });
    it("Know it marks the card and moves on; the count goes 1, 2, 3 of the same total; Again moves the card to the end (2026-11-30)", () => {
        const mark = vi.fn();
        render(_jsx(DeckHarness, { onMark: mark }));
        openDeck();
        expect(count()).toBe("Card 1 of 3");
        fireEvent.click(deckCard(), { detail: 1 });
        fireEvent.click(screen.getByRole("button", { name: "Again" }));
        expect(mark).not.toHaveBeenCalled();
        // Card 1 went to the end of the round; the total stays 3.
        expect(deckCard().textContent).toContain("Question 2?");
        expect(count()).toBe("Card 1 of 3");
        expect(deckCard().getAttribute("data-side")).toBe("front");
        expect(document.activeElement).toBe(deckCard());
        fireEvent.click(deckCard(), { detail: 1 });
        fireEvent.click(screen.getByRole("button", { name: "Know it" }));
        expect(mark).toHaveBeenCalledWith("c1-02", true);
        // The known card stays in the round: the count moves on to 2 of 3, it does not shrink to 1 of 2.
        expect(count()).toBe("Card 2 of 3");
        expect(deckCard().textContent).toContain("Question 3?");
        // Round is 2, 3, 1. Back to the known card, which says so; then forward again.
        fireEvent.keyDown(deckCard(), { key: "ArrowLeft" });
        expect(deckCard().textContent).toContain("Question 2?");
        expect(screen.getByTestId("deck-known").textContent).toBe("Known");
        fireEvent.keyDown(deckCard(), { key: "ArrowRight" });
        fireEvent.keyDown(deckCard(), { key: "ArrowRight" });
        expect(deckCard().textContent).toContain("Question 1?");
        expect(count()).toBe("Card 3 of 3");
        fireEvent.keyDown(deckCard(), { key: "ArrowLeft" });
        for (const [n, k] of [[3, 2], [1, 3]]) {
            expect(deckCard().textContent).toContain(`Question ${n}?`);
            expect(count()).toBe(`Card ${k} of 3`);
            fireEvent.click(deckCard(), { detail: 1 });
            fireEvent.click(screen.getByRole("button", { name: "Know it" }));
        }
        expect(screen.getByTestId("deck-done").textContent).toContain("3 of 3 known");
        expect(document.activeElement).toBe(screen.getByRole("button", { name: "Study again" }));
        // Every card is known now, so the next round studies them all.
        fireEvent.click(screen.getByRole("button", { name: "Study again" }));
        expect(count()).toBe("Card 1 of 3");
    });
    it("Again on the last card ends the round instead of showing the same card at once", () => {
        render(_jsx(DeckHarness, { onMark: vi.fn() }));
        openDeck();
        fireEvent.keyDown(deckCard(), { key: "ArrowRight" });
        fireEvent.keyDown(deckCard(), { key: "ArrowRight" });
        expect(count()).toBe("Card 3 of 3");
        fireEvent.click(deckCard(), { detail: 1 });
        fireEvent.click(screen.getByRole("button", { name: "Again" }));
        expect(screen.getByTestId("deck-done").textContent).toContain("0 of 3 known");
    });
    it("studies only the cards not yet known", () => {
        render(_jsx(DeckHarness, { initialKnown: ["c1-01", "c1-03"] }));
        openDeck();
        expect(count()).toBe("Card 1 of 1");
        expect(deckCard().textContent).toContain("Question 2?");
    });
    it("Escape closes and focus returns to the opener", () => {
        render(_jsx(DeckHarness, {}));
        const { opener } = openDeck();
        // The page behind the deck is switched off while it is open (isolateDialog sets the inert property).
        const covered = () => [...document.body.children].some(el => el.inert && el.contains(opener));
        expect(covered()).toBe(true);
        fireEvent.keyDown(document.activeElement, { key: "Escape" });
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(document.activeElement).toBe(opener);
        expect(covered()).toBe(false);
    });
    it("Close button closes; the read-first hint shows only while unread and links out safely", () => {
        const { rerender } = render(_jsx(DeckHarness, { readFirst: { title: "Reservations Guide", read: false, href: "https://example.org/fictional-reservations" } }));
        openDeck();
        const link = within(screen.getByTestId("deck-read-first")).getByRole("link", { name: "Reservations Guide (opens in a new tab)" });
        expect(link.getAttribute("target")).toBe("_blank");
        expect(link.getAttribute("rel")).toBe("noopener noreferrer");
        fireEvent.click(screen.getByRole("button", { name: "Close" }));
        expect(screen.queryByRole("dialog")).toBeNull();
        rerender(_jsx(DeckHarness, { readFirst: { title: "Reservations Guide", read: true, href: null } }));
        openDeck();
        expect(screen.queryByTestId("deck-read-first")).toBeNull();
    });
});
describe("CardDeck without a harness", () => {
    it("renders into document.body even when its parent is inside <main>", () => {
        render(_jsx("main", { "data-testid": "page", children: _jsx(CardDeck, { chapter: CHAPTER, known: new Set(), onMark: () => { }, onClose: () => { } }) }));
        expect(screen.getByTestId("page").querySelector("[role=dialog]")).toBeNull();
        expect(screen.getByRole("dialog").parentElement?.parentElement).toBe(document.body);
    });
});
describe("ReadingList", () => {
    const items = [
        { id: "funding", title: "Funding Guide", why: "Explains how club money is requested.", href: "https://example.org/fictional-funding", read: false, opened: true },
        { id: "outdoor", title: "Outdoor Events", why: "Explains outdoor permits.", href: null, read: true },
    ];
    it("open first: I read this is disabled with an Open it first hint until the link is opened (click, middle click or Enter)", () => {
        const toggle = vi.fn(), open = vi.fn();
        const unopened = [
            { id: "funding", title: "Funding Guide", why: "Why one.", href: "https://example.org/fictional-funding", read: false },
            { id: "club-1", title: "Fictional club notes", href: "https://example.org/club-notes", read: false, custom: true },
            { id: "outdoor", title: "Outdoor Events", why: "Why three.", href: "https://example.org/fictional-outdoor", read: true },
        ];
        const { rerender } = render(_jsx(ReadingList, { items: unopened, onToggle: toggle, onOpen: open, handover: true }));
        const [funding, club, outdoor] = screen.getAllByRole("button", { name: /^I read this:/ });
        expect([funding.disabled, club.disabled, outdoor.disabled]).toEqual([true, true, false]);
        // The hint names what to do, and the button points to it.
        const hint = document.getElementById(funding.getAttribute("aria-describedby"));
        expect(hint?.textContent).toBe("Open it first");
        expect(outdoor.hasAttribute("aria-describedby")).toBe(false);
        fireEvent.click(funding);
        expect(toggle).not.toHaveBeenCalled();
        // A read item without an opened mark (an older save) can still be unmarked.
        fireEvent.click(outdoor);
        expect(toggle).toHaveBeenCalledWith("outdoor", false);
        fireEvent.click(screen.getByRole("link", { name: "Funding Guide (opens in a new tab)" }));
        fireEvent(screen.getByRole("link", { name: "Fictional club notes (opens in a new tab)" }), new MouseEvent("auxclick", { bubbles: true, button: 1 }));
        expect(open.mock.calls).toEqual([["funding"], ["club-1"]]);
        // A right click (button 2) is not an open.
        fireEvent(screen.getByRole("link", { name: "Fictional club notes (opens in a new tab)" }), new MouseEvent("auxclick", { bubbles: true, button: 2 }));
        expect(open).toHaveBeenCalledTimes(2);
        rerender(_jsx(ReadingList, { items: unopened.map(i => ({ ...i, opened: true })), onToggle: toggle, onOpen: open, handover: true }));
        const after = screen.getAllByRole("button", { name: /^I read this:/ });
        expect(after.map(b => b.disabled)).toEqual([false, false, false]);
        expect(screen.queryByText("Open it first")).toBeNull();
        // Club text gets fixed names in the research log and its address is not recorded.
        const clubLink = screen.getByRole("link", { name: "Fictional club notes (opens in a new tab)" });
        expect([clubLink.getAttribute("data-log-name"), clubLink.getAttribute("data-log-href")]).toEqual(["Club reading", "omit"]);
        expect(after[1].getAttribute("data-log-name")).toBe("I read this (club reading)");
        expect(screen.getByRole("link", { name: "Funding Guide (opens in a new tab)" }).hasAttribute("data-log-href")).toBe(false);
    });
    it("a read-only list never records an open", () => {
        const open = vi.fn();
        render(_jsx(ReadingList, { items: [{ id: "funding", title: "Funding Guide", href: "https://example.org/f", read: true }], onToggle: () => { }, onOpen: open, readOnly: true, handover: true }));
        fireEvent.click(screen.getByRole("link", { name: "Funding Guide (opens in a new tab)" }));
        expect(open).not.toHaveBeenCalled();
    });
    it("toggles read state with aria-pressed and keeps the why text out of the DOM until opened", () => {
        const toggle = vi.fn();
        render(_jsx(ReadingList, { items: items, onToggle: toggle }));
        const [first, second] = screen.getAllByRole("button", { name: /^Mark read:/ });
        expect(first.getAttribute("aria-pressed")).toBe("false");
        expect(first.textContent).toBe("Mark read");
        expect(second.getAttribute("aria-pressed")).toBe("true");
        expect(second.textContent).toBe("Read");
        fireEvent.click(first);
        fireEvent.click(second);
        expect(toggle.mock.calls).toEqual([["funding", true], ["outdoor", false]]);
        const link = screen.getByRole("link", { name: "Funding Guide (opens in a new tab)" });
        expect(link.getAttribute("target")).toBe("_blank");
        expect(link.getAttribute("rel")).toBe("noopener noreferrer");
        expect(screen.queryByRole("link", { name: /Outdoor Events/ })).toBeNull();
        expect(document.body.textContent).not.toContain("Explains how club money");
        const why = screen.getByRole("button", { name: "Why read Funding Guide" });
        fireEvent.focus(why);
        expect(screen.getByRole("tooltip").textContent).toBe("Explains how club money is requested.");
        fireEvent.keyDown(window, { key: "Escape" });
        expect(document.body.textContent).not.toContain("Explains how club money");
    });
    it("handover: the why line shows under each title and the toggle keeps one label, I read this", () => {
        const toggle = vi.fn();
        render(_jsx(ReadingList, { items: items, onToggle: toggle, handover: true }));
        expect(screen.getByTestId("reading-list").textContent).toContain("Explains how club money is requested.");
        expect(screen.queryByRole("button", { name: /^Why read/ })).toBeNull();
        const [first, second] = screen.getAllByRole("button", { name: /^I read this:/ });
        expect([first.textContent, second.textContent]).toEqual(["I read this", "I read this"]);
        expect([first.getAttribute("aria-pressed"), second.getAttribute("aria-pressed")]).toEqual(["false", "true"]);
        expect(second.querySelector("svg")).toBeTruthy();
        fireEvent.click(first);
        expect(toggle).toHaveBeenCalledWith("funding", true);
        expect(screen.getByRole("link", { name: "Funding Guide (opens in a new tab)" }).getAttribute("target")).toBe("_blank");
    });
    it("read-only shows the state without buttons", () => {
        render(_jsx(ReadingList, { items: items, onToggle: () => { }, readOnly: true }));
        expect(screen.queryByRole("button", { name: /^Mark read:/ })).toBeNull();
        expect(screen.getByTestId("reading-list").textContent).toContain("Read");
    });
});
describe("sourceLine", () => {
    it("names catalog sources once each, in order, and never shows an id", () => {
        expect(sourceLine(["ASU-R-001", "ASU-R-002", "ASU-R-001"])).toBe("Sources: Club Requirements, How to Register a Club");
        expect(sourceLine(["ASU-R-004"])).toBe("Source: Student Club and Organization Handbook 2026-2027");
        expect(sourceLine(["ASU-R-001", "FIC-R-999"])).toBe(`Sources: Club Requirements, ${UNKNOWN_SOURCE_NAME}`);
        expect(sourceLine(["FIC-R-999"])).not.toMatch(/FIC|R-\d/);
    });
});
describe("ChapterList", () => {
    it("shows the read-first hint only while that reading is unread, and hides optional chapters by default", () => {
        const openChapter = vi.fn();
        const { rerender } = render(_jsx(ChapterList, { chapters: [CHAPTER, OPTIONAL], known: new Set(["c1-01"]), readIds: new Set(), readingTitles: TITLES, onOpen: openChapter }));
        expect(screen.getByTestId("chapter-read-first").textContent).toBe("Read Reservations first");
        expect(screen.getByTestId("chapter-c1").textContent).toContain("Required");
        expect(screen.getByTestId("chapter-c1").textContent).toContain("1/3");
        expect(screen.getByRole("img", { name: "1 of 3 cards known" })).toBeTruthy();
        expect(screen.queryByTestId("chapter-c9")).toBeNull();
        fireEvent.click(screen.getByTestId("chapter-c1"));
        expect(openChapter).toHaveBeenCalledWith("c1");
        rerender(_jsx(ChapterList, { chapters: [CHAPTER, OPTIONAL], known: new Set(), readIds: new Set(["reservations"]), readingTitles: TITLES, onOpen: openChapter, showOptional: true }));
        expect(screen.queryByTestId("chapter-read-first")).toBeNull();
        expect(screen.getByTestId("chapter-c9").textContent).not.toContain("Required");
    });
    it("can show its counts in words (the handover's card step)", () => {
        render(_jsx(ChapterList, { chapters: [CHAPTER], known: new Set(["c1-01"]), readIds: new Set(), readingTitles: TITLES, onOpen: () => { }, countInWords: true }));
        expect(screen.getByTestId("chapter-c1").textContent).toContain("1 of 3");
        expect(screen.getByTestId("chapter-c1").textContent).not.toContain("1/3");
    });
});
