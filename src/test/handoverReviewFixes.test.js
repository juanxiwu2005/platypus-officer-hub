import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act as rtlAct, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { StoreProvider } from "../data/store";
import { RailProvider } from "../components/rail/RailContext";
import { seedDemo } from "../data/seed";
import { normalizeTerms } from "../data/roleTerms";
import { REQUIRED_READING } from "../data/learning/content";
import Handoff from "../pages/Handoff";
import HandoverRolePage from "../pages/handover/RolePage";
import { currentHandoverStep, handoverBlockers, handoverLeadId, handoverLine, handoverSteps, mayNameSuccessor, } from "../lib/handoverSteps";
import { act, as, handOver, incomingFor, learnedAll, oldSeason, readyToHandOver, withRecord } from "./handoverHelpers";
/**
 * Fixes from the independent review of the five-step handover (H5, 2026-11-30; docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md,
 * "Review fixes"). One block per finding; finding 1 is in handoverRoute.test.tsx, 12 in learningProgress.test.ts, 18 in
 * handoffStage7.test.ts.
 */
beforeEach(() => localStorage.clear());
afterEach(cleanup);
/** No season and no records: naming opens the role's record (contract §4). */
const plain = () => as({ ...seedDemo(), handoff: null, handoffRoles: [] }, "alex");
/** The sample club with a vice president (Vera, fictional). */
function withVp(s = plain()) {
    const jordan = s.people.find(p => p.id === "jordan");
    return normalizeTerms({
        ...s,
        roles: [...s.roles, { id: "r-vp", displayName: "Vice President", fn: "vice_president", holderId: "vera", reportsToId: "r-pres" }],
        people: [...s.people, { ...jordan, id: "vera", name: "Vera Example", email: "vera.example@example.org", roleId: "r-vp" }],
    });
}
const rec = (s, roleId) => s.handoffRoles.find(h => h.roleId === roleId);
const holder = (s, roleId) => s.roles.find(r => r.id === roleId)?.holderId;
const rolePage = (initial, roleId = "r-fin") => render(_jsx(MemoryRouter, { initialEntries: [`/handoff/${roleId}`], children: _jsx(StoreProvider, { initial: initial, children: _jsx(RailProvider, { children: _jsx("main", { children: _jsx(HandoverRolePage, { roleId: roleId }) }) }) }) }));
const board = (initial) => render(_jsx(MemoryRouter, { initialEntries: ["/handoff"], children: _jsx(StoreProvider, { initial: initial, children: _jsx(RailProvider, { children: _jsx("main", { children: _jsxs(Routes, { children: [_jsx(Route, { path: "/handoff", element: _jsx(Handoff, {}) }), _jsx(Route, { path: "/handoff/:roleId", element: _jsx("p", { "data-testid": "role-route", children: "role page" }) })] }) }) }) }) }));
describe("2: nobody leads their own handover (amendment §1.7a)", () => {
    it("the vice president cannot name themself as the next president", () => {
        const s = as(withVp(), "vera");
        expect(handoverLeadId(s, "r-pres")).toBe("vera");
        expect(mayNameSuccessor(s, "r-pres", "vera")).toBe(false);
        expect(act(s, { kind: "setIncoming", roleId: "r-pres", successor: { kind: "existing", personId: "vera" } })).toBe(s);
    });
    it("the vice president may name anyone else, and still leads that handover", () => {
        const s = act(as(withVp(), "vera"), { kind: "setIncoming", roleId: "r-pres", successor: { kind: "existing", personId: "jordan" } });
        expect(incomingFor(s, "r-pres")).toBe("jordan");
        expect(handoverLeadId(s, "r-pres")).toBe("vera");
    });
    it("only the president names the vice president; then the president leads steps 4 and 5, and the vice president cannot", () => {
        const base = withVp();
        // The president does not lead the President role while a vice president holds office: naming anyone else is the VP's.
        expect(act(base, { kind: "setIncoming", roleId: "r-pres", successor: { kind: "existing", personId: "jordan" } })).toBe(base);
        let s = act(base, { kind: "setIncoming", roleId: "r-pres", successor: { kind: "existing", personId: "vera" } });
        expect(incomingFor(s, "r-pres")).toBe("vera");
        expect(handoverLeadId(s, "r-pres")).toBe("alex");
        s = learnedAll(s, "vera");
        // The vice president, now the next officer, cannot mark the one-on-one or confirm the handover.
        const vp = as(s, "vera");
        expect(act(vp, { kind: "meetDone", roleId: "r-pres" })).toBe(vp);
        expect(handoverSteps(vp, "r-pres").find(x => x.id === "meet").mine).toBe(false);
        s = act(as(s, "alex"), { kind: "meetDone", roleId: "r-pres" });
        expect(rec(s, "r-pres").meeting?.presidentOn).toBe(s.today);
        s = act(as(s, "vera"), { kind: "meetConfirm", roleId: "r-pres" });
        expect(handoverBlockers(s, "r-pres")).toEqual([]);
        expect(act(s, { kind: "complete", roleId: "r-pres" })).toBe(s);
        s = act(as(s, "alex"), { kind: "complete", roleId: "r-pres" });
        expect(holder(s, "r-pres")).toBe("vera");
        expect(rec(s, "r-pres").completed).toBe(true);
    });
    it("no lead names themself for another role either", () => {
        const s = plain();
        expect(mayNameSuccessor(s, "r-fin", "alex")).toBe(false);
        expect(act(s, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "alex" } })).toBe(s);
    });
    it("the name list never offers the viewer themself, and offers the president only the vice president", () => {
        rolePage(as(withVp(), "vera"), "r-pres");
        const vpOptions = within(screen.getByRole("combobox", { name: "Who takes over?" })).getAllByRole("option").map(o => o.textContent);
        expect(vpOptions.some(t => /Vera/.test(t ?? ""))).toBe(false);
        expect(vpOptions).toContain("A new person");
        cleanup();
        rolePage(as(withVp(), "alex"), "r-pres");
        const presidentOptions = within(screen.getByRole("combobox", { name: "Who takes over?" })).getAllByRole("option").map(o => o.textContent);
        expect(presidentOptions).toEqual(["Vera Example · Vice President"]);
    });
});
describe("3: a next officer who also holds a role keeps the board", () => {
    // Sam holds Marketing and is named for Treasurer: two roles to see.
    const samNamed = () => act(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } });
    it("is not redirected from /handoff, and the role page links back to it", () => {
        board(as(samNamed(), "sam"));
        expect(screen.queryByTestId("role-route")).toBeNull();
        expect(screen.getByTestId("hand-row-r-fin")).toBeTruthy();
        expect(screen.getByTestId("hand-row-r-mkt")).toBeTruthy();
        cleanup();
        rolePage(as(samNamed(), "sam"));
        expect(screen.getByRole("link", { name: "All handovers" })).toBeTruthy();
    });
    it("a new person, who sees only the role they take over, still goes straight to it", () => {
        const s = act(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } });
        const taylor = incomingFor(s, "r-fin");
        board(as(s, taylor));
        expect(screen.getByTestId("role-route")).toBeTruthy();
        cleanup();
        rolePage(as(s, taylor));
        expect(screen.queryByRole("link", { name: "All handovers" })).toBeNull();
    });
});
describe("4: done steps are read-only", () => {
    const samNamed = () => act(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } });
    it("a done reading step shows the readings without toggles", async () => {
        const s = { ...samNamed(), learning: { sam: { read: REQUIRED_READING.map(r => r.id), known: [] } } };
        rolePage(as(s, "sam"));
        // The page opens on step 3; reopen step 2.
        fireEvent.click(within(screen.getByTestId("step-read")).getByRole("button", { name: /Step 2/ }));
        expect(await screen.findByTestId("learn-read-done")).toBeTruthy();
        expect(screen.queryByRole("button", { name: /^I read this/ })).toBeNull();
        expect(screen.getAllByText("Read").length).toBe(REQUIRED_READING.length);
    });
    it("a done cards step shows the chapter counts without opening a deck", async () => {
        const s = learnedAll(samNamed(), "sam");
        rolePage(as(s, "sam"));
        fireEvent.click(within(screen.getByTestId("step-cards")).getByRole("button", { name: /Step 3/ }));
        const done = await screen.findByTestId("learn-cards-done");
        expect(within(done).queryAllByRole("button")).toEqual([]);
        expect(within(done).getByTestId("chapter-list").textContent).toMatch(/of/);
    });
    it("after the handover, unticking in Rules → Study does not reopen any step", () => {
        const done = handOver(plain(), "r-fin", { kind: "existing", personId: "sam" });
        const unticked = as({ ...done, learning: { sam: { read: [], known: [] } } }, "alex");
        const steps = handoverSteps(unticked, "r-fin");
        expect(steps.every(x => x.done)).toBe(true);
        expect(handoverBlockers(unticked, "r-fin")).toEqual([]);
        expect(currentHandoverStep(steps)).toBe(4);
    });
});
describe("5: the lead starts a new round after a handover, and the old one stays in history", () => {
    it("from the role page, after a handover to someone", () => {
        const done = as(handOver(plain(), "r-fin", { kind: "existing", personId: "sam" }), "alex");
        rolePage(done);
        fireEvent.click(screen.getByRole("button", { name: "Start a new handover" }));
        expect(screen.getByTestId("step-state-name").textContent).toBe("Your step");
        expect(screen.queryByRole("button", { name: "Start a new handover" })).toBeNull();
    });
    it("from the board row, and the reducer keeps the finished round", () => {
        const done = as(handOver(plain(), "r-fin", { kind: "existing", personId: "sam" }), "alex");
        board(done);
        fireEvent.click(within(screen.getByTestId("hand-row-r-fin")).getByRole("button", { name: "Start a new handover" }));
        expect(within(screen.getByTestId("hand-row-r-fin")).getByTestId("handoff-next").textContent).toBe("You: name the next officer");
        const next = act(done, { kind: "startRole", roleId: "r-fin" });
        expect(rec(next, "r-fin")).toMatchObject({ completed: false, outgoingId: "sam", incomingId: null });
        expect(next.handoffHistory?.filter(h => h.roleId === "r-fin" && h.completed && h.incomingId === "sam")).toHaveLength(1);
    });
    it("a round that left the role open is kept too when a new one starts", () => {
        const open = act(plain(), { kind: "complete", roleId: "r-fin", successor: { kind: "vacant" } });
        expect(rec(open, "r-fin")).toMatchObject({ completed: true, incomingId: null });
        const next = act(open, { kind: "startRole", roleId: "r-fin" });
        expect(rec(next, "r-fin").completed).toBe(false);
        expect(next.handoffHistory?.filter(h => h.roleId === "r-fin" && h.completed && h.incomingId === null)).toHaveLength(1);
    });
    it("only the lead sees the action", () => {
        const done = handOver(plain(), "r-fin", { kind: "existing", personId: "sam" });
        rolePage(as(done, "sam"));
        expect(screen.queryByRole("button", { name: "Start a new handover" })).toBeNull();
    });
});
describe("6: focus stays on the page after each lead action", () => {
    const samNamed = () => act(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } });
    it("Plan, Clear the day and We talked move focus to the one-on-one's status line", () => {
        rolePage(learnedAll(samNamed(), "sam"));
        fireEvent.change(screen.getByLabelText("Plan a day (optional)"), { target: { value: "2026-12-20" } });
        fireEvent.click(screen.getByRole("button", { name: "Plan" }));
        expect(document.activeElement).toBe(screen.getByTestId("meet-status"));
        expect(screen.getByTestId("meet-status").textContent).toMatch(/Planned for/);
        fireEvent.click(screen.getByRole("button", { name: "Clear the day" }));
        expect(document.activeElement).toBe(screen.getByTestId("meet-status"));
        fireEvent.click(screen.getByRole("button", { name: "We talked" }));
        expect(document.activeElement).toBe(screen.getByTestId("meet-status"));
        expect(screen.getByTestId("meet-status").textContent).toMatch(/Waiting for Sam to confirm/);
    });
    it("a suggested day moves focus to the status line", () => {
        // Both share every evening, so the step suggests days.
        const evenings = Array.from({ length: 7 }, (_, day) => ({ day, from: "18:00", to: "20:00" }));
        const s = samNamed();
        rolePage({ ...s, people: s.people.map(p => p.id === "alex" || p.id === "sam" ? { ...p, freeSlots: evenings, weeklyAvailabilityHistory: undefined, availabilityOverrides: undefined } : p) });
        // The lead may plan the day early: open step 4 ahead of the readings.
        fireEvent.click(within(screen.getByTestId("step-meet")).getByRole("button", { name: /Step 4/ }));
        const days = screen.getByRole("group", { name: "Days you are both free" });
        fireEvent.click(within(days).getAllByRole("button")[0]);
        expect(document.activeElement).toBe(screen.getByTestId("meet-status"));
        expect(screen.getByTestId("meet-status").textContent).toMatch(/Planned for/);
    });
    it("Confirm the handover moves focus to the line saying it is done", () => {
        rolePage(readyToHandOver(plain(), "r-fin", { kind: "existing", personId: "sam" }));
        fireEvent.click(screen.getByRole("button", { name: "Confirm the handover" }));
        expect(document.activeElement).toBe(screen.getByTestId("handover-done"));
    });
    it("the board's We talked moves focus to that row's line", () => {
        board(learnedAll(samNamed(), "sam"));
        const row = screen.getByTestId("hand-row-r-fin");
        rtlAct(() => { fireEvent.click(within(row).getByRole("button", { name: "We talked" })); });
        expect(document.activeElement).toBe(within(screen.getByTestId("hand-row-r-fin")).getByTestId("handoff-next"));
    });
    it("the board's Confirm the handover moves focus to that row's line", () => {
        board(readyToHandOver(plain(), "r-fin", { kind: "existing", personId: "sam" }));
        fireEvent.click(within(screen.getByTestId("hand-row-r-fin")).getByRole("button", { name: "Confirm the handover" }));
        expect(document.activeElement).toBe(within(screen.getByTestId("hand-row-r-fin")).getByTestId("handoff-next"));
    });
});
describe("7–9: lines say who acts, in the viewer's own words", () => {
    const season = () => oldSeason(plain());
    it("7: the President role waits for no other role (Juanxi 2026-11-30): its lead confirms it like any other", () => {
        const s = readyToHandOver(season(), "r-pres", { kind: "existing", personId: "jordan" });
        expect(handoverLine(s, handoverSteps(s, "r-pres")).text).toBe("You: confirm the handover");
        expect(handoverLine(as(s, "jordan"), handoverSteps(as(s, "jordan"), "r-pres")).text).toBe("Alex: confirm the handover");
        rolePage(s, "r-pres");
        const step = screen.getByTestId("step-handover");
        expect(step.textContent).not.toMatch(/Waiting on other roles|Hand over .* first|After Treasurer/);
        expect(screen.getByRole("button", { name: "Confirm the handover" }).disabled).toBe(false);
    });
    it("8: a role left open reads Left open, on the board line and in step 5", () => {
        const s = act(plain(), { kind: "complete", roleId: "r-fin", successor: { kind: "vacant" } });
        expect(handoverLine(s, handoverSteps(s, "r-fin")).text).toBe("Left open");
        rolePage(s);
        expect(screen.getByTestId("step-handover").textContent).toMatch(/Left open/);
        expect(screen.getByTestId("step-handover").textContent).not.toMatch(/Handed over/);
    });
    it("9: the next officer reads about their own confirmation as you", () => {
        let s = learnedAll(act(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } }), "sam");
        s = act(s, { kind: "meetDone", roleId: "r-fin" });
        rolePage(as(s, "sam"));
        const meet = screen.getByTestId("step-meet");
        expect(meet.textContent).toMatch(/your confirmation/);
        expect(meet.textContent).not.toMatch(/Sam's confirmation/);
    });
});
describe("10: step 5 lists five moving tasks with their events, then a count", () => {
    it("shows the count, the first five with event names, and and N more", () => {
        const s = learnedAll(act(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } }), "sam");
        const moving = s.nodes.filter(n => n.ownerId === "maya" && n.status !== "done");
        expect(moving.length).toBeGreaterThan(5);
        rolePage(s);
        fireEvent.click(within(screen.getByTestId("step-handover")).getByRole("button", { name: /Step 5/ }));
        const list = screen.getByTestId("tasks-that-move");
        expect(within(list).getAllByRole("listitem")).toHaveLength(5);
        const first = moving[0], event = s.events.find(e => e.id === first.eventId).name;
        expect(within(list).getAllByRole("listitem")[0].textContent).toBe(`${first.title} · ${event}`);
        expect(screen.getByTestId("tasks-that-move-more").textContent).toBe(`and ${moving.length - 5} more`);
        expect(screen.getByText(new RegExp(`^${moving.length} open tasks move from Maya to Sam`))).toBeTruthy();
    });
});
describe("11: the one-on-one's day", () => {
    it("cannot be planned once both have confirmed", () => {
        const s = readyToHandOver(plain(), "r-fin", { kind: "existing", personId: "sam" });
        expect(act(s, { kind: "meetPlan", roleId: "r-fin", on: "2026-12-01" })).toBe(s);
    });
    it("clearing the only date leaves no empty meeting behind", () => {
        let s = act(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } });
        s = act(s, { kind: "meetPlan", roleId: "r-fin", on: "2026-12-01" });
        expect(rec(s, "r-fin").meeting).toEqual({ on: "2026-12-01" });
        s = act(s, { kind: "meetPlan", roleId: "r-fin", on: null });
        expect(rec(s, "r-fin")).not.toHaveProperty("meeting");
    });
    it("clearing the date keeps the president's mark", () => {
        let s = act(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } });
        s = withRecord(s, "r-fin", { meeting: { on: "2026-12-01", presidentOn: "2026-10-22" } });
        s = act(s, { kind: "meetPlan", roleId: "r-fin", on: null });
        expect(rec(s, "r-fin").meeting).toEqual({ presidentOn: "2026-10-22" });
    });
});
describe("16–17: the role page's heading and counts", () => {
    it("16: a missing role still has a page heading", () => {
        rolePage(plain(), "r-gone");
        expect(screen.getByRole("heading", { level: 1 })).toBeTruthy();
        expect(screen.getByText(/This role no longer exists/)).toBeTruthy();
    });
    it("17: the card count appears once on the next officer's open card step", async () => {
        const s = { ...act(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } }), learning: { sam: { read: REQUIRED_READING.map(r => r.id), known: ["c1-01"] } } };
        rolePage(as(s, "sam"));
        expect(await screen.findByTestId("learn-cards-count")).toBeTruthy();
        expect(screen.getAllByText(/^1 of 75 cards/)).toHaveLength(1);
    });
});
