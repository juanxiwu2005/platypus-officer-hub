import { jsx as _jsx } from "react/jsx-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { seedDemo } from "../data/seed";
import { seasonRecord } from "../data/handoff";
/**
 * LearnSteps step "meetIncoming" (H5 W2): what the next officer sees of the one-on-one. The reducer for meetConfirm is W1's, so the
 * store is replaced by a fixed state and a dispatch spy: this checks the screen and the action it sends, not the reducer.
 */
const store = vi.hoisted(() => ({ state: null, dispatch: vi.fn() }));
vi.mock("../data/store", () => ({ useStore: () => store }));
const { default: LearnSteps } = await import("../pages/handover/LearnSteps");
const withMeeting = (meeting, viewerId = "jordan", roleId = "r-fin") => {
    const s = seedDemo();
    const role = s.roles.find(r => r.id === roleId);
    return { ...s, viewerId, handoff: null, handoffRoles: [{ ...seasonRecord(role), incomingId: "jordan", ...(meeting ? { meeting } : {}) }] };
};
const show = (s, roleId = "r-fin") => { store.state = s; store.dispatch.mockClear(); return render(_jsx(LearnSteps, { roleId: roleId, step: "meetIncoming" })); };
const confirm = () => screen.getByRole("button", { name: "Confirm" });
const text = (id) => screen.getByTestId(id).textContent;
afterEach(cleanup);
describe("LearnSteps: meetIncoming", () => {
    it("before anything: no day, the president marks it, Confirm is disabled", () => {
        show(withMeeting(undefined));
        expect(text("learn-meet-day")).toBe("No day planned yet.");
        expect(text("learn-meet-state")).toBe("The president marks it once you have talked.");
        expect(screen.getByTestId("learn-meet-state").getAttribute("role")).toBe("status");
        expect(confirm().disabled).toBe(true);
    });
    it("a planned day shows; Confirm stays disabled until the president has marked it", () => {
        show(withMeeting({ on: "2026-11-05" }));
        expect(text("learn-meet-day")).toBe("Planned for Thu, Nov 5");
        expect(confirm().disabled).toBe(true);
        fireEvent.click(confirm());
        expect(store.dispatch).not.toHaveBeenCalled();
    });
    it("after the president's We talked, Confirm is enabled and dispatches meetConfirm for this role", () => {
        show(withMeeting({ on: "2026-11-05", presidentOn: "2026-11-05" }));
        expect(text("learn-meet-state")).toBe("The president marked it done on Thu, Nov 5. Confirm that you talked.");
        expect(confirm().disabled).toBe(false);
        expect(confirm().getAttribute("aria-describedby")).toBe(screen.getByTestId("learn-meet-state").id);
        fireEvent.click(confirm());
        expect(store.dispatch).toHaveBeenCalledWith({ type: "handoffAction", action: { kind: "meetConfirm", roleId: "r-fin" } });
    });
    it("once confirmed: the date shows and there is no button", () => {
        show(withMeeting({ presidentOn: "2026-11-05", incomingOn: "2026-11-06" }));
        expect(text("learn-meet-state")).toBe("You confirmed on Fri, Nov 6.");
        expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    });
    it("only the named next officer can confirm", () => {
        show(withMeeting({ presidentOn: "2026-11-05" }, "alex"));
        expect(confirm().disabled).toBe(true);
    });
    it("for the President role, the vice president acts as the president and is named", () => {
        const s = withMeeting({ presidentOn: "2026-11-05" }, "jordan", "r-pres");
        const vp = { ...s.roles.find(r => r.id === "r-sec"), id: "r-vp", displayName: "Vice president", fn: "vice_president" };
        show({ ...s, roles: [...s.roles, vp] }, "r-pres");
        expect(text("learn-meet-state")).toBe("Priya marked it done on Thu, Nov 5. Confirm that you talked.");
    });
});
