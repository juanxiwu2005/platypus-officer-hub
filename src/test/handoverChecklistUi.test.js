import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { StoreProvider, useStore } from "../data/store";
import { installUiCapture } from "../lib/uiLog";
import { RailProvider } from "../components/rail/RailContext";
import { seedDemo } from "../data/seed";
import { starterChecklist } from "../data/checklistStarter";
import Handoff from "../pages/Handoff";
import HandoverRolePage from "../pages/handover/RolePage";
import { handoverBlockers } from "../lib/handoverSteps";
import { act, as, incomingFor, learnedAll, readyToHandOver, withRecord } from "./handoverHelpers";
/**
 * The club checklist on the handover screens (W2, docs/feedback-fix/HANDOVER_CHECKLIST_CONTRACT.md §4). The reducer half (W1) is
 * tested on its own, so these tests set `checklist` on the record directly and check what each person sees and which action a click
 * sends. Every dispatch is recorded by a thin wrapper around the store's own (the store itself still runs the action).
 */
const spy = vi.hoisted(() => ({ actions: [] }));
vi.mock("../data/store", async (importOriginal) => {
    const mod = await importOriginal();
    // Stable wrappers: the same store value and the same dispatch give the same wrapped object, so effects see no new identities.
    const values = new WeakMap();
    const dispatches = new WeakMap();
    const useStore = () => {
        const v = mod.useStore();
        let w = values.get(v);
        if (!w) {
            let d = dispatches.get(v.dispatch);
            if (!d) {
                d = (a) => { spy.actions.push(a); v.dispatch(a); };
                dispatches.set(v.dispatch, d);
            }
            w = { ...v, dispatch: d };
            values.set(v, w);
        }
        return w;
    };
    return { ...mod, useStore };
});
beforeEach(() => { localStorage.clear(); spy.actions.length = 0; });
afterEach(cleanup);
const ROLE = "r-fin";
/** The checklist actions sent so far (other actions, such as screen events, are left out). */
const sent = () => spy.actions.filter(a => a.type === "handoffAction").map(a => a.action)
    .filter(x => /^checklist/.test(x.kind));
