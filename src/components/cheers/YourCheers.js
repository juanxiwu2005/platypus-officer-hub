import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { lazy, Suspense, useState } from "react";
import { useStore } from "../../data/store";
import { allowanceOf, canSendCheers, visibleCheers } from "../../data/cheers";
import { receivedThisTerm } from "../../data/cheerViews";
import { useRail } from "../rail/RailContext";
import { CheerRow } from "./CheerRow";
import { directionOf, fmtPoints } from "./shared";
import "../../styles/ch-01-cheers.css";
const CheerHistory = lazy(() => import("./CheerHistory"));
/**
 * F1 (R1): the viewer's own cheers on Team, in place of the Contributions board. Private: it shows only cheers the viewer
 * sent or received, the viewer's term total and their allowance this week. Cheers a sender let the viewer know of (R1.1) are
 * not the viewer's own, so they are only in the history, under "Shared with you".
 */
export function YourCheers() {
    const { state } = useStore();
    const rail = useRail();
    const viewer = state.viewerId;
    const [history, setHistory] = useState(false);
    const visible = visibleCheers(state, viewer);
    const list = visible.filter(c => directionOf(c, viewer) !== "cc");
    const canSend = canSendCheers(state, viewer);
    const allowance = allowanceOf(state, viewer);
    const fill = allowance.total > 0 ? Math.max(0, Math.min(1, allowance.left / allowance.total)) : 0;
    const give = canSend && _jsxs("button", { type: "button", className: "btn btn-primary small", "data-testid": "cheer-give", onClick: () => rail.show({ kind: "cheer" }), children: [_jsx("span", { "aria-hidden": "true", children: "\uD83D\uDE4C" }), " Give points"] });
    const historyButton = _jsx("button", { type: "button", className: "btn small", "data-testid": "cheer-history", onClick: () => setHistory(true), children: "View history" });
    return _jsxs("section", { className: "card ch-mine", "aria-labelledby": "ch-mine-h", "data-testid": "your-cheers", children: [_jsx("header", { children: _jsx("h2", { id: "ch-mine-h", children: "Your cheers" }) }), list.length ? _jsxs(_Fragment, { children: [_jsxs("div", { className: "ch-stats", children: [_jsxs("div", { className: "ch-stat", "data-testid": "cheer-received", children: [_jsx("b", { children: fmtPoints(receivedThisTerm(state, viewer)) }), _jsx("span", { children: "received this term" })] }), canSend && _jsxs("div", { className: "ch-stat", "data-testid": "cheer-left", children: [_jsxs("b", { children: [fmtPoints(allowance.left), _jsxs("small", { children: [" / ", fmtPoints(allowance.total)] })] }), _jsx("span", { children: "left this week" }), _jsx("div", { className: "ch-meter", role: "meter", "aria-label": "Points left this week", "aria-valuemin": 0, "aria-valuemax": allowance.total, "aria-valuenow": allowance.left, children: _jsx("i", { style: { "--ch-fill": fill } }) })] })] }), _jsx("ul", { className: "ch-feed", "data-testid": "cheer-latest", children: list.slice(0, 3).map(c => _jsx(CheerRow, { s: state, c: c, viewerId: viewer, compact: true }, c.id)) }), _jsxs("div", { className: "ch-actions", children: [historyButton, give] })] }) : _jsxs("div", { className: "ch-empty", children: [_jsx("p", { className: "small muted", children: "No cheers yet." }), (visible.length > 0 || give) && _jsxs("span", { className: "ch-actions", children: [visible.length > 0 && historyButton, give] })] }), history && _jsx(Suspense, { fallback: null, children: _jsx(CheerHistory, { onClose: () => setHistory(false) }) })] });
}
