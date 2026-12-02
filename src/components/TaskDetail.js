import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useSchedule, useStore } from "../data/store";
import { fmtShort } from "../lib/dates";
import { Avatar } from "./ui";
import { canLead, isOfficer } from "../data/permissions";
import { dueOf, isLate } from "../lib/taskDue";
import { buildReminderFacts, taskDescription } from "../reminders/facts";
import { taskLinks } from "../taskDetails/links";
import { TaskSubmission } from "../taskDetails/TaskSubmission";
import { TaskProgress } from "../taskDetails/TaskProgress";
import { TaskEditPanel } from "../taskDetails/TaskEditPanel";
import { ThankPrompt } from "./cheers/ThankPrompt";
import "../taskDetails/detail.css";
/** One task surface for every real node and email entry; templates never render this component. */
export function TaskDetail({ node, actorId, token, accessToken, standalone = false, initialReply, readOnly = false, eventLink = true }) {
    const { state } = useStore();
    const heading = useRef(null);
    useEffect(() => { heading.current?.focus(); }, [node.id]);
    const [editing, setEditing] = useState(false);
    const closeEditor = useCallback(() => setEditing(false), []);
    const schedule = useSchedule().nodes[node.id], due = dueOf(node, schedule);
    const event = state.events.find(e => e.id === node.eventId), owner = state.people.find(p => p.id === node.ownerId);
    const authorization = accessToken ? { kind: "access", token: accessToken } : token ? { kind: "legacy", token } : undefined;
    const canEdit = !readOnly && !authorization && actorId === state.viewerId && canLead(state) && state.people.some(p => p.id === actorId && isOfficer(p));
    const facts = buildReminderFacts(state, node.id), links = taskLinks(state, node);
    const issues = (schedule?.issues ?? []).filter(i => i.severity !== "info" && i.code !== "start_passed" && i.code !== "club_passed");
    const title = standalone ? _jsx("h1", { id: "single-task-heading", ref: heading, tabIndex: -1, children: node.title }) : _jsx("h2", { ref: heading, tabIndex: -1, children: node.title });
    return _jsxs("section", { className: `task-detail task-detail-universal${standalone ? " task-detail-standalone" : ""}`, "aria-label": "Linked task", "data-testid": "task-detail", children: [_jsxs("header", { className: "td-head", children: [event ? eventLink && _jsx("p", { className: "td-event small", children: _jsxs(Link, { to: `/events?event=${encodeURIComponent(event.id)}`, children: [node.clubTask ? "Club task · linked to " : "← ", event.name] }) }) : _jsx("p", { className: "td-event small", children: "Club task" }), _jsxs("div", { className: "task-title-row", children: [title, canEdit && _jsxs("button", { type: "button", className: "btn small task-edit-trigger", onClick: () => setEditing(true), children: [_jsx("span", { "aria-hidden": "true", children: "\u270E" }), " Edit"] })] }), _jsxs("div", { className: "task-identity", children: [_jsxs("span", { className: `task-compact-due${isLate(node, due, state.today) ? " late-text" : ""}`, "data-testid": standalone ? "single-task-due" : "task-due", children: ["Due ", _jsx("strong", { children: due ? fmtShort(due) : "Not set" })] }), _jsxs("span", { className: "who", children: [_jsx(Avatar, { name: owner?.name, size: "sm" }), _jsx("span", { children: owner?.name ?? "No owner yet" })] })] }), _jsx("p", { className: "task-requirement", children: facts ? taskDescription(state, node) : node.instructions ?? node.title })] }), links.length > 0 && _jsx("nav", { className: "task-external-links", "aria-label": "External task links", children: links.map(link => _jsxs("a", { className: "btn small", href: link.url, target: "_blank", rel: "noreferrer", children: [link.label, " ", _jsx("span", { "aria-hidden": "true", children: "\u2197" })] }, `${link.label}:${link.url}`)) }), _jsx(TaskProgress, { node: node, actorId: actorId, authorization: authorization, initialReply: initialReply, readOnly: readOnly }, `${node.id}:${actorId}:${node.ownerVersion ?? 0}:${accessToken ?? token ?? "viewer"}`), !standalone && !authorization && !readOnly && actorId === state.viewerId && node.status === "done" && _jsx(ThankPrompt, { nodeId: node.id }), _jsx(TaskSubmission, { node: node, actorId: actorId, authorization: authorization, readOnly: readOnly }, `${node.id}:${actorId}`), issues.length > 0 && _jsxs("details", { className: "task-schedule-notes small", children: [_jsxs("summary", { children: ["Schedule notes (", issues.length, ")"] }), _jsx("ul", { children: issues.map(issue => _jsx("li", { children: issue.text }, issue.code)) })] }), editing && canEdit && _jsx(TaskEditPanel, { node: node, due: due, onClose: closeEditor })] });
}
