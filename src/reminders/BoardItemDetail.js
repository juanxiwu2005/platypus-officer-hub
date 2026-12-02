import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useStore, useViewer } from "../data/store";
import { isPresident } from "../data/permissions";
import { useRail } from "../components/rail/RailContext";
import { NudgeComposer } from "../components/NudgeComposer";
import { Avatar } from "../components/ui";
import { forecastFor } from "../engine/forecast";
import { fmtShort } from "../lib/dates";
import { TaskProgress } from "../taskDetails/TaskProgress";
import { digestCentre, firstName, reminderCentre, taskReminderSummary } from "./centre";
import { boardItems, isOpenItem, waitingPhrase } from "./board";
import { PersonRow } from "./PersonRow";
import { planTaskPath } from "./planEntry";
import { isReminderRuntime } from "./runtime";
import { setSeen, useSeen } from "./seen";
import "./board.css";
import "./digest-centre.css";
const KIND = {
    mail: "Email", sent: "Email", going: "Email", held: "Email",
    no_owner: "No owner yet", overdue: "Overdue", behind: "Behind schedule", fix: "Needs a fix", waiting: "Waiting on someone", stuck: "Stuck",
};
const DOT = { red: "tb-l-red", amber: "tb-l-amber", green: "tb-l-green" };
/**
 * Details for one tile of the traffic-light board (z1 v4, 2026-12-02), in the layout of Task Details: a small line with the
 * event and the situation, the title, one line with the date and the owner, one or two buttons, then History, collapsed.
 * Previous / Next walk every item on the board. Nothing here sends without its own Send button.
 */
