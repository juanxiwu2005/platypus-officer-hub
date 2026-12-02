import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useStore, useSchedule } from "../data/store";
import { PageHead } from "../components/Page";
import { Bts, BtsRow } from "../components/Bts";
import { MetroChart } from "../components/flow/MetroChart";
import { flowChartKind } from "../components/flow/milestoneExecution";
// The Settings workflow editor, for a saved-template run; loaded only when its Edit flow opens (entry bundle budget).
const RunFlowEditor = lazy(() => import("../components/flow/RunFlowEditor").then(module => ({ default: module.RunFlowEditor })));
import { useRail } from "../components/rail/RailContext";
import { EventMenu } from "../components/EventMenu";
import { forecastFor } from "../engine/forecast";
import { daysBetween, fmtLong } from "../lib/dates";
import { Empty, Info } from "../components/ui";
import { canLead, eventBlocked } from "../data/changeReview";
import { eventKind } from "../data/eventLifecycle";
import { SEVERITY_TONE } from "./helpers";
import { EventBudget } from "../components/EventBudget";
import { budgetTotal } from "../engine/eventBudget";
import { NextUp } from "../components/NextUp";
import { isAtRisk } from "../lib/nextUp";
import { resolvePlanEntry } from "../reminders/planEntry";
import { useTaskAccess } from "../reminders/useTaskAccess";
import { recentPlanEvent, rememberPlanEvent } from "../reminders/planEventPreference";
const FOOD = { none: "No food", dining: "Sun Devil Dining", offsite: "Outside caterer", onsite: "Food made on site", tbd: "Food (how to be decided)" };
const FUNDING = { usg: "USG funding", college: "College funding", dues: "Dues", sponsor: "Sponsor", none: "No funding" };
export default function Events() {
    const { state } = useStore();
    const sched = useSchedule();
    const rail = useRail();
    const [urlParams, setParams] = useSearchParams();
    // A step selected here and then deleted (flow edit, Undo, Reset demo) is not a bad task link: drop its stale node choice.
    // Links that were never shown on this page, or that carry an access grant or return task, are still checked strictly.
    const shownNode = useRef(null);
    const staleNode = urlParams.get("node");
    const vanished = !!staleNode && staleNode === shownNode.current && !urlParams.has("access") && !urlParams.has("from") && !state.nodes.some(n => n.id === staleNode);
    const params = useMemo(() => { if (!vanished)
        return urlParams; const next = new URLSearchParams(urlParams); next.delete("node"); return next; }, [urlParams, vanished]);
    useEffect(() => { if (vanished)
        setParams(params, { replace: true }); }, [vanished]);
    const access = useTaskAccess(params.get("access") ?? "");
    const entry = resolvePlanEntry(state, params, access.grant, access.checking, "events", recentPlanEvent(state));
    useEffect(() => { if (entry.node && !entry.error)
        shownNode.current = entry.node.id; }, [entry.node?.id, entry.error]);
    const appliedSelection = useRef(null);
    const chart = useRef(null);
    const [savedView, setViewState] = useState("flow");
    const [editingFlow, setEditingFlow] = useState(false);
    const lead = canLead(state);
    const requestedView = params.get("view");
    const view = requestedView === "flow" || requestedView === "budget" ? requestedView : params.has("node") ? "flow" : savedView;
    const forecast = forecastFor(state);
    // An archived event opens only when chosen; otherwise the first event still in the list.
    const ev = entry.linked ? entry.event : state.events.find(e => e.id === params.get("event")) ?? state.events.find(e => !e.archived) ?? state.events[0];
    // Editing belongs to one event: choosing another event closes it.
    useEffect(() => { setEditingFlow(false); }, [ev?.id]);
    const eventsByDate = useMemo(() => [...state.events].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name)), [state.events]);
    const listed = useMemo(() => eventsByDate.filter(e => !e.archived), [eventsByDate]);
    const archived = useMemo(() => eventsByDate.filter(e => e.archived), [eventsByDate]);
    const [archivedOpen, setArchivedOpen] = useState(false);
    const [menu, setMenu] = useState(null);
    const menuFrom = useRef(null);
    const selected = entry.linked && !entry.error && !entry.checking ? entry.node?.id ?? null : rail.detail?.kind === "node" || rail.detail?.kind === "task" ? rail.detail.id : null;
    const selectionKey = JSON.stringify([params.get("event"), params.get("node"), params.get("access"), params.get("from")]);
    useEffect(() => {
        if (entry.linked && entry.event && !entry.checking && !entry.error && !params.has("event")) {
            const next = new URLSearchParams(params);
            next.set("event", entry.event.id);
            setParams(next, { replace: true });
        }
    }, [selectionKey, entry.event?.id, entry.checking, entry.error]);
    useEffect(() => {
        if (entry.checking || entry.error) {
            appliedSelection.current = null;
            if (rail.detail?.kind === "task" || rail.detail?.kind === "node")
                rail.closeDetail();
        }
        else if (entry.linked && entry.node) {
            if (appliedSelection.current === selectionKey)
                return;
            appliedSelection.current = selectionKey;
            rail.show({ kind: "task", id: entry.node.id });
        }
        else if (appliedSelection.current !== null) {
            appliedSelection.current = null;
            if (rail.detail?.kind === "task")
                rail.closeDetail();
        }
    }, [selectionKey, entry.checking, entry.error, state.demoLinkKey]);
    useEffect(() => {
        if (view !== "flow" || !selected || entry.error || entry.checking)
            return;
        const center = () => {
            const scroller = chart.current?.querySelector(".metro");
            const dot = chart.current?.querySelector(".is-selected .m-dot");
            if (!scroller || !dot)
                return;
            const frame = scroller.getBoundingClientRect(), point = dot.getBoundingClientRect();
            scroller.scrollBy?.({ left: point.left + point.width / 2 - frame.left - frame.width / 2, behavior: "instant" });
        };
        let second = 0;
        const first = requestAnimationFrame(() => { second = requestAnimationFrame(center); });
        const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(center) : null;
        if (chart.current)
            observer?.observe(chart.current);
        return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); observer?.disconnect(); };
    }, [selected, view, ev?.id, entry.error, entry.checking, rail.open]);
    const openNode = (id) => {
        const next = new URLSearchParams(params);
        next.set("event", ev.id);
        next.set("node", id);
        if (entry.origin)
            next.set("from", entry.origin.id);
        setParams(next);
        // Clicking the current node should also reopen a deliberately hidden panel.
        if (id === entry.node?.id)
            rail.show({ kind: "task", id });
    };
    const chooseEvent = (eventId) => {
        rememberPlanEvent(state, eventId);
        if (params.has("access") && entry.origin && !entry.origin.eventId) {
            const next = new URLSearchParams(params);
            next.set("event", eventId);
            next.set("node", entry.origin.id);
            next.set("from", entry.origin.id);
            setParams(next);
            return;
        }
        const next = new URLSearchParams(params);
        for (const key of ["node", "access", "from"])
            next.delete(key);
        next.set("event", eventId);
        setParams(next);
    };
    // Double click on an event: switch to it and open its Details (round 2, Juanxi 2026-12-02).
    const openDetails = (eventId) => { chooseEvent(eventId); rail.show({ kind: "event", eventId }); };
    // Right click, or the keyboard's menu key, opens the event menu at the pointer (or under the event's button).
    const openMenu = (eventId, x, y, from) => { menuFrom.current = from; setMenu({ eventId, x, y }); };
    const setView = (v) => {
        setViewState(v);
        const next = new URLSearchParams(params);
        next.set("view", v);
        setParams(next, { replace: true });
    };
    useEffect(() => { if (ev && !entry.checking && !entry.error)
        rememberPlanEvent(state, ev.id); }, [ev?.id, state.demoLinkKey, entry.checking, entry.error]);
    const nodes = useMemo(() => state.nodes.filter(n => n.eventId === ev?.id), [state.nodes, ev?.id]);
    useEffect(() => { if (!entry.linked && ev && params.get("event") && !state.events.some(e => e.id === params.get("event")))
        setParams({}, { replace: true }); }, [ev?.id]);
    if (entry.checking)
        return _jsx("p", { role: "status", children: "Opening task\u2026" });
    if (entry.error)
        return _jsxs("section", { className: "card", children: [_jsx("h1", { children: "Check your task link" }), _jsx("p", { role: "alert", children: entry.error }), _jsx(Link, { to: "/events", children: "Open Plan" })] });
    if (!ev)
        return _jsxs(_Fragment, { children: [_jsx(PageHead, { path: "/events" }), _jsx(DeletedBar, {}), _jsxs("div", { className: "new-event-empty", children: [_jsx(Empty, { children: "No events yet." }), _jsx(NewEvent, { testId: "new-event-empty" })] })] });
    const evIssues = sched.events[ev.id]?.issues ?? [];
    const done = nodes.filter(n => n.status === "done").length;
    const red = nodes.filter(n => isAtRisk(state, sched, forecast, n)).length;
    // A saved-template run is drawn from its own copy of the template graph; its Edit flow opens the Settings editor on that copy.
    const templateGraph = flowChartKind(ev, nodes) === "template-graph";
    // The page head sits above the event list, as Settings' head sits above its sections, so the title and the Events | Tasks
    // switch are in the same place on Events and on Tasks (DESIGN_TOKENS §15).
    return (_jsxs(_Fragment, { children: [_jsx(PageHead, { path: "/events", actions: state.events.length > 1 ? (_jsxs("label", { className: "event-picker", children: [_jsx("span", { className: "sr-only", children: "Choose an event" }), _jsxs("select", { "aria-label": "Choose an event", value: ev.id, onChange: e => chooseEvent(e.target.value), children: [listed.map(e => _jsx("option", { value: e.id, children: pickerName(state, e) }, e.id)), archived.length > 0 && _jsx("optgroup", { label: "Archived", children: archived.map(e => _jsx("option", { value: e.id, children: e.name }, e.id)) })] })] })) : undefined }), _jsxs("div", { className: "events-layout", children: [_jsxs("div", { className: "event-side", children: [listed.length > 0 && _jsx("nav", { className: "event-nav", "aria-label": "Events", children: listed.map(e => _jsx(EventNavItem, { event: e, kind: eventKind(state, e), current: e.id === ev.id, onChoose: chooseEvent, onOpen: openDetails, onMenu: openMenu }, e.id)) }), _jsx(NewEvent, {}), archived.length > 0 && _jsxs("div", { className: "event-archived", "data-testid": "event-archived", children: [_jsxs("button", { type: "button", className: "event-archived-toggle", "aria-expanded": archivedOpen, onClick: () => setArchivedOpen(o => !o), "data-testid": "event-archived-toggle", children: ["Archived (", archived.length, ")"] }), archivedOpen && _jsx("nav", { className: "event-nav event-nav-archived", "aria-label": "Archived events", children: archived.map(e => _jsx(EventNavItem, { event: e, kind: "archived", current: e.id === ev.id, onChoose: chooseEvent, onOpen: openDetails, onMenu: openMenu }, e.id)) })] }), menu && _jsx(EventMenu, { at: menu, onChoose: chooseEvent, onClose: refocus => { setMenu(null); if (refocus)
                                    menuFrom.current?.focus(); } })] }), _jsxs("div", { className: "events-content", children: [_jsx(DeletedBar, {}), _jsxs("section", { className: "card event-head", "aria-labelledby": "ev-title", children: [_jsxs("div", { className: "event-head-row", children: [_jsx("h2", { id: "ev-title", children: ev.name }), TAG[eventKind(state, ev)] && _jsx("span", { className: `event-tag event-tag-${eventKind(state, ev)}`, "data-testid": "event-head-kind", children: TAG[eventKind(state, ev)] }), _jsxs(Info, { children: [[ev.venue === "campus" ? "On campus" : "Off campus", FOOD[ev.food], FUNDING[ev.funding], ev.speaker ? "Guest speaker" : null, `About ${ev.headcount} people`].filter(Boolean).join(" · "), ".", ev.details ? ` ${ev.details}` : ""] }), _jsx("button", { type: "button", className: "btn btn-quiet small", onClick: () => rail.show({ kind: "event", eventId: ev.id }), "data-testid": "event-details-open", children: "Details" }), _jsx("time", { dateTime: ev.date, "data-testid": "event-date-text", children: fmtLong(ev.date) }), _jsx("span", { className: "spacer" }), _jsxs("div", { className: "stat-row", children: [_jsxs("div", { "data-testid": "event-stat-people", children: [_jsx("b", { className: "num", children: ev.headcount }), _jsx("span", { children: ev.headcount === 1 ? "person" : "people" })] }), _jsxs("div", { children: [_jsxs("b", { className: "num", children: ["$", budgetTotal(ev.budgetItems).toLocaleString()] }), _jsx("span", { children: "requested" })] }), _jsxs("div", { children: [_jsx("b", { className: "num", children: daysBetween(state.today, ev.date) }), _jsx("span", { children: "days left" })] }), _jsxs("div", { children: [_jsxs("b", { className: "num", children: [done, "/", nodes.length] }), _jsx("span", { children: "done" })] }), _jsxs("div", { className: red ? "late-text" : "", children: [_jsx("b", { className: "num", children: red }), _jsx("span", { children: "at risk" })] })] })] }), eventKind(state, ev) === "cancelled" && _jsxs("p", { className: "small muted", "data-testid": "event-cancelled-banner", children: ["Cancelled on ", fmtLong(ev.cancelledOn), ". Its open tasks are off every list and no reminders go out. Restore, Archive or Delete it in Details."] }), ev.archived && _jsx("p", { className: "small muted", "data-testid": "event-archived-banner", children: "Archived: hidden from the event list, every record kept. Unarchive it in Details." }), evIssues.length > 0 && _jsx("ul", { className: "issues", "data-testid": "event-issues", children: evIssues.map(i => _jsx("li", { className: `issue ${SEVERITY_TONE[i.severity]}`, children: i.text }, i.code)) }), _jsxs(BtsRow, { children: [_jsx(Bts, { label: "Data", children: "The event date is the one date a person sets. Every step date below is computed from it." }), _jsx(Bts, { label: "Rule engine", children: "Each step has an ASU deadline (where a rule sets one), a club deadline and a Start by day, worked out backwards from the event date. Warnings come from the same schedule." }), _jsx(Bts, { label: "Computed", children: "Days left = event date minus today (calendar days). At risk = unfinished steps with a schedule error, a red forecast, Stuck status, or a passed club deadline." })] })] }), _jsxs("div", { className: "toolbar", children: [_jsxs("div", { className: "seg", role: "group", "aria-label": "View", children: [_jsx("button", { type: "button", "aria-pressed": view === "flow", onClick: () => setView("flow"), "data-testid": "view-flow", children: "Flow" }), _jsx("button", { type: "button", "aria-pressed": view === "budget", onClick: () => setView("budget"), "data-testid": "view-budget", children: "Budget" })] }), lead && view === "flow" && _jsx("button", { type: "button", className: "btn small", "aria-pressed": editingFlow, onClick: () => setEditingFlow(editing => !editing), "data-testid": "flow-edit-toggle", children: editingFlow ? "Done editing" : "Edit flow" })] }), view === "flow" && _jsxs(BtsRow, { children: [_jsx(Bts, { label: "Computed", children: templateGraph ? "Branches and the main line come from this event's copy of its workflow template; Edit flow changes this event only. Dates come from the rule engine." : "Each dot's place comes from its dates. Colour: done when finished; at risk with a schedule error, a red forecast, Stuck status or a passed club deadline; started or due when work began or its start day has come; otherwise not started." }), _jsxs(Bts, { label: "Forecast", children: [Math.round((forecast.events[ev.id]?.probability ?? 0) * 100), "% of ", forecast.events[ev.id]?.runs.toLocaleString(), " simulated runs finish this event on time."] })] }), view === "flow" && templateGraph && editingFlow && _jsx(Suspense, { fallback: _jsx("p", { className: "small muted", role: "status", children: "Loading editor\u2026" }), children: _jsx(RunFlowEditor, { eventId: ev.id }, ev.id) }), view === "flow" && !(templateGraph && editingFlow) && _jsx("div", { className: "metro-fade", ref: chart, children: _jsx(MetroChart, { state: state, sched: sched, forecast: forecast, eventId: ev.id, selectedId: selected, onSelect: openNode, canEdit: lead && !templateGraph, editing: editingFlow, onEditingChange: setEditingFlow }, ev.id) }), view === "flow" && !editingFlow && _jsx(NextUp, { eventId: ev.id, sched: sched, forecast: forecast, onOpen: openNode }), view === "budget" && _jsx(EventBudget, { event: ev })] })] })] }));
}
/** Why "+ New event" is off for this viewer (FB-5); null when they may create events. The words live in changeReview. */
export const newEventBlocked = (s) => eventBlocked(s, "create");
const TAG = { upcoming: null, held: "Held", cancelled: "Cancelled", archived: "Archived" };
const pickerName = (s, e) => { const tag = TAG[eventKind(s, e)]; return tag ? `${e.name} (${tag})` : e.name; };
/** One event in the list. The Held or Cancelled tag sits beside the button, so the button's text stays the event's name. */
function EventNavItem({ event, kind, current, onChoose, onOpen, onMenu }) {
    const tag = kind === "archived" ? null : TAG[kind];
    const tagId = `event-tag-${event.id.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
    return _jsxs("span", { className: `event-nav-item${tag ? " has-tag" : ""}`, children: [_jsx("button", { type: "button", title: event.name, "aria-current": current ? "page" : undefined, "aria-describedby": tag ? tagId : undefined, onClick: () => onChoose(event.id), onDoubleClick: () => onOpen(event.id), onContextMenu: e => {
                    e.preventDefault();
                    const box = e.currentTarget.getBoundingClientRect();
                    // The keyboard's menu key gives no pointer place, so the menu opens under the button.
                    const keyboard = e.clientX === 0 && e.clientY === 0;
                    onMenu(event.id, keyboard ? box.left : e.clientX, keyboard ? box.bottom : e.clientY, e.currentTarget);
                }, children: event.name }), tag && _jsx("span", { className: `event-tag event-tag-${kind}`, id: tagId, children: tag })] });
}
/** Right after Delete: the event with its tasks and records can come back. Dismiss makes the delete final. */
function DeletedBar() {
    const { state, dispatch } = useStore();
    const [, setParams] = useSearchParams();
    const r = state.deletedEvent;
    if (!r || state.events.some(e => e.id === r.event.id))
        return null;
    const tasks = r.nodes.length;
    return _jsxs("div", { className: "event-deleted-bar", role: "status", "data-testid": "event-deleted", children: [_jsxs("span", { children: ["Deleted ", r.event.name, " with its ", tasks, " ", tasks === 1 ? "task" : "tasks", "."] }), _jsx("span", { className: "spacer" }), _jsx("button", { type: "button", className: "btn small", "data-testid": "event-delete-undo", onClick: () => { dispatch({ type: "undoDeleteEvent", id: r.event.id }); setParams({ event: r.event.id }); }, children: "Undo" }), _jsx("button", { type: "button", className: "btn btn-quiet small icon-btn", "aria-label": "Dismiss", "data-testid": "event-delete-dismiss", onClick: () => dispatch({ type: "forgetDeletedEvent" }), children: "\u2715" })] });
}
/** "+ New event": opens the empty event form in Details, at the bottom of the event list (Events design A v2, 2026-12-02). No AI box on the page itself (AGENTS.md 7.1). */
function NewEvent({ testId = "new-event" }) {
    const { state } = useStore();
    const rail = useRail();
    const why = newEventBlocked(state);
    return _jsxs("span", { className: `new-event${testId === "new-event" ? " new-event-row" : ""}`, children: [_jsx("button", { type: "button", className: testId === "new-event" ? "btn event-new-btn" : "btn btn-primary", "data-testid": testId, disabled: !!why, "aria-describedby": why ? `${testId}-why` : undefined, onClick: () => rail.newEvent(), children: "+ New event" }), why && _jsx("span", { className: "small muted new-event-why", id: `${testId}-why`, "data-testid": `${testId}-why`, children: why })] });
}
