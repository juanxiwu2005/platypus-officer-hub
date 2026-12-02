import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { seedDemo } from "../../data/seed";
import { reducer } from "../../data/store";
import { ensureWorkflowPresetTeams } from "../../data/workflowTeamDefaults";
import { RailProvider, useRail } from "../rail/RailContext";
import { RolesTeams } from "./RolesTeams";
let state;
// The fake store applies the real reducer, so the component sees what it saved.
const tryDispatch = vi.fn((action) => { const next = reducer(state, action); if (next === state)
    return false; state = next; return true; });
vi.mock("../../data/store", async (importOriginal) => ({ ...(await importOriginal()), useStore: () => ({ state, tryDispatch }) }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
/** The side panel's Details tab, reduced to what this page puts there, with its close button. */
function Details() {
    const rail = useRail();
    return _jsxs("aside", { "aria-label": "Details", children: [rail.detail?.kind === "roles" && _jsx("button", { type: "button", onClick: rail.closeDetail, children: "Close details" }), rail.workflowDetail] });
}
const page = (onChange) => _jsxs(RailProvider, { children: [_jsx(RolesTeams, { roles: state.roles, people: state.people, onChange: onChange, status: null }), _jsx(Details, {})] });
const view = () => {
    state = ensureWorkflowPresetTeams(seedDemo(undefined, "v2"));
    const onChange = vi.fn();
    const utils = render(page(onChange));
    return { ...utils, onChange, rerender: () => utils.rerender(page(onChange)) };
};
const inspector = () => screen.getByTestId("roles-inspector");
describe("Roles & teams", () => {
    it("draws no inspector beside the chart: a picked role opens in Details, and closing Details deselects it", () => {
        view();
        expect(screen.queryByTestId("roles-inspector")).toBeNull();
        const president = screen.getByRole("button", { name: "President, Alex Rivera" });
        expect(president.getAttribute("aria-pressed")).toBe("false");
        fireEvent.click(president);
        expect(inspector().closest("aside")?.getAttribute("aria-label")).toBe("Details");
        expect(within(inspector()).getByRole("heading", { level: 2 }).textContent).toBe("President");
        expect(president.getAttribute("aria-pressed")).toBe("true");
        fireEvent.click(screen.getByRole("button", { name: "Close details" }));
        expect(screen.queryByTestId("roles-inspector")).toBeNull();
        expect(president.getAttribute("aria-pressed")).toBe("false");
        for (const name of ["Club leadership · 1 step", "Operations · 25 steps", "Marketing · 8 steps", "Finance · 12 steps"])
            expect(screen.getByRole("button", { name: `${name}, edit team` })).toBeTruthy();
    });
    it("moves a role to another team at once, and Undo puts it back", () => {
        const { rerender } = view();
        fireEvent.click(screen.getByRole("button", { name: "Secretary, Priya Nair" }));
        const team = within(inspector()).getByLabelText("Team");
        expect(team.selectedOptions[0].textContent).toBe("Operations");
        fireEvent.change(team, { target: { value: "workflow-marketing" } });
        expect(tryDispatch).toHaveBeenLastCalledWith(expect.objectContaining({ type: "saveWorkflowTeams", teams: state.org.workflowTeams, roleTeams: expect.objectContaining({ "r-sec": "workflow-marketing" }) }));
        rerender();
        expect(screen.getByTestId("team-save-status").textContent).toContain("Team saved for Secretary.");
        expect(screen.getByText("Secretary, reports to President, Marketing")).toBeTruthy();
        fireEvent.click(within(screen.getByTestId("team-save-status")).getByRole("button", { name: "Undo" }));
        expect(state.org.workflowRoleTeams["r-sec"]).toBe("workflow-operations");
    });
    it("edits role fields through the ClubSettings draft", () => {
        const { onChange } = view();
        fireEvent.click(screen.getByRole("button", { name: "Treasurer, Maya Chen" }));
        fireEvent.change(within(inspector()).getByLabelText("ASU ID"), { target: { value: "99a99" } });
        expect(onChange.mock.lastCall[1].find((p) => p.id === "maya").asuId).toBe("9999");
        fireEvent.change(within(inspector()).getByLabelText("Duties"), { target: { value: "Keeps the books." } });
        expect(onChange.mock.lastCall[0].find((r) => r.id === "r-fin").duties).toBe("Keeps the books.");
        fireEvent.click(screen.getByRole("button", { name: "Events lead, Jordan Patel" }));
        expect(within(inspector()).getByRole("heading", { level: 2 }).textContent).toBe("Events lead");
    });
    it("adds, renames and deletes a team; a used team cannot be deleted", () => {
        const { rerender } = view();
        fireEvent.click(screen.getByRole("button", { name: "Finance · 12 steps, edit team" }));
        expect(within(inspector()).getByRole("button", { name: "Delete team" }).disabled).toBe(true);
        expect(inspector().textContent).toContain("Roles are in this team.");
        fireEvent.click(screen.getByRole("button", { name: "+ Team" }));
        rerender();
        expect(state.org.workflowTeams.at(-1).name).toBe("New team");
        const name = within(inspector()).getByLabelText("Team name");
        fireEvent.focus(name);
        fireEvent.change(name, { target: { value: "Finance" } });
        expect(screen.getByRole("alert").textContent).toBe("Another team has this name.");
        fireEvent.change(name, { target: { value: "Outreach" } });
        rerender();
        expect(state.org.workflowTeams.at(-1).name).toBe("Outreach");
        fireEvent.click(within(inspector()).getByRole("button", { name: "Delete team" }));
        rerender();
        expect(state.org.workflowTeams.map(t => t.name)).toEqual(["Club leadership", "Operations", "Marketing", "Finance"]);
        expect(screen.queryByTestId("roles-inspector")).toBeNull();
    });
    it("shows the contact list with a Team column", () => {
        view();
        fireEvent.click(screen.getByRole("button", { name: "Secretary, Priya Nair" }));
        fireEvent.click(screen.getByRole("button", { name: "Contact list" }));
        expect(screen.queryByTestId("roles-inspector")).toBeNull();
        expect(screen.getByRole("columnheader", { name: "Team" })).toBeTruthy();
        expect(screen.getByRole("row", { name: /Secretary/ }).textContent).toContain("Operations");
    });
});
