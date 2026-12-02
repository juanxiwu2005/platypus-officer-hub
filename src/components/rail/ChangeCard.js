import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { lazy, Suspense } from "react";
import { useStore } from "../../data/store";
import { commandContext, opLabel } from "../../lib/commands";
import { useRail } from "./RailContext";
/** The review list (option B) loads on demand, so the startup bundle does not carry it. */
const ChangeReview = lazy(() => import("./ChangeReview"));
/** A change set inside the Ask panel: a list of ticked changes applied together with one button (plan §8, option B). */
export function ChangeCard({ id }) {
    const { state } = useStore();
    const rail = useRail();
    const change = state.changeSets.find(c => c.id === id);
    if (!change)
        return _jsx("p", { className: "small muted", children: "This draft was cleared by Reset demo." });
    return _jsx(Suspense, { fallback: _jsx("p", { className: "small muted", children: "Loading changes\u2026" }), children: _jsx(ChangeReview, { change: change, onNudge: nodeId => rail.show({ kind: "nudge", id: nodeId }) }) });
}
/** Small edits the assistant already made, with one Undo for the whole set. */
export function AppliedCard({ id }) {
    const { state, dispatch } = useStore();
    const change = state.changeSets.find(c => c.id === id);
    if (!change)
        return _jsx("p", { className: "small muted", children: "This change was cleared by Reset demo." });
    const ctx = commandContext(state);
    const done = change.reviews?.some(r => r === "applied");
    return _jsxs("section", { className: "change-set applied", "aria-label": "Changes made", "data-testid": "applied-set", children: [_jsxs("header", { children: [_jsx("b", { children: change.undone ? "Undone" : done ? "Done" : "Not changed" }), done && !change.undone && _jsx("button", { type: "button", className: "btn small", onClick: () => dispatch({ type: "undoAuto", id }), "data-testid": "undo-auto", children: "Undo" })] }), _jsx("ul", { className: "applied-list", children: change.ops.map((op, i) => _jsxs("li", { className: change.reviews?.[i] === "applied" ? "" : "muted", children: [_jsx("span", { "aria-hidden": "true", children: change.reviews?.[i] === "applied" ? (change.undone ? "↺" : "✓") : "–" }), " ", opLabel(op, ctx), change.notes?.[i] && _jsxs("span", { className: "small muted", children: [" \u00B7 ", change.notes[i]] })] }, i)) })] });
}
