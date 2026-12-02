import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { seedDemo } from "../data/seed";
import { reducer } from "../data/store";
import { COMMON_EVENT_CHECKS, EVENT_CHECKLIST, OTHER_EVENT_CHECKLIST } from "../data/eventChecklist";
import { addDays } from "../lib/dates";
/**
 * New event (Juanxi, 2026-11-28): one compact card. Review option B: Review event drafts the event and the change list shows
 * it; its Create event applies it through the store path every reviewed change uses (draftChanges, then reviewChange
 * "applied"), and the created card's Undo removes it again.
 */
const store = vi.hoisted(() => ({ state: undefined }));
const rail = vi.hoisted(() => ({ requestReview: vi.fn(), show: vi.fn() }));
const dispatch = (action) => { store.state = reducer(store.state, action); };
vi.mock("../data/store", async (importOriginal) => ({ ...(await importOriginal()), useStore: () => ({ state: store.state, dispatch, getState: () => store.state }) }));
vi.mock("../components/rail/RailContext", () => ({ useRail: () => rail }));
import PlanFormCard, { CreatedCard, eventFromForm, PlanForm } from "../components/rail/PlanForm";
import { ChangeCard } from "../components/rail/ChangeCard";
const base = seedDemo(undefined, "v2");
const as = (id, s = base) => ({ ...s, viewerId: id });
const choice = { templateId: "standard-event", templateVersion: 1 };
const date = addDays(base.today, 60);
const form = (prefill = { name: "Fictional mixer" }) => ({ kind: "form", id: "f1", date, prefill });
const everyone = (s) => ({ ...s, org: { ...s.org, settings: { ...s.org.settings, eventCreators: "everyone" } } });
/** What Review event and then Create event dispatch, run through the real reducer. */
function create(s, id = "made", prefill) {
    const plan = eventFromForm(s, form(prefill), choice, id);
    if ("error" in plan)
        throw new Error(plan.error);
    const drafted = reducer(s, { type: "draftChanges", changeSet: plan.changeSet });
    return reducer(drafted, { type: "reviewChange", id, index: 0, decision: "applied", op: plan.op, human: plan.human });
}
beforeEach(() => { vi.clearAllMocks(); store.state = base; });
afterEach(cleanup);
describe("the common checklist chips", () => {
    it("are six items defined once, and the other checklists are the remaining eleven (food has its own select)", () => {
        expect(COMMON_EVENT_CHECKS).toEqual(["speaker", "funding", "externalFood", "partner", "advisor", "rsvp"]);
        expect(OTHER_EVENT_CHECKLIST).toHaveLength(11);
        expect(new Set([...COMMON_EVENT_CHECKS, ...OTHER_EVENT_CHECKLIST.map(item => item.key), "food"])).toEqual(new Set(EVENT_CHECKLIST.map(item => item.key)));
    });
});
describe("the form's draft", () => {
    it("keeps the person's date for the change list, and creates the event with the same approval inputs, leaving nothing pending", () => {
        const plan = eventFromForm(base, form(), choice, "made");
        expect(plan).toMatchObject({ human: { date, buffered: false, workflowTemplateId: "standard-event", workflowTemplateVersion: 1 }, changeSet: { by: "alex", status: "pending", workflowChoices: { 0: choice }, formInputs: { 0: { date } } } });
        expect(reducer(base, { type: "draftChanges", changeSet: plan.changeSet }).changeSets.at(-1)).toMatchObject({ status: "pending", formInputs: { 0: { date } } });
        const next = create(base);
        expect(next.events.find(e => e.id === "made:0")).toMatchObject({ name: "Fictional mixer", date });
        expect(next.nodes.some(n => n.eventId === "made:0")).toBe(true);
        expect(next.changeSets.find(c => c.id === "made")).toMatchObject({ status: "applied", reviews: ["applied"] });
    });
    it("returns the same validation the review card gives, before anything is drafted", () => {
        expect(eventFromForm(base, { ...form(), date: addDays(base.today, -1) }, choice, "x")).toEqual({ error: "Pick a date from today on." });
        expect(eventFromForm(as("maya"), form(), choice, "x")).toMatchObject({ error: expect.stringMatching(/create events/) });
        expect(eventFromForm(base, form(), { templateId: "missing", templateVersion: 1 }, "x")).toMatchObject({ error: expect.stringMatching(/saved workflow/) });
    });
});
describe("undoCreatedEvent", () => {
    it("removes the event, its tasks and their notices, and marks the change set undone, once", () => {
        const made = create(base);
        const step = made.nodes.find(n => n.eventId === "made:0");
        const noticed = { ...made, notifications: [...made.notifications, { id: "n-test", recipientId: "maya", nodeId: step.id, kind: "info", text: "Fictional notice", createdOn: made.today, read: false }] };
        const undone = reducer(noticed, { type: "undoCreatedEvent", id: "made" });
        expect(undone.events.some(e => e.id === "made:0")).toBe(false);
        expect(undone.nodes.some(n => n.eventId === "made:0")).toBe(false);
        expect(undone.notifications.some(n => n.id === "n-test")).toBe(false);
        expect(undone.changeSets.find(c => c.id === "made")?.undone).toBe(true);
        expect(undone.events).toEqual(base.events);
        expect(reducer(undone, { type: "undoCreatedEvent", id: "made" })).toBe(undone);
    });
    it("is allowed for the creator or a lead, not for another officer", () => {
        const made = create(as("maya", everyone(base)));
        expect(reducer(as("sam", made), { type: "undoCreatedEvent", id: "made" }).events.some(e => e.id === "made:0")).toBe(true);
        expect(reducer(made, { type: "undoCreatedEvent", id: "made" }).events.some(e => e.id === "made:0")).toBe(false);
        expect(reducer(as("alex", made), { type: "undoCreatedEvent", id: "made" }).events.some(e => e.id === "made:0")).toBe(false);
    });
    it("keeps a club task someone linked to the event, unlinked", () => {
        const made = create(base);
        const linked = reducer(made, { type: "createTasks", id: "ct", sentence: "Print name badges", tasks: [{ title: "Print name badges", ownerId: "alex", eventId: null, link: { eventId: "made:0", branchId: "event-lead", order: 0 } }], date: addDays(base.today, 5), buffered: false });
        expect(linked.nodes.find(n => n.id === "ct:0")?.eventId).toBe("made:0");
        const undone = reducer(linked, { type: "undoCreatedEvent", id: "made" });
        expect(undone.nodes.find(n => n.id === "ct:0")).toMatchObject({ eventId: null, clubTask: true });
        expect(undone.nodes.find(n => n.id === "ct:0")?.placement).toBeUndefined();
    });
    it("leaves change sets that created no event alone, and is written to the research log like other actions", async () => {
        const tasks = reducer(base, { type: "createTasks", id: "t", sentence: "Order name tags", tasks: [{ title: "Order name tags", ownerId: "alex", eventId: null }], date: addDays(base.today, 5), buffered: false });
        expect(reducer(tasks, { type: "undoCreatedEvent", id: "t" })).toBe(tasks);
        const { loggedReducer } = await import("../data/store");
        const root = loggedReducer({ app: create(base), log: [] }, { action: { type: "undoCreatedEvent", id: "made" }, at: 1 });
        expect(root.log.at(-1)).toMatchObject({ type: "undoCreatedEvent", payload: { id: "made" }, applied: true });
    });
});
describe("the compact New event card", () => {
    it("shows Date, People and Food, the six chips by their labels, and the other checklists folded with a count", () => {
        render(_jsx(PlanForm, { card: form(), onDone: vi.fn() }));
        const chips = screen.getByRole("group", { name: "This event has…" });
        expect(within(chips).getAllByRole("checkbox").map(box => box.closest("label")?.textContent)).toEqual(["Guest speaker or performer", "Need funding or reimbursement", "External food provider", "Partner, sponsor, or vendor", "Advisor involvement required", "RSVP registration needed"]);
        expect(screen.getByLabelText("Date")).toBeTruthy();
        expect(screen.getByLabelText("People")).toBeTruthy();
        expect(screen.getByLabelText("Food")).toBeTruthy();
        const more = screen.getByTestId("other-checklists");
        expect(more.open).toBe(false);
        expect(more.querySelector("summary")?.textContent).toBe("Other checklists · 11 more");
        expect(screen.getByRole("button", { name: "Review event" })).toBeTruthy();
    });
    it("opens Other checklists when one of its items is ticked, including by the AI reading", () => {
        const { rerender } = render(_jsx(PlanForm, { card: form(), onDone: vi.fn() }));
        const more = screen.getByTestId("other-checklists");
        rerender(_jsx(PlanForm, { card: { ...form(), ai: { checks: { alcohol: true, media: true } } }, onDone: vi.fn() }));
        expect(more.open).toBe(true);
        expect(more.querySelector("summary")?.textContent).toBe("Other checklists · 11 more, 2 ticked");
        expect(screen.getByLabelText("Alcohol").checked).toBe(true);
    });
    it("the speaker chip sets the speaker field and its checklist item", () => {
        const done = vi.fn();
        render(_jsx(PlanForm, { card: form(), onDone: done }));
        fireEvent.click(screen.getByLabelText("Guest speaker or performer"));
        fireEvent.click(screen.getByLabelText("RSVP registration needed"));
        fireEvent.click(screen.getByRole("button", { name: "Review event" }));
        expect(done.mock.calls[0][0].prefill).toMatchObject({ speaker: true, checks: { speaker: true, rsvp: true } });
    });
    it("shows a problem the form's owner returns in the form itself", () => {
        render(_jsx(PlanForm, { card: form(), onDone: () => "Choose a saved workflow version before creating this event." }));
        fireEvent.click(screen.getByRole("button", { name: "Review event" }));
        expect(screen.getByRole("alert").textContent).toBe("Choose a saved workflow version before creating this event.");
    });
});
describe("a new event in the chat", () => {
    const Where = () => { const l = useLocation(); return _jsx("output", { "data-testid": "where", children: l.pathname + l.search }); };
    it("Review event saves no event; the change list shows what it makes, and its Create event creates, opens and checks it", async () => {
        const created = vi.fn();
        render(_jsx(MemoryRouter, { children: _jsx(PlanFormCard, { card: form(), onCreated: created }) }));
        fireEvent.click(screen.getByRole("button", { name: "Review event" }));
        const result = created.mock.calls[0][1];
        expect(result).toMatchObject({ name: "Fictional mixer" });
        const eventId = `${result.changeSetId}:0`;
        expect(store.state.events.some(e => e.id === eventId)).toBe(false);
        expect(store.state.nodes.some(n => n.eventId === eventId)).toBe(false);
        expect(store.state.changeSets.find(c => c.id === result.changeSetId)).toMatchObject({ status: "pending", formInputs: { 0: { date } } });
        cleanup();
        render(_jsxs(MemoryRouter, { children: [_jsx(ChangeCard, { id: result.changeSetId }), _jsx(Where, {})] }));
        const row = await screen.findByTestId("review-row");
        expect(screen.getByText("Check before you create")).toBeTruthy();
        expect(row.textContent).toContain("Create event: Fictional mixer");
        expect(row.textContent).toContain("30 people");
        expect(within(row).getByTestId("review-tasks").textContent).toMatch(/\d+ tasks for \d+ people/);
        expect(screen.queryByRole("button", { name: "Apply this change" })).toBeNull();
        fireEvent.click(screen.getByRole("button", { name: "Create event" }));
        expect(store.state.events.find(e => e.id === eventId)).toMatchObject({ name: "Fictional mixer", date });
        expect(store.state.changeSets.find(c => c.id === result.changeSetId)).toMatchObject({ status: "applied" });
        await waitFor(() => expect(screen.getByTestId("where").textContent).toBe(`/events?event=${encodeURIComponent(eventId)}`));
        expect(rail.requestReview).toHaveBeenCalledWith(eventId);
    });
    it("Discard in the change list saves nothing", async () => {
        const created = vi.fn();
        render(_jsx(MemoryRouter, { children: _jsx(PlanFormCard, { card: form(), onCreated: created }) }));
        fireEvent.click(screen.getByRole("button", { name: "Review event" }));
        const { changeSetId } = created.mock.calls[0][1];
        cleanup();
        render(_jsx(MemoryRouter, { children: _jsx(ChangeCard, { id: changeSetId }) }));
        fireEvent.click(await screen.findByRole("button", { name: "Discard" }));
        expect(store.state.changeSets.find(c => c.id === changeSetId)).toMatchObject({ status: "rejected" });
        expect(store.state.events.some(e => e.id === `${changeSetId}:0`)).toBe(false);
    });
    it("the created card opens the event and Undo removes it", () => {
        store.state = create(base);
        render(_jsxs(MemoryRouter, { children: [_jsx(CreatedCard, { card: { kind: "created", changeSetId: "made", eventId: "made:0", name: "Fictional mixer" } }), _jsx(Where, {})] }));
        expect(screen.getByTestId("event-created").textContent).toContain("Fictional mixer created");
        fireEvent.click(screen.getByRole("button", { name: "Open event" }));
        expect(screen.getByTestId("where").textContent).toBe("/events?event=made%3A0");
        fireEvent.click(screen.getByRole("button", { name: "Undo" }));
        expect(store.state.events.some(e => e.id === "made:0")).toBe(false);
        expect(store.state.changeSets.find(c => c.id === "made")?.undone).toBe(true);
    });
    it("another officer sees no Undo on someone else's event", () => {
        store.state = as("sam", create(as("maya", everyone(base))));
        render(_jsx(MemoryRouter, { children: _jsx(CreatedCard, { card: { kind: "created", changeSetId: "made", eventId: "made:0", name: "Fictional mixer" } }) }));
        expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    });
});
