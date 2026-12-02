import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useLocation, useSearchParams } from "react-router-dom";
import { useSchedule, useStore, useViewer } from "../data/store";
import { PageHead } from "../components/Page";
import { Bts, BtsTr } from "../components/Bts";
import { useRail } from "../components/rail/RailContext";
import { FollowupPanel } from "../components/FollowupPanel";
import { addDays, daysBetween, fmtShort } from "../lib/dates";
import { inMyTasks, isInTaskHorizon } from "../data/myWork";
import { newTaskNotice } from "../data/board";
import { Avatar, Empty } from "../components/ui";
import { canLead } from "../data/changeReview";
import { isOfficer, officers } from "../data/permissions";
import { TaskTypeIcon } from "../components/TaskTypeIcon";
import { defaultTaskDue } from "../engine/taskDates";
import { TaskDueFields } from "../components/rail/TaskFields";
import { isClubTask, linkableEvents, linkBranch, linkError, taskKind } from "../data/clubTasks";
import { planTaskPath, resolvePlanEntry } from "../reminders/planEntry";
import { useTaskAccess } from "../reminders/useTaskAccess";
/** The Tasks page is an action horizon, not the whole semester's project plan (src/data/myWork.ts). */
export { isInTaskHorizon };
export default function Tasks() {
    const { state, dispatch } = useStore();
    const { person } = useViewer();
    const rail = useRail();
    const [params] = useSearchParams();
    const access = useTaskAccess(params.get("access") ?? "");
    const entry = resolvePlanEntry(state, params, access.grant, access.checking, "tasks");
    const location = useLocation();
    const [scope, setScope] = useState("mine");
    const [notice, setNotice] = useState("");
    // FB-5: the last task the page-head form created, so the notice can offer Undo (the same undo as the Ask form).
    const [undoId, setUndoId] = useState(null);
    const [creating, setCreating] = useState(false);
    const [kind, setKind] = useState("all");
    // The task just given to someone else: ask once whether to email them (Juanxi, 2026-11-28).
    const [emailAsk, setEmailAsk] = useState(null);
    const linked = params.get("node");
    useEffect(() => { if (!params.has("access") && linked && state.nodes.some(n => n.id === linked))
        rail.show({ kind: "task", id: linked, reply: params.get("reply") }); }, [linked, params.get("reply"), location.key]);
    useEffect(() => { if (!notice)
        return; const t = setTimeout(() => { setNotice(""); setUndoId(null); }, undoId ? 8000 : 3200); return () => clearTimeout(t); }, [notice, undoId]);
    const say = (text) => { setUndoId(null); setNotice(text); };
    // "My tasks" is the same list the Plan badge counts (src/data/myWork.ts): mine, tasks a teammate is waiting on me for,
    // and, for the president or VP, open work with no owner yet.
    const visible = state.nodes.filter(n => scope === "team" ? isInTaskHorizon(n, state.today) : inMyTasks(state, n, person.id)).filter(n => kind === "all" || taskKind(n) === kind);
    if (params.has("access")) {
        if (entry.checking)
            return _jsx("p", { role: "status", children: "Opening task\u2026" });
        if (entry.error || !entry.node)
            return _jsxs("section", { className: "card", children: [_jsx("h1", { children: "Check your task link" }), _jsx("p", { role: "alert", children: entry.error ?? "This task is unavailable." }), _jsx(Link, { to: "/events", children: "Open Plan" })] });
        return _jsx(Navigate, { to: planTaskPath(state.events.find(event => event.id === entry.node.eventId)?.id, entry.node.id, params.get("access"), entry.origin?.id), replace: true });
    }
    return _jsxs(_Fragment, { children: [_jsx(PageHead, { path: "/tasks", actions: _jsxs(_Fragment, { children: [_jsxs("select", { className: "select", "aria-label": "Task scope", value: scope, onChange: e => setScope(e.target.value), children: [_jsx("option", { value: "mine", children: "My tasks" }), _jsx("option", { value: "team", children: "Team tasks" })] }), _jsxs("select", { className: "select", "aria-label": "Task type", value: kind, onChange: e => setKind(e.target.value), children: [_jsx("option", { value: "all", children: "All types" }), _jsx("option", { value: "club", children: "Club tasks" }), _jsx("option", { value: "event", children: "Event tasks" })] }), _jsx(NewTask, { open: creating, onOpen: () => setCreating(true) })] }) }), creating && _jsx(NewTaskForm, { onClose: () => setCreating(false), onCreated: (text, id, nodeId, ownerId) => { setNotice(text); setUndoId(id); if (ownerId && ownerId !== state.viewerId)
                    setEmailAsk(nodeId); } }), emailAsk && _jsx(EmailAsk, { nodeId: emailAsk, onDone: sent => { setEmailAsk(null); if (sent)
                    setNotice(text => `${text} ${sent}`.trim()); } }), notice && _jsxs("p", { className: "board-notice", role: "status", children: [notice, undoId && _jsx("button", { type: "button", className: "link", "data-testid": "new-task-undo", onClick: () => { dispatch({ type: "undoAuto", id: undoId }); say("Task removed."); }, children: "Undo" })] }), _jsx(TaskTable, { nodes: visible, showOwner: scope === "team" }), _jsx(FollowupPanel, {})] });
}
/**
 * "+ New task" in the page head (FB-5). It opens the small form below the head; incoming and
 * former officers viewed as can read but not create (store.tsx READ_ONLY_OK), so for them it is off and says why.
 */
