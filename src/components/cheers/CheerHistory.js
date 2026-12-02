import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId, useState } from "react";
import { useStore } from "../../data/store";
import { visibleCheers } from "../../data/cheers";
import { givenThisTerm, receivedThisTerm } from "../../data/cheerViews";
import { addDays, fmtLong } from "../../lib/dates";
import { CheerDialog } from "./CheerDialog";
import { CheerRow } from "./CheerRow";
import { canSeeEmail, EmailText, EmailToggle } from "./CheerEmail";
import { directionOf, fmtPoints, mondayOf } from "./shared";
const FILTERS = [{ key: "all", label: "All" }, { key: "in", label: "Received" }, { key: "out", label: "Sent" }, { key: "cc", label: "Shared with you" }];
/**
 * F3 (R1; R1.1): the viewer's cheers history. Only cheers the viewer is in (`visibleCheers`): sent and received ones grouped by
 * demo week, then those a sender let the viewer know of under "Shared with you" (their points are not the viewer's). Each cheer
 * the viewer sent or received has a small "Email" link that shows the email its recipients got. Cheers cannot be withdrawn (§8.7).
 */
export default function CheerHistory({ onClose }) {
    const { state } = useStore();
    const viewer = state.viewerId;
    const ids = useId();
    const [filter, setFilter] = useState("all");
    const [email, setEmail] = useState(null);
    const all = visibleCheers(state, viewer);
    const hasShared = all.some(c => directionOf(c, viewer) === "cc");
    const list = all.filter(c => filter === "all" || directionOf(c, viewer) === filter);
    const own = list.filter(c => directionOf(c, viewer) !== "cc"), shared = list.filter(c => directionOf(c, viewer) === "cc");
    const thisWeek = mondayOf(state.today), lastWeek = addDays(thisWeek, -7);
    const groups = [
        { label: "This week", items: own.filter(c => c.on >= thisWeek) },
        { label: "Last week", items: own.filter(c => c.on < thisWeek && c.on >= lastWeek) },
        { label: "Earlier", items: own.filter(c => c.on < lastWeek) },
        { label: "Shared with you", items: shared },
    ].filter(g => g.items.length);
    const row = (c) => {
        const panel = `${ids}-mail-${c.id}`, open = email === c.id;
        const can = canSeeEmail(c, viewer);
        return _jsx(CheerRow, { s: state, c: c, viewerId: viewer, withTask: true, date: fmtLong(c.on), action: can ? _jsx(EmailToggle, { open: open, controls: panel, onToggle: () => setEmail(open ? null : c.id) }) : undefined, extra: can && open ? _jsx(EmailText, { s: state, c: c, viewerId: viewer, id: panel }) : undefined }, c.id);
    };
    return _jsxs(CheerDialog, { labelledBy: "ch-history-h", onClose: onClose, testId: "cheer-history-dialog", children: [_jsxs("div", { className: "ch-mh", children: [_jsx("h2", { id: "ch-history-h", children: "Cheers history" }), _jsx("button", { type: "button", className: "btn btn-quiet icon-btn ch-x", "aria-label": "Close history", onClick: onClose, children: "\u2715" })] }), _jsxs("div", { className: "ch-stats", children: [_jsxs("div", { className: "ch-stat", children: [_jsx("b", { children: fmtPoints(receivedThisTerm(state, viewer)) }), _jsx("span", { children: "received this term" })] }), _jsxs("div", { className: "ch-stat", children: [_jsx("b", { children: fmtPoints(givenThisTerm(state, viewer)) }), _jsx("span", { children: "given this term" })] })] }), _jsx("div", { className: "ch-seg", role: "group", "aria-label": "Show", children: FILTERS.filter(f => f.key !== "cc" || hasShared).map(f => _jsx("button", { type: "button", className: `chip${filter === f.key ? " on" : ""}`, "aria-pressed": filter === f.key, onClick: () => setFilter(f.key), children: f.label }, f.key)) }), groups.length ? groups.map(g => _jsxs("section", { "aria-label": g.label, children: [_jsx("h3", { className: "ch-group", children: g.label }), _jsx("ul", { className: "ch-feed", children: g.items.map(row) })] }, g.label)) : _jsx("p", { className: "small muted", children: "Nothing here yet." })] });
}
