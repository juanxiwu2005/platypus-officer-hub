import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { Link } from "react-router-dom";
import { useStore } from "../data/store";
import { cheersOf } from "../data/cheers";
/** Cheers (R1): a cheer notice shows only while its cheer exists and is not withdrawn; otherwise it would open nothing. */
const shown = (s) => {
    const live = new Set(cheersOf(s).cheers.filter(c => !c.withdrawnOn).map(c => c.id));
    return (n) => n.kind !== "cheer" || (!!n.cheerId && live.has(n.cheerId));
};
/**
 * Where a notice opens. A cheer opens its card; the five-step handover's naming notice (no task) has the id
 * `handoff-named:<season>:<roleId>:<recipientId>` (addNotices appends the recipient) and opens that role's page; anything else
 * opens its task.
 */
export function noticeTo(n) {
    if (n.kind === "cheer" && n.cheerId)
        return `/?cheer=${encodeURIComponent(n.cheerId)}`;
    if (!n.id.startsWith("handoff-named:"))
        return `/tasks?node=${encodeURIComponent(n.nodeId)}`;
    const tail = `:${n.recipientId}`;
    if (!n.recipientId || !n.id.endsWith(tail))
        return "/handoff";
    let rest = n.id.slice(0, -tail.length);
    // Saves from before the fix carry the recipient twice (the key already ended with it and addNotices appended it again).
    if (rest.endsWith(tail))
        rest = rest.slice(0, -tail.length);
    const roleId = rest.slice(rest.lastIndexOf(":") + 1);
    return roleId && rest.length > "handoff-named:".length ? `/handoff/${encodeURIComponent(roleId)}` : "/handoff";
}
/** Private updates for the current viewer (shown from the bell in the top bar). */
export function PrivateInbox({ onPick }) {
    const { state, dispatch } = useStore();
    const notices = state.notifications.filter(n => n.recipientId === state.viewerId).filter(shown(state)).slice().reverse();
    return _jsxs("section", { "aria-label": "Private inbox", "data-testid": "private-inbox", className: "inbox", children: [_jsxs("header", { children: [_jsx("b", { children: "Private updates" }), _jsxs("span", { className: "small muted", children: [notices.filter(n => !n.read).length, " unread"] })] }), notices.length ? _jsx("ul", { className: "inbox-list", children: notices.slice(0, 12).map(n => _jsxs("li", { className: n.read ? "read" : "", children: [_jsx(Link, { to: noticeTo(n), "data-testid": n.kind === "cheer" ? "inbox-cheer" : undefined, "data-log-name": n.kind === "cheer" ? "inbox-cheer" : undefined, onClick: () => { if (!n.read)
                                dispatch({ type: "markNoticeRead", id: n.id }); onPick?.(); }, children: n.text }), !n.read && _jsx("button", { type: "button", className: "btn small btn-quiet", onClick: () => dispatch({ type: "markNoticeRead", id: n.id }), children: "Mark read" })] }, n.id)) }) : _jsx("p", { className: "small muted", children: "Nothing new." })] });
}
