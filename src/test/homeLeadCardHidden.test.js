import { Fragment as _Fragment, jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { useEffect, useState } from "react";
import { StoreProvider, useStore } from "../data/store";
import { seedDemo } from "../data/seed";
import { seasonRecord } from "../data/handoff";
import { HOME_LEAD_CARD } from "../pages/handover/homeLeadCard";
import { HandoverHomeEntry } from "../pages/handover/HandoverHomeEntry";
// Juanxi 2026-12-01: the lead's handover card is hidden on the home; the next officer's card stays.
function Seeded({ state, children }) {
    const { dispatch } = useStore();
    const [ready, setReady] = useState(false);
    useEffect(() => { dispatch({ type: "replace", state }); setReady(true); }, [dispatch, state]);
    return ready ? _jsx(_Fragment, { children: children }) : null;
}
const mount = (state) => render(_jsx(MemoryRouter, { children: _jsx(StoreProvider, { children: _jsxs(Seeded, { state: state, children: [_jsx(HandoverHomeEntry, {}), _jsx("p", { children: "ready" })] }) }) }));
const season = () => {
    const s = seedDemo();
    return { ...s, handoff: { id: "season:2026-10-26", from: "2026-10-26", to: "2026-11-25", roleIds: s.roles.map(r => r.id) }, handoffRoles: s.roles.map(seasonRecord), viewerId: "alex" };
};
afterEach(cleanup);
describe("the lead card on the home is hidden", () => {
    it("the switch is off", () => expect(HOME_LEAD_CARD).toBe(false));
    it("the president, with five handovers to name, gets no card", async () => {
        mount(season());
        await screen.findByText("ready");
        await new Promise(r => setTimeout(r, 50));
        expect(screen.queryByTestId("handover-lead-card")).toBeNull();
        expect(screen.queryByTestId("handover-home-card")).toBeNull();
    });
    it("a next officer still gets their own card, and no lead card", async () => {
        const s = season();
        mount({ ...s, viewerId: "jordan", handoffRoles: s.handoffRoles.map(h => h.roleId === "r-fin" ? { ...h, incomingId: "jordan" } : h) });
        expect(await screen.findByTestId("handover-home-card")).toBeTruthy();
        expect(screen.queryByTestId("handover-lead-card")).toBeNull();
    });
});