function NewTask({ open, onOpen }) {
    const { state } = useStore();
    const readOnly = state.people.some(p => p.id === state.viewerId && !isOfficer(p));
    return _jsxs("span", { className: "new-task", children: [_jsx("button", { type: "button", className: "btn btn-primary", "data-testid": "new-task", "aria-expanded": open, "aria-controls": "new-task-form", disabled: readOnly, "aria-describedby": readOnly ? "new-task-why" : undefined, onClick: () => { if (open)
                    document.getElementById("new-task-name")?.focus();
                else
                    onOpen(); }, children: "+ New task" }), readOnly && _jsx("span", { className: "small muted", id: "new-task-why", children: "Only current officers can add tasks." })] });
}
const ANYONE = "__anyone";
/**
 * The page-head form (FB-5, M2b rules): Task name, Assign to, Due. For yourself it is To do at once; for someone else it
 * waits in Not claimed until they press "I've got it", and they get a notice; "Anyone" (president or VP) has no owner.
 * The one date is the task's due date, from the rule engine's default (AGENTS.md rule 3); it goes through createTasks.
 */
function NewTaskForm({ onClose, onCreated }) {
    const { state, dispatch } = useStore();
    const lead = canLead(state);
    const [title, setTitle] = useState("");
    const [assignee, setAssignee] = useState(state.viewerId);
    const [due, setDue] = useState(() => defaultTaskDue(state));
    const [eventId, setEventId] = useState("");
    const [error, setError] = useState("");
    const others = officers(state).filter(p => p.id !== state.viewerId);
    const events = linkableEvents(state);
    const event = events.find(e => e.id === eventId);
    const ownerId = assignee === ANYONE ? null : assignee;
    const branch = event ? linkBranch(state, event, ownerId) : null;
    const owner = state.people.find(p => p.id === ownerId);
    const opener = useRef(null);
    useEffect(() => { opener.current = document.querySelector("[data-testid=new-task]"); }, []);
    const close = () => { onClose(); setTimeout(() => opener.current?.focus(), 0); };
    return _jsxs("form", { id: "new-task-form", className: "card new-task-form", "data-testid": "new-task-form", autoComplete: "off", "aria-label": "New task", onKeyDown: e => { if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            close();
        } }, onSubmit: e => {
            e.preventDefault();
            const name = title.trim();
            if (!name)
                return setError("Give the task a name.");
            if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due < state.today)
                return setError("Pick a due date from today on.");
            const linkProblem = eventId ? linkError(state, eventId, due) : null;
            if (linkProblem)
                return setError(linkProblem);
            const id = `tasks-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            dispatch({ type: "createTasks", id, sentence: name, tasks: [{ title: name, ownerId, eventId: null, ...(event ? { link: { eventId: event.id, branchId: branch?.branchId ?? "event-lead", order: branch?.order ?? 0, ...(branch?.teamId ? { teamId: branch.teamId } : {}) } } : {}) }], date: due, buffered: false, source: "Added on the Tasks page" });
            onCreated(newTaskNotice(state, ownerId), id, `${id}:0`, ownerId);
            close();
        }, children: [_jsxs("label", { className: "new-task-name", children: ["Task name", _jsx("input", { id: "new-task-name", autoFocus: true, value: title, maxLength: 100, placeholder: "e.g. Order name tags", "aria-label": "New task name", onChange: e => { setTitle(e.target.value); setError(""); } })] }), _jsxs("label", { children: ["Assign to", _jsxs("select", { "aria-label": "Assign to", value: assignee, onChange: e => setAssignee(e.target.value), children: [_jsx("option", { value: state.viewerId, children: "Me" }), others.map(p => _jsx("option", { value: p.id, children: p.name }, p.id)), lead && _jsx("option", { value: ANYONE, children: "Anyone (open)" })] })] }), _jsxs("div", { className: "new-task-due", children: [_jsx(TaskDueFields, { due: due, onDue: d => { setDue(d); setError(""); } }), _jsx("div", { className: "new-task-quick ctl-row ctl-sm", role: "group", "aria-label": "Quick due dates", children: [3, 5, 7].map(days => {
                            const date = addDays(state.today, days);
                            return _jsxs("button", { type: "button", className: "btn", "aria-pressed": due === date, disabled: !!event && date >= event.date, onClick: () => { setDue(date); setError(""); }, children: ["In ", days, " days"] }, days);
                        }) })] }), lead && _jsxs(_Fragment, { children: [_jsxs("label", { className: "new-task-link", children: ["Event (optional)", _jsxs("select", { "aria-label": "Link to an event", value: eventId, onChange: e => { setEventId(e.target.value); setError(""); }, children: [_jsx("option", { value: "", children: "None" }), events.map(e => _jsxs("option", { value: e.id, children: [e.name, " \u00B7 ", fmtShort(e.date)] }, e.id))] })] }), event && _jsxs("p", { className: "new-task-link-note small muted", "data-testid": "new-task-link-note", children: ["Also added to ", owner ? `${owner.name.split(" ")[0]}'s` : "the", " ", _jsx("b", { children: branch?.title ?? "event" }), " branch."] })] }), error && _jsx("p", { className: "small late-text", role: "alert", children: error }), _jsxs("div", { className: "new-task-buttons", children: [_jsx("button", { className: "btn btn-primary", type: "submit", children: "Add" }), _jsx("button", { className: "btn", type: "button", onClick: close, children: "Cancel" })] })] });
}
/**
 * The task table (Juanxi, 2026-12-02): Event tasks, one subgroup per event, then Club tasks, then a folded "Done (N)".
 * No Status column: an open task is in progress until it is submitted; a small chip marks the only states worth seeing
 * (waiting on someone, waiting on you, needs help, no owner). Fixed column widths, so nothing moves when a task changes,
 * and each group runs by due date. Owner and due are read-only here; a row opens Task Details, whose Edit changes them (S3).
 */
function TaskTable({ nodes, showOwner }) {
    const { state } = useStore();
    const sched = useSchedule();
    const rail = useRail();
    const [toggled, setToggled] = useState({});
    const [doneOpen, setDoneOpen] = useState(false);
    const byDue = (a, b) => (a.clubDeadline ?? "9999").localeCompare(b.clubDeadline ?? "9999") || (a.latestStart ?? "9999").localeCompare(b.latestStart ?? "9999") || a.id.localeCompare(b.id);
    const open = nodes.filter(n => n.status !== "done").sort(byDue);
    const done = nodes.filter(n => n.status === "done").sort((a, b) => (b.completedOn ?? b.lastUpdate ?? "").localeCompare(a.completedOn ?? a.lastUpdate ?? "") || a.id.localeCompare(b.id));
    const eventGroups = state.events.map(e => ({ id: e.id, name: e.name, rows: open.filter(n => n.eventId === e.id && !isClubTask(n)) })).filter(g => g.rows.length);
    const clubGroup = { id: "", name: "Club tasks", rows: open.filter(n => isClubTask(n)) };
    // Groups whose work is all more than three weeks away start folded, like monday's collapsed groups.
    const folded = (g) => toggled[g.id] ?? g.rows.every(n => n.latestStart && daysBetween(state.today, n.latestStart) > 21);
    const cols = showOwner ? 3 : 2;
    const row = (n, nested = false) => {
        const late = n.status !== "done" && n.clubDeadline && n.clubDeadline < state.today;
        const chip = taskChip(state, n);
        return [_jsxs("tr", { "data-testid": "task-card", className: nested ? "task-row-nested" : undefined, children: [_jsxs("td", { children: [_jsxs("button", { type: "button", className: "row-btn task-title", onClick: () => rail.show({ kind: "task", id: n.id }), children: [_jsx(TaskTypeIcon, { node: n }), _jsx("span", { children: n.title })] }), n.clubTask && n.eventId && _jsx("span", { className: "task-link-tag small muted", children: state.events.find(e => e.id === n.eventId)?.name }), chip && _jsx("span", { className: `task-chip task-chip-${chip.tone}`, "data-testid": "task-chip", children: chip.text })] }), showOwner && _jsx("td", { children: _jsxs("span", { className: "who", children: [_jsx(Avatar, { name: state.people.find(p => p.id === n.ownerId)?.name, size: "sm" }), state.people.find(p => p.id === n.ownerId)?.name.split(" ")[0] ?? ""] }) }), _jsx("td", { className: late ? "late-text" : "", children: _jsx("span", { className: "small nowrap", children: n.clubDeadline ? fmtShort(n.clubDeadline) : "" }) })] }, n.id), _jsx(BtsTr, { cols: cols, children: _jsx(Bts, { label: "Rule engine", children: sched.nodes[n.id]?.explain.club }) }, `${n.id}-bts`)];
    };
    const group = (g, nested) => [
        _jsx("tr", { className: `group${nested ? " group-nested" : " group-section"}`, children: _jsx("td", { colSpan: cols, children: _jsxs("button", { type: "button", className: "group-btn", "aria-expanded": !folded(g), onClick: () => setToggled({ ...toggled, [g.id]: folded(g) ? false : true }), children: [_jsx("span", { className: "caret", "aria-hidden": "true", children: folded(g) ? "▸" : "▾" }), g.name, _jsx("span", { className: "count", children: g.rows.length })] }) }) }, `g-${g.id}`),
        ...(folded(g) ? [] : g.rows).flatMap(n => row(n, nested)),
    ];
    return _jsxs("section", { className: "card tbl-wrap", "data-testid": "my-tasks", children: [_jsxs("table", { className: "tbl task-tbl", children: [_jsxs("colgroup", { children: [_jsx("col", {}), showOwner && _jsx("col", { className: "task-col-owner" }), _jsx("col", { className: "task-col-due" })] }), _jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Task" }), showOwner && _jsx("th", { children: "Owner" }), _jsx("th", { children: "Due" })] }) }), eventGroups.length > 0 && _jsxs("tbody", { "data-testid": "event-tasks", children: [_jsx("tr", { className: "task-section", children: _jsx("th", { scope: "rowgroup", colSpan: cols, children: "Event tasks" }) }), eventGroups.flatMap(g => group(g, true))] }), clubGroup.rows.length > 0 && _jsx("tbody", { "data-testid": "club-tasks", children: group(clubGroup, false) }), done.length > 0 && _jsxs("tbody", { "data-testid": "done-tasks", children: [_jsx("tr", { className: "group", children: _jsx("td", { colSpan: cols, children: _jsxs("button", { type: "button", className: "group-btn", "data-testid": "done-group", "aria-expanded": doneOpen, onClick: () => setDoneOpen(!doneOpen), children: [_jsx("span", { className: "caret", "aria-hidden": "true", children: doneOpen ? "▾" : "▸" }), "Done (", done.length, ")"] }) }) }), doneOpen && done.flatMap(n => row(n))] })] }), !open.length && _jsx(Empty, { children: "Nothing open." })] });
}
/** The one chip a table row may carry (Juanxi, 2026-12-02). Stored statuses are unchanged; To do and Working on it show nothing. */
export function taskChip(state, n) {
    const first = (id) => state.people.find(p => p.id === id)?.name.split(" ")[0];
    if (n.status === "unclaimed")
        return { text: n.ownerId ? "Not claimed" : "No owner", tone: "open" };
    if (n.status === "blocked")
        return { text: "Needs help", tone: "help" };
    if (n.status !== "waiting")
        return null;
    if (n.waitingOnPersonId && n.waitingOnPersonId === state.viewerId && n.ownerId !== state.viewerId)
        return { text: `${first(n.ownerId) ?? "A teammate"} is waiting on you`, tone: "you" };
    const on = first(n.waitingOnPersonId);
    return { text: on ? `Waiting on ${on}` : "Waiting on someone", tone: "wait" };
}
/**
 * Right after a task is given to someone else (Juanxi, 2026-11-28): email them about it? One ask, nothing is sent without "Send
 * email". Demo: the email is recorded (src/data/changeReview.ts sendTaskEmail), nothing leaves the app, and it is not a reminder.
 */
function EmailAsk({ nodeId, onDone }) {
    const { state, dispatch } = useStore();
    const node = state.nodes.find(n => n.id === nodeId);
    const to = state.people.find(p => p.id === node?.ownerId);
    const send = useRef(null);
    // After the form hands focus back to "+ New task" (its own timeout), so the question gets it.
    useEffect(() => { const t = setTimeout(() => send.current?.focus(), 0); return () => clearTimeout(t); }, []);
    if (!node || !to)
        return null;
    const close = (sent) => { onDone(sent); setTimeout(() => document.querySelector("[data-testid=new-task]")?.focus(), 0); };
    return _jsx("div", { className: "email-ask-backdrop", children: _jsxs("div", { className: "card email-ask", role: "alertdialog", "aria-modal": "true", "aria-labelledby": "email-ask-title", "aria-describedby": "email-ask-text", "data-testid": "email-ask", onKeyDown: e => { if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                close(null);
            } }, children: [_jsxs("h2", { id: "email-ask-title", children: ["Email ", to.name.split(" ")[0], " about this task?"] }), _jsxs("p", { id: "email-ask-text", className: "small", children: ["\u201C", node.title, "\u201D goes to ", to.email || to.name, " with a link to the task."] }), _jsxs("div", { className: "email-ask-buttons ctl-row", children: [_jsx("button", { ref: send, type: "button", className: "btn btn-primary", "data-log-name": "new-task-email-send", onClick: () => { dispatch({ type: "sendTaskEmail", nodeId }); close(`Emailed ${to.name.split(" ")[0]}.`); }, children: "Send email" }), _jsx("button", { type: "button", className: "btn", "data-log-name": "new-task-email-skip", onClick: () => close(null), children: "Not now" })] })] }) });
}
