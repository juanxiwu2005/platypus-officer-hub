import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { roleLabels } from "../../data/structure";
import { officers } from "../../data/permissions";
import { isAsuStep } from "../../engine/workflowPolicy";
import { EVENT_STEPS } from "../../engine/playbooks";
import { branchConditions, conditionLabel, placementOf, resolveBranches } from "../../engine/workflowBranches";
import { workflowStepKind } from "../../engine/workflowStepKind";
import { workflowMilestoneDates, workflowMilestoneTaskDate, WORKFLOW_START, WORKFLOW_DONE } from "../../engine/workflowMilestones";
import { fmtLong } from "../../lib/dates";
import { WorkflowEffortInput } from "../setup/WorkflowEffortInput";
import { builderDeletionReason, deleteBuilderStep, graphError } from "./model";
import { addMilestoneBranch, assignMilestoneBranchTeam, moveMilestoneTask } from "./milestoneCommands";
const stepCount = (count) => `${count} step${count === 1 ? "" : "s"}`;
export function milestoneStationTitle(graph, steps, id) {
    return id === WORKFLOW_START ? graph.start.title : id === WORKFLOW_DONE ? graph.done.title : graph.eventDays.find(day => day.id === id)?.title ?? steps.find(step => step.key === id)?.title ?? id;
}
export function MilestoneDetails(props) {
    const { selected, snapshot, onChange, onClose } = props;
    const graph = snapshot.milestoneGraph;
    const patchGraph = (patch) => onChange({ ...snapshot, milestoneGraph: { ...graph, ...patch } });
    const step = snapshot.steps.find(item => item.key === selected);
    const day = graph.eventDays.find(item => item.id === selected);
    const endpoint = selected === WORKFLOW_START ? "start" : selected === WORKFLOW_DONE ? "done" : null;
    const branch = graph.teamBranches.find(item => `branch:${item.id}` === selected);
    const branchTeam = branch && props.teams.find(team => team.id === branch.teamId);
    const heading = step ? "Task details" : selected === "__new_branch__" ? "Add team branch" : branch ? branchTeam ? `${branchTeam.name} path` : "Team branch" : day ? "Event day" : "Workflow station";
    return _jsxs("section", { className: "form-stack wfb-details", "data-testid": "workflow-builder-details", "aria-label": `Details: ${milestoneStationTitle(graph, snapshot.steps, selected)}`, children: [_jsxs("header", { className: "wfb-detail-header", children: [_jsxs("div", { className: "wfb-detail-title", children: [_jsx("h3", { children: heading }), branch && _jsx("span", { className: "tag", children: stepCount(branch.stepIds.length) })] }), _jsx("button", { type: "button", className: "btn small btn-quiet", onClick: onClose, children: "Close" })] }), endpoint && _jsxs(_Fragment, { children: [_jsxs("label", { children: ["Station name", _jsx("input", { maxLength: 120, value: graph[endpoint].title, onChange: event => patchGraph({ [endpoint]: { ...graph[endpoint], title: event.target.value } }) })] }), _jsxs("label", { children: ["Details", _jsx("textarea", { "aria-label": "Details", rows: 5, maxLength: 2000, value: graph[endpoint].details, onChange: event => patchGraph({ [endpoint]: { ...graph[endpoint], details: event.target.value } }) })] })] }), day && _jsxs(_Fragment, { children: [_jsxs("label", { children: ["Event day name", _jsx("input", { maxLength: 120, value: day.title, onChange: event => patchGraph({ eventDays: graph.eventDays.map(item => item.id === day.id ? { ...item, title: event.target.value } : item) }) })] }), _jsx(WholeNumber, { label: "Days after Day 1", value: day.offsetDays, min: day === graph.eventDays[0] ? 0 : 1, max: 365, disabled: day === graph.eventDays[0], onCommit: offsetDays => patchGraph({ eventDays: graph.eventDays.map(item => item.id === day.id ? { ...item, offsetDays } : item) }) }, day.id), _jsxs("p", { className: "small", children: [fmtLong(workflowMilestoneDates(graph, props.eventDate)[day.id]), " \u00B7 fixed date"] }), day === graph.eventDays[0] && _jsxs("label", { children: ["Preview event date", _jsx("input", { type: "date", value: props.eventDate, onChange: event => { if (/^\d{4}-\d{2}-\d{2}$/.test(event.target.value))
                                    props.onEventDate(event.target.value); } }), _jsx("span", { className: "small muted", children: "Preview only" })] }), _jsxs("label", { children: ["Details", _jsx("textarea", { "aria-label": "Details", rows: 5, maxLength: 2000, value: day.details, onChange: event => patchGraph({ eventDays: graph.eventDays.map(item => item.id === day.id ? { ...item, details: event.target.value } : item) }) })] })] }), (selected === "__new_branch__" || selected.startsWith("branch:")) && _jsx(BranchDetails, { ...props, graph: graph }), step && _jsx(TaskDetails, { ...props, step: step, graph: graph })] });
}
function BranchDetails({ selected, snapshot, graph, teams, onChange, onSelect, onClose, state, selectMode, checkedCount, onStartSelect, onAssign, onCancelSelect }) {
    const branch = graph.teamBranches.find(item => `branch:${item.id}` === selected);
    const [teamId, setTeam] = useState(teams[0]?.id ?? "");
    const [fromId, setFrom] = useState(graph.spine[0]);
    const [toId, setTo] = useState(graph.spine.find(id => id !== WORKFLOW_START) ?? WORKFLOW_DONE);
    const from = branch?.fromId ?? fromId, to = branch?.toId ?? toId;
    const patch = (values) => onChange({ ...snapshot, milestoneGraph: { ...graph, teamBranches: graph.teamBranches.map(item => item.id === branch?.id ? { ...item, ...values } : item) } });
    const label = (id) => milestoneStationTitle(graph, snapshot.steps, id);
    const teamSelect = _jsxs("label", { children: ["Team", _jsxs("select", { value: branch?.teamId ?? teamId, onChange: event => { if (branch)
                    onChange(assignMilestoneBranchTeam(snapshot, branch.id, event.target.value));
                else
                    setTeam(event.target.value); }, children: [_jsx("option", { value: "", children: "Choose team" }), teams.map(team => _jsx("option", { value: team.id, children: team.name }, team.id))] })] });
    const interval = _jsxs(_Fragment, { children: [_jsxs("label", { children: ["Starts at", _jsx("select", { value: from, onChange: event => { if (branch)
                            patch({ fromId: event.target.value });
                        else {
                            setFrom(event.target.value);
                            if (graph.spine.indexOf(event.target.value) >= graph.spine.indexOf(to))
                                setTo(graph.spine[graph.spine.indexOf(event.target.value) + 1]);
                        } }, children: graph.spine.slice(0, -1).filter(id => !branch || graph.spine.indexOf(id) < graph.spine.indexOf(to)).map(id => _jsx("option", { value: id, children: label(id) }, id)) })] }), _jsxs("label", { children: ["Joins at", _jsx("select", { value: to, onChange: event => branch ? patch({ toId: event.target.value }) : setTo(event.target.value), children: graph.spine.filter(id => graph.spine.indexOf(id) > graph.spine.indexOf(from)).map(id => _jsx("option", { value: id, children: label(id) }, id)) })] })] });
    if (!branch)
        return _jsxs(_Fragment, { children: [teamSelect, interval, _jsx("button", { type: "button", className: "btn btn-primary", disabled: !teams.some(team => team.id === teamId), onClick: () => { const next = addMilestoneBranch(snapshot, { teamId, fromId: from, toId: to }); if (onChange(next)) {
                        const fresh = next.milestoneGraph?.teamBranches.at(-1);
                        if (fresh)
                            onSelect(`branch:${fresh.id}`);
                    } }, children: "Add branch" })] });
    // Roster: current officers whose role the organization grouped into this team (Settings → Teams).
    const people = new Map(officers(state).map(person => [person.id, person]));
    const roster = branch.teamId ? state.roles.filter(role => state.org.workflowRoleTeams?.[role.id] === branch.teamId && role.holderId && people.has(role.holderId)).map(role => ({ id: role.id, text: `${people.get(role.holderId).name.trim().split(/\s+/)[0]} · ${role.displayName}` })) : [];
    return _jsxs(_Fragment, { children: [teamSelect, _jsxs("div", { className: "form-stack tight", children: [_jsx("span", { className: "small muted", id: `wfb-roster-${branch.id}`, children: "Team roster" }), roster.length ? _jsx("ul", { className: "wfb-roster", "aria-labelledby": `wfb-roster-${branch.id}`, children: roster.map(item => _jsx("li", { className: "wfb-roster-chip", children: item.text }, item.id)) }) : _jsx("p", { className: "small muted wfb-roster-empty", children: "No roles mapped to this team yet. Map roles in Teams." })] }), interval, _jsx("div", { className: "wfb-assign", role: "group", "aria-label": "Assign steps", children: selectMode ? _jsxs(_Fragment, { children: [_jsxs("span", { className: "tag accent", "aria-live": "polite", children: [stepCount(checkedCount), " selected"] }), _jsxs("div", { className: "action-row", children: [_jsxs("button", { type: "button", className: "btn small btn-primary", disabled: !checkedCount, onClick: () => onAssign(branch.id), children: ["Assign ", stepCount(checkedCount)] }), _jsx("button", { type: "button", className: "btn small", onClick: onCancelSelect, children: "Cancel" })] }), _jsx("p", { className: "small muted", children: "Click steps on the canvas to add or remove them." })] }) : _jsx("button", { type: "button", className: "btn small", onClick: () => onStartSelect(branch.id), children: "+ Select steps" }) }), _jsxs("label", { children: ["Description", _jsx("textarea", { "aria-label": "Description", rows: 3, maxLength: 400, value: branch.details ?? "", placeholder: "What this team does on this path", onChange: event => patch({ details: event.target.value }) })] }), _jsxs("div", { className: "form-stack tight", children: [_jsx("button", { type: "button", className: "btn small wfb-danger", disabled: !!branch.stepIds.length, onClick: () => { if (onChange({ ...snapshot, milestoneGraph: { ...graph, teamBranches: graph.teamBranches.filter(item => item.id !== branch.id) } }))
                            onClose(); }, children: "Delete team branch" }), !!branch.stepIds.length && _jsx("p", { className: "small muted", children: "Move its steps first." })] })] });
}
function TaskDetails({ step, graph, snapshot, state, teams, policy, eventDate, onChange, onInsert, onClose, onConnect }) {
    const { steps, branches } = snapshot;
    const patch = (value) => onChange({ ...snapshot, steps: steps.map(item => item.key === step.key ? { ...item, ...value } : item) });
    const labels = roleLabels(state.roles), locked = isAsuStep(step), cannotDelete = builderDeletionReason(step, policy, steps);
    // A step that came with the preset can be brought back by Versions → Restore Platypus preset.
    const restorable = policy === "standard" && !cannotDelete && !step.custom && EVENT_STEPS.some(original => original.key === step.key);
    const waits = step.dependsOn ?? [];
    const candidates = steps.filter(candidate => candidate.key !== step.key && !waits.includes(candidate.key) && !graphError(steps.map(item => item.key === step.key ? { ...item, dependsOn: [...waits, candidate.key] } : item)));
    const definitions = resolveBranches(steps, branches).filter(item => policy === "standard" || branches?.some(authored => authored.id === item.id) || steps.some(candidate => placementOf(candidate).branchId === item.id));
    const business = definitions.find(item => item.id === placementOf(step).branchId);
    const route = graph.teamBranches.find(item => item.stepIds.includes(step.key)), anchor = graph.taskAnchors[step.key];
    const anchorPatch = (value) => onChange({ ...snapshot, milestoneGraph: { ...graph, taskAnchors: { ...graph.taskAnchors, [step.key]: { ...anchor, ...value } } } });
    const due = workflowMilestoneTaskDate(graph, step.key, eventDate);
    return _jsxs(_Fragment, { children: [_jsxs("label", { children: ["Task name", _jsx("input", { value: step.title, maxLength: 120, onChange: event => patch({ title: event.target.value }) })] }), _jsxs("label", { children: ["Step type", _jsxs("select", { value: workflowStepKind(step, branches), onChange: event => patch({ stepKind: event.target.value }), children: [_jsx("option", { value: "core", children: "Core event step" }), _jsx("option", { value: "situation", children: "Situation-based step" })] })] }), _jsxs("label", { children: ["Team branch", _jsxs("select", { value: route?.id ?? "__main__", onChange: event => onChange(moveMilestoneTask(snapshot, step.key, event.target.value)), children: [_jsx("option", { value: "__main__", children: "Main line" }), graph.teamBranches.map(branch => _jsxs("option", { value: branch.id, children: [teams.find(team => team.id === branch.teamId)?.name ?? "Choose team", " \u00B7 ", milestoneStationTitle(graph, steps, branch.fromId), " \u2192 ", milestoneStationTitle(graph, steps, branch.toId)] }, branch.id))] })] }), _jsxs("label", { children: ["Team", _jsxs("select", { value: route?.teamId ?? snapshot.stepTeams[step.key] ?? "", onChange: event => { if (route) {
                            onChange(assignMilestoneBranchTeam(snapshot, route.id, event.target.value));
                            return;
                        } const mapping = { ...snapshot.stepTeams }; if (event.target.value)
                            mapping[step.key] = event.target.value;
                        else
                            delete mapping[step.key]; onChange({ ...snapshot, stepTeams: mapping }); }, children: [_jsx("option", { value: "", children: "Choose team" }), teams.map(team => _jsx("option", { value: team.id, children: team.name }, team.id))] })] }), _jsxs("label", { children: ["Done by", _jsxs("select", { value: step.ownerRoleId ?? "", onChange: event => { const role = state.roles.find(candidate => candidate.id === event.target.value); patch({ ownerRoleId: role?.id ?? null, ...(role ? { fn: role.fn } : {}) }); }, children: [_jsx("option", { value: "", children: "Unassigned" }), state.roles.filter(role => role.fn !== "advisor").map(role => _jsx("option", { value: role.id, children: labels.get(role.id) }, role.id))] })] }), _jsx(WorkflowEffortInput, { value: step.estDays, onCommit: patch }), _jsxs("label", { children: ["Event day", _jsx("select", { disabled: locked, value: anchor.eventDayId, onChange: event => anchorPatch({ eventDayId: event.target.value }), children: graph.eventDays.map((day, index) => _jsxs("option", { value: day.id, children: ["Day ", index + 1, " \u00B7 ", day.title] }, day.id)) })] }), _jsx(WholeNumber, { label: "Finish by (T\u00B1)", value: anchor.offsetDays, min: -365, max: 365, disabled: locked, onCommit: offsetDays => anchorPatch({ offsetDays }) }), _jsxs("label", { children: ["Target unit", _jsxs("select", { disabled: locked, value: anchor.unit ?? "calendar", onChange: event => anchorPatch({ unit: event.target.value }), children: [_jsx("option", { value: "calendar", children: "Calendar days" }), _jsx("option", { value: "business", children: "Business days" })] })] }), due && _jsxs("p", { className: "small muted", children: ["Preview target: ", fmtLong(due), "."] }), _jsxs("label", { children: ["Details", _jsx("textarea", { "aria-label": "Details", rows: 4, maxLength: 400, value: step.why, onChange: event => patch({ why: event.target.value }) })] }), !!definitions.length && _jsxs("label", { children: ["Include with", _jsxs("select", { disabled: locked || (policy === "standard" && ["finalcheck", "checkin", "headcount"].includes(step.key)), value: placementOf(step).branchId, onChange: event => {
                            const definition = definitions.find(item => item.id === event.target.value);
                            patch({ placement: { branchId: event.target.value, order: placementOf(step).order }, ...(definition ? { phase: definition.side === "after_event" ? "close" : "prepare" } : {}) });
                        }, children: [_jsx("option", { value: "main", children: "Main" }), definitions.filter(item => item.id !== "main").map(item => _jsx("option", { value: item.id, children: item.title }, item.id))] })] }), business && branchConditions(business).length > 0 && _jsxs("p", { className: "small muted", children: ["Included when: ", branchConditions(business).map(conditionLabel).join(", "), "."] }), locked && _jsx("p", { className: "small muted", children: "Locked by a school rule." }), _jsxs("div", { className: "form-stack", children: [_jsx("span", { className: "small muted", children: "Waits for \u00B7 all must finish" }), !waits.length && _jsx("span", { className: "small", children: "Nothing" }), waits.map(id => _jsxs("div", { className: "wfb-prerequisite small", children: [_jsx("span", { children: steps.find(candidate => candidate.key === id)?.title ?? "Missing task" }), _jsx("button", { type: "button", className: "link", "aria-label": `Remove prerequisite ${steps.find(candidate => candidate.key === id)?.title ?? id}`, onClick: () => patch({ dependsOn: waits.filter(key => key !== id) }), children: "Remove" })] }, id)), _jsx("label", { className: "sr-only", htmlFor: `wfb-prerequisite-${step.key}`, children: "Add prerequisite" }), _jsxs("select", { id: `wfb-prerequisite-${step.key}`, "aria-label": "Add prerequisite", value: "", onChange: event => { if (event.target.value)
                            patch({ dependsOn: [...waits, event.target.value] }); }, children: [_jsx("option", { value: "", children: "+ Prerequisite" }), candidates.map(candidate => _jsx("option", { value: candidate.key, children: candidate.title }, candidate.key))] })] }), _jsx("div", { className: "action-row", children: _jsx("button", { type: "button", className: "btn small", onClick: onConnect, children: "Connect on canvas" }) }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "button", className: "btn small", onClick: () => onInsert("before"), children: "Add before" }), _jsx("button", { type: "button", className: "btn small", onClick: () => onInsert("after"), children: "Add next" })] }), _jsx("button", { type: "button", className: "btn small", disabled: !!cannotDelete, title: cannotDelete ?? undefined, onClick: () => { if (!cannotDelete && onChange(deleteBuilderStep(snapshot, step.key)))
                    onClose(); }, children: "Delete task" }), cannotDelete && _jsx("p", { className: "small muted", children: cannotDelete }), restorable && _jsx("p", { className: "small muted", children: "Restore Platypus preset brings it back." })] });
}
function WholeNumber({ label, value, min, max, disabled, onCommit }) {
    const [raw, setRaw] = useState(String(value)), [invalid, setInvalid] = useState(false);
    useEffect(() => { setRaw(String(value)); setInvalid(false); }, [value]);
    return _jsxs("label", { children: [label, _jsx("input", { "aria-label": label, type: "number", inputMode: "numeric", step: 1, min: min, max: max, disabled: disabled, value: raw, "aria-invalid": invalid || undefined, onChange: event => {
                    const text = event.target.value;
                    setRaw(text);
                    const next = Number(text);
                    if (!text || !Number.isInteger(next) || next < min || next > max) {
                        setInvalid(true);
                        return;
                    }
                    setInvalid(!onCommit(next));
                }, onBlur: () => { if (invalid) {
                    setRaw(String(value));
                    setInvalid(false);
                } } }), invalid && _jsxs("span", { className: "small late-text", role: "alert", children: ["Enter a whole number from ", min, " to ", max, "."] })] });
}
