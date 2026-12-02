import { jsx as _jsx } from "react/jsx-runtime";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { HashRouter } from "react-router-dom";
import postcss from "postcss";
import App from "../App";
import { StoreProvider } from "../data/store";
import { seedDemo } from "../data/seed";
import { PAGES, PLAYBOOK_PAGES, playbookView } from "../routes";
/**
 * Where Handoff lives, option C (docs/feedback-fix/HANDOFF_PLACEMENT_CONTRACT.md §3): Playbook's "Experience | Handoff" switch on
 * /playbook and /handoff (not on a role's page), the count of the viewer's own handover steps on its Handoff link and on the
 * Playbook navigation item, and the item reopening the half last chosen in this tab. All people are the fictional v2 demo.
 */
vi.stubGlobal("ResizeObserver", class {
    observe() { }
    disconnect() { }
});
beforeEach(() => { window.localStorage.clear(); window.sessionStorage.clear(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); window.sessionStorage.clear(); });
const demo = () => seedDemo(undefined, "v2");
const as = (s, viewerId) => ({ ...s, viewerId });
const withRole = (s, roleId, patch) => ({ ...s, handoffRoles: s.handoffRoles.map(r => r.roleId === roleId ? { ...r, ...patch } : r) });
/** A fictional member who holds no role (a copy of Sam's record under a new id and name; roles name their holders, not people). */
const withPerson = (s, id, name) => ({ ...s, people: [...s.people, { ...s.people.find(p => p.id === "sam"), id, name }] });
async function open(hash, s, heading) {
    window.location.hash = hash;
    render(_jsx(StoreProvider, { initial: s, children: _jsx(HashRouter, { children: _jsx(App, {}) }) }));
    expect(await screen.findByRole("heading", { level: 1, name: heading })).toBeTruthy();
}
const sections = () => screen.getByRole("navigation", { name: "Sections" });
const playbookItem = () => within(sections()).getByRole("link", { name: /^Playbook/ });
const pbSwitch = () => screen.getByRole("navigation", { name: "Playbook" });
describe("the Experience | Handoff switch", () => {
    it("lists Experience then Handoff, the two pages of the Playbook item", () => {
        expect(PLAYBOOK_PAGES.map(p => [p.path, p.label])).toEqual([["/playbook", "Experience"], ["/handoff", "Handoff"]]);
        expect(PAGES.find(p => p.path === "/playbook").also).toEqual(["/handoff"]);
    });
    it("sits in Playbook's page head, with Experience current and the heading still Playbook", async () => {
        await open("#/playbook", demo(), "Playbook");
        const links = within(pbSwitch()).getAllByRole("link");
        expect(links.map(l => l.getAttribute("href"))).toEqual(["#/playbook", "#/handoff"]);
        expect(links.map(l => l.getAttribute("aria-current"))).toEqual(["page", null]);
        expect(pbSwitch().closest(".page-title").querySelector("h1").textContent).toBe("Playbook");
    });
    it("sits in Handoff's page head too, with Handoff current and the heading still Handoff", async () => {
        await open("#/handoff", demo(), "Handoff");
        const links = within(pbSwitch()).getAllByRole("link");
        expect(links.map(l => l.getAttribute("aria-current"))).toEqual([null, "page"]);
        expect(screen.getByTestId("role-handbooks")).toBeTruthy();
    });
    it("is on Handoff's empty state as well, for someone with no handover to follow", async () => {
        // A member who holds no role and takes none over: the board's empty state keeps the switch, so Experience is one click away.
        await open("#/handoff", as(withPerson(demo(), "casey", "Casey Example"), "casey"), "Handoff");
        expect(screen.getByText(/Nothing to hand over for you right now/)).toBeTruthy();
        expect(within(pbSwitch()).getByRole("link", { name: "Experience" }).getAttribute("href")).toBe("#/playbook");
        expect(within(pbSwitch()).getByRole("link", { name: "Handoff" }).getAttribute("aria-current")).toBe("page");
    });
    it("shows the number of the viewer's open handover steps on the Handoff link, with a name that says whose they are", async () => {
        await open("#/playbook", demo(), "Playbook");
        // The president names the next officer for all five roles.
        const handoff = within(pbSwitch()).getByRole("link", { name: "Handoff, 5 for you" });
        expect(handoff.textContent).toBe("Handoff · 5");
        // Experience never carries a number.
        expect(within(pbSwitch()).getByRole("link", { name: "Experience" }).textContent).toBe("Experience");
    });
    it("shows no number to an officer with nothing to do", async () => {
        await open("#/playbook", as(demo(), "maya"), "Playbook");
        const handoff = within(pbSwitch()).getByRole("link", { name: "Handoff" });
        expect(handoff.textContent).toBe("Handoff");
        expect(handoff.hasAttribute("aria-label")).toBe(false);
    });
    it("is not on a role's own handover page, which keeps its link to all handovers", async () => {
        await open("#/handoff/r-events", demo(), "Events lead handover");
        expect(screen.queryByTestId("playbook-switch")).toBeNull();
        expect(screen.queryByRole("navigation", { name: "Playbook" })).toBeNull();
        expect(screen.getAllByRole("link", { name: "All handovers" }).length).toBeGreaterThan(0);
    });
    it("is gone from Playbook as the old link line", async () => {
        await open("#/playbook", demo(), "Playbook");
        expect(screen.queryByTestId("pb-handoff-link")).toBeNull();
        expect(document.querySelector(".pb-handoff")).toBeNull();
    });
    it("keeps the next officer's way straight to their role's page", async () => {
        // A new person who takes over Treasurer sees only that role: /handoff sends them on to it, past the switch.
        const s = withRole(withPerson(demo(), "taylor", "Taylor Example"), "r-fin", { incomingId: "taylor" });
        await open("#/handoff", as(s, "taylor"), "Treasurer handover");
        expect(window.location.hash).toBe("#/handoff/r-fin");
    });
    it("reserves the longer heading's width, so the switch does not move between Playbook and Handoff", () => {
        let content;
        postcss.parse(readFileSync("src/styles/fb-08-reminders.css", "utf8")).walkRules((rule) => {
            if (rule.selector === ".page-title:has(> .playbook-switch) > h1::after")
                rule.walkDecls("content", d => { content = d.value; });
        });
        const longest = PLAYBOOK_PAGES.map(h => PAGES.find(p => p.path === h.path).label).sort((a, b) => b.length - a.length)[0];
        expect(content).toBe(`"${longest}"`);
    });
});
describe("the Playbook navigation item", () => {
    it("opens Experience by default and in this tab remembers the last half, a role's page counting as Handoff", () => {
        expect(playbookView.entry()).toBe("/playbook");
        playbookView.remember("/handoff");
        expect(playbookView.entry()).toBe("/handoff");
        playbookView.remember("/team");
        expect(playbookView.entry()).toBe("/handoff");
        playbookView.remember("/playbook");
        expect(playbookView.entry()).toBe("/playbook");
        playbookView.remember("/handoff/r-fin");
        expect(playbookView.entry()).toBe("/handoff");
        playbookView.remember("/handoffs");
        expect(playbookView.entry()).toBe("/handoff");
        // On screen, the item opens the half shown (a role page counts as Handoff); elsewhere the remembered one.
        playbookView.remember("/playbook");
        expect(playbookView.to("/handoff/r-fin")).toBe("/handoff");
        expect(playbookView.to("/team")).toBe("/playbook");
    });
    it("reopens Handoff after the switch chose it, from another page and in a fresh page of the same tab", async () => {
        await open("#/playbook", demo(), "Playbook");
        expect(playbookItem().getAttribute("href")).toBe("#/playbook");
        fireEvent.click(within(pbSwitch()).getByRole("link", { name: /^Handoff/ }));
        expect(await screen.findByRole("heading", { level: 1, name: "Handoff" })).toBeTruthy();
        fireEvent.click(within(sections()).getByRole("link", { name: "Team" }));
        expect(await screen.findByRole("heading", { level: 1, name: "Team" })).toBeTruthy();
        expect(playbookItem().getAttribute("href")).toBe("#/handoff");
        fireEvent.click(playbookItem());
        expect(await screen.findByRole("heading", { level: 1, name: "Handoff" })).toBeTruthy();
        expect(playbookItem().getAttribute("aria-current")).toBe("page");
        cleanup();
        await open("#/team", demo(), "Team");
        expect(playbookItem().getAttribute("href")).toBe("#/handoff");
    });
    it("opens Experience for a next officer who sees only their own role, and their role page is not remembered as Handoff", async () => {
        // /handoff sends Taylor straight to the Treasurer page, which has no switch: an item pointing at /handoff would loop back.
        const s = as(withRole(withPerson(demo(), "taylor", "Taylor Example"), "r-fin", { incomingId: "taylor" }), "taylor");
        await open("#/handoff/r-fin", s, "Treasurer handover");
        expect(playbookItem().getAttribute("aria-current")).toBe("page");
        expect(playbookItem().getAttribute("href")).toBe("#/playbook");
        expect(window.sessionStorage.getItem("platypus.v1.playbookView")).toBeNull();
        fireEvent.click(within(sections()).getByRole("link", { name: "Team" }));
        expect(await screen.findByRole("heading", { level: 1, name: "Team" })).toBeTruthy();
        expect(playbookItem().getAttribute("href")).toBe("#/playbook");
        fireEvent.click(playbookItem());
        expect(await screen.findByRole("heading", { level: 1, name: "Playbook" })).toBeTruthy();
        expect(window.location.hash).toBe("#/playbook");
    });
    it("still follows the switch for a next officer who also sees other roles (they keep the board)", async () => {
        // Sam holds a role of his own and takes Treasurer over: /handoff is his board, so the item remembers it as usual.
        const s = as(withRole(demo(), "r-fin", { incomingId: "sam" }), "sam");
        await open("#/handoff/r-fin", s, "Treasurer handover");
        expect(playbookItem().getAttribute("href")).toBe("#/handoff");
        expect(window.sessionStorage.getItem("platypus.v1.playbookView")).toBe("/handoff");
    });
    it("opens Experience when storage is blocked, and nothing breaks", async () => {
        vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
        vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
        expect(playbookView.entry()).toBe("/playbook");
        expect(() => playbookView.remember("/handoff")).not.toThrow();
        await open("#/handoff", demo(), "Handoff");
        // On a Playbook half, the item points at the half on screen; elsewhere at Experience.
        expect(playbookItem().getAttribute("href")).toBe("#/handoff");
        fireEvent.click(within(sections()).getByRole("link", { name: "Team" }));
        expect(await screen.findByRole("heading", { level: 1, name: "Team" })).toBeTruthy();
        expect(playbookItem().getAttribute("href")).toBe("#/playbook");
    });
    it("shows the president's number of handover steps, with Plan's look and a name that says what it counts", async () => {
        await open("#/", demo(), "Reminders");
        const badge = within(playbookItem()).getByTestId("nav-handover-steps");
        expect(badge.textContent).toBe("5 handover steps for you");
        expect(badge.className).toBe(within(sections()).getByTestId("nav-open-tasks").className.replace(/ is-pop$/, ""));
        expect(playbookItem().textContent).toBe("Playbook5 handover steps for you");
    });
    it("uses the singular for one step (a next officer's own step)", async () => {
        await open("#/", as(withRole(demo(), "r-fin", { incomingId: "sam" }), "sam"), "Reminders");
        expect(within(playbookItem()).getByTestId("nav-handover-steps").textContent).toBe("1 handover step for you");
    });
    it("shows no badge to an officer with nothing to do", async () => {
        await open("#/", as(demo(), "maya"), "Reminders");
        expect(within(playbookItem()).queryByTestId("nav-handover-steps")).toBeNull();
        expect(playbookItem().textContent).toBe("Playbook");
    });
    it("drops a step from the badge once it is done", async () => {
        await open("#/handoff", withRole(demo(), "r-events", { completed: true }), "Handoff");
        expect(within(playbookItem()).getByTestId("nav-handover-steps").textContent).toBe("4 handover steps for you");
        expect(within(pbSwitch()).getByRole("link", { name: "Handoff, 4 for you" }).getAttribute("aria-current")).toBe("page");
    });
});
