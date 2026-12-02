import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useEffect, useState } from "react";
import { StoreProvider, STORAGE_KEY, useStore } from "../data/store";
import { RailProvider, useRail } from "../components/rail/RailContext";
import Settings from "../pages/Settings";
/** "Change this role" lives in Settings → Roles & teams, under the selected role (Juanxi, 2026-11-29). */
function As({ viewerId, children }) {
    const { state, dispatch } = useStore();
    const [ready, setReady] = useState(false);
    useEffect(() => { dispatch({ type: "setViewer", viewerId }); }, [dispatch, viewerId]);
    useEffect(() => { if (state.viewerId === viewerId)
        setReady(true); }, [state.viewerId, viewerId]);
    return ready ? _jsx(_Fragment, { children: children }) : null;
}
/** The side panel's Details tab, reduced to the editor Settings puts there (Juanxi, 2026-12-02: no inspector beside the chart). */
function Details() { return _jsx("aside", { "aria-label": "Details", children: useRail().workflowDetail }); }
const page = (viewerId = "alex") => render(_jsx(MemoryRouter, { initialEntries: ["/settings?tab=roles"], children: _jsx(StoreProvider, { children: _jsxs(RailProvider, { children: [_jsx("main", { children: _jsx(As, { viewerId: viewerId, children: _jsx(Settings, {}) }) }), _jsx(Details, {})] }) }) }));
const pick = async (name) => fireEvent.click(await screen.findByRole("button", { name }));
const inspector = () => screen.getByTestId("roles-inspector");
const saved = () => JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}");
describe("Settings → Roles & teams: Change this role", () => {
    beforeEach(() => localStorage.clear());
    afterEach(cleanup);
    it("shows under the selected role, folded, and follows the selection", async () => {
        page();
        await pick("President, Alex Rivera");
        const tools = await within(inspector()).findByTestId("role-changes");
        expect(tools.tagName).toBe("DETAILS");
        expect(tools.open).toBe(false);
        expect(within(tools).getByText("Change this role")).toBeTruthy();
        fireEvent.click(screen.getByRole("button", { name: "Treasurer, Maya Chen" }));
        const treasurer = within(inspector()).getByTestId("role-changes");
        expect(within(treasurer).getByLabelText("Move to").selectedOptions[0].textContent).not.toBe("Treasurer");
        expect(within(treasurer).getAllByRole("option", { name: "President" })).toHaveLength(2);
        expect(within(treasurer).queryByRole("option", { name: "Treasurer" })).toBeNull();
    });
    it("closing a new role keeps it in the history, and a later autosave does not bring it back", async () => {
        page();
        fireEvent.click(await screen.findByRole("button", { name: "+ Role" }));
        fireEvent.change(within(inspector()).getByLabelText("Title"), { target: { value: "Outreach Chair" } });
        // The role is saved by the page's autosave before it can be changed or closed.
        const tools = await within(inspector()).findByTestId("role-changes", {}, { timeout: 3000 });
        expect(within(inspector()).getByTestId("role-starter")).toBeTruthy();
        fireEvent.click(within(tools).getByRole("button", { name: "Close role, keep its history" }));
        expect(await screen.findByTestId("closed-roles")).toBeTruthy();
        expect(screen.getByTestId("closed-roles").textContent).toContain("Outreach Chair · closed ");
        expect(screen.queryByRole("button", { name: "Outreach Chair, Open position" })).toBeNull();
        expect(screen.queryByTestId("roles-inspector")).toBeNull();
        await pick("President, Alex Rivera");
        fireEvent.change(within(inspector()).getByLabelText("Duties"), { target: { value: "Lead the club and run the weekly meeting." } });
        await waitFor(() => expect(screen.getByText("Saved.")).toBeTruthy(), { timeout: 3000 });
        await act(async () => { await new Promise(res => setTimeout(res, 50)); });
        expect(saved().roles.some(r => r.displayName === "Outreach Chair")).toBe(false);
        expect(saved().archivedRoles.map(r => r.displayName)).toEqual(["Outreach Chair"]);
    });
    it("is not there for an officer who is not a lead", async () => {
        page("maya");
        // Officers do not get the Roles & teams section at all; the tools are leads-only either way.
        await act(async () => { await new Promise(res => setTimeout(res, 50)); });
        expect(screen.queryByTestId("role-changes")).toBeNull();
    });
});
