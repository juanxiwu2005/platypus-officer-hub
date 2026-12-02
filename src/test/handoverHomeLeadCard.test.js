import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// The card is hidden on the home (HOME_LEAD_CARD = false, Juanxi 2026-12-01); these tests keep the hidden card working for when it
// is switched back on. src/test/homeLeadCardHidden.test.tsx checks the real switch.
vi.mock("../pages/handover/homeLeadCard", () => ({ HOME_LEAD_CARD: true }));
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useEffect, useState } from "react";
import { StoreProvider, useStore } from "../data/store";
import { RailProvider } from "../components/rail/RailContext";
import { seedDemo } from "../data/seed";
import { seasonRecord } from "../data/handoff";
import { CHAPTERS, REQUIRED_READING } from "../data/learning/content";
import { REQUIRED_CARD } from "../data/learning/progress";
import { HandoverHomeEntry } from "../pages/handover/HandoverHomeEntry";
import { installUiCapture } from "../lib/uiLog";
/**
 * HP W2, the lead's handover card on the Reminders home (docs/feedback-fix/HANDOFF_PLACEMENT_CONTRACT.md §4): the entry gate,
 * the rows and their single actions, the heading's count, focus after an action, and who sees nothing. Fictional seed: Alex is
 * president, so he leads every role's handover; Maya holds Treasurer (r-fin).
 */