const LIST = [
    { id: "ck-1", title: "Get added to the bank account", module: "Access", when: "day1", doneOn: "2026-10-30", doneBy: "alex" },
    { id: "ck-2", title: "Review the budget sheet", module: "Access", when: "week2" },
    { id: "ck-3", title: "Meet the faculty advisor", module: "People", when: "none" },
];
/** No season: the president names Taylor for Treasurer (the record opens with the naming). */
const named = () => act(as({ ...seedDemo(), handoff: null, handoffRoles: [] }, "alex"), { kind: "setIncoming", roleId: ROLE, successor: { kind: "new", name: "Taylor Example" } });
/** Named and steps 2–3 done: step 4 is the open step. `list` is set on the record directly (null: no checklist at all). */
function atMeet(list = LIST) {
    const s = named();
    return withRecord(learnedAll(s, incomingFor(s, ROLE)), ROLE, { checklist: list ?? undefined });
}
const taylor = (s) => incomingFor(s, ROLE) ?? s.handoffRoles.find(h => h.roleId === ROLE).incomingId;
const withTemplate = (s) => { let n = 0; return { ...s, org: { ...s.org, onboardingChecklist: starterChecklist(s, () => `tpl-${++n}`) } }; };
/** Whether the elements come in this order in the document. */
const inOrder = (els) => els.every((el, i) => i === 0 || !!(els[i - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING));
const rolePage = (initial) => render(_jsx(MemoryRouter, { initialEntries: [`/handoff/${ROLE}`], children: _jsx(StoreProvider, { initial: initial, children: _jsx(RailProvider, { children: _jsx("main", { children: _jsx(HandoverRolePage, { roleId: ROLE }) }) }) }) }));
const board = (initial) => render(_jsx(MemoryRouter, { initialEntries: ["/handoff"], children: _jsx(StoreProvider, { initial: initial, children: _jsx(RailProvider, { children: _jsx("main", { children: _jsxs(Routes, { children: [_jsx(Route, { path: "/handoff", element: _jsx(Handoff, {}) }), _jsx(Route, { path: "/handoff/:roleId", element: _jsx("p", { "data-testid": "role-route", children: "role page" }) })] }) }) }) }) }));
describe("step 4: Go through these together", () => {
    it("the lead sees the items in order under their module headings, with n of m, the when labels and the ticked one struck", () => {
        rolePage(atMeet());
        const step = screen.getByTestId("step-meet");
        const block = within(step).getByTestId("club-checklist");
        expect(within(block).getByRole("heading", { level: 3, name: "Go through these together" })).toBeTruthy();
        expect(within(block).getByTestId("club-checklist-count").textContent).toBe("1 of 3");
        expect(within(block).getAllByRole("heading", { level: 4 }).map(h => h.textContent)).toEqual(["Access", "People"]);
        const boxes = within(block).getAllByRole("checkbox");
        // In list order, each checkbox named by its title alone (the when label inside the same label is not part of the name).
        expect(LIST.map(i => within(block).getByRole("checkbox", { name: i.title }))).toEqual(boxes);
        // Each checkbox is named by its title alone; the when label describes it.
        expect(within(block).getByRole("checkbox", { name: "Review the budget sheet" })).toBeTruthy();
        expect(boxes.map(b => b.checked)).toEqual([true, false, false]);
        expect(boxes[1].getAttribute("aria-describedby")).toBeTruthy();
        expect(document.getElementById(boxes[1].getAttribute("aria-describedby")).textContent).toBe("Week 2");
        expect(block.textContent).toContain("Day 1");
        expect(block.textContent).not.toContain("No deadline");
        expect(boxes[2].getAttribute("aria-describedby")).toBeNull();
        expect(boxes.map(b => b.closest("li").getAttribute("data-done"))).toEqual(["true", null, null]);
        // The list is the one-on-one's outline: after the planned-day line and the day picker, before "We talked".
        const order = [
            within(step).getByTestId("meet-status"),
            within(step).getByLabelText("Plan a day (optional)"),
            block,
            within(step).getByRole("button", { name: "We talked" }),
        ];
        expect(inOrder(order)).toBe(true);
    });
    it("after the lead marks We talked, the list still comes after the status line", () => {
        rolePage(act(atMeet(), { kind: "meetDone", roleId: ROLE }));
        const step = screen.getByTestId("step-meet");
        expect(within(step).getByTestId("meet-status").textContent).toMatch(/^You marked it done/);
        expect(inOrder([within(step).getByTestId("meet-status"), within(step).getByTestId("club-checklist")])).toBe(true);
        expect(screen.getAllByTestId("club-checklist")).toHaveLength(1);
    });
    it("tapping the when label toggles the item; the checkbox is named by its title alone and described by the when", () => {
        rolePage(atMeet());
        const box = screen.getByRole("checkbox", { name: "Review the budget sheet" });
        const when = document.getElementById(box.getAttribute("aria-describedby"));
        expect(when.textContent).toBe("Week 2");
        expect(when.getAttribute("aria-hidden")).toBe("true");
        expect(when.closest("label")).toBe(box.closest("label"));
        expect(screen.queryByRole("checkbox", { name: /Week 2/ })).toBeNull();
        expect(screen.getByRole("checkbox", { name: "Review the budget sheet", description: "Week 2" })).toBe(box);
        fireEvent.click(when);
        expect(sent()).toEqual([{ kind: "checklistTick", roleId: ROLE, itemId: "ck-2", done: true }]);
        expect(box.checked).toBe(true);
    });
    it("the next officer sees the same block between their status line and Confirm", async () => {
        const s = atMeet();
        rolePage(as(s, taylor(s)));
        const block = await screen.findByTestId("club-checklist");
        expect(within(block).getAllByRole("checkbox")).toHaveLength(3);
        const meet = within(screen.getByTestId("step-meet")).getByTestId("learn-meet");
        expect(inOrder([within(meet).getByTestId("learn-meet-state"), block, within(meet).getByTestId("learn-meet-confirm")])).toBe(true);
        cleanup();
        expect(within(meet).getByRole("button", { name: "Confirm" })).toBeTruthy();
    });
    it("the outgoing officer sees no block and no checkbox", () => {
        rolePage(as(atMeet(), "maya"));
        expect(screen.queryByTestId("club-checklist")).toBeNull();
        expect(screen.queryByTestId("club-checklist-section")).toBeNull();
        expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    });
    it("ticking and unticking send checklistTick for that item", () => {
        rolePage(atMeet());
        fireEvent.click(screen.getByRole("checkbox", { name: "Review the budget sheet" }));
        fireEvent.click(screen.getByRole("checkbox", { name: "Get added to the bank account" }));
        expect(sent()).toEqual([
            { kind: "checklistTick", roleId: ROLE, itemId: "ck-2", done: true },
            { kind: "checklistTick", roleId: ROLE, itemId: "ck-1", done: false },
        ]);
    });
    it("the next officer's tick sends the same action", async () => {
        const s = atMeet();
        rolePage(as(s, taylor(s)));
        fireEvent.click(await screen.findByRole("checkbox", { name: "Meet the faculty advisor" }));
        expect(sent()).toEqual([{ kind: "checklistTick", roleId: ROLE, itemId: "ck-3", done: true }]);
    });
});
describe("the interaction log", () => {
    it("a tick logs a fixed control name and no item title or module name, on screen or in the store's log", () => {
        const events = [];
        const stop = installUiCapture(document, e => events.push(e), { trustedOnly: false });
        let store = null;
        const Probe = () => { store = useStore(); return null; };
        render(_jsx(MemoryRouter, { initialEntries: [`/handoff/${ROLE}`], children: _jsx(StoreProvider, { initial: atMeet(), children: _jsx(RailProvider, { children: _jsxs("main", { children: [_jsx(HandoverRolePage, { roleId: ROLE }), _jsx(Probe, {})] }) }) }) }));
        try {
            fireEvent.click(screen.getByRole("checkbox", { name: "Review the budget sheet" }));
            fireEvent.click(screen.getByRole("checkbox", { name: "Get added to the bank account" }));
        }
        finally {
            stop();
        }
        const changes = events.filter(e => e.type === "ui.change");
        expect(changes).toHaveLength(2);
        expect(changes.map(e => e.payload.name)).toEqual(["handover-checklist-item", "handover-checklist-item"]);
        // A tick of an open item, then an untick of a ticked one.
        expect(changes.map(e => e.payload.checked)).toEqual([true, false]);
        expect(changes.every(e => e.payload.group === undefined)).toBe(true);
        const logged = JSON.stringify(events) + JSON.stringify(store.getLog());
        for (const text of [...LIST.map(i => i.title), ...new Set(LIST.map(i => i.module))])
            expect(logged).not.toContain(text);
        expect(sent()).toHaveLength(2);
    });
});
describe("step 4 without a checklist", () => {
    it("named before the template had items: step 4 shows the role's Settings → Onboarding items live, for the lead and the next officer", async () => {
        // Juanxi 2026-11-30 (preview 21): the President handover's one-on-one showed no checklist, because Tony was named first.
        const s = withTemplate(atMeet(null));
        const { unmount } = rolePage(s);
        const block = within(screen.getByTestId("step-meet")).getByTestId("club-checklist");
        expect(within(block).getByTestId("club-checklist-count").textContent).toBe("0 of 15");
        expect(within(block).getByRole("checkbox", { name: "Get added as a bank co-signer" })).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Add the club checklist" })).toBeNull();
        fireEvent.click(within(block).getByRole("checkbox", { name: "Join the officer group chat" }));
        expect(sent()).toEqual([{ kind: "checklistTick", roleId: ROLE, itemId: expect.stringMatching(/^tpl-/), done: true }]);
        unmount();
        rolePage(as(s, taylor(s)));
        await screen.findByTestId("learn-meet");
        expect(within(screen.getByTestId("learn-meet")).getByTestId("club-checklist-count").textContent).toBe("0 of 15");
        expect(screen.queryByTestId("club-checklist-setup")).toBeNull();
    });
    it("with no items for the role, the lead gets one line linking to Settings → Onboarding; the next officer sees nothing", async () => {
        const s = atMeet(null);
        const { unmount } = rolePage(s);
        const line = within(screen.getByTestId("step-meet")).getByTestId("club-checklist-setup");
        expect(line.textContent).toBe("Set up a club checklist in Settings → Onboarding.");
        expect(within(line).getByRole("link", { name: "Settings → Onboarding" }).getAttribute("href")).toBe("/settings?tab=onboarding");
        expect(screen.queryByRole("button", { name: "Add the club checklist" })).toBeNull();
        unmount();
        rolePage(as(s, taylor(s)));
        await screen.findByTestId("learn-meet");
        expect(screen.queryByTestId("club-checklist-setup")).toBeNull();
        // The outgoing officer gets no line either.
        cleanup();
        rolePage(as(s, "maya"));
        expect(screen.queryByTestId("club-checklist-setup")).toBeNull();
    });
    it("a template that gives the role nothing counts as no items", () => {
        const t = withTemplate(atMeet(null));
        const c = t.org.onboardingChecklist;
        const none = { ...t, org: { ...t.org, onboardingChecklist: { ...c, modules: c.modules.map(m => ({ ...m, items: m.items.map(i => ({ ...i, everyone: false, roleIds: [], hiddenFor: [] })) })) } } };
        rolePage(none);
        expect(screen.getByTestId("club-checklist-setup")).toBeTruthy();
        expect(screen.queryByRole("button", { name: "Add the club checklist" })).toBeNull();
    });
});
describe("step 5, and the list after step 4", () => {
    /** Steps 1–4 done, with the list on the record; the lead is the viewer. */
    const ready = (list = LIST) => withRecord(readyToHandOver(as({ ...seedDemo(), handoff: null, handoffRoles: [] }, "alex"), ROLE), ROLE, { checklist: list ?? undefined });
    it("step 5 says how many items are open, and Confirm the handover stays enabled; the blockers do not change", () => {
        const s = ready();
        rolePage(s);
        const step = screen.getByTestId("step-handover");
        expect(within(step).getByTestId("club-checklist-open").textContent).toBe("2 club items are not ticked yet.");
        expect(within(step).getByRole("button", { name: "Confirm the handover" }).disabled).toBe(false);
        expect(handoverBlockers(s, ROLE)).toEqual(handoverBlockers(ready(null), ROLE));
        expect(handoverBlockers(s, ROLE)).toEqual([]);
    });
    it("while something else blocks the handover, the line says only how many items are open", () => {
        // Step 4 is not done yet: the lead looks ahead to step 5, whose button waits on the one-on-one.
        const s = atMeet();
        expect(handoverBlockers(s, ROLE).length).toBeGreaterThan(0);
        rolePage(s);
        fireEvent.click(within(screen.getByTestId("step-handover")).getByRole("button", { name: /^Step 5:/ }));
        const step = screen.getByTestId("step-handover");
        expect(within(step).getByTestId("club-checklist-open").textContent).toBe("2 club items are not ticked yet.");
        expect(within(step).getByTestId("handover-blockers")).toBeTruthy();
        expect(within(step).getByRole("button", { name: "Confirm the handover" }).disabled).toBe(true);
    });
    it("one open item reads in the singular; none open, or no checklist, shows no line", () => {
        const one = LIST.map(i => i.id === "ck-3" ? i : { ...i, doneOn: "2026-10-30", doneBy: "alex" });
        const { unmount } = rolePage(ready(one));
        expect(screen.getByTestId("club-checklist-open").textContent).toBe("1 club item is not ticked yet.");
        unmount();
        const all = LIST.map(i => ({ ...i, doneOn: "2026-10-30", doneBy: "alex" }));
        const second = rolePage(ready(all));
        expect(screen.queryByTestId("club-checklist-open")).toBeNull();
        second.unmount();
        rolePage(ready(null));
        expect(screen.queryByTestId("club-checklist-open")).toBeNull();
    });
    it("after step 4 the list stays in step 4: reopening the done step shows it, still tickable, once, with no separate section", () => {
        rolePage(ready());
        expect(screen.queryByTestId("club-checklist")).toBeNull(); // step 5 is the open step
        fireEvent.click(within(screen.getByTestId("step-meet")).getByRole("button", { name: /^Step 4:/ }));
        const meet = screen.getByTestId("step-meet");
        const block = within(meet).getByTestId("club-checklist");
        expect(inOrder([within(meet).getByTestId("meet-status"), block])).toBe(true);
        expect(within(block).getAllByRole("heading", { level: 4 }).map(h => h.textContent)).toEqual(["Access", "People"]);
        expect(within(block).getByTestId("club-checklist-count").textContent).toBe("1 of 3");
        expect(screen.queryByTestId("club-checklist-section")).toBeNull();
        expect(screen.getAllByRole("checkbox")).toHaveLength(3);
        fireEvent.click(within(block).getByRole("checkbox", { name: "Review the budget sheet" }));
        expect(sent()).toEqual([{ kind: "checklistTick", roleId: ROLE, itemId: "ck-2", done: true }]);
    });
    it("after the handover the lead and the next officer still tick in step 4; the outgoing officer sees nothing", async () => {
        const s0 = ready();
        const who = taylor(s0);
        const done = withRecord(act(s0, { kind: "complete", roleId: ROLE }), ROLE, { checklist: LIST });
        expect(done.handoffRoles.find(h => h.roleId === ROLE).completed).toBe(true);
        const openStep4 = () => fireEvent.click(within(screen.getByTestId("step-meet")).getByRole("button", { name: /^Step 4:/ }));
        const { unmount } = rolePage(as(done, "alex"));
        expect(screen.getByTestId("handed-over")).toBeTruthy();
        openStep4();
        fireEvent.click(within(screen.getByTestId("club-checklist")).getByRole("checkbox", { name: "Meet the faculty advisor" }));
        unmount();
        const second = rolePage(as(done, who));
        openStep4();
        fireEvent.click(within(await screen.findByTestId("club-checklist")).getByRole("checkbox", { name: "Get added to the bank account" }));
        expect(sent()).toEqual([
            { kind: "checklistTick", roleId: ROLE, itemId: "ck-3", done: true },
            { kind: "checklistTick", roleId: ROLE, itemId: "ck-1", done: false },
        ]);
        second.unmount();
        rolePage(as(done, "maya"));
        openStep4();
        expect(screen.queryByTestId("club-checklist")).toBeNull();
        expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    });
    it("with no template items, the done step 4 tells the lead where the checklist is set up", () => {
        rolePage(ready(null));
        fireEvent.click(within(screen.getByTestId("step-meet")).getByRole("button", { name: /^Step 4:/ }));
        expect(within(screen.getByTestId("step-meet")).getByTestId("club-checklist-setup")).toBeTruthy();
        expect(screen.queryAllByRole("checkbox")).toHaveLength(0);
    });
});
describe("board count", () => {
    /** Jordan (Events lead) takes over Treasurer, so he sees two rows and keeps the board. */
    const jordanNamed = (list = LIST) => {
        const s = act(as({ ...seedDemo(), handoff: null, handoffRoles: [] }, "alex"), { kind: "setIncoming", roleId: ROLE, successor: { kind: "existing", personId: "jordan" } });
        expect(incomingFor(s, ROLE)).toBe("jordan");
        return withRecord(s, ROLE, { checklist: list ?? undefined });
    };
    const countOn = (roleId) => within(screen.getByTestId(`hand-row-${roleId}`)).queryByTestId("hand-club");
    it("the lead sees Club n/m after the row's line, named n of m club items ticked", () => {
        board(jordanNamed());
        const count = countOn(ROLE);
        expect(count.textContent).toBe("Club 1/3");
        expect(screen.getByRole("img", { name: "1 of 3 club items ticked" })).toBe(count);
        expect(count.closest('[data-testid="handoff-next"]')).toBeTruthy();
        expect(within(screen.getByTestId(`hand-row-${ROLE}`)).getByTestId("handoff-next").textContent).toMatch(/ Club 1\/3$/);
        for (const r of ["r-pres", "r-events", "r-mkt", "r-sec"])
            expect(countOn(r)).toBeNull();
    });
    it("the next officer sees it too; the outgoing officer does not", () => {
        const { unmount } = board(as(jordanNamed(), "jordan"));
        expect(screen.getByTestId(`hand-row-${ROLE}`)).toBeTruthy();
        expect(countOn(ROLE).textContent).toBe("Club 1/3");
        unmount();
        board(as(jordanNamed(), "maya"));
        expect(screen.queryByTestId("hand-club")).toBeNull();
    });
    it("nothing when every item is ticked or there is no checklist", () => {
        const { unmount } = board(jordanNamed(LIST.map(i => ({ ...i, doneOn: "2026-10-30", doneBy: "alex" }))));
        expect(screen.queryByTestId("hand-club")).toBeNull();
        unmount();
        board(jordanNamed(null));
        expect(screen.queryByTestId("hand-club")).toBeNull();
    });
    it("the count stays after the handover while items are open", () => {
        const s = withRecord(act(readyToHandOver(jordanNamed(), ROLE, { kind: "existing", personId: "jordan" }), { kind: "complete", roleId: ROLE }), ROLE, { checklist: LIST });
        expect(s.handoffRoles.find(h => h.roleId === ROLE).completed).toBe(true);
        board(as(s, "alex"));
        expect(countOn(ROLE).textContent).toBe("Club 1/3");
    });
});
