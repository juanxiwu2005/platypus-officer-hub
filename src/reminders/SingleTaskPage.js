import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { useStore } from "../data/store";
import { TaskDetail } from "../components/TaskDetail";
import { addDays, fmtLong } from "../lib/dates";
import { expectedInputOn, FOLLOWUP_DAYS } from "./policy";
import { buildReminderFacts } from "./facts";
import { useTaskAccess } from "./useTaskAccess";
import { hasPlanMember, planTaskPath } from "./planEntry";
import { isReminderRuntime } from "./runtime";
import "./single-task.css";
const optionalText = (value, key) => {
    const text = value[key];
    return typeof text === "string" ? text.trim() : "";
};
/** The URL selects an issued authorization; it never supplies a trusted actor or task owner. */
export default function SingleTaskPage({ token, preferPlan = false }) {
    const { state } = useStore();
    const { grant, checking } = useTaskAccess(token);
    const node = state.nodes.find(n => n.id === grant?.nodeId);
    const request = grant?.scope === "waiting" && isReminderRuntime(state.reminderRuntime) ? state.reminderRuntime.waitingRequests.find(r => r.id === grant.waitingRequestId) : undefined;
    const available = !checking && node && (grant?.scope !== "waiting" || !!request);
    if (preferPlan && available && grant && hasPlanMember(state))
        return _jsx(Navigate, { to: planTaskPath(state.events.find(event => event.id === node.eventId)?.id, node.id, token), replace: true });
    return _jsx("main", { className: "single-task", "aria-labelledby": "single-task-heading", children: _jsxs("div", { className: "single-task-shell", children: [_jsxs("header", { className: "single-task-brand", children: [_jsx(Link, { to: "/", "aria-label": "Platypus home", children: "Platypus" }), _jsx("span", { children: "Your task" })] }), available && grant ? _jsx(TaskContent, { node: node, grant: grant, request: request, token: token }, grant.id)
                    : _jsx(Unavailable, { checking: checking, token: token }), _jsx("p", { className: "single-task-demo", children: "Local demo: use the browser where this link was created." })] }) });
}
function Unavailable({ checking, token }) {
    const heading = useRef(null);
    useEffect(() => { if (!checking)
        heading.current?.focus(); }, [checking, token]);
    return _jsxs("section", { className: "single-task-card", children: [_jsx("h1", { id: "single-task-heading", ref: heading, tabIndex: -1, children: checking ? "Opening your task…" : "Check your task link" }), _jsx("p", { role: "status", children: checking ? "Checking this task link." : "This link is unavailable, expired, or the task has been reassigned. Ask your club lead for a fresh link." })] });
}
function TaskContent(props) {
    return props.grant.scope === "owner" ? _jsx("div", { "data-testid": "single-task-page", children: _jsx(TaskDetail, { node: props.node, actorId: props.grant.recipientId, accessToken: props.token, standalone: true }) }) : _jsx(WaitingContent, { ...props });
}
export function WaitingContent({ node, grant, request, token, embedded = false }) {
    const { state, tryDispatch, getState } = useStore();
    const facts = buildReminderFacts(state, node.id);
    const heading = useRef(null);
    const [notice, setNotice] = useState(""), [error, setError] = useState("");
    const [expectedOn, setExpectedOn] = useState(request?.expectedOn ?? addDays(state.today, FOLLOWUP_DAYS));
    useEffect(() => { heading.current?.focus(); }, []);
    const ownerName = state.people.find(p => p.id === node.ownerId)?.name ?? "Your teammate";
    const closed = !!request?.closedOn || node.status === "done";
    const response = request && optionalText(request, "responseBy") === grant.recipientId ? optionalText(request, "response") : "";
    function respond(kind) {
        setError("");
        setNotice("");
        if (kind === "acknowledge" && (!expectedOn || expectedOn < state.today)) {
            setError("Choose today or a later date for your input.");
            return;
        }
        const accepted = tryDispatch({ type: "taskAccessAction", token, update: { kind, ...(kind === "acknowledge" ? { expectedOn } : {}) } });
        const runtime = getState().reminderRuntime;
        const saved = isReminderRuntime(runtime) && runtime.waitingRequests.find(r => r.id === grant.waitingRequestId);
        if (!accepted || !saved || saved.responseBy !== grant.recipientId || saved.response !== (kind === "provided" ? "provided" : "acknowledged")) {
            setError("Update not saved. Try again.");
            return;
        }
        setNotice("Saved.");
        heading.current?.focus();
    }
    const title = embedded ? _jsx("h2", { ref: heading, tabIndex: -1, children: node.title }) : _jsx("h1", { id: "single-task-heading", ref: heading, tabIndex: -1, children: node.title });
    return _jsxs("article", { className: "single-task-card", "data-testid": "single-task-page", children: [_jsxs("header", { className: "single-task-head", children: [_jsx("p", { className: "single-task-event", children: facts.eventName ?? "Club work" }), title, _jsxs("p", { className: "single-task-current", children: [_jsx("span", { "data-testid": "single-task-status", children: closed ? "Request closed" : response === "provided" ? "Update provided" : response === "acknowledged" ? "Acknowledged" : "Help requested" }), _jsxs("span", { children: [ownerName, "'s task"] })] }), _jsxs("p", { "data-testid": "single-task-due", children: ["Task due ", facts.due ? fmtLong(facts.due) : "Not set"] })] }), _jsxs("section", { className: "single-task-section", "aria-label": "Your help is requested", children: [_jsx("h2", { children: "Your help is requested" }), _jsxs("p", { children: [ownerName, " is waiting for your input. This task remains with ", ownerName, "."] }), _jsx("p", { className: "single-task-copy", children: request?.waitingOn || `Could you share an update with ${ownerName}?` })] }), _jsxs("section", { className: "single-task-section", "aria-label": "Task context", children: [_jsx("h2", { children: "Task context" }), _jsx("p", { className: "single-task-copy", children: facts.requirement })] }), _jsxs("section", { className: "single-task-section", "aria-label": "Respond to the request", children: [_jsx("h2", { children: "Respond to the request" }), closed ? _jsx("p", { children: "This request is closed. Thank you." }) : response === "provided" ? _jsxs("p", { children: ["Your update is recorded. ", ownerName, " has been notified to check it before continuing. Thank you."] }) : _jsxs(_Fragment, { children: [response === "acknowledged" && request ? _jsxs("p", { children: ["Input expected ", fmtLong(expectedInputOn(request)), ". We will check again if it is still needed."] }) : _jsxs("label", { children: ["Expected input date", _jsx("input", { type: "date", min: state.today, value: expectedOn, onChange: e => setExpectedOn(e.target.value) })] }), _jsxs("div", { className: "single-task-actions", role: "group", "aria-label": "Respond to help request", children: [_jsx("button", { type: "button", className: "btn", disabled: response === "acknowledged", onClick: () => respond("acknowledge"), children: "Acknowledge" }), _jsx("button", { type: "button", className: "btn", onClick: () => respond("provided"), children: "Update provided" })] })] }), notice && _jsx("p", { role: "status", children: notice }), error && _jsx("p", { role: "alert", children: error })] })] });
}