// Records whether the lazy card module was ever requested, so "downloads nothing" is checked, not assumed.
const loads = vi.hoisted(() => ({ n: 0 }));
// The card module's default export is wrapped in a marker element, so a test can see whether the gate mounts the card at all
// (its cards may each render nothing). Test-only: the real card has no wrapper.
vi.mock("../pages/handover/HandoverHomeCard", async (importOriginal) => {
    loads.n++;
    const mod = await importOriginal();
    const Card = mod.default;
    return { ...mod, default: () => _jsx("div", { "data-testid": "lazy-card-root", children: _jsx(Card, {}) }) };
});
const required = CHAPTERS.flatMap(c => c.cards.map(card => card.id)).filter(id => REQUIRED_CARD.test(id));
/** The demo's handover season: every role has an open record (the card only lists started handovers). */
const base = () => {
    const s = seedDemo();
    return { ...s, handoff: { id: "season:2026-10-26", from: "2026-10-26", to: "2026-11-25", roleIds: s.roles.map(r => r.id) }, handoffRoles: s.roles.map(seasonRecord), viewerId: "alex" };
};
const fin = (s) => seasonRecord(s.roles.find(r => r.id === "r-fin"));
/** Jordan is named the next Treasurer; with `learned`, he has read all six documents and knows the 75 cards. */
const jordanNext = (learned, meeting) => {
    const s = base();
    return {
        ...s,
        // Inside the season, Jordan is named for Treasurer; the other roles still wait to be named.
        handoffRoles: s.handoffRoles.map(h => h.roleId === "r-fin" ? { ...fin(s), incomingId: "jordan", ...(meeting ? { meeting } : {}) } : h),
        ...(learned ? { learning: { jordan: { read: REQUIRED_READING.map(r => r.id), known: required } } } : {}),
    };
};
let current = null;
let send = null;
function Spy() { const { state, dispatch } = useStore(); current = state; send = dispatch; return null; }
/** Loads a state before the page mounts, the way an import does. */
function Seeded({ state, children }) {
    const { dispatch } = useStore();
    const [ready, setReady] = useState(false);
    useEffect(() => { dispatch({ type: "replace", state }); setReady(true); }, [dispatch, state]);
    return ready ? _jsx(_Fragment, { children: children }) : null;
}
const mount = (state) => render(_jsx(MemoryRouter, { children: _jsx(StoreProvider, { children: _jsx(RailProvider, { children: _jsx("main", { children: _jsxs(Seeded, { state: state, children: [_jsx(HandoverHomeEntry, {}), _jsx("p", { children: "ready" }), _jsx(Spy, {})] }) }) }) }) }));
const card = () => screen.findByTestId("handover-lead-card");
const rowsOf = (el) => within(el).getAllByRole("listitem");
beforeEach(() => { localStorage.clear(); current = null; send = null; });
afterEach(cleanup);
// First in the file: the module registry keeps the card once any test has loaded it.
describe("the gate: who downloads nothing", () => {
    it("an officer with nothing to do sees no card and never requests the card's code", async () => {
        mount({ ...base(), viewerId: "sam" });
        await screen.findByText("ready");
        await act(async () => { await new Promise(r => setTimeout(r, 50)); });
        expect(screen.queryByTestId("handover-lead-card")).toBeNull();
        expect(screen.queryByTestId("handover-home-card")).toBeNull();
        expect(loads.n).toBe(0);
    });
    it("the outgoing officer sees no card while their role is handed over", async () => {
        mount({ ...jordanNext(true, { presidentOn: "2026-10-20", incomingOn: null }), viewerId: "maya" });
        await screen.findByText("ready");
        await act(async () => { await new Promise(r => setTimeout(r, 50)); });
        expect(screen.queryByTestId("handover-lead-card")).toBeNull();
        expect(screen.queryByTestId("handover-home-card")).toBeNull();
        expect(loads.n).toBe(0);
    });
});
describe("the lead card", () => {
    it("shows the seed president one row per role to name, with the role, the board's line and Name… to the role page", async () => {
        mount(base());
        const el = await card();
        expect(loads.n).toBe(1);
        expect(within(el).getByRole("heading", { level: 2 }).textContent).toBe("Handover · 5 things for you");
        const rows = rowsOf(el);
        expect(rows.map(r => r.querySelector(".hp-home-role").textContent)).toEqual(["President", "Treasurer", "Events lead", "Marketing lead", "Secretary"]);
        for (const row of rows) {
            // No line on a name row: "You: name the next officer" would only repeat the button.
            expect(row.querySelector(".hp-home-line")).toBeNull();
            expect(row.textContent).not.toMatch(/name the next officer/);
            expect(within(row).getAllByRole("link")).toHaveLength(1);
            expect(within(row).queryByRole("button")).toBeNull();
        }
        const name = within(rows[1]).getByRole("link", { name: "Name… the next Treasurer" });
        expect(name.textContent).toBe("Name…");
        expect(name.getAttribute("href")).toBe("/handoff/r-fin");
        expect(within(el).getByRole("link", { name: "All handovers" }).getAttribute("href")).toBe("/handoff");
        // Every row is shown, so the one board link carries no count.
        expect(within(el).getAllByRole("link", { name: /^All handovers/ })).toHaveLength(1);
        expect(within(el).getByTestId("handover-lead-all").textContent).toBe("All handovers");
        // The lead is not taking a role over: no next-officer card.
        expect(screen.queryByTestId("handover-home-card")).toBeNull();
    });
    it("lists only the viewer's own lead steps: a role waiting on the next officer has no row", async () => {
        mount(jordanNext(false));
        const rows = rowsOf(await card());
        expect(rows.map(r => r.querySelector(".hp-home-role").textContent)).toEqual(["President", "Events lead", "Marketing lead", "Secretary"]);
        expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Handover · 4 things for you");
    });
    it("We talked marks the lead's side of the one-on-one, as the board does, and focus moves to the next row's action", async () => {
        mount(jordanNext(true));
        const el = await card();
        const talked = within(el).getByRole("button", { name: "We talked: Treasurer" });
        expect(talked.textContent).toBe("We talked");
        expect(talked.closest("li").querySelector(".hp-home-line").textContent).toBe("You: one-on-one");
        talked.focus();
        fireEvent.click(talked);
        const meeting = current.handoffRoles.find(h => h.roleId === "r-fin").meeting;
        expect(meeting?.presidentOn).toBe(current.today);
        expect(meeting?.incomingOn ?? null).toBeNull();
        expect(within(el).queryByRole("button", { name: "We talked: Treasurer" })).toBeNull();
        expect(document.activeElement).toBe(within(el).getByRole("link", { name: "Name… the next Events lead" }));
        expect(within(el).getByRole("heading", { level: 2 }).textContent).toBe("Handover · 4 things for you");
    });
    it("Confirm the handover completes the role, as the board does", async () => {
        mount(jordanNext(true, { presidentOn: "2026-10-20", incomingOn: "2026-10-21" }));
        const el = await card();
        const confirm = within(el).getByRole("button", { name: "Confirm the handover: Treasurer" });
        expect(confirm.textContent).toBe("Confirm the handover");
        expect(confirm.closest("li").querySelector(".hp-home-line").textContent).toBe("You: confirm the handover");
        confirm.focus();
        fireEvent.click(confirm);
        expect(current.handoffRoles.find(h => h.roleId === "r-fin").completed).toBe(true);
        expect(current.roles.find(r => r.id === "r-fin").holderId).toBe("jordan");
        expect(document.activeElement).toBe(within(el).getByRole("link", { name: "Name… the next Events lead" }));
    });
    it("a refused action moves no focus, now or on a later unrelated render", async () => {
        const s = jordanNext(true, { presidentOn: "2026-10-20", incomingOn: "2026-10-21" });
        // Treasurer changed hands in Settings after its handover began, so the reducer refuses this round's handover; the step model
        // still offers it (Treasurer is the second row).
        mount({ ...s, roles: s.roles.map(r => r.id === "r-fin" ? { ...r, holderId: "sam" } : r) });
        const el = await card();
        const confirm = within(el).getByRole("button", { name: "Confirm the handover: Treasurer" });
        expect(rowsOf(el).indexOf(confirm.closest("li"))).toBe(1);
        const before = current;
        fireEvent.click(confirm);
        expect(current).toBe(before);
        expect(current.handoffRoles.find(h => h.roleId === "r-fin").completed).toBe(false);
        // The viewer moves on; then something unrelated renders the card again. Focus stays where they put it.
        confirm.blur();
        expect(document.activeElement).toBe(document.body);
        act(() => { send({ type: "replace", state: { ...current } }); });
        expect(current).not.toBe(before);
        expect(screen.getByTestId("handover-lead-card")).toBeTruthy();
        expect(document.activeElement).toBe(document.body);
    });
    it("after the last action the card stays, says done for now, and holds focus on its heading", async () => {
        const s = jordanNext(true, { presidentOn: "2026-10-20", incomingOn: "2026-10-21" });
        // Every other role is already handed over, so Treasurer is the lead's only row; Treasurer is the last row too.
        mount({ ...s, handoffRoles: s.handoffRoles.map(h => h.roleId === "r-fin" ? h : { ...h, completed: true }) });
        const el = await card();
        expect(within(el).getByRole("heading", { level: 2 }).textContent).toBe("Handover · 1 thing for you");
        const confirm = within(el).getByRole("button", { name: "Confirm the handover: Treasurer" });
        confirm.focus();
        fireEvent.click(confirm);
        const heading = within(screen.getByTestId("handover-lead-card")).getByRole("heading", { level: 2 });
        expect(heading.textContent).toBe("Handover · done for now");
        expect(document.activeElement).toBe(heading);
        expect(within(screen.getByTestId("handover-lead-card")).queryByRole("listitem")).toBeNull();
        expect(within(screen.getByTestId("handover-lead-card")).getByRole("link", { name: "All handovers" })).toBeTruthy();
    });
    it("after the last row's action, focus moves to the row before it", async () => {
        const s = jordanNext(true);
        // Treasurer is the last role here, so its row is the last one.
        const roles = [...s.roles.filter(r => r.id !== "r-fin"), s.roles.find(r => r.id === "r-fin")];
        mount({ ...s, roles });
        const el = await card();
        const talked = within(el).getByRole("button", { name: "We talked: Treasurer" });
        expect(rowsOf(el).at(-1).contains(talked)).toBe(true);
        talked.focus();
        fireEvent.click(talked);
        expect(document.activeElement).toBe(within(el).getByRole("link", { name: "Name… the next Secretary" }));
    });
    it("shows at most five rows; the rest are counted in the one All handovers link", async () => {
        const s = base();
        const extra = ["Historian", "Webmaster"].map((displayName, i) => ({ ...s.roles[4], id: `r-extra-${i}`, displayName, holderId: null }));
        mount({ ...s, roles: [...s.roles, ...extra], handoffRoles: [...s.handoffRoles, ...extra.map(seasonRecord)] });
        const el = await card();
        expect(within(el).getByRole("heading", { level: 2 }).textContent).toBe("Handover · 7 things for you");
        expect(rowsOf(el)).toHaveLength(5);
        const all = within(el).getAllByRole("link", { name: /^All handovers/ });
        expect(all).toHaveLength(1);
        expect(all[0].textContent).toBe("All handovers (2 more)");
        expect(all[0].getAttribute("href")).toBe("/handoff");
        expect(all[0].getAttribute("data-log-name")).toBe("handover-card-all");
        expect(within(el).queryByText(/^and \d+ more$/)).toBeNull();
    });
});
describe("switching the viewer (View as)", () => {
    it("never carries the lead card over to a viewer with no lead steps, and brings it back for the lead", async () => {
        mount(base());
        expect(rowsOf(await card())).toHaveLength(5);
        // Maya hands Treasurer over: none of the lead's steps are hers. Neither the card nor its "done for now" state follows her.
        act(() => { send({ type: "setViewer", viewerId: "maya" }); });
        expect(current.viewerId).toBe("maya");
        expect(screen.queryByTestId("handover-lead-card")).toBeNull();
        expect(screen.queryByTestId("handover-home-card")).toBeNull();
        // The gate itself lets go: the lazy card is not even mounted for her.
        expect(screen.queryByTestId("lazy-card-root")).toBeNull();
        act(() => { send({ type: "setViewer", viewerId: "alex" }); });
        expect(within(await card()).getByRole("heading", { level: 2 }).textContent).toBe("Handover · 5 things for you");
    });
    it("to a next officer with no lead steps it shows only their own card, never the lead card", async () => {
        // Jordan takes Treasurer over: the gate stays open for his card, so the lead card must let go by itself.
        mount(jordanNext(false));
        expect(rowsOf(await card())).toHaveLength(4);
        act(() => { send({ type: "setViewer", viewerId: "jordan" }); });
        expect(await screen.findByTestId("handover-home-card")).toBeTruthy();
        expect(screen.queryByTestId("handover-lead-card")).toBeNull();
    });
    it("does not carry a lead's finished card (done for now) over to another viewer either", async () => {
        const s = jordanNext(true, { presidentOn: "2026-10-20", incomingOn: "2026-10-21" });
        mount({ ...s, handoffRoles: s.handoffRoles.map(h => h.roleId === "r-fin" ? h : { ...h, completed: true }) });
        fireEvent.click(within(await card()).getByRole("button", { name: "Confirm the handover: Treasurer" }));
        expect(within(screen.getByTestId("handover-lead-card")).getByRole("heading", { level: 2 }).textContent).toBe("Handover · done for now");
        act(() => { send({ type: "setViewer", viewerId: "sam" }); });
        expect(screen.queryByTestId("handover-lead-card")).toBeNull();
        expect(screen.queryByTestId("lazy-card-root")).toBeNull();
    });
});
describe("the interaction log", () => {
    /** Club-typed role names: the log must never record them. */
    const secret = (s) => ({ ...s, roles: s.roles.map(r => ({ ...r, displayName: `${r.displayName} SECRET` })) });
    const clicks = async (state, press) => {
        mount(secret(state));
        const el = await card();
        const got = [];
        const stop = installUiCapture(document, e => got.push(e), { trustedOnly: false });
        try {
            for (const target of press(el))
                fireEvent.click(target);
        }
        finally {
            stop();
        }
        return got.filter(e => e.type === "ui.click").map(e => e.payload);
    };
    it("Name… and All handovers log fixed names, never the role's name", async () => {
        const logged = await clicks(base(), el => [within(el).getByRole("link", { name: "Name… the next Treasurer SECRET" }), within(el).getByRole("link", { name: "All handovers" })]);
        expect(logged.map(p => p.name)).toEqual(["handover-card-name", "handover-card-all"]);
        expect(logged.map(p => p.to)).toEqual(["/handoff/r-fin", "/handoff"]);
        expect(JSON.stringify(logged)).not.toMatch(/SECRET/);
    });
    it("We talked and Confirm the handover log fixed names", async () => {
        const met = await clicks(jordanNext(true), el => [within(el).getByRole("button", { name: "We talked: Treasurer SECRET" })]);
        expect(met.map(p => p.name)).toEqual(["handover-card-met"]);
        cleanup();
        const confirmed = await clicks(jordanNext(true, { presidentOn: "2026-10-20", incomingOn: "2026-10-21" }), el => [within(el).getByRole("button", { name: "Confirm the handover: Treasurer SECRET" })]);
        expect(confirmed.map(p => p.name)).toEqual(["handover-card-confirm"]);
        expect(JSON.stringify([...met, ...confirmed])).not.toMatch(/SECRET/);
    });
    it("the next officer's Continue logs a fixed name too", async () => {
        mount(secret({ ...jordanNext(false), viewerId: "jordan" }));
        const go = within(await screen.findByTestId("handover-home-card")).getByRole("link", { name: "Continue your Treasurer SECRET handover" });
        const got = [];
        const stop = installUiCapture(document, e => got.push(e), { trustedOnly: false });
        try {
            fireEvent.click(go);
        }
        finally {
            stop();
        }
        expect(got.map(e => e.payload.name)).toEqual(["handover-card-continue"]);
    });
});
describe("outside a handover", () => {
    it("with no handover started (no open record), the president gets no card", async () => {
        mount({ ...seedDemo(), handoff: null, handoffRoles: [], viewerId: "alex" });
        await new Promise(r => setTimeout(r, 50));
        expect(screen.queryByTestId("handover-lead-card")).toBeNull();
    });
});
describe("a next officer who also leads", () => {
    it("sees the next-officer card first, then the lead card with one thing (singular)", async () => {
        const s = base();
        // Priya as vice president leads the President role's handover, and is named the next Treasurer.
        const roles = s.roles.map(r => r.id === "r-sec" ? { ...r, fn: "vice_president" } : r);
        // Every other role is handed over already, so the President role is Priya's one lead step.
        mount({ ...s, roles, viewerId: "priya", handoffRoles: s.handoffRoles.map(h => h.roleId === "r-fin" ? { ...fin(s), incomingId: "priya" } : h.roleId === "r-pres" ? h : { ...h, completed: true }) });
        const lead = await card();
        const next = screen.getByTestId("handover-home-card");
        expect(next.textContent).toBe("You are taking over Treasurer · Step 2 of 5Continue");
        expect(next.compareDocumentPosition(lead) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(within(lead).getByRole("heading", { level: 2 }).textContent).toBe("Handover · 1 thing for you");
        expect(rowsOf(lead).map(r => r.querySelector(".hp-home-role").textContent)).toEqual(["President"]);
        expect(within(lead).getByRole("link", { name: "Name… the next President" }).getAttribute("href")).toBe("/handoff/r-pres");
    });
    it("a next officer without lead steps keeps only their own card", async () => {
        mount({ ...jordanNext(false), viewerId: "jordan" });
        await screen.findByTestId("handover-home-card");
        expect(screen.queryByTestId("handover-lead-card")).toBeNull();
    });
});
