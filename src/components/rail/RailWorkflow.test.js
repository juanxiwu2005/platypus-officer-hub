import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { afterEach, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { RailProvider, useRail } from "./RailContext";
afterEach(cleanup);
function Fixture() {
    const rail = useRail();
    return _jsxs(_Fragment, { children: [_jsx("button", { type: "button", onClick: () => { rail.show({ kind: "workflow" }); rail.setWorkflowDetail(_jsx("p", { children: "First draft" })); }, children: "Select task" }), _jsx("button", { type: "button", onClick: () => rail.setOpen(false), children: "Hide rail" }), _jsx("button", { type: "button", onClick: () => rail.setWorkflowDetail(_jsx("p", { children: "Saved draft" })), children: "Refresh draft" }), _jsx("output", { "data-testid": "open", children: String(rail.open) }), _jsx("output", { "data-testid": "kind", children: rail.detail?.kind }), rail.workflowDetail] });
}
it("refreshes workflow content without reopening a manually hidden rail", () => {
    render(_jsx(RailProvider, { children: _jsx(Fixture, {}) }));
    fireEvent.click(screen.getByRole("button", { name: "Select task" }));
    expect(screen.getByTestId("open").textContent).toBe("true");
    expect(screen.getByTestId("kind").textContent).toBe("workflow");
    fireEvent.click(screen.getByRole("button", { name: "Hide rail" }));
    fireEvent.click(screen.getByRole("button", { name: "Refresh draft" }));
    expect(screen.getByText("Saved draft")).toBeTruthy();
    expect(screen.getByTestId("open").textContent).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Select task" }));
    expect(screen.getByTestId("open").textContent).toBe("true");
});
