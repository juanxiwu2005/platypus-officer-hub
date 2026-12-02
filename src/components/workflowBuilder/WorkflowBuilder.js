import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useState } from "react";
import { MAX_STEPS } from "../../engine/workflow";
import { createWorkflowMilestoneGraph, workflowMilestoneGraphError, workflowMilestoneSteps, WORKFLOW_START, WORKFLOW_DAY_ONE } from "../../engine/workflowMilestones";
import { orderedWorkflowSteps } from "../../engine/workflowSequence";
import { addDays } from "../../lib/dates";
import { roleLabels } from "../../data/structure";
import { useRail } from "../rail/RailContext";
import { createBuilderStep, editError, graphError, insertTeamBuilderStep } from "./model";
import { addMilestoneBranch, addMilestoneCheck, addMilestoneTask, moveMilestoneTask, moveMilestoneTasks, setMilestoneDayCount, syncMilestoneSnapshot } from "./milestoneCommands";
import { MilestoneWorkflowCanvas } from "./MilestoneWorkflowCanvas";
import { MilestoneDetails } from "./MilestoneDetails";
import { MenuButton } from "../workflowLibrary/MenuButton";
import "./workflowBuilder.css";
/** Definitions are edited here; the preview never creates executable activity tasks. */
export function WorkflowBuilder({ state, steps, branches, stepTeams, graph: inputGraph, teams, policy, eventDate: initialEventDate, onChange }) {
    const [view, setView] = useState("flow");
    const [selected, setSelected] = useState(null);
    const [history, setHistory] = useState([]);
    const [error, setError] = useState(null);
    const [connectFrom, setConnectFrom] = useState(null);
    const [eventDate, setEventDate] = useState(() => initialEventDate ?? addDays(state.today, 90));
    // Bulk assignment: while selectMode is on, canvas task clicks toggle `checked` instead of opening Details.
    const [selectMode, setSelectMode] = useState(false);
    const [checked, setChecked] = useState(() => new Set());
    const [notice, setNotice] = useState(null);
    const rail = useRail();
    const graph = useMemo(() => inputGraph ?? createWorkflowMilestoneGraph(steps, stepTeams), [inputGraph, steps, stepTeams]);
    const snapshot = useMemo(() => ({ steps, branches, stepTeams, milestoneGraph: graph }), [steps, branches, stepTeams, graph]);
    const teamIds = new Set(teams.map(team => team.id));
    const unmapped = steps.filter(step => !teamIds.has(stepTeams[step.key]));
    const step = steps.find(candidate => candidate.key === selected);
    const commit = (value) => {
        const next = syncMilestoneSnapshot(snapshot, value);
        const invalid = graphError(next.steps) ?? (next.milestoneGraph ? workflowMilestoneGraphError(next.milestoneGraph, next.steps) ?? graphError(workflowMilestoneSteps(next.steps, next.milestoneGraph)) : "Keep the workflow stations and team branches.");
        if (invalid) {
            setError(invalid);
            return false;
        }
        const problem = editError(snapshot, next, policy, state.roles);
        if (problem) {
            setError(problem);
            return false;
        }
        if (JSON.stringify(snapshot) === JSON.stringify(next))
            return true;
        setHistory(previous => [...previous.slice(-29), structuredClone(snapshot)]);
        setError(null);
        setNotice(null);
        onChange(next.steps, next.branches, next.stepTeams, next.milestoneGraph);
        return true;
    };
    const stopSelect = () => { setSelectMode(false); setChecked(new Set()); };
    const openNode = (key) => {
        // Selection belongs to one team branch; choosing anything else ends it.
        if (selectMode && !key.startsWith("branch:"))
            stopSelect();
        // The new Details mount one render later; clear the previous node's form now so fast typing can never land in it.
        if (key !== selected)
            rail.setWorkflowDetail(null);
        setSelected(key);
        setConnectFrom(null);
        rail.show({ kind: "workflow" });
    };
    const spineIds = new Set(graph.spine);
    const toggleCheck = (key) => {
        if (spineIds.has(key) || !steps.some(candidate => candidate.key === key))
            return;
        setChecked(previous => { const next = new Set(previous); if (next.has(key))
            next.delete(key);
        else
            next.add(key); return next; });
    };
    const startSelect = (branchId) => {
        const branch = graph.teamBranches.find(item => item.id === branchId) ?? graph.teamBranches.find(item => `branch:${item.id}` === selected) ?? graph.teamBranches[0];
        if (!branch) {
            setError("Choose a team branch first.");
            return;
        }
        setConnectFrom(null);
        setError(null);
        setNotice(null);
        setChecked(new Set());
        setSelectMode(true);
        if (selected !== `branch:${branch.id}`) {
            setSelected(`branch:${branch.id}`);
            rail.show({ kind: "workflow" });
        }
    };
    const assign = (branchId) => {
        const branch = graph.teamBranches.find(item => item.id === branchId);
        if (!branch)
            return;
        const keys = [...checked].filter(key => !branch.stepIds.includes(key) && steps.some(candidate => candidate.key === key));
        if (!keys.length) {
            stopSelect();
            return;
        }
        if (!commit(moveMilestoneTasks(snapshot, keys, branchId)))
            return;
        stopSelect();
        setNotice(`Moved ${keys.length} step${keys.length === 1 ? "" : "s"} to ${teams.find(team => team.id === branch.teamId)?.name ?? "the team branch"}.`);
    };
    useEffect(() => {
        if (!selectMode)
            return;
        // Capture phase so Escape leaves selection before the rail treats it as "close Details". An open menu handles its own Escape.
        const escape = (event) => {
            if (event.key !== "Escape" || (event.target instanceof Element && event.target.closest("[role=menu]")))
                return;
            event.preventDefault();
            stopSelect();
        };
        window.addEventListener("keydown", escape, true);
        return () => window.removeEventListener("keydown", escape, true);
    }, [selectMode]);
    const select = (key) => {
        if (connectFrom) {
            const target = steps.find(candidate => candidate.key === key);
            if (target && commit({ ...snapshot, steps: steps.map(candidate => candidate.key === key ? { ...candidate, dependsOn: [...new Set([...(candidate.dependsOn ?? []), connectFrom])] } : candidate) }))
                setConnectFrom(null);
            return;
        }
        openNode(key);
    };
    const close = () => { stopSelect(); setSelected(null); rail.closeDetail(); };
    const insert = (position) => {
        if (!step)
            return;
        const next = insertTeamBuilderStep(snapshot, step.key, position);
        if (commit(next))
            openNode(next.steps[next.steps.length - 1].key);
    };
    useEffect(() => {
        if (!selected || selected === "__new_branch__")
            return;
        const exists = steps.some(item => item.key === selected) || graph.spine.includes(selected) || graph.teamBranches.some(item => `branch:${item.id}` === selected);
        if (!exists)
            setSelected(WORKFLOW_DAY_ONE);
    }, [selected, steps, graph]);
    useEffect(() => {
        if (!selected) {
            rail.setWorkflowDetail(null);
            return;
        }
        rail.setWorkflowDetail(_jsx(MilestoneDetails, { selected: selected, snapshot: snapshot, state: state, teams: teams, policy: policy, eventDate: eventDate, onEventDate: setEventDate, onChange: commit, onInsert: insert, onSelect: openNode, onClose: close, selectMode: selectMode, checkedCount: checked.size, onStartSelect: startSelect, onAssign: assign, onCancelSelect: stopSelect, onConnect: () => { stopSelect(); setConnectFrom(selected); } }, selected));
        return () => rail.setWorkflowDetail(null);
    }, [selected, snapshot, state.roles, state.people, state.org.workflowRoleTeams, teams, policy, onChange, eventDate, selectMode, checked]);
    const addTask = (branchId, check = false) => {
        let base = snapshot;
        const chosenBranch = branchId ?? graph.teamBranches.find(item => item.id === selected?.slice(7) || item.stepIds.includes(selected ?? ""))?.id ?? graph.teamBranches[0]?.id;
        let target = chosenBranch;
        if (!target && !check) {
            const teamId = teams[0]?.id;
            if (!teamId) {
                setError("Create your organization teams in Teams before adding a team task.");
                return;
            }
            base = addMilestoneBranch(base, { teamId, fromId: WORKFLOW_START, toId: graph.spine.find(id => id !== WORKFLOW_START) ?? WORKFLOW_DAY_ONE });
            target = base.milestoneGraph?.teamBranches.at(-1)?.id;
        }
        let next = check ? addMilestoneCheck(base) : addMilestoneTask(base, target);
        const fresh = next.steps.find(candidate => !steps.some(previous => previous.key === candidate.key));
        if (fresh && check && !next.stepTeams[fresh.key] && teams[0])
            next = { ...next, stepTeams: { ...next.stepTeams, [fresh.key]: teams[0].id } };
        if (commit(next) && fresh)
            openNode(fresh.key);
    };
    return _jsx("section", { className: "wfb form-stack", "data-testid": "workflow-builder", "aria-label": "Workflow builder", children: _jsxs("div", { className: "wfb-card", children: [_jsxs("div", { className: "wfb-toolbar", children: [_jsxs("div", { className: "wfb-tools", children: [_jsxs("button", { type: "button", className: "btn small", "aria-label": "Undo edit", disabled: !history.length, onClick: () => {
                                        const previous = history[history.length - 1];
                                        if (!previous)
                                            return;
                                        setHistory(items => items.slice(0, -1));
                                        setError(null);
                                        setNotice(null);
                                        setConnectFrom(null);
                                        stopSelect();
                                        onChange(previous.steps, previous.branches, previous.stepTeams, previous.milestoneGraph);
                                    }, children: [_jsx("span", { "aria-hidden": "true", children: "\u21B6" }), " Undo"] }), _jsxs("div", { className: "seg", role: "group", "aria-label": "Editor view", children: [_jsx("button", { type: "button", "aria-pressed": view === "flow", onClick: () => setView("flow"), children: "Flow" }), _jsx("button", { type: "button", "aria-pressed": view === "quick", onClick: () => { stopSelect(); setView("quick"); }, children: "Quick entry" })] }), _jsx("div", { className: "seg", role: "group", "aria-label": "Workflow length", children: [1, 2].map(count => _jsxs("button", { type: "button", "aria-pressed": graph.eventDays.length === count, onClick: () => { if (graph.eventDays.length !== count)
                                            commit(setMilestoneDayCount(snapshot, count)); }, children: [count, "-day"] }, count)) })] }), _jsxs("div", { className: "wfb-tools", children: [_jsx("button", { type: "button", className: "btn small", "aria-pressed": selectMode, disabled: view !== "flow", onClick: () => selectMode ? stopSelect() : startSelect(), children: "Select steps" }), _jsx("button", { type: "button", className: "btn small btn-primary", disabled: steps.length >= MAX_STEPS, onClick: () => addTask(), children: "+ Task" }), _jsx(MenuButton, { label: "Add", items: [
                                        { label: "Team branch", onSelect: () => openNode("__new_branch__"), disabled: !teams.length || graph.teamBranches.length >= 60, hint: !teams.length ? "Create teams first." : graph.teamBranches.length >= 60 ? "A workflow can have up to 60 team branches." : undefined },
                                        { label: "Full check", onSelect: () => addTask(undefined, true), disabled: steps.length >= MAX_STEPS, hint: steps.length >= MAX_STEPS ? `A workflow can have up to ${MAX_STEPS} tasks.` : undefined },
                                        { label: "Event day", onSelect: () => { if (commit(setMilestoneDayCount(snapshot, 2)))
                                                openNode("__event2__"); }, disabled: graph.eventDays.length >= 2, hint: graph.eventDays.length >= 2 ? "This workflow already has two event days." : undefined },
                                    ] })] })] }), error && _jsx("p", { className: "small late-text", role: "alert", children: error }), notice && _jsx("p", { className: "small", role: "status", children: notice }), selectMode && _jsx("p", { className: "small wfb-select-hint", role: "status", children: "Selecting steps. Press Escape to stop." }), connectFrom && _jsxs("p", { className: "small", role: "status", children: ["Choose the task that waits for \u201C", steps.find(candidate => candidate.key === connectFrom)?.title, "\u201D. ", _jsx("button", { type: "button", className: "link", onClick: () => setConnectFrom(null), children: "Cancel connection" })] }), unmapped.length > 0 && _jsxs("div", { className: "wfb-unassigned", role: "status", children: [_jsxs("span", { children: [unmapped.length, " task", unmapped.length === 1 ? " needs" : "s need", " a team:"] }), unmapped.map(candidate => _jsx("button", { type: "button", className: "link", onClick: () => select(candidate.key), children: candidate.title || "Untitled task" }, candidate.key))] }), view === "quick" ? _jsx(QuickEntry, { state: state, snapshot: snapshot, teams: teams, onChange: commit, onSelect: select, selected: selected }) : _jsx(MilestoneWorkflowCanvas, { steps: steps, graph: graph, teams: teams, eventDate: eventDate, selected: selected, selectMode: selectMode, checked: checked, onSelect: select, onToggleCheck: toggleCheck, onAddTask: addTask, onMove: (key, branchId, targetId, before) => commit(moveMilestoneTask(snapshot, key, branchId, targetId, before)), onLaneOrder: milestoneGraph => commit({ ...snapshot, milestoneGraph }) })] }) });
}
function QuickEntry({ state, snapshot, teams, onChange, onSelect, selected }) {
    const [names, setNames] = useState("");
    const [team, setTeam] = useState(teams[0]?.id ?? "");
    const [role, setRole] = useState("");
    const [error, setError] = useState(null);
    const labels = roleLabels(state.roles);
    const add = (event) => {
        event.preventDefault();
        const titles = names.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
        if (!titles.length) {
            setError("Enter at least one task name.");
            return;
        }
        if (titles.some(title => title.length > 120)) {
            setError("Keep task names to 120 characters.");
            return;
        }
        if (titles.length + snapshot.steps.length > MAX_STEPS) {
            setError(`A workflow can have up to ${MAX_STEPS} tasks.`);
            return;
        }
        const chosen = snapshot.steps.find(step => step.key === selected);
        const assignedTeam = team || (chosen ? snapshot.stepTeams[chosen.key] : "");
        const reference = chosen && snapshot.stepTeams[chosen.key] === assignedTeam ? chosen : orderedWorkflowSteps(snapshot.steps).filter(step => snapshot.stepTeams[step.key] === assignedTeam).at(-1);
        const chosenRole = state.roles.find(candidate => candidate.id === role);
        const fresh = titles.map(title => createBuilderStep(title, reference, snapshot.branches));
        fresh.forEach((step, index) => {
            if (chosenRole) {
                step.ownerRoleId = chosenRole.id;
                step.fn = chosenRole.fn;
            }
            step.dependsOn = index > 0 ? [fresh[index - 1].key] : reference ? [reference.key] : [];
        });
        const stepTeams = { ...snapshot.stepTeams };
        if (assignedTeam)
            fresh.forEach(step => { stepTeams[step.key] = assignedTeam; });
        const following = snapshot.steps.map(step => reference && snapshot.stepTeams[step.key] === assignedTeam && step.dependsOn?.includes(reference.key) ? { ...step, dependsOn: step.dependsOn.map(id => id === reference.key ? fresh[fresh.length - 1].key : id) } : step);
        if (onChange({ ...snapshot, steps: [...following, ...fresh], stepTeams })) {
            setNames("");
            setError(null);
        }
    };
    return _jsxs("div", { className: "wfb-quick form-stack", children: [_jsxs("form", { className: "form-stack", onSubmit: add, children: [_jsxs("label", { children: ["Task names", _jsx("textarea", { "aria-label": "Task names", rows: 4, value: names, onChange: event => setNames(event.target.value), placeholder: "Agree visit\nConfirm transport\nShare briefing" })] }), _jsxs("div", { className: "wfb-quick-fields", children: [_jsxs("label", { children: ["Assign team", _jsxs("select", { value: team, onChange: event => setTeam(event.target.value), children: [_jsx("option", { value: "", children: "Choose later" }), teams.map(item => _jsx("option", { value: item.id, children: item.name }, item.id))] })] }), _jsxs("label", { children: ["Assign role", _jsxs("select", { value: role, onChange: event => setRole(event.target.value), children: [_jsx("option", { value: "", children: selected ? "Use selected task's role" : "Choose later" }), state.roles.filter(item => item.fn !== "advisor").map(item => _jsx("option", { value: item.id, children: labels.get(item.id) }, item.id))] })] })] }), _jsx("p", { className: "small muted", children: "One task per line." }), error && _jsx("p", { className: "small late-text", role: "alert", children: error }), _jsx("div", { children: _jsx("button", { type: "submit", className: "btn primary", children: "Add tasks" }) })] }), _jsx("div", { className: "wfb-table-scroll", children: _jsxs("table", { className: "tbl wfb-table", children: [_jsx("caption", { className: "sr-only", children: "Workflow tasks and prerequisites" }), _jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Task" }), _jsx("th", { children: "Team" }), _jsx("th", { children: "Owner role" }), _jsx("th", { children: "Workdays" }), _jsx("th", { children: "Waits for" })] }) }), _jsx("tbody", { children: snapshot.steps.map(step => _jsxs("tr", { children: [_jsx("td", { children: _jsx("button", { type: "button", className: "link", onClick: () => onSelect(step.key), children: step.title || "Untitled task" }) }), _jsx("td", { children: teams.find(item => item.id === snapshot.stepTeams[step.key])?.name ?? "Choose team" }), _jsx("td", { children: step.ownerRoleId ? labels.get(step.ownerRoleId) ?? "Missing role" : "Choose role" }), _jsx("td", { children: step.estDays }), _jsx("td", { children: (step.dependsOn ?? []).map(id => snapshot.steps.find(candidate => candidate.key === id)?.title ?? "Missing task").join(", ") || "None" })] }, step.key)) })] }) })] });
}
