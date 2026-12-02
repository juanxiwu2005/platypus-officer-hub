import { jsx as _jsx } from "react/jsx-runtime";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { HashRouter, MemoryRouter } from "react-router-dom";
import App from "../App";
import { StoreProvider } from "../data/store";
import { seedDemo } from "../data/seed";
import { act as handoffAct } from "./handoverHelpers";
import { isCurrent, PAGES } from "../routes";
import { respond, suggestionsFor } from "../lib/assistant";
import { HANDOVER_STEP_IDS, HANDOVER_STEP_TITLES } from "../lib/handoverSteps";
import { READING_IDS } from "../data/learning/progress";
import { noticeTo, PrivateInbox } from "../components/PrivateInbox";
/**
 * The five-step handover (docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md §5, W4): one role's handover is a page at
 * /handoff/<roleId>, Playbook stays the current navigation item there, the rail no longer shows a handoff wizard, and
 * the Handoff half of Playbook's "Experience | Handoff" switch counts the viewer's own open handover steps.
 */
vi.stubGlobal("ResizeObserver", class {
    observe() { }
    disconnect() { }
});
beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear(); });
afterEach(cleanup);
const demo = () => seedDemo(undefined, "v2");
const as = (s, viewerId) => ({ ...s, viewerId });
const withRole = (s, roleId, patch) => ({ ...s, handoffRoles: s.handoffRoles.map(r => r.roleId === roleId ? { ...r, ...patch } : r) });
describe("the role page route", () => {
    it("keeps Playbook the current navigation item on /handoff and on a role's page", () => {
        const playbook = PAGES.find(p => p.path === "/playbook");
        for (const path of ["/playbook", "/handoff", "/handoff/r-events"])
            expect(isCurrent(playbook, path), path).toBe(true);
        expect(isCurrent(playbook, "/handoffs")).toBe(false);
        expect(PAGES.find(p => p.path === "/handoff").group).toBe("sub");
    });
    it("opens /handoff/<roleId> as the role's handover page, with Playbook current in the navigation", async () => {
        window.location.hash = "#/handoff/r-events";
        render(_jsx(StoreProvider, { initial: demo(), children: _jsx(HashRouter, { children: _jsx(App, {}) }) }));
        expect(await screen.findByRole("heading", { level: 1, name: "Events lead handover" })).toBeTruthy();
        const nav = screen.getByRole("navigation", { name: "Sections" });
        // The item's name is "Playbook" and then its count of the viewer's handover steps (the president has five to name).
        expect(within(nav).getByRole("link", { name: /^Playbook/ }).getAttribute("aria-current")).toBe("page");
    });
});
describe("the rail", () => {
    it("has no handoff detail any more: the handover is a page, and nothing in src opens it in the rail (H5 review, finding 14)", () => {
        for (const file of ["src/components/rail/Rail.tsx", "src/components/rail/RailContext.tsx"]) {
            expect(readFileSync(file, "utf8"), file).not.toMatch(/kind:\s*"handoff"|case "handoff"|OpenHandover/);
        }
    });
});
describe("the naming notice in the inbox", () => {
    const notice = (id, recipientId) => ({ id, recipientId, nodeId: "", kind: "info", text: "You are taking over Treasurer. Your handover has five steps.", createdOn: "2026-10-28", read: false });
    const plain = () => as({ ...seedDemo(), handoff: null, handoffRoles: [] }, "alex");
    const named = (s) => s.notifications.filter(n => n.id.startsWith("handoff-named:"));
    it("opens the role's page for a notice the reducer sends to someone already in the club (H5 review, finding 1)", () => {
        const s = handoffAct(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } });
        const [n] = named(s);
        expect(n.recipientId).toBe("sam");
        expect(n.id.endsWith(":sam:sam")).toBe(false); // the recipient is in the id once
        expect(noticeTo(n)).toBe("/handoff/r-fin");
    });
    it("opens the role's page for a notice the reducer sends to a new person, whose id has colons", () => {
        const s = handoffAct(plain(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } });
        const [n] = named(s);
        expect(n.recipientId).toMatch(/^incoming:.*:r-fin$/);
        expect(noticeTo(n)).toBe("/handoff/r-fin");
    });
    it("still opens the role's page for notices saved before the fix, which carry the recipient twice", () => {
        const taylor = "incoming:season:2026-10-26:r-fin";
        expect(noticeTo(notice(`handoff-named:season:2026-10-26:r-fin:${taylor}:${taylor}`, taylor))).toBe("/handoff/r-fin");
        expect(noticeTo(notice("handoff-named:season:2026-10-26:r-events:sam:sam", "sam"))).toBe("/handoff/r-events");
        expect(noticeTo(notice("handoff-named:season:x:r-fin:sam", "someone-else"))).toBe("/handoff"); // malformed: the board
        expect(noticeTo({ ...notice("n-1", "sam"), nodeId: "t-recon" })).toBe("/tasks?node=t-recon");
    });
    it("links the inbox row there", () => {
        const s = handoffAct(as(demo(), "alex"), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } });
        const [n] = named(s);
        render(_jsx(MemoryRouter, { children: _jsx(StoreProvider, { initial: as(s, "sam"), children: _jsx(PrivateInbox, {}) }) }));
        expect(screen.getByRole("link", { name: n.text }).getAttribute("href")).toBe("/handoff/r-fin");
    });
});
describe("Ask on a role's page", () => {
    it("offers Handoff's chips there, and the steps chip lists the five steps locally", async () => {
        const s = { ...demo(), aiEnabled: false };
        expect(suggestionsFor("/handoff/r-events", s)).toEqual(suggestionsFor("/handoff", s));
        expect(suggestionsFor("/handoff", s)).toContain("What are the handover steps?");
        const reply = await respond("What are the handover steps?", s, "alex", null, "/handoff/r-events", []);
        expect(reply.cards).toEqual([{ kind: "text", text: [...HANDOVER_STEP_IDS.map((id, i) => `${i + 1}. ${HANDOVER_STEP_TITLES[id]}`), "Each step opens when the one before it is done."].join("\n") }]);
    });
    it("answers a new officer's first-week questions with the five steps, not the retired first-week list (H5 review, finding 13)", async () => {
        const s = { ...demo(), aiEnabled: false };
        const steps = [...HANDOVER_STEP_IDS.map((id, i) => `${i + 1}. ${HANDOVER_STEP_TITLES[id]}`), "Each step opens when the one before it is done."].join("\n");
        // Functional multilingual input: the Chinese word for "handover" keeps reaching the same local answer.
        for (const q of ["What does a new officer need?", "What should I do in week one?", "\u4ea4\u63a5"]) {
            const reply = await respond(q, s, "alex", null, "/", []);
            expect(reply.cards, q).toEqual([{ kind: "text", text: steps }]);
            expect(reply.source, q).toBe("Handover steps");
        }
    });
});
/**
 * Playbook's former link line to Handoff ("Handoff in progress · 5 roles") became the Handoff half of the "Experience | Handoff"
 * switch (HANDOFF_PLACEMENT_CONTRACT.md §3). The switch's Handoff link still reaches the board from Playbook, and its count says
 * what is open for the viewer: their own open handover steps (myHandoverActions), never finished handovers or roles they cannot see.
 */
