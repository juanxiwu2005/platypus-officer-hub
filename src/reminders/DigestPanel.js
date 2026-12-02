import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useStore } from "../data/store";
import { railBesidePage, useRail } from "../components/rail/RailContext";
import { fmtLong, fmtShort } from "../lib/dates";
import { digestCentre, firstName, personRowPath, reminderCentre } from "./centre";
import { isReminderRuntime } from "./runtime";
import "./digest-centre.css";
/**
 * Step 0 (2026-11-27): the rail keeps History only. The former per-person email panel with its own Send & next and Skip was a
 * second send flow; Follow up now opens that person's row on the home page, where the email and its one action already are.
 */
/** Recorded emails (one row per person email), replies and people with no reply yet. */
export function ReminderHistoryPanel() {
    const { state, persistenceFailed } = useStore();
    const rail = useRail();
    const navigate = useNavigate();
    const q = useMemo(() => reminderCentre(state), [state]);
    const centre = useMemo(() => digestCentre(state, q), [state, q]);
    const runtime = isReminderRuntime(state.reminderRuntime) ? state.reminderRuntime : null;
    const digests = [...(runtime?.digests ?? [])].reverse();
    const single = q.sent.filter(x => !x.digestId);
    const titleOf = (digestId, nodeId) => runtime?.deliveries.find(d => d.digestId === digestId && d.nodeId === nodeId)?.taskTitle
        ?? state.nodes.find(n => n.id === nodeId)?.title ?? "Earlier task";
    /** The person's row on the home page when today's email has the follow-up; otherwise the task. A covering rail closes so the row shows. */
    const followUp = (x) => {
        if (!x.candidateId || !x.recipientId || !centre.groups.some(g => g.recipientId === x.recipientId)) {
            rail.show({ kind: "node", id: x.nodeId });
            return;
        }
        navigate(personRowPath(x.recipientId));
        if (!railBesidePage())
            rail.closeDetail();
    };
    const heading = useRef(null);
    useEffect(() => { heading.current?.focus(); }, []);
    const total = digests.length + single.length;
    return _jsxs("section", { className: "panel dg-panel dg-history", "aria-labelledby": "dg-history-h", "data-testid": "reminder-history", children: [_jsx("h2", { id: "dg-history-h", ref: heading, tabIndex: -1, children: "History" }), total > 0 && _jsxs("section", { "aria-labelledby": "dg-sent-h", "data-testid": "rq-sent", children: [_jsxs("h3", { id: "dg-sent-h", children: ["Recorded ", _jsx("span", { className: "dg-n", children: total })] }), _jsxs("ul", { className: "dg-hist-list", children: [digests.map(d => _jsxs("li", { className: "dg-hist", "data-testid": "rq-row", "data-digest": d.id, children: [_jsxs("span", { className: "dg-hist-line", children: ["To ", _jsx("b", { children: firstName(d.recipientName) }), " \u00B7 ", d.nodeIds.length, " task", d.nodeIds.length === 1 ? "" : "s", " \u00B7 ", fmtLong(d.sentOn), d.edited && _jsxs(_Fragment, { children: [" ", _jsx("span", { className: "rq-tag", "data-testid": "rq-edited", children: "Edited" })] })] }), _jsxs("details", { className: "rc-snapshot", children: [_jsx("summary", { children: "Recorded email" }), _jsx("ul", { className: "dg-hist-tasks", children: d.nodeIds.map(id => _jsx("li", { "data-node": id, children: titleOf(d.id, id) }, id)) }), _jsx("pre", { children: d.text })] })] }, d.id)), single.map(x => _jsxs("li", { className: "dg-hist", "data-testid": "rq-row", "data-node": x.nodeId, children: [_jsxs("span", { className: "dg-hist-line", children: [_jsx("b", { children: x.taskTitle }), " \u00B7 ", x.recipientName ? _jsxs(_Fragment, { children: ["To ", x.recipientName] }) : x.legacy ? "Recipient not recorded" : "Earlier reminder", " \u00B7 ", fmtShort(x.sentOn), " ", _jsx("span", { className: "rq-tag", children: "Sent" })] }), _jsx("span", { className: "dg-hist-note", children: x.explanation }), x.message && _jsxs("details", { className: "rc-snapshot", children: [_jsx("summary", { children: "Recorded email" }), _jsx("pre", { children: x.message.text })] })] }, x.id))] })] }), q.replies.length > 0 && _jsxs("section", { "aria-labelledby": "dg-replies-h", "data-testid": "rq-replies", children: [_jsxs("h3", { id: "dg-replies-h", children: ["Replied ", _jsx("span", { className: "dg-n", children: q.replies.length })] }), _jsx("ul", { className: "dg-hist-list", children: q.replies.map(x => _jsx("li", { className: "dg-hist", "data-testid": "rq-row", "data-node": x.nodeId, children: _jsxs("span", { className: "dg-hist-line", children: [_jsx("b", { children: x.taskTitle }), " \u00B7 ", x.recipientName, " \u00B7 ", _jsx("span", { className: "rq-reply", children: x.reply })] }) }, x.id)) })] }), q.noReply.length > 0 && _jsxs("section", { "aria-labelledby": "dg-wait-h", "data-testid": "rq-no-reply", children: [_jsxs("h3", { id: "dg-wait-h", children: ["No reply ", _jsx("span", { className: "dg-n", children: q.noReply.length })] }), _jsx("ul", { className: "dg-hist-list", children: q.noReply.map(x => _jsxs("li", { className: "dg-hist dg-hist-act", "data-testid": "rq-row", "data-node": x.nodeId, children: [_jsxs("span", { className: "dg-hist-line", children: [_jsx("b", { children: x.taskTitle }), " \u00B7 ", x.recipientName, " \u00B7 No reply \u00B7 ", x.days, " days", !x.candidateId && x.blockedReason && _jsxs(_Fragment, { children: [" \u00B7 ", x.blockedReason] })] }), _jsx("button", { type: "button", className: "btn small", disabled: persistenceFailed || !x.taskAvailable, onClick: () => followUp(x), children: x.candidateId ? "Follow up" : "Review task" })] }, x.id)) })] }), !total && !q.replies.length && !q.noReply.length && _jsx("p", { className: "small muted", children: "No recorded reminders yet." })] });
}
