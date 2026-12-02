import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { STATUS_DEFAULTS, STATUS_ORDER } from "../components/ui/statusDefaults";
import { useStore } from "../data/store";
import { canLead, isOfficer, isPresident, officers } from "../data/permissions";
import { teamLeadOf, teamMembers } from "../data/teamLeads";
import { validateReply } from "../data/taskWorkflow";
import { isBudgetControlledNode } from "../engine/eventBudget";
import { taskWorkActor } from "./authorization";
import { saveFailedText, taskDefinitionKey } from "./data";
import { TaskTargetForm } from "./TaskTargetForm";
import { doneSlotKey, useDoneSlotRef } from "./completion";
/** The six fixed status names (S3, 2026-11-23); the same words as every StatusPill. */
export const TASK_STATUS = Object.fromEntries(STATUS_ORDER.map(s => [s, STATUS_DEFAULTS[s].label]));
/** An assignment bumps ownerVersion, which remounts this component (TaskDetail's key); its confirmation and focus carry over here. */
const assignedNotices = new Map();
export function TaskProgress({ node, actorId, authorization, initialReply, readOnly = false }) {
    const { state, tryDispatch, saveProblem, getState } = useStore();
    const [form, setForm] = useState(initialReply === "waiting" || initialReply === "extension" ? initialReply : "");
    const [person, setPerson] = useState(node.waitingOnPersonId ?? "other");
    const [input, setInput] = useState({ waitingOn: node.waitingOn ?? "", });
    const [error, setError] = useState("");
    const [carried] = useState(() => { const text = assignedNotices.get(node.id) ?? ""; assignedNotices.delete(node.id); return text; });
    const [notice, setNotice] = useState(carried);
    const root = useRef(null);
    useEffect(() => { if (carried)
        root.current?.focus(); }, [carried]);
    const label = (status) => TASK_STATUS[status];
    const doneSlot = useDoneSlotRef(doneSlotKey(node.id, actorId, authorization));
    const editable = !readOnly && taskWorkActor(state, node.id, authorization) === actorId && state.people.some(p => p.id === actorId && isOfficer(p)) && (!node.ownerId || node.ownerId === actorId || isPresident(state, actorId)) && !(node.status === "done" && isBudgetControlledNode(node));
    function update(reply, value = {}) {
        setError("");
        setNotice("");
        const before = getState(), current = before.nodes.find(n => n.id === node.id);
        if (!current)
            return;
        const problem = reply === "claim" ? null : validateReply(before, current, actorId, reply, value);
        if (problem) {
            setError(problem);
            return;
        }
        let action;
        if (authorization?.kind === "access") {
            action = { type: "taskAccessAction", token: authorization.token, update: { kind: reply === "help" ? "stuck" : reply, ...value } };
        }
        else if (authorization?.kind === "legacy")
            action = { type: "officerAction", token: authorization.token, reply, input: value };
        else
            action = reply === "claim" ? { type: "claimTask", nodeId: node.id } : { type: "replyTask", nodeId: node.id, reply, input: value };
        const accepted = tryDispatch(action);
        const after = getState(), saved = after.nodes.find(n => n.id === node.id);
        const expected = reply === "claim" || reply === "todo" ? "accepted" : reply === "waiting" ? "waiting" : reply === "help" ? "blocked" : reply === "done" ? "done" : "in_progress";
        if (!accepted || saved?.status !== expected || (reply === "waiting" && (saved.waitingOn !== value.waitingOn?.trim() || (saved.waitingOnPersonId ?? null) !== (value.waitingOnPersonId ?? null)))) {
            setError(saveFailedText(saveProblem(), "Update not saved. Try again."));
            return;
        }
        setForm("");
        setNotice(current.status === "done" ? "Task reopened." : "Saved.");
    }
    // Juanxi (2026-11-27): the president (or vice president) assigns a Stuck or Not claimed task right here:
    // "I've got it" takes it, or pick a teammate. Same store path as Edit task's Owner (updateNode), so it is ready in their To do.
    const leadAssigns = !readOnly && !authorization && actorId === state.viewerId && canLead(state) && (node.status === "unclaimed" || node.status === "blocked" || (node.status === "waiting" && node.waitingOnPersonId === actorId));
    // Option A (Juanxi 2026-11-28): the event's team lead hands any open task of their team to a teammate.
    const teamAssigns = !leadAssigns && !readOnly && !authorization && actorId === state.viewerId && node.status !== "done" && teamLeadOf(state, node) === actorId;
    const assigns = leadAssigns || teamAssigns;
    function assign(ownerId) {
        setError("");
        setNotice("");
        const before = getState().nodes.find(n => n.id === node.id);
        if (!before || !ownerId || before.ownerId === ownerId)
            return;
        const expectedTask = taskDefinitionKey(before);
        const accepted = tryDispatch(teamAssigns ? { type: "assignTeamTask", nodeId: node.id, ownerId, expectedTask } : { type: "updateNode", id: node.id, patch: { ownerId }, expectedTask });
        const saved = getState().nodes.find(n => n.id === node.id);
        if (!accepted || saved?.ownerId !== ownerId) {
            setError(saveFailedText(saveProblem(), "Not assigned. Try again."));
            return;
        }
        const name = state.people.find(p => p.id === ownerId)?.name.split(" ")[0] ?? "them";
        const text = ownerId === actorId ? "It's yours now." : `Assigned to ${name}.`;
        assignedNotices.set(node.id, text);
        setNotice(text);
    }
    const teammates = teamAssigns && node.teamId ? new Set(teamMembers(state, node.teamId)) : null;
    const assignees = teammates ? officers(state).filter(p => teammates.has(p.id) && p.id !== node.ownerId) : officers(state).filter(p => p.id !== node.ownerId && p.id !== actorId);
    function openForm(value) {
        if (value === "waiting" || value === "waiting-edit") {
            const current = getState().nodes.find(n => n.id === node.id) ?? node;
            setPerson(current.waitingOnPersonId ?? "other");
            setInput(v => ({ ...v, waitingOn: current.waitingOn ?? "" }));
        }
        setForm(value === "waiting-edit" ? "waiting" : value);
        setError("");
        setNotice("");
    }
    // Juanxi (2026-12-02): Task Details has no status menu. An open task is simply in progress until "Submit & mark done";
    // the one state a person sets is "Waiting on someone", which tells the teammate they choose (Stuck folds into it: pick the
    // president). Stored statuses are unchanged, so an older Stuck task still shows here as "Needs help".
    const waitingNow = node.status === "waiting" || node.status === "blocked";
    const waitedOn = state.people.find(p => p.id === node.waitingOnPersonId);
    const waitTitle = node.status === "blocked" ? "Needs help" : waitedOn ? `Waiting on ${waitedOn.name}` : "Waiting on someone outside the club";
    return _jsxs("div", { className: "task-progress", "data-testid": "single-task-status", ref: root, tabIndex: -1, children: [node.status === "unclaimed" ? (editable && (!node.ownerId || node.ownerId === actorId) ? _jsx("button", { type: "button", className: "btn small", onClick: () => update("claim"), children: "I've got it" }) : _jsx("span", { className: "task-status-label", children: label("unclaimed") }))
                : node.status === "done" ? _jsxs("div", { className: "task-status-row", children: [_jsx("span", { className: "task-status-label good-text", children: label("done") }), editable && _jsx("button", { type: "button", className: "btn small", "data-testid": "task-reopen", onClick: () => update("todo"), children: "Reopen" }), _jsx("span", { className: "task-done-slot", ref: doneSlot })] })
                    : _jsxs(_Fragment, { children: [waitingNow && form !== "waiting" && _jsxs("div", { className: `task-waiting-box${node.status === "blocked" ? " is-help" : ""}`, "data-testid": "task-waiting", children: [_jsx("strong", { children: waitTitle }), node.waitingOn && _jsx("span", { className: "task-waiting-what", children: node.waitingOn }), editable && _jsxs("span", { className: "task-inline-actions", children: [_jsx("button", { type: "button", className: "link", "aria-label": "Edit waiting", onClick: () => openForm("waiting"), children: "Edit" }), _jsx("button", { type: "button", className: "link", onClick: () => update("working"), children: "No longer waiting" })] })] }), editable && _jsxs("div", { className: "task-status-row", children: [!waitingNow && form !== "waiting" && _jsx("button", { type: "button", className: "btn small", "data-testid": "task-wait", onClick: () => openForm("waiting"), children: "Waiting on someone\u2026" }), _jsx("button", { type: "button", className: "btn small", "data-testid": "task-change-date", "aria-expanded": form === "extension", onClick: () => openForm(form === "extension" ? "" : "extension"), children: "Change date" }), _jsx("span", { className: "task-done-slot", ref: doneSlot })] })] }), editable && form === "waiting" && _jsxs("form", { className: "task-progress-form", onSubmit: e => { e.preventDefault(); const recipient = officers(getState()).find(p => p.id === person && p.id !== actorId && p.id !== node.ownerId); if (!input.waitingOn?.trim() || (person !== "other" && !recipient)) {
                    setError("Choose a current teammate or another dependency and describe the help needed.");
                    return;
                } ; update("waiting", { waitingOn: input.waitingOn, waitingOnPersonId: recipient?.id ?? null }); }, children: [_jsxs("label", { children: ["Waiting on", _jsxs("select", { value: person, onChange: e => setPerson(e.target.value), children: [officers(state).filter(p => p.id !== actorId && p.id !== node.ownerId).map(p => _jsx("option", { value: p.id, children: isPresident(state, p.id) ? `${p.name} (I need help)` : p.name }, p.id)), _jsx("option", { value: "other", children: "Someone outside the club" })] })] }), _jsxs("label", { children: ["What help or input is needed?", _jsx("textarea", { "aria-label": "What help or input is needed?", value: input.waitingOn, maxLength: 180, required: true, onChange: e => setInput({ ...input, waitingOn: e.target.value }) })] }), _jsxs("div", { className: "task-inline-actions", children: [_jsx("button", { type: "submit", className: "btn small btn-primary", children: "Save waiting" }), _jsx("button", { type: "button", className: "btn btn-quiet small", onClick: () => setForm(""), children: "Cancel" })] })] }), editable && node.status !== "done" && form === "extension" && _jsx(TaskTargetForm, { node: node, actorId: actorId, authorization: authorization, onCancel: () => setForm(""), onSaved: text => { setForm(""); setNotice(text); } }), assigns && _jsxs("div", { className: "task-assign-row ctl-row", role: "group", "aria-label": "Assign this task", "data-testid": "task-assign", children: [leadAssigns && node.status === "blocked" && node.ownerId !== actorId && _jsx("button", { type: "button", className: "btn small", onClick: () => assign(actorId), children: "I've got it" }), assignees.length > 0 && _jsxs("label", { children: [_jsx("span", { className: "sr-only", children: "Assign to" }), _jsxs("select", { "aria-label": "Assign to", value: "", onChange: e => assign(e.target.value), children: [_jsx("option", { value: "", disabled: true, children: teamAssigns ? "Hand to a teammate…" : node.status === "unclaimed" ? "Or assign to…" : "Reassign to…" }), assignees.map(p => _jsx("option", { value: p.id, children: p.name }, p.id))] })] })] }), notice && _jsx("p", { role: "status", className: "small good-text", children: notice }), error && _jsx("p", { role: "alert", className: "small late-text", children: error })] });
}
