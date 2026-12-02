import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useStore } from "../data/store";
import { railBesidePage, useRail } from "../components/rail/RailContext";
import { TaskDetail } from "../components/TaskDetail";
import { WaitingContent } from "./SingleTaskPage";
import { planTaskPath, resolvePlanEntry } from "./planEntry";
import { useTaskAccess } from "./useTaskAccess";
import { recentPlanEvent } from "./planEventPreference";
import "./planTask.css";
/** The same task form lives beside the actual workflow. Other tasks expose submitted work only. */
export default function PlanTaskPanel({ nodeId }) {
    const { state } = useStore();
    const rail = useRail();
    const [params, setParams] = useSearchParams();
    const eventSurface = useLocation().pathname === "/events";
    const token = params.get("access") ?? "";
    const access = useTaskAccess(token);
    const entry = resolvePlanEntry(state, params, access.grant, access.checking, eventSurface ? "events" : "tasks", recentPlanEvent(state));
    if (entry.checking || params.get("node") !== nodeId)
        return _jsx("p", { role: "status", children: "Opening task\u2026" });
    if (entry.error || !entry.node)
        return _jsx("p", { role: "alert", children: entry.error ?? "This task is unavailable." });
    const { node, event, origin, grant } = entry;
    const pickerLabel = eventSurface && (origin ?? node).eventId ? "View task in this event" : "View task";
    const original = grant?.nodeId === node.id;
    const request = grant?.scope === "waiting" ? state.reminderRuntime?.waitingRequests.find(item => item.id === grant.waitingRequestId) : undefined;
    return _jsxs(_Fragment, { children: [_jsxs("nav", { className: "plan-task-nav", "aria-label": eventSurface ? "Event task navigation" : "Plan task navigation", children: [_jsxs("div", { className: "plan-task-nav-row", children: [_jsxs("button", { type: "button", className: "btn btn-quiet small", onClick: () => { if (!railBesidePage())
                                    rail.setOpen(false); requestAnimationFrame(() => { const dot = document.querySelector(".metro .is-selected .m-dot"); dot?.focus({ preventScroll: true }); dot?.scrollIntoView?.({ block: "nearest", inline: "center" }); }); }, children: ["\u2190 ", event?.name ?? "Back"] }), origin && origin.id !== node.id && _jsxs(Link, { className: "small", to: planTaskPath(eventSurface ? event?.id : null, origin.id, token || undefined, origin.id), children: ["\u2190 ", origin.title] })] }), _jsxs("label", { children: [_jsx("span", { className: "sr-only", children: pickerLabel }), _jsx("select", { className: "select", "aria-label": pickerLabel, value: node.id, onChange: e => { const next = new URLSearchParams(params); next.set("node", e.target.value); if (origin)
                                    next.set("from", origin.id); setParams(next); }, children: state.nodes.filter(item => !eventSurface || item.eventId === event?.id || item.id === origin?.id || item.id === node.id).map(item => _jsx("option", { value: item.id, children: item.title }, item.id)) })] })] }), original && grant.scope === "waiting" && request ? _jsx(WaitingContent, { node: node, grant: grant, request: request, token: token, embedded: true })
                : _jsx(TaskDetail, { node: node, actorId: original ? grant.recipientId : state.viewerId, accessToken: original ? token : undefined, readOnly: entry.readOnly, eventLink: false }, `${node.id}:${original ? grant?.id : state.viewerId}`)] });
}
