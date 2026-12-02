import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RailProvider, useRail } from "../components/rail/RailContext";
/**
 * The side panel stays (Juanxi, 2026-12-02): beside the page (1200px and wider) it is open on every page, closing an item's
 * Details leaves it open on an empty Details, and > still hides it. Where it covers the page (narrower) it behaves as before.
 */
function setWidth(wide) {
    vi.stubGlobal("matchMedia", (query) => ({
        matches: /min-width:\s*1200px/.test(query) ? wide : /max-width:\s*1199px/.test(query) ? !wide : false,
        media: query, addEventListener() { }, removeEventListener() { }, addListener() { }, removeListener() { }, onchange: null, dispatchEvent: () => false,
    }));
}
function Probe() {
    const r = useRail();
    return _jsxs("div", { children: [_jsx("p", { "data-testid": "state", children: `${r.open ? "open" : "closed"}:${r.tab}:${r.detail ? r.detail.kind : "none"}` }), _jsx("button", { type: "button", onClick: () => r.show({ kind: "reminderItem", id: "task:t1" }), children: "Pick" }), _jsx("button", { type: "button", onClick: r.closeDetail, children: "Close details" }), _jsx("button", { type: "button", onClick: () => r.setOpen(false), children: "Hide" })] });
}
const state = () => screen.getByTestId("state").textContent;
describe("the side panel stays open beside the page", () => {
    beforeEach(() => window.localStorage.clear());
    afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
    it("starts open, even when the old v1 setting had hidden it", () => {
        setWidth(true);
        window.localStorage.setItem("platypus.v1.railOpen", "0");
        render(_jsx(RailProvider, { children: _jsx(Probe, {}) }));
        expect(state()).toBe("open:ask:none");
    });
    it("closing Details keeps the panel open on an empty Details tab", () => {
        setWidth(true);
        render(_jsx(RailProvider, { children: _jsx(Probe, {}) }));
        fireEvent.click(screen.getByText("Pick"));
        expect(state()).toBe("open:details:reminderItem");
        fireEvent.click(screen.getByText("Close details"));
        expect(state()).toBe("open:details:none");
    });
    it("an item picked while the panel was hidden opens it, and closing that item leaves it open", () => {
        setWidth(true);
        render(_jsx(RailProvider, { children: _jsx(Probe, {}) }));
        fireEvent.click(screen.getByText("Hide"));
        expect(state()).toBe("closed:ask:none");
        expect(window.localStorage.getItem("platypus.v2.railOpen")).toBe("0");
        fireEvent.click(screen.getByText("Pick"));
        act(() => { fireEvent.click(screen.getByText("Close details")); });
        expect(state()).toBe("open:details:none");
    });
    it("where it covers the page, closing an item it was opened for still closes it and goes back to Ask", () => {
        setWidth(false);
        render(_jsx(RailProvider, { children: _jsx(Probe, {}) }));
        expect(state()).toBe("closed:ask:none");
        fireEvent.click(screen.getByText("Pick"));
        expect(state()).toBe("open:details:reminderItem");
        fireEvent.click(screen.getByText("Close details"));
        expect(state()).toBe("closed:ask:none");
    });
});