describe("Playbook's switch to Handoff", () => {
    async function handoffLink(s) {
        cleanup();
        window.location.hash = "#/playbook";
        render(_jsx(StoreProvider, { initial: s, children: _jsx(HashRouter, { children: _jsx(App, {}) }) }));
        expect(await screen.findByRole("heading", { level: 1, name: "Playbook" })).toBeTruthy();
        expect(screen.queryByTestId("pb-handoff-link")).toBeNull();
        const link = within(screen.getByRole("navigation", { name: "Playbook" })).getByRole("link", { name: /^Handoff/ });
        expect(link.getAttribute("href")).toBe("#/handoff");
        return { text: link.textContent, name: link.getAttribute("aria-label") };
    }
    it("counts the president's open handover steps, and leaves out finished handovers", async () => {
        expect(await handoffLink(demo())).toEqual({ text: "Handoff · 5", name: "Handoff, 5 for you" });
        expect(await handoffLink(withRole(demo(), "r-events", { completed: true }))).toEqual({ text: "Handoff · 4", name: "Handoff, 4 for you" });
    });
    it("counts only what is the viewer's: an outgoing officer, whose role's next step is the president's, sees no count", async () => {
        // Maya hands over the Treasurer role and sees only that one on the board; naming her successor is the president's step.
        expect(await handoffLink(as(demo(), "maya"))).toEqual({ text: "Handoff", name: null });
        expect(await handoffLink(as(withRole(demo(), "r-fin", { completed: true }), "maya"))).toEqual({ text: "Handoff", name: null });
    });
    it("counts a next officer's own step while their steps go on", async () => {
        const named = withRole(demo(), "r-fin", { incomingId: "sam" });
        expect(await handoffLink(as(named, "sam"))).toEqual({ text: "Handoff · 1", name: "Handoff, 1 for you" });
        // Six of six documents read: step 3 (the rule cards) is theirs next, still one step.
        const read = { ...named, learning: { ...named.learning, sam: { read: [...READING_IDS], known: [] } } };
        expect(await handoffLink(as(read, "sam"))).toEqual({ text: "Handoff · 1", name: "Handoff, 1 for you" });
    });
    it("keeps the plain Handoff link when every handover is finished", async () => {
        const s = demo();
        expect((await handoffLink({ ...s, handoffRoles: s.handoffRoles.map(r => ({ ...r, completed: true })) }))).toEqual({ text: "Handoff", name: null });
    });
    it("shows no count before any handover has started: only started handovers count (2026-11-30)", async () => {
        expect((await handoffLink({ ...demo(), handoff: null, handoffRoles: [] }))).toEqual({ text: "Handoff", name: null });
    });
});
