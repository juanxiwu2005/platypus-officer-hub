import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useMemo } from "react";
import { useStore } from "../data/store";
import { useRail } from "../components/rail/RailContext";
import { Bts, BtsRow } from "../components/Bts";
import { fmtLong, fmtShort } from "../lib/dates";
import { planReminderDigests } from "./digest";
/** One reminder line. There is no mark column (R-S0 W2: no empty indent), and no "To <name>" when the viewer is the recipient. */
function Row({ x, viewerId, action, note }) {
    const rail = useRail();
    const to = x.recipientName && x.recipientId !== viewerId ? _jsxs(_Fragment, { children: ["To ", _jsx("b", { children: x.recipientName }), " \u00B7 "] }) : null;
    return _jsxs("li", { className: "rq-row rc-row", "data-testid": "rq-row", "data-node": x.nodeId, children: [_jsxs("div", { className: "rq-main rc-main", children: [x.eventName && _jsx("span", { className: "rc-event", children: x.eventName }), x.taskAvailable ? _jsx("button", { type: "button", className: "row-btn", onClick: () => rail.show({ kind: "node", id: x.nodeId }), children: x.taskTitle }) : _jsx("strong", { children: x.taskTitle }), _jsxs("span", { className: "rq-meta", children: [to ?? (!x.recipientName && x.legacy ? "Recipient not recorded · " : ""), _jsx("strong", { children: x.due ? `Task due ${fmtShort(x.due)}` : x.legacy ? "Earlier reminder" : "Task due not set" })] }), note && _jsx("span", { className: "rq-meta", children: note }), x.message && _jsxs("details", { className: "rc-snapshot", children: [_jsx("summary", { children: "Recorded email" }), _jsx("pre", { children: x.message.text })] })] }), action && _jsx("span", { className: "rq-act", children: action })] });
}
export function YourReminders({ q }) {
    const { state, automaticReminders } = useStore();
    const viewerId = state.viewerId;
    const upcoming = q.thisWeek.filter(x => x.recipientId === viewerId);
    const received = q.sent.filter(x => x.recipientId === viewerId);
    // Today's email for the viewer, read from the same rule-engine digest plan the lead's page shows (read-only; one email per person per day).
    const today = useMemo(() => {
        if (q.runtimeState !== "active")
            return [];
        const group = planReminderDigests(state).groups.find(g => g.recipientId === viewerId);
        return group ? group.candidates.map(c => state.nodes.find(n => n.id === c.nodeId)?.title ?? "Earlier task") : [];
    }, [q.runtimeState, state, viewerId]);
    return _jsxs("section", { className: "card rq-section rc-yours", "aria-labelledby": "rq-yours-h", "data-testid": "your-reminders", children: [_jsx("header", { children: _jsx("h2", { id: "rq-yours-h", children: "Your reminders" }) }), _jsx(BtsRow, { children: _jsx(Bts, { label: "Rule engine", children: "Reminders follow each task's dates and go to the person who must act." }) }), q.runtimeState === "invalid" && _jsx("p", { className: "rq-note", children: "The saved reminder plan needs review. No reminders will run." }), automaticReminders.error && _jsx("p", { role: "alert", className: "rq-note", children: "Automatic reminders could not be saved. Please let your president or VP know." }), today.length > 0 && _jsxs("p", { className: "rc-today", "data-testid": "your-today", children: ["Today you get 1 email about: ", today.join(", ")] }), _jsx("h3", { className: "rq-sub", children: "Coming up" }), upcoming.length ? _jsx("ul", { className: "rq-list", children: upcoming.slice(0, 5).map(x => _jsx(Row, { x: x, viewerId: viewerId, note: _jsxs(_Fragment, { children: ["Planned reminder ", fmtLong(x.scheduledOn)] }) }, x.id)) }) : _jsx("p", { className: "rq-empty", children: "Nothing this week." }), _jsx("h3", { className: "rq-sub", children: "Recorded for you" }), received.length ? _jsx("ul", { className: "rq-list", children: received.map(x => _jsx(Row, { x: x, viewerId: viewerId, action: _jsx("span", { className: "rq-tag", children: "Sent" }), note: _jsxs(_Fragment, { children: ["Recorded ", fmtShort(x.sentOn)] }) }, x.id)) }) : _jsx("p", { className: "rq-empty", children: "No recorded reminders yet." })] });
}
