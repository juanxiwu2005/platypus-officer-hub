import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { lazy, Suspense, useId, useMemo, useState } from "react";
import { fmtShort } from "../../lib/dates";
import { nodeStop } from "../../lib/phases";
import { isAtRisk } from "../../lib/nextUp";
import { firstName, worstIssue } from "../../pages/helpers";
import { workflowStepKind } from "../../engine/workflowStepKind";
import { statusStyles } from "../ui";
import { executionTeamSnapshot, teamMetroLayout } from "./teamMetro";
import "./teamMetro.css";
const MilestoneExecutionChart = lazy(() => import("./MilestoneExecutionChart").then(module => ({ default: module.MilestoneExecutionChart })));
const LEFT = 194, COL = 144, ROW = 136, TOP = 154;
/**
 * Saved workflow definitions become actual tasks here; a dot never has separate state or a separate ID.
 * Since November 28, 2026 Plan no longer picks this team-row view: MetroChart draws saved-template runs with
 * MilestoneExecutionChart, the template's Settings graph. Kept only until its removal is agreed.
 */
export function TeamMetroChart({ state, sched, forecast, eventId, selectedId, onSelect }) {
    const event = state.events.find(item => item.id === eventId);
    const snapshot = executionTeamSnapshot(event);
    const graph = useMemo(() => snapshot ? teamMetroLayout(state.nodes.filter(node => node.eventId === eventId), snapshot) : null, [state.nodes, eventId, snapshot]);
    const styles = statusStyles(state);
    const marker = useId().replace(/:/g, "");
    const [hovered, setHovered] = useState(null);
    const [focused, setFocused] = useState(null);
    if (event?.workflowRun?.snapshot.milestoneGraph)
        return _jsx(Suspense, { fallback: _jsx("p", { className: "small muted", role: "status", children: "Loading activity workflow\u2026" }), children: _jsx(MilestoneExecutionChart, { state: state, sched: sched, forecast: forecast, eventId: eventId, selectedId: selectedId, onSelect: onSelect }) });
    if (!event || !graph)
        return null;
    const width = Math.max(640, LEFT + graph.columns * COL + 48);
    const height = TOP + Math.max(1, graph.lanes.length) * ROW;
    const point = (position) => ({ x: LEFT + position.col * COL, y: TOP + position.row * ROW });
    return _jsxs("div", { className: "team-metro-wrap", "data-testid": "team-execution-chart", children: [_jsxs("div", { className: "metro team-metro", "data-testid": "flow-chart", tabIndex: 0, role: "region", "aria-label": "Task tracks by team", children: [_jsxs("div", { className: "metro-canvas", style: { width, height }, children: [_jsxs("svg", { width: width, height: height, "aria-hidden": "true", children: [_jsx("defs", { children: _jsx("marker", { id: marker, markerWidth: "7", markerHeight: "7", refX: "6", refY: "3.5", orient: "auto", children: _jsx("path", { d: "M0 0 L7 3.5 L0 7 Z", className: "team-metro-arrow" }) }) }), graph.lanes.map(lane => _jsx("path", { className: "team-metro-guide", d: `M${LEFT - 44} ${TOP + lane.row * ROW} H${width - 36}` }, lane.team.id)), graph.links.map(link => {
                                        const a = point(graph.positions.get(link.from)), b = point(graph.positions.get(link.to));
                                        const bend = a.x + (b.x - a.x) / 2;
                                        const done = state.nodes.find(node => node.id === link.from)?.status === "done";
                                        return _jsx("path", { "data-testid": "team-execution-link", "data-from": link.from, "data-to": link.to, className: `m-line team-metro-link${done ? " done" : ""}`, d: `M${a.x + 14} ${a.y} C${bend} ${a.y} ${bend} ${b.y} ${b.x - 20} ${b.y}`, markerEnd: `url(#${marker})` }, `${link.from}=>${link.to}`);
                                    })] }), graph.lanes.map(lane => _jsxs("div", { className: "team-metro-lane", "data-testid": "team-execution-lane", "data-team-id": lane.team.id, role: "group", "aria-label": `${lane.team.name} task track`, style: { top: TOP + lane.row * ROW, height: ROW }, children: [_jsxs("span", { className: "team-metro-team", children: [_jsx("b", { children: lane.team.name }), _jsxs("span", { children: [lane.tasks.length, " task", lane.tasks.length === 1 ? "" : "s"] })] }), !lane.tasks.length && _jsx("span", { className: "team-metro-empty", children: "No tasks in this workflow" }), lane.tasks.map(({ node, col }) => {
                                        const plan = sched.nodes[node.id];
                                        const issue = worstIssue(plan?.issues);
                                        const status = nodeStop(node, state.today, isAtRisk(state, sched, forecast, node));
                                        const kind = workflowStepKind(node, event.workflowBranches) === "core" ? "baseline" : "situation";
                                        const owner = state.people.find(person => person.id === node.ownerId)?.name ?? "No owner";
                                        const tooltip = hovered === node.id || focused === node.id;
                                        const tooltipId = `${marker}-${col}-${lane.row}`;
                                        return _jsxs("div", { className: `m-node below team-metro-task${selectedId === node.id ? " is-selected" : ""}`, style: { "--x": `${LEFT + col * COL}px`, "--y": "0px" }, onPointerEnter: event => { if (event.pointerType !== "touch")
                                                setHovered(node.id); }, onPointerLeave: () => setHovered(null), children: [_jsx("button", { type: "button", className: `m-dot ${kind} ${status}`, "data-testid": `flow-node-${node.stepKey ?? node.id}`, "data-task-id": node.id, "aria-pressed": selectedId === node.id, "aria-label": `${node.title}. ${styles[node.status].label}. Owner ${owner}. Due ${plan ? fmtShort(plan.club) : "pending"}. ${kind === "baseline" ? "Core event step." : "Situation-based step."}${issue ? ` ${issue.text}` : ""}`, "aria-describedby": tooltip ? tooltipId : undefined, onFocus: () => setFocused(node.id), onBlur: () => setFocused(null), onClick: () => onSelect(node.id) }), _jsxs("span", { className: "m-label", "aria-hidden": "true", children: [_jsx("b", { children: node.title }), _jsxs("span", { children: [firstName(state, node.ownerId), plan ? ` · ${fmtShort(plan.club)}` : ""] })] }), tooltip && _jsxs("span", { id: tooltipId, role: "tooltip", className: "m-card", children: [_jsx("b", { children: node.title }), _jsxs("span", { children: [owner, " \u00B7 ", styles[node.status].label] }), plan && _jsxs("span", { children: ["Due ", fmtShort(plan.club)] }), issue && _jsx("span", { className: "m-card-warn", children: issue.text })] })] }, node.id);
                                    })] }, lane.team.id))] }), _jsxs("div", { className: "m-legend small", "aria-label": "Legend", children: [_jsxs("span", { children: [_jsx("i", { className: "m-dot done" }), "Done"] }), _jsxs("span", { children: [_jsx("i", { className: "m-dot now" }), "Started or due"] }), _jsxs("span", { children: [_jsx("i", { className: "m-dot todo" }), "Not started"] }), _jsxs("span", { children: [_jsx("i", { className: "m-dot risk" }), "At risk"] })] })] }), !!graph.issues.length && _jsx("div", { className: "team-metro-issues", role: "status", children: graph.issues.map(issue => _jsx("p", { className: "small muted", children: issue }, issue)) }), !!graph.unassigned.length && _jsxs("section", { className: "team-metro-unassigned", "aria-label": "Tasks needing a team", children: [_jsx("p", { className: "small muted", children: "No team yet" }), graph.unassigned.map(node => _jsx("button", { type: "button", className: "btn small", onClick: () => onSelect(node.id), "data-task-id": node.id, children: node.title }, node.id))] })] });
}
