import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { workflowMilestoneDates, WORKFLOW_DONE, WORKFLOW_START } from "../../engine/workflowMilestones";
import { workflowStepKind } from "../../engine/workflowStepKind";
import { fmtShort } from "../../lib/dates";
import { buildLaneLayout, clearLaneOrder, hasLaneOrder, laneDropSlots, moveLane, nearestDropSlot } from "./laneLayout";
import "./lane-editor.css";
/** A drop counts when the pointer is this close to a diamond, in screen pixels. */
const SNAP_PX = 48;
const MISSED_DROP = "Dropped away from a diamond, so nothing changed. Drop a step on a diamond.";
const MIN_ZOOM = 0.5, MAX_ZOOM = 1.6, READABLE_ZOOM = 0.85, ZOOM_STEP = 0.15, TONES = 6;
const stationTestId = (station) => station.id === WORKFLOW_START ? "workflow-start" : station.id === WORKFLOW_DONE ? "workflow-done" : station.kind === "day" ? `workflow-event-day-${(station.dayIndex ?? 0) + 1}` : `workflow-task-${station.id}`;
/** One horizontal row per team branch around a centred main line; every node reports its stored identity. */
export function MilestoneWorkflowCanvas({ steps, graph, teams, eventDate, selected, selectMode, checked, onSelect, onToggleCheck, onMove, onAddTask, onLaneOrder }) {
    const viewport = useRef(null), gesture = useRef(null), suppressClick = useRef(false);
    const [available, setAvailable] = useState(1040), [zoom, setZoom] = useState(null), [moving, setMoving] = useState(null), [dropNote, setDropNote] = useState("");
    const layout = useMemo(() => buildLaneLayout(steps, graph, { availableWidth: available - 4, spacing: "compact" }), [steps, graph, available]);
    const dates = useMemo(() => workflowMilestoneDates(graph, eventDate), [graph, eventDate]);
    // Each lane's up/down result, worked out once per layout so an arrow is disabled when it would change nothing.
    const laneMoves = useMemo(() => new Map(layout.lanes.map(lane => [lane.branch.id, {
            up: moveLane(steps, graph, lane.branch.id, -1, { availableWidth: available - 4, spacing: "compact" }),
            down: moveLane(steps, graph, lane.branch.id, 1, { availableWidth: available - 4, spacing: "compact" }),
        }])), [layout, steps, graph, available]);
    // Fit shows the whole chart; the default opens at a readable size and scrolls sideways when the chart is wider.
    const fit = Math.min(1, Math.max(MIN_ZOOM, (available - 4) / layout.width));
    const scale = zoom ?? Math.max(READABLE_ZOOM, fit);
    const screenY = (y) => y * scale;
    const cancel = () => { gesture.current = null; setMoving(null); };
    // A task's ring takes its branch line's colour (lane-editor.css --wfx-line).
    const toneOfBranch = (branchId) => { const lane = layout.lanes.find(item => item.branch.id === branchId); return lane ? teamOf(lane).tone : "none"; };
    const teamOf = (lane) => {
        const index = teams.findIndex(team => team.id === lane.branch.teamId);
        return { name: index < 0 ? "Choose team" : teams[index].name, tone: index < 0 ? "none" : String(index % TONES) };
    };
    useEffect(() => {
        const element = viewport.current;
        if (!element)
            return;
        const measure = () => setAvailable(element.clientWidth || 1040);
        measure();
        if (typeof ResizeObserver !== "undefined") {
            const observer = new ResizeObserver(measure);
            observer.observe(element);
            return () => observer.disconnect();
        }
        window.addEventListener("resize", measure);
        return () => window.removeEventListener("resize", measure);
    }, []);
    useEffect(() => {
        const escape = (event) => { if (event.key === "Escape" && gesture.current) {
            event.preventDefault();
            event.stopPropagation();
            suppressClick.current = true;
            cancel();
        } };
        window.addEventListener("keydown", escape, true);
        return () => window.removeEventListener("keydown", escape, true);
    }, []);
    useEffect(() => {
        const element = viewport.current;
        if (!element)
            return;
        const lane = layout.lanes.find(item => `branch:${item.branch.id}` === selected);
        const point = [...layout.stations, ...layout.points.map(item => ({ id: item.step.key, x: item.x, y: item.y }))].find(item => item.id === selected) ?? (lane ? { x: lane.x + lane.width / 2, y: lane.y + 20 } : null);
        if (!point) {
            if (!selected)
                element.scrollTop = Math.max(0, screenY(layout.mainY) - (element.clientHeight || 560) / 2);
            return;
        }
        const x = point.x * scale, y = screenY(point.y);
        if (x < element.scrollLeft + 60 || x > element.scrollLeft + element.clientWidth - 60)
            element.scrollLeft = Math.max(0, x - element.clientWidth / 2);
        if (y < element.scrollTop + 60 || y > element.scrollTop + element.clientHeight - 100)
            element.scrollTop = Math.max(0, y - element.clientHeight / 2);
    }, [selected, layout, scale]);
    // Tasks in a lane and tasks on the main line drag the same way; event days, Start and Done stay put.
    const begin = (event, stepId, x, y) => {
        if (event.button !== 0)
            return;
        suppressClick.current = false;
        gesture.current = { pointerId: event.pointerId, stepId, x, y, clientX: event.clientX, clientY: event.clientY, scrollLeft: viewport.current?.scrollLeft ?? 0, scrollTop: viewport.current?.scrollTop ?? 0, active: false, slots: [] };
        event.currentTarget.setPointerCapture?.(event.pointerId);
    };
    const position = (event, active) => ({ x: active.x + (event.clientX - active.clientX + (viewport.current?.scrollLeft ?? 0) - active.scrollLeft) / scale, y: active.y + (event.clientY - active.clientY + (viewport.current?.scrollTop ?? 0) - active.scrollTop) / scale });
    const move = (event) => {
        const active = gesture.current;
        if (!active || active.pointerId !== event.pointerId)
            return;
        if (!active.active && Math.hypot(event.clientX - active.clientX, event.clientY - active.clientY) < 7)
            return;
        if (!active.active) {
            active.active = true;
            active.slots = laneDropSlots(layout, active.stepId);
            setDropNote("");
        }
        suppressClick.current = true;
        event.preventDefault();
        const point = position(event, active);
        setMoving({ stepId: active.stepId, ...point, slots: active.slots, near: nearestDropSlot(active.slots, point.x, point.y, SNAP_PX / scale) });
        const element = viewport.current;
        if (element && element.clientWidth > 0) {
            const bounds = element.getBoundingClientRect();
            if (event.clientX < bounds.left + 28)
                element.scrollLeft -= 16;
            else if (event.clientX > bounds.right - 28)
                element.scrollLeft += 16;
            if (event.clientY < bounds.top + 28)
                element.scrollTop -= 14;
            else if (event.clientY > bounds.bottom - 28)
                element.scrollTop += 14;
        }
    };
    const finish = (event) => {
        const active = gesture.current;
        if (!active || active.pointerId !== event.pointerId)
            return;
        const point = position(event, active), slot = active.active ? nearestDropSlot(active.slots, point.x, point.y, SNAP_PX / scale) : null;
        cancel();
        if (event.currentTarget.hasPointerCapture?.(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        if (slot)
            onMove(active.stepId, slot.branchId, slot.targetId, slot.before);
        else if (active.active)
            setDropNote(MISSED_DROP);
    };
    const dragHandlers = (stepId, x, y) => ({
        onPointerDown: (event) => begin(event, stepId, x, y), onPointerMove: move, onPointerUp: finish,
        onPointerCancel: () => { suppressClick.current = true; cancel(); }, onLostPointerCapture: cancel, onDragStart: (event) => event.preventDefault(),
    });
    /** A click right after a drag is the drag's own release, not a selection. */
    const swallowDragClick = (event) => {
        const swallow = suppressClick.current && event.detail !== 0;
        suppressClick.current = false;
        if (swallow)
            event.preventDefault();
        return swallow;
    };
    const clickTask = (event, key) => {
        if (swallowDragClick(event))
            return;
        if (selectMode)
            onToggleCheck(key);
        else
            onSelect(key);
    };
    const clickStation = (event, id) => { if (!swallowDragClick(event))
        onSelect(id); };
    return _jsxs("div", { className: "wfx is-compact", "data-testid": "workflow-dot-canvas", children: [_jsxs("div", { className: "wfx-controls", children: [_jsxs("div", { className: "wfx-zoom", role: "group", "aria-label": "Canvas zoom", children: [_jsx("button", { type: "button", className: "btn small", "aria-label": "Zoom out", disabled: scale <= MIN_ZOOM, onClick: () => setZoom(Math.max(MIN_ZOOM, scale - ZOOM_STEP)), children: "\u2212" }), _jsxs("output", { "aria-live": "polite", children: [Math.round(scale * 100), "%"] }), _jsx("button", { type: "button", className: "btn small", "aria-label": "Zoom in", disabled: scale >= MAX_ZOOM, onClick: () => setZoom(Math.min(MAX_ZOOM, scale + ZOOM_STEP)), children: "+" }), _jsx("button", { type: "button", className: "btn small", onClick: () => setZoom(fit), children: "Fit" })] }), hasLaneOrder(graph) && _jsx("button", { type: "button", className: "btn small btn-quiet", "data-testid": "workflow-auto-arrange", title: "Let Platypus place the team lanes again", onClick: () => onLaneOrder(clearLaneOrder(graph)), children: "Auto-arrange lanes" })] }), _jsx("p", { className: "small wfx-drop-note", role: "status", "data-testid": "workflow-drop-note", children: dropNote }), _jsx("div", { className: "wfx-scroll", ref: viewport, role: "region", tabIndex: 0, "aria-label": "Workflow main line and team branches", style: { "--wfx-scale": scale }, children: _jsx("div", { className: "wfx-size", style: { width: layout.width * scale, height: layout.height * scale }, children: _jsxs("div", { className: "wfx-stage", style: { width: layout.width, height: layout.height }, children: [layout.lanes.map(lane => {
                                const team = teamOf(lane), count = lane.branch.stepIds.length;
                                return _jsx("div", { "data-testid": `workflow-segment-${lane.branch.id}`, "data-branch-id": lane.branch.id, role: "group", "aria-label": `${team.name} branch`, className: `wfx-lane wfx-tone-${team.tone}${selected === `branch:${lane.branch.id}` ? " is-selected" : ""}${moving?.near?.branchId === lane.branch.id ? " is-drop-target" : ""}`, style: { left: lane.x, top: lane.y, width: lane.width, height: lane.height }, children: _jsxs("div", { className: "wfx-lane-head", children: [_jsxs("button", { type: "button", className: "wfx-pill", "data-testid": `workflow-branch-pill-${lane.branch.id}`, "aria-label": `${team.name} · ${count} ${count === 1 ? "step" : "steps"}, edit branch`, "aria-pressed": selected === `branch:${lane.branch.id}`, title: `${team.name} · ${count} ${count === 1 ? "step" : "steps"}`, onClick: () => onSelect(`branch:${lane.branch.id}`), children: [team.name, " \u00B7 ", count, " ", count === 1 ? "step" : "steps"] }), _jsxs("span", { className: "wfx-lane-tools", children: [["up", "down"].map(way => {
                                                        const next = laneMoves.get(lane.branch.id)?.[way];
                                                        return _jsx("button", { type: "button", className: "wfx-add wfx-move", "data-testid": `workflow-lane-${way}-${lane.branch.id}`, "aria-label": `Move ${team.name} branch ${way}`, title: way === "up" ? "Move lane up" : "Move lane down", disabled: !next, onClick: () => { if (next)
                                                                onLaneOrder(next); }, children: way === "up" ? "↑" : "↓" }, way);
                                                    }), _jsx("button", { type: "button", className: "wfx-add", "aria-label": `Add task to ${team.name} branch`, title: "Add task", onClick: () => onAddTask(lane.branch.id), children: "+" })] })] }) }, lane.branch.id);
                            }), _jsxs("svg", { className: "wfx-lines", width: layout.width, height: layout.height, "aria-hidden": "true", children: [_jsx("path", { className: "wfx-main-track", "data-testid": "workflow-main-track", d: `M${layout.stations[0]?.x ?? 0} ${layout.mainY} H${layout.stations.at(-1)?.x ?? layout.width}` }), layout.lanes.map(lane => _jsx("path", { className: `wfx-branch-track wfx-tone-${teamOf(lane).tone}`, "data-testid": "workflow-branch-track", "data-branch-id": lane.branch.id, d: lane.path }, lane.branch.id))] }), layout.stations.map(station => {
                                const situation = station.step && workflowStepKind(station.step) === "situation", dragging = moving?.stepId === station.id;
                                return _jsxs("button", { type: "button", "data-testid": stationTestId(station), "data-station-id": station.id, title: station.title, "aria-label": `Edit ${station.title}`, "aria-pressed": selected === station.id, className: `wfx-station is-${station.kind}${situation ? " is-situation" : ""}${selected === station.id ? " is-selected" : ""}${dragging ? " is-dragging" : ""}`, style: { left: dragging ? moving.x : station.x, top: dragging ? moving.y : station.y }, ...(station.kind === "task" ? dragHandlers(station.id, station.x, station.y) : {}), onClick: event => station.kind === "task" ? clickStation(event, station.id) : onSelect(station.id), children: [_jsx("i", { "aria-hidden": "true" }), _jsx("strong", { children: station.title }), station.kind === "day" && _jsxs(_Fragment, { children: [_jsx("span", { children: dates[station.id] ? fmtShort(dates[station.id]) : "Date unavailable" }), _jsx("small", { children: station.dayIndex === 0 ? "Event day" : `Event day + ${graph.eventDays[station.dayIndex ?? 0].offsetDays}` })] })] }, station.id);
                            }), layout.points.map(point => {
                                const key = point.step.key, isChecked = selectMode && checked.has(key), dragging = moving?.stepId === key;
                                return _jsxs("button", { type: "button", "data-testid": `workflow-task-${key}`, "data-branch-id": point.branchId, title: point.step.title, "aria-label": `${selectMode ? "Select" : "Edit"} ${point.step.title}`, "aria-pressed": selectMode ? isChecked : selected === key, className: `wfx-task wfx-tone-${toneOfBranch(point.branchId)}${workflowStepKind(point.step) === "situation" ? " is-situation" : ""}${!selectMode && selected === key ? " is-selected" : ""}${isChecked ? " is-checked" : ""}${dragging ? " is-dragging" : ""}`, style: { left: dragging ? moving.x : point.x, top: dragging ? moving.y : point.y }, ...dragHandlers(key, point.x, point.y), onClick: event => clickTask(event, key), children: [_jsx("i", { "aria-hidden": "true", children: isChecked ? "✓" : "" }), _jsx("strong", { children: point.step.title || "Untitled task" })] }, key);
                            }), moving?.slots.map(slot => _jsx("span", { "aria-hidden": "true", "data-testid": "workflow-drop-slot", "data-branch-id": slot.branchId, "data-target-id": slot.targetId, "data-before": slot.before === undefined ? undefined : String(slot.before), className: `wfx-slot${moving.near?.id === slot.id ? " is-near" : ""}`, style: { left: slot.x, top: slot.y } }, slot.id))] }) }) }), _jsxs("ul", { className: "wfx-legend small", "aria-label": "Legend", children: [_jsxs("li", { children: [_jsx("i", { className: "wfx-key is-core", "aria-hidden": "true" }), _jsx("strong", { children: "Core step" })] }), _jsxs("li", { children: [_jsx("i", { className: "wfx-key is-situation", "aria-hidden": "true" }), _jsx("strong", { children: "Conditional step" })] }), _jsxs("li", { children: [_jsx("i", { className: "wfx-key is-team", "aria-hidden": "true" }), _jsx("strong", { children: "Team area" })] }), _jsxs("li", { children: [_jsx("i", { className: "wfx-key is-day", "aria-hidden": "true" }), _jsx("strong", { children: "Event day" })] })] }), !!layout.unplaced.length && _jsxs("section", { className: "wfx-unplaced", "aria-label": "Tasks needing a workflow position", children: [_jsx("span", { className: "small muted", children: "Choose a position for these tasks:" }), layout.unplaced.map(step => _jsx("button", { type: "button", className: "btn small", "data-testid": `workflow-task-${step.key}`, "aria-label": `Edit ${step.title}`, onClick: () => onSelect(step.key), children: step.title }, step.key))] })] });
}
