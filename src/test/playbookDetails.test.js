import { jsx as _jsx } from "react/jsx-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { HashRouter } from "react-router-dom";
import App from "../App";
import { StoreProvider } from "../data/store";
import { seedDemo } from "../data/seed";
/**
 * Playbook design A (Juanxi, 2026-12-02): a question opens to one line per answer; clicking an answer shows it in the shared
 * Details panel, a second click (or collapsing the question) closes it, and a delete there can be undone. Fictional v2 demo.
 */
vi.stubGlobal("ResizeObserver", class {
    observe() { }
    disconnect() { }
});
beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.sessionStorage.clear(); });
const as = (s, viewerId) => ({ ...s, viewerId });
async function open(s) {
    window.location.hash = "#/playbook";
    render(_jsx(StoreProvider, { initial: s, children: _jsx(HashRouter, { children: _jsx(App, {}) }) }));
    expect(await screen.findByRole("heading", { level: 1, name: "Playbook" })).toBeTruthy();
}
const row = (id) => screen.getAllByTestId("pb-question").find(li => li.dataset.questionId === id);
const answer = (id) => screen.getAllByTestId("pb-answer").find(b => b.dataset.answerId === id);
const expand = (id) => { const btn = within(row(id)).getByRole("button", { expanded: false }); fireEvent.click(btn); };
describe("Playbook answers in Details", () => {
    it("clicking an answer shows it in Details; clicking it again or collapsing the question closes Details", async () => {
        await open(seedDemo(undefined, "v2"));
        expand("pq-1");
        fireEvent.click(answer("pa-3"));
        const detail = await screen.findByTestId("pb-detail");
        expect(within(detail).getByTestId("pb-detail-text").textContent).toContain("Send every vendor quote in one go.");
        expect(answer("pa-3").getAttribute("aria-pressed")).toBe("true");
        fireEvent.click(answer("pa-3"));
        expect(screen.queryByTestId("pb-detail")).toBeNull();
        expect(answer("pa-3").getAttribute("aria-pressed")).toBe("false");
        fireEvent.click(answer("pa-3"));
        expect(await screen.findByTestId("pb-detail")).toBeTruthy();
        fireEvent.click(within(row("pq-1")).getByRole("button", { expanded: true }));
        expect(screen.queryByTestId("pb-detail")).toBeNull();
    });
    it("the president deletes a tip in Details and Undo brings it back", async () => {
        await open(seedDemo(undefined, "v2"));
        expand("pq-1");
        fireEvent.click(answer("pa-3"));
        const detail = await screen.findByTestId("pb-detail");
        fireEvent.click(within(detail).getByTestId("pb-delete"));
        fireEvent.click(within(detail).getByTestId("pb-delete-yes"));
        expect((await screen.findByTestId("pb-deleted")).textContent).toContain("Tip deleted.");
        expect(screen.queryAllByTestId("pb-answer").some(b => b.dataset.answerId === "pa-3")).toBe(false);
        fireEvent.click(screen.getByTestId("pb-undo-delete"));
        expect(answer("pa-3")).toBeTruthy();
    });
    it("an officer reports a tip once and sees that they reported it", async () => {
        await open(as(seedDemo(undefined, "v2"), "sam"));
        expand("pq-1");
        fireEvent.click(answer("pa-3"));
        const detail = await screen.findByTestId("pb-detail");
        expect(within(detail).queryByTestId("pb-delete")).toBeNull();
        fireEvent.click(within(detail).getByTestId("pb-report"));
        fireEvent.click(within(detail).getByLabelText("Not true"));
        fireEvent.click(within(detail).getByTestId("pb-report-send"));
        expect(await within(detail).findByTestId("pb-my-report")).toBeTruthy();
        expect(within(detail).queryByTestId("pb-report")).toBeNull();
    });
    it("one vote per officer: thumbs up shows as chosen, thumbs down moves the vote and asks whether to report it", async () => {
        await open(seedDemo(undefined, "v2"));
        expand("pq-4");
        fireEvent.click(answer("pa-9"));
        const detail = await screen.findByTestId("pb-detail");
        expect(within(detail).queryByText("Helpful")).toBeNull();
        const up = within(detail).getByTestId("pb-vote-up"), down = within(detail).getByTestId("pb-vote-down");
        // Alex already liked this tip in the demo, so thumbs up shows as chosen.
        expect(up.getAttribute("aria-pressed")).toBe("true");
        expect(up.getAttribute("aria-label")).toBe("Helpful, 1");
        fireEvent.click(down);
        expect(within(detail).getByTestId("pb-vote-up").getAttribute("aria-pressed")).toBe("false");
        expect(within(detail).getByTestId("pb-vote-up").getAttribute("aria-label")).toBe("Helpful, 0");
        expect(within(detail).getByTestId("pb-vote-down").getAttribute("aria-label")).toBe("Not helpful, 1");
        fireEvent.click(within(detail).getByTestId("pb-down-report"));
        expect(within(detail).getByTestId("pb-report-form")).toBeTruthy();
        fireEvent.click(within(detail).getByRole("button", { name: "Go back" }));
        // Pressing thumbs down again takes the vote back.
        fireEvent.click(within(detail).getByTestId("pb-vote-down"));
        expect(within(detail).getByTestId("pb-vote-down").getAttribute("aria-label")).toBe("Not helpful, 0");
        expect(within(detail).queryByTestId("pb-down-ask")).toBeNull();
    });
    it("Edit shows the answer type; the president turns a tip into a club rule, and its author only sees the type", async () => {
        await open(seedDemo(undefined, "v2"));
        expand("pq-1");
        fireEvent.click(answer("pa-3"));
        const detail = await screen.findByTestId("pb-detail");
        fireEvent.click(within(detail).getByTestId("pb-edit"));
        const form = within(detail).getByTestId("pb-edit-form");
        expect(within(form).getByRole("button", { name: "Tip" }).getAttribute("aria-pressed")).toBe("true");
        fireEvent.click(within(form).getByRole("button", { name: "Club rule" }));
        fireEvent.click(within(form).getByRole("button", { name: "Save" }));
        expect(within(detail).getByTestId("pb-detail-kind").textContent).toBe("Club rule");
        cleanup();
        await open(as(seedDemo(undefined, "v2"), "maya"));
        expand("pq-1");
        fireEvent.click(answer("pa-3"));
        fireEvent.click(within(await screen.findByTestId("pb-detail")).getByTestId("pb-edit"));
        expect(screen.getByTestId("pb-edit-kind").textContent).toContain("You are editing a tip.");
        expect(screen.queryByTestId("pb-kind")).toBeNull();
    });
    it("an open question's ⋯ sits in its head row, with no footer line of its own; Edit has Cancel and no demo line", async () => {
        await open(seedDemo(undefined, "v2"));
        expect(within(row("pq-4")).queryByRole("button", { name: "More actions for this question" })).toBeNull();
        expand("pq-4");
        const head = row("pq-4").querySelector(".pb-q-head");
        const more = within(head).getByRole("button", { name: "More actions for this question" });
        expect(row("pq-4").querySelector(".pb-row-foot")).toBeNull();
        fireEvent.click(more);
        fireEvent.click(screen.getByRole("menuitem", { name: "Delete question" }));
        expect(row("pq-4").querySelector(".pb-row-foot")).not.toBeNull();
        fireEvent.click(answer("pa-9"));
        const detail = await screen.findByTestId("pb-detail");
        fireEvent.click(within(detail).getByTestId("pb-edit"));
        const form = within(detail).getByTestId("pb-edit-form");
        expect(within(form).getByRole("button", { name: "Cancel" })).toBeTruthy();
        expect(form.textContent).not.toMatch(/fictional|Discard/);
    });
});
