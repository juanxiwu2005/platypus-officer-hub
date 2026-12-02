import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Settings from "./Settings";
import { seedDemo } from "../data/seed";
import { StoreProvider, useStore } from "../data/store";
import { playbookSettings } from "../data/playbook";
// Settings › Playbook (design A, Juanxi 2026-12-02): who manages club rules and whether officers edit their own tips.
let current;
function Probe() { current = useStore(); return null; }
const show = (state) => render(_jsx(MemoryRouter, { initialEntries: ["/settings?tab=playbook"], children: _jsxs(StoreProvider, { initial: state, children: [_jsx(Probe, {}), _jsx(Settings, {})] }) }));
const nav = () => screen.getByRole("navigation", { name: "Settings sections" });
const as = (s, viewerId) => ({ ...s, viewerId });
/** Jordan (Events lead) as vice president. */
const withVp = (s = seedDemo(undefined, "v2")) => ({ ...s, roles: s.roles.map(r => r.id === "r-events" ? { ...r, fn: "vice_president" } : r) });
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); localStorage.clear(); });
describe("Settings › Playbook", () => {
    it("the president changes who manages club rules and own tips, and Undo puts both back", async () => {
        show(seedDemo(undefined, "v2"));
        const page = await screen.findByTestId("playbook-settings");
        expect(within(page).queryByTestId("playbook-settings-locked")).toBeNull();
        fireEvent.click(within(page).getByLabelText(/^President only/));
        expect(playbookSettings(current.state)).toEqual({ managers: "president", ownTips: true });
        fireEvent.click(within(page).getByTestId("playbook-own-tips"));
        expect(playbookSettings(current.state)).toEqual({ managers: "president", ownTips: false });
        expect(within(page).getByText(/Off: only the president can edit tips/)).toBeTruthy();
        fireEvent.click(within(page).getByRole("button", { name: "Undo" }));
        expect(playbookSettings(current.state)).toEqual({ managers: "president", ownTips: true });
    });
    it("the VP sees the page locked; an officer who is not president or VP sees it read-only", async () => {
        const vp = show(as(withVp(), "jordan"));
        const page = await screen.findByTestId("playbook-settings");
        expect(within(page).getByTestId("playbook-settings-locked")).toBeTruthy();
        expect(within(page).getByLabelText(/^Every current officer/).closest("fieldset")?.disabled).toBe(true);
        vp.unmount();
        show(as(seedDemo(undefined, "v2"), "maya"));
        fireEvent.click(within(nav()).getByRole("button", { name: "Playbook" }));
        expect(within(await screen.findByTestId("playbook-settings")).getByTestId("playbook-settings-locked")).toBeTruthy();
    });
});
