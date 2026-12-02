import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useEffect, useState } from "react";
import { StoreProvider, useStore } from "../data/store";
import { RailProvider } from "../components/rail/RailContext";
import { seedDemo } from "../data/seed";
import { seasonRecord } from "../data/handoff";
import { CHAPTERS, REQUIRED_READING } from "../data/learning/content";
import { POLICY_CATALOG } from "../data/policyCatalog";
import LearnSteps from "../pages/handover/LearnSteps";
import { HandoverHomeEntry } from "../pages/handover/HandoverHomeEntry";
import Rules from "../pages/Rules";
/**
 * H5 W2, the next officer's side of the five-step handover (docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md §5): the reading and
 * card steps, the home card and Rules → Study's line back to the handover. Fictional seed: Jordan takes over Treasurer (r-fin).
 */
const nextOfficer = (patch = {}) => {
    const s = seedDemo();
    const fin = s.roles.find(r => r.id === "r-fin");
    return { ...s, handoff: null, handoffRoles: [{ ...seasonRecord(fin), incomingId: "jordan" }], viewerId: "jordan", ...patch };
};
/** Loads a state before the page mounts, the way an import does. */
function Seeded({ state, children }) {
    const { dispatch } = useStore();
    const [ready, setReady] = useState(false);
    // One batch: the children first render with the replaced state.
    useEffect(() => { dispatch({ type: "replace", state }); setReady(true); }, [dispatch, state]);
    return ready ? _jsx(_Fragment, { children: children }) : null;
}
const mount = (ui, state = nextOfficer(), url = "/") => render(_jsx(MemoryRouter, { initialEntries: [url], children: _jsx(StoreProvider, { children: _jsx(RailProvider, { children: _jsx("main", { children: _jsx(Seeded, { state: state, children: ui }) }) }) }) }));
const required = CHAPTERS.filter(c => c.required);
beforeEach(() => localStorage.clear());
afterEach(cleanup);
describe("LearnSteps: read", () => {
    it("lists the six school readings by default with their link (a new tab), their why line and an I read this toggle; the count follows", async () => {
        mount(_jsx(LearnSteps, { roleId: "r-fin", step: "read" }));
        const count = await screen.findByTestId("learn-read-count");
        expect(count.getAttribute("role")).toBe("status");
        expect(count.textContent).toBe("0 of 6 read");
        const toggles = screen.getAllByRole("button", { name: /^I read this:/ });
        expect(toggles).toHaveLength(6);
        for (const r of REQUIRED_READING) {
            expect(screen.getByTestId("learn-read").textContent).toContain(r.why);
            const link = screen.getByRole("link", { name: `${r.title} (opens in a new tab)` });
            expect(link.getAttribute("href")).toBe(POLICY_CATALOG.find(p => p.recordId === r.policyRecordId).sourceUrl);
            expect(link.getAttribute("target")).toBe("_blank");
            expect(link.getAttribute("rel")).toBe("noopener noreferrer");
        }
        // Open first (2026-11-30): every toggle waits for its link.
        expect(toggles.every(t => t.disabled)).toBe(true);
        fireEvent.click(screen.getByRole("link", { name: /^ASASU Funding.*opens in a new tab/ }));
        fireEvent.click(screen.getByRole("button", { name: /^I read this: ASASU Funding/ }));
        expect(screen.getByRole("button", { name: /^I read this: ASASU Funding/ }).getAttribute("aria-pressed")).toBe("true");
        expect(screen.getByTestId("learn-read-count").textContent).toBe("1 of 6 read");
        fireEvent.click(screen.getByRole("button", { name: /^I read this: ASASU Funding/ }));
        expect(screen.getByTestId("learn-read-count").textContent).toBe("0 of 6 read");
    });
    it("is the same progress as Rules → Study: what the viewer read there counts here", async () => {
        mount(_jsx(LearnSteps, { roleId: "r-fin", step: "read" }), nextOfficer({ learning: { jordan: { read: ["handbook", "funding"], known: [] } } }));
        expect((await screen.findByTestId("learn-read-count")).textContent).toBe("2 of 6 read");
    });
    it("open first: I read this opens once the link was clicked, with an Open it first hint until then, saved as opened", async () => {
        let current = null;
        function Spy() { const { state } = useStore(); current = state; return null; }
        mount(_jsxs(_Fragment, { children: [_jsx(LearnSteps, { roleId: "r-fin", step: "read" }), _jsx(Spy, {})] }));
        await screen.findByTestId("learn-read-count");
        const button = () => screen.getByRole("button", { name: /^I read this: ASASU Funding/ });
        expect(button().disabled).toBe(true);
        expect(document.getElementById(button().getAttribute("aria-describedby"))?.textContent).toBe("Open it first");
        fireEvent.click(button());
        expect(screen.getByTestId("learn-read-count").textContent).toBe("0 of 6 read");
        fireEvent.keyDown(screen.getByRole("link", { name: /^ASASU Funding/ }), { key: "Enter" });
        fireEvent.click(screen.getByRole("link", { name: /^ASASU Funding/ }));
        expect(button().disabled).toBe(false);
        expect(button().hasAttribute("aria-describedby")).toBe(false);
        expect(current.learning?.jordan).toEqual({ read: [], known: [], opened: ["funding"] });
        // Only that one: the other five still wait for their links.
        expect(screen.getAllByText("Open it first")).toHaveLength(5);
    });
    it("uses the club's list from Settings: a club link counts, a removed school document does not", async () => {
        const s = nextOfficer({ learning: { jordan: { read: ["handbook", "funding"], known: [], opened: ["handbook", "funding"] } } });
        const club = { ...s, org: { ...s.org, handoverReadings: [
                    { id: "funding", title: "ASASU Funding Handbook 2026-2027", url: "https://www.asuusgt.org/funding", kind: "school" },
                    { id: "club-1", title: "Platypus Club handoff notes", url: "https://example.org/club-handoff", why: "What last year's officers wrote down.", kind: "club" },
                ] } };
        mount(_jsx(LearnSteps, { roleId: "r-fin", step: "read" }), club);
        expect((await screen.findByTestId("learn-read-count")).textContent).toBe("1 of 2 read");
        expect(screen.getAllByRole("button", { name: /^I read this:/ })).toHaveLength(2);
        expect(screen.getByTestId("learn-read").textContent).toContain("What last year's officers wrote down.");
        const link = screen.getByRole("link", { name: "Platypus Club handoff notes (opens in a new tab)" });
        expect(link.getAttribute("href")).toBe("https://example.org/club-handoff");
        fireEvent.click(link);
        fireEvent.click(screen.getByRole("button", { name: "I read this: Platypus Club handoff notes" }));
        expect(screen.getByTestId("learn-read-count").textContent).toBe("2 of 2 read");
    });
});
describe("LearnSteps: cards", () => {
    it("shows only the required chapters c1–c6, each with x of y, and Know it / Again in the deck", async () => {
        mount(_jsx(LearnSteps, { roleId: "r-fin", step: "cards" }));
        const list = await screen.findByTestId("chapter-list");
        expect(within(list).getAllByRole("button").map(b => b.getAttribute("data-testid"))).toEqual(required.map(c => `chapter-${c.id}`));
        expect(screen.queryByTestId("chapter-c7")).toBeNull();
        expect(screen.queryByRole("button", { name: "Show optional" })).toBeNull();
        const c1 = required[0];
        expect(screen.getByTestId("chapter-c1").textContent).toContain(`0 of ${c1.cards.length}`);
        expect(screen.getByTestId("learn-cards-count").textContent).toBe("0 of 75 cards known");
        fireEvent.click(screen.getByTestId("chapter-c1"));
        const deck = await screen.findByRole("dialog", { name: c1.title });
        const card = within(deck).getByTestId("deck-card");
        expect(card.textContent).toContain(c1.cards[0].question);
        fireEvent.click(card, { detail: 1 });
        expect(card.textContent).toContain(c1.cards[0].answer);
        expect(within(deck).getByTestId("deck-sources").textContent).toBe("Sources: Club Requirements, How to Register a Club");
        expect(within(deck).queryByRole("button", { name: "Got it" })).toBeNull();
        // Again keeps the card unknown and moves on.
        fireEvent.click(within(deck).getByRole("button", { name: "Again" }));
        expect(screen.getByTestId("learn-cards-count").textContent).toBe("0 of 75 cards known");
        fireEvent.click(within(deck).getByTestId("deck-card"), { detail: 1 });
        fireEvent.click(within(deck).getByRole("button", { name: "Know it" }));
        expect(screen.getByTestId("chapter-c1").textContent).toContain(`1 of ${c1.cards.length}`);
        expect(screen.getByTestId("learn-cards-count").textContent).toBe("1 of 75 cards known");
        fireEvent.click(within(deck).getByRole("button", { name: "Close" }));
        expect(screen.queryByRole("dialog")).toBeNull();
    });
    it("optional cards the viewer knows never count toward the 75", async () => {
        mount(_jsx(LearnSteps, { roleId: "r-fin", step: "cards" }), nextOfficer({ learning: { jordan: { read: [], known: ["c1-01", "c7-01", "c8-01"] } } }));
        expect((await screen.findByTestId("learn-cards-count")).textContent).toBe("1 of 75 cards known");
    });
});
describe("Home card for the next officer", () => {
    it("shows the role and the step for the next officer, and links to their role page", async () => {
        mount(_jsx(HandoverHomeEntry, {}));
        const card = await screen.findByTestId("handover-home-card");
        expect(card.textContent).toBe("You are taking over Treasurer · Step 2 of 5Continue");
        expect(within(card).getByRole("link", { name: "Continue your Treasurer handover" }).getAttribute("href")).toBe("/handoff/r-fin");
    });
    it("follows the step: with every reading done, it is step 3", async () => {
        mount(_jsx(HandoverHomeEntry, {}), nextOfficer({ learning: { jordan: { read: REQUIRED_READING.map(r => r.id), known: [] } } }));
        expect((await screen.findByTestId("handover-home-card")).textContent).toContain("Step 3 of 5");
    });
    it("is not shown to anyone else, nor once the role is handed over", async () => {
        const { unmount } = mount(_jsxs(_Fragment, { children: [_jsx(HandoverHomeEntry, {}), _jsx("p", { children: "ready" })] }), nextOfficer({ viewerId: "alex" }));
        await screen.findByText("ready");
        expect(screen.queryByTestId("handover-home-card")).toBeNull();
        unmount();
        const s = nextOfficer();
        mount(_jsxs(_Fragment, { children: [_jsx(HandoverHomeEntry, {}), _jsx("p", { children: "ready" })] }), { ...s, handoffRoles: s.handoffRoles.map(h => ({ ...h, completed: true })) });
        await screen.findByText("ready");
        expect(screen.queryByTestId("handover-home-card")).toBeNull();
    });
});
describe("Rules → Study links back to the handover", () => {
    it("a next officer sees one line with their step and a link to the role page", async () => {
        mount(_jsx(Rules, {}), nextOfficer(), "/rules?view=study");
        const line = await screen.findByTestId("study-handover-link");
        expect(line.textContent).toBe("Your handover: step 2 of 5Open");
        expect(within(line).getByRole("link", { name: "Open your handover" }).getAttribute("href")).toBe("/handoff/r-fin");
        // The line comes before the readings.
        expect(line.compareDocumentPosition(screen.getByTestId("study-reading")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
    it("everyone else sees the page unchanged", async () => {
        mount(_jsx(Rules, {}), nextOfficer({ viewerId: "alex" }), "/rules?view=study");
        expect(await screen.findByTestId("study-reading")).toBeTruthy();
        expect(screen.queryByTestId("study-handover-link")).toBeNull();
    });
});
