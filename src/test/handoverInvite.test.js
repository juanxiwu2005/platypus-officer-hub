import { jsx as _jsx } from "react/jsx-runtime";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { StoreProvider, reducer, loggedReducer } from "../data/store";
import { RailProvider } from "../components/rail/RailContext";
import { seedDemo } from "../data/seed";
import { invitationEmailProblem } from "../data/handoff";
import HandoverRolePage from "../pages/handover/RolePage";
/**
 * Juanxi 2026-12-01: naming a new person as the next officer takes their email too, and the lead invites them with the club's join
 * link for them (a Gmail draft; Platypus sends nothing itself). The link opens the member welcome pages (the onboarding port).
 */
const act = (s, action) => reducer(s, { type: "handoffAction", action });
const as = (s, viewerId) => ({ ...s, viewerId });
const fresh = () => as(seedDemo(undefined, "v2"), "alex");
const name = (s, email) => act(s, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example", ...(email !== undefined ? { email } : {}) } });
const taylor = (s) => s.people.find(p => p.id === s.handoffRoles.find(h => h.roleId === "r-fin")?.incomingId);
const rolePage = (initial) => render(_jsx(MemoryRouter, { initialEntries: ["/handoff/r-fin"], children: _jsx(StoreProvider, { initial: initial, children: _jsx(RailProvider, { children: _jsx("main", { children: _jsx(HandoverRolePage, { roleId: "r-fin" }) }) }) }) }));
afterEach(cleanup);
describe("naming a new person with an email", () => {
    it("keeps the email given (trimmed, lower case); without one, a fictional example.org address as before", () => {
        expect(taylor(name(fresh(), "  Taylor.Example@Example.ORG "))?.email).toBe("taylor.example@example.org");
        expect(taylor(name(fresh()))?.email).toMatch(/@example\.org$/);
    });
    it("refuses an email that is not one, or that someone in the club already uses", () => {
        const s = fresh();
        expect(name(s, "not an email")).toBe(s);
        expect(name(s, "maya.chen@example.org")).toBe(s);
        expect(invitationEmailProblem(s, "not an email")).toMatch(/Enter an email address/);
        expect(invitationEmailProblem(s, "MAYA.CHEN@example.org")).toMatch(/already uses/);
        expect(invitationEmailProblem(s, "")).toBeNull();
    });
    it("the action log keeps only whether an email was given, never the address", () => {
        const root = loggedReducer({ app: fresh(), log: [] }, { action: { type: "handoffAction", action: { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example", email: "taylor@example.org" } } }, at: 1800000000000 });
        expect(taylor(root.app)?.email).toBe("taylor@example.org");
        const payload = JSON.stringify(root.log);
        expect(payload).not.toContain("taylor@example.org");
        expect(payload).toContain('"emailGiven":true');
    });
});
describe("the invite action", () => {
    it("the lead records the day the invitation went out; nobody else may", () => {
        const s = name(fresh(), "taylor@example.org");
        expect(act(as(s, "maya"), { kind: "invite", roleId: "r-fin" })).toEqual(as(s, "maya"));
        const sent = act(s, { kind: "invite", roleId: "r-fin" });
        expect(taylor(sent)?.invitedOn).toBe(s.today);
        expect(act(sent, { kind: "invite", roleId: "r-fin" })).toBe(sent); // the same day again changes nothing
    });
    it("someone already in the club is not invited", () => {
        const s = act(fresh(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } });
        expect(act(s, { kind: "invite", roleId: "r-fin" })).toBe(s);
    });
});
describe("the role page", () => {
    it("the name step asks for the email and says what is wrong with it; Name stays off until it is fixed", () => {
        rolePage(fresh());
        const step = screen.getByTestId("step-name");
        fireEvent.change(within(step).getByLabelText("Their name"), { target: { value: "Taylor Example" } });
        const email = within(step).getByLabelText("Email");
        fireEvent.change(email, { target: { value: "taylor@" } });
        expect(within(step).getByText(/Enter an email address/)).toBeTruthy();
        expect(within(step).getByRole("button", { name: "Name" }).disabled).toBe(true);
        fireEvent.change(email, { target: { value: "taylor@example.org" } });
        expect(within(step).getByRole("button", { name: "Name" }).disabled).toBe(false);
    });
    it("after naming, the lead gets Send invitation: a Gmail draft to the email with their join link, and the day is recorded", () => {
        rolePage(name(fresh(), "taylor@example.org"));
        const panel = screen.getByTestId("handover-invite");
        expect(within(panel).getByTestId("invite-status").textContent).toBe("Invite Taylor to Platypus.");
        const send = within(panel).getByRole("link", { name: "Send invitation" });
        const href = new URL(send.getAttribute("href"));
        expect(href.host).toBe("mail.google.com");
        expect(href.searchParams.get("to")).toBe("taylor@example.org");
        const body = href.searchParams.get("body");
        expect(body).toContain("You are taking over Treasurer");
        expect(body).toMatch(/#\/join\?invite=[^&\s]+&person=incoming%3A/);
        fireEvent.click(send);
        expect(within(screen.getByTestId("handover-invite")).getByTestId("invite-status").textContent).toMatch(/^Invitation sent on /);
        expect(within(screen.getByTestId("handover-invite")).getByRole("link", { name: "Send again" })).toBeTruthy();
    });
    it("no invitation for someone already in the club, for the outgoing officer, or once they have joined", () => {
        const { unmount } = rolePage(act(fresh(), { kind: "setIncoming", roleId: "r-fin", successor: { kind: "existing", personId: "sam" } }));
        expect(screen.queryByTestId("handover-invite")).toBeNull();
        unmount();
        const s = name(fresh(), "taylor@example.org");
        const second = rolePage(as(s, "maya"));
        expect(screen.queryByTestId("handover-invite")).toBeNull();
        second.unmount();
        const joined = { ...s, people: s.people.map(p => p.id === taylor(s).id ? { ...p, setupCompletedOn: s.today } : p) };
        rolePage(joined);
        expect(screen.queryByTestId("handover-invite")).toBeNull();
        expect(screen.getByTestId("invite-status").textContent).toBe("Taylor has joined Platypus.");
    });
});