export default function BoardItemDetail({ id }) {
    const { state, tryDispatch, getState, persistenceFailed } = useStore();
    const { person } = useViewer();
    const rail = useRail();
    const seen = useSeen();
    const q = useMemo(() => reminderCentre(state), [state]);
    const dc = useMemo(() => digestCentre(state, q), [state, q]);
    const forecast = useMemo(() => forecastFor(state), [state]);
    const items = useMemo(() => boardItems(state, q, dc, seen), [state, q, dc, seen]);
    // An email that was just sent moves to green; its Details follow it.
    const live = items.find(x => x.id === id) ?? (id.startsWith("mail:") ? items.find(x => x.id === `sent:${id.slice(5)}`) : undefined);
    const last = useRef(live);
    if (live)
        last.current = live;
    const item = live ?? last.current;
    const index = item ? items.findIndex(x => x.id === item.id) : -1;
    const lastIndex = useRef(index);
    if (index >= 0)
        lastIndex.current = index;
    const [composing, setComposing] = useState(false);
    const [note, setNote] = useState("");
    const [acted, setActed] = useState(false);
    useEffect(() => { setComposing(false); setNote(""); setActed(false); }, [id]);
    if (!item)
        return _jsx("div", { className: "bd", children: _jsx("p", { className: "muted", children: "This item is no longer on the board." }) });
    const node = item.nodeId ? state.nodes.find(n => n.id === item.nodeId) : undefined;
    const event = node?.eventId ? state.events.find(e => e.id === node.eventId) : undefined;
    const owner = node?.ownerId ? state.people.find(p => p.id === node.ownerId) ?? null : null;
    const recipient = item.recipientId ? dc.people.find(p => p.recipientId === item.recipientId) : undefined;
    const mail = !node;
    const go = (to) => { const next = items[to]; if (next)
        rail.show({ kind: "reminderItem", id: next.id }); };
    const at = index >= 0 ? index : lastIndex.current;
    const seenNow = !!item.seenKey && !isOpenItem(item, seen);
    const markSeen = (on) => { if (item.seenKey) {
        setSeen(item.seenKey, on);
        setActed(on);
    } };
    const planPath = node ? node.eventId ? planTaskPath(node.eventId, node.id) : `/tasks?node=${encodeURIComponent(node.id)}` : null;
    const summary = node ? taskReminderSummary(state, node.id) : null;
    // The owner's email for today, when this task is already in it (one email per person per day).
    const ownerPerson = node?.ownerId ? dc.people.find(p => p.recipientId === node.ownerId) : undefined;
    const inToday = !!ownerPerson?.group?.candidates.some(c => c.nodeId === node.id);
    const sentToday = !!ownerPerson?.sent?.nodeIds.includes(node?.id ?? "");
    const canRemind = q.mode !== "auto_email" && (inToday || !!summary?.canPrepare);
    const first = owner ? firstName(owner.name) : "";
    const remindNote = sentToday ? `${first} was emailed about it today.`
        : inToday && q.mode === "auto_email" ? `Platypus emails ${first} about it today.`
            : !canRemind ? summary?.explanation ?? "" : "";
    const canChooseWaiting = isPresident(state) || node?.ownerId === state.viewerId;
    const reviewLegacy = () => {
        if (!node)
            return;
        const saved = tryDispatch({ type: "reviewLegacyReminder", nodeId: node.id });
        const runtime = getState().reminderRuntime;
        setNote(saved && isReminderRuntime(runtime) && !runtime.legacyUnresolvedNodeIds?.includes(node.id)
            ? "Reminders on again."
            : "This review was not saved. Check the current assignment and browser saving.");
    };
    const remindButton = (primary) => _jsxs("button", { type: "button", className: `btn small${primary ? " btn-primary" : " btn-quiet"}`, "data-testid": "board-remind", onClick: () => setComposing(true), children: ["Remind ", first, " now"] });
    const seenLink = (primary) => _jsx("button", { type: "button", className: `btn small${primary ? " btn-primary" : " btn-quiet"}`, "data-testid": "board-seen", onClick: () => markSeen(true), children: "Mark as seen" });
    const planLink = planPath && _jsx(Link, { className: "btn btn-quiet small", to: planPath, children: "Open in Plan" });
    const composer = composing && node && _jsx("div", { className: "bd-nudge", "data-testid": "board-composer", children: inToday && ownerPerson
            ? _jsxs(_Fragment, { children: [_jsxs("p", { className: "small muted", children: ["Added to ", first, "'s email today."] }), _jsx("ul", { className: "dg-list", children: _jsx(PersonRow, { p: ownerPerson, mode: q.mode, forecast: forecast, sendingAll: false, standalone: true, onSent: text => { setNote(text); setActed(true); setComposing(false); } }) }), _jsx("button", { type: "button", className: "btn btn-quiet small", onClick: () => setComposing(false), children: "Cancel" })] })
            : _jsx(NudgeComposer, { nodeId: node.id, onClose: () => setComposing(false) }) });
    let control = null;
    if (mail && recipient)
        control = _jsx("ul", { className: "dg-list", children: _jsx(PersonRow, { p: recipient, mode: q.mode, forecast: forecast, sendingAll: false, standalone: true, onSent: text => { setNote(text); setActed(true); } }) });
    else if (node && seenNow)
        control = _jsxs("div", { className: "bd-ctl", children: [_jsx("p", { className: "bd-ok", children: "\u2713 Marked as seen." }), _jsxs("div", { className: "bd-links", children: [_jsx("button", { type: "button", className: "btn btn-quiet small", onClick: () => markSeen(false), children: "Undo" }), planLink] })] });
    else if (node && item.kind === "no_owner")
        control = _jsxs("div", { className: "bd-ctl", children: [_jsx(TaskProgress, { node: node, actorId: person.id }, `${node.id}:${node.ownerVersion ?? 0}`), _jsx("div", { className: "bd-links", children: planLink })] });
    else if (node && (item.kind === "overdue" || item.kind === "behind"))
        control = _jsxs("div", { className: "bd-ctl", children: [composer || _jsxs(_Fragment, { children: [canRemind && remindButton(true), remindNote && _jsx("p", { className: "small muted", "data-testid": "board-remind-note", children: remindNote })] }), _jsxs("div", { className: "bd-links", children: [seenLink(false), planLink] })] });
    else if (node && (item.kind === "waiting" || item.kind === "stuck"))
        control = _jsxs("div", { className: "bd-ctl", children: [composer || seenLink(true), _jsxs("div", { className: "bd-links", children: [!composing && canRemind && remindButton(false), item.blockedReason === "unresolved_waiting" && canChooseWaiting && _jsx("button", { type: "button", className: "btn btn-quiet small", onClick: () => rail.show({ kind: "task", id: node.id, reply: "waiting" }), children: "Choose who it waits on" }), planLink] })] });
    else if (node && item.kind === "fix")
        control = _jsxs("div", { className: "bd-ctl", children: [_jsx("p", { className: "small", children: q.blocked.find(b => b.nodeId === node.id)?.explanation ?? "Review this task." }), item.blockedReason === "legacy_history"
                    ? _jsx("button", { type: "button", className: "btn btn-primary small", disabled: persistenceFailed, onClick: reviewLegacy, children: "I checked \u00B7 allow future reminders" })
                    : _jsx("button", { type: "button", className: "btn btn-primary small", onClick: () => rail.show({ kind: "node", id: node.id }), children: "Open task" }), _jsx("div", { className: "bd-links", children: planLink })] });
    const history = historyOf(state, item, summary);
    const lastSent = history.find(h => h.sent)?.on;
    return _jsxs("div", { className: "bd", "data-testid": "board-detail", "data-item": item.id, children: [_jsxs("div", { className: "bd-main", children: [_jsxs("p", { className: "bd-eyebrow", children: [_jsx("i", { className: DOT[item.band], "aria-hidden": "true" }), mail ? `${KIND[item.kind]} · ${item.group}` : `${event?.name ?? "Club task"} · ${KIND[item.kind]}`] }), _jsx("h2", { className: "bd-title", children: mail ? `Email to ${item.title}` : item.title }), _jsxs("div", { className: "bd-meta", children: [node && _jsx(MetaDate, { item: item, node: node, state: state }), mail && recipient && _jsxs("span", { children: [recipient.tasks.length, " task", recipient.tasks.length === 1 ? "" : "s"] }), _jsxs("span", { className: "who", children: [_jsx(Avatar, { name: mail ? item.title : owner?.name ?? null, size: "sm" }), mail ? item.title : owner?.name ?? "No owner yet"] })] }), control, _jsx("p", { className: "small good-text", role: "status", children: note }), _jsxs("details", { className: "bd-hist", "data-testid": "board-history", children: [_jsxs("summary", { children: ["History (", history.length, ")", lastSent && _jsxs("span", { className: "muted", children: [" \u00B7 last reminder ", fmtShort(lastSent)] })] }), history.length ? _jsx("ol", { children: history.map((h, i) => _jsxs("li", { children: [_jsx("span", { children: fmtShort(h.on) }), h.text] }, `${h.on}:${i}`)) }) : _jsx("p", { className: "small muted", children: "No reminders yet." })] })] }), _jsxs("div", { className: "bd-foot", children: [_jsx("button", { type: "button", className: "btn small", "aria-label": "Previous item", disabled: at <= 0, onClick: () => go(at - 1), children: "\u2039" }), _jsx("span", { children: index >= 0 ? `${index + 1} of ${items.length}` : `${items.length} on the board` }), _jsx("button", { type: "button", className: `btn small${acted ? " btn-primary" : ""}`, "data-testid": "board-next", disabled: at >= items.length - 1 && index >= 0, onClick: () => go(index >= 0 ? at + 1 : Math.min(at, items.length - 1)), children: "Next \u203A" })] })] });
}
function MetaDate({ item, node, state }) {
    if (item.kind === "behind" && node.latestStart)
        return _jsxs("span", { children: ["Start by ", _jsx("b", { children: fmtShort(node.latestStart) })] });
    if (item.kind === "waiting") {
        const on = node.waitingOnPersonId ? state.people.find(p => p.id === node.waitingOnPersonId)?.name : waitingPhrase(node.waitingOn);
        return _jsxs("span", { children: ["Waiting on ", _jsx("b", { children: on || "someone not named yet" })] });
    }
    if (item.kind === "stuck")
        return _jsxs("span", { children: ["Asked for help", node.clubDeadline && _jsxs(_Fragment, { children: [" \u00B7 due ", _jsx("b", { children: fmtShort(node.clubDeadline) })] })] });
    return node.clubDeadline ? _jsxs("span", { children: ["Due ", _jsx("b", { children: fmtShort(node.clubDeadline) })] }) : _jsx("span", { children: "No due date" });
}
/** Reminders recorded for this task, or this person's emails; newest first. */
function historyOf(state, item, summary) {
    const lines = [];
    if (item.nodeId && summary) {
        for (const r of summary.history)
            if (r.sentOn)
                lines.push({ on: r.sentOn, sent: true, text: `Reminder to ${r.recipientName ?? "an earlier recipient"}` });
    }
    else if (item.recipientId && isReminderRuntime(state.reminderRuntime)) {
        for (const d of state.reminderRuntime.digests ?? [])
            if (d.recipientId === item.recipientId)
                lines.push({ on: d.sentOn, sent: true, text: `Email with ${d.nodeIds.length} task${d.nodeIds.length === 1 ? "" : "s"}` });
    }
    return lines.sort((a, b) => b.on.localeCompare(a.on)).slice(0, 12);
}
