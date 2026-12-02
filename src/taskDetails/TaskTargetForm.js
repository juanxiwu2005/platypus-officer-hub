import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useId, useMemo, useState } from "react";
import { useStore } from "../data/store";
import { officers } from "../data/permissions";
import { validDate } from "../lib/commands";
import { taskWorkActor } from "./authorization";
import { saveFailedText } from "./data";
import { targetImpact, targetLog, taskTargetKey } from "./targetDates";
import { suggestedTargetPeople } from "./targetPeople";
import { fmtShort } from "../lib/dates";
export function TaskTargetForm({ node, actorId, authorization, onSaved, onCancel }) {
    const { state, tryDispatch, saveProblem, getState } = useStore(), heading = useId();
    const old = state.extensionRequests.find(r => r.nodeId === node.id && r.ownerId === node.ownerId && r.previousDeadline === node.clubDeadline && r.status === "pending");
    const [date, setDate] = useState(old?.requestedDate ?? ""), [message, setMessage] = useState(old?.reason ?? "");
    const [baseline] = useState({ workspace: state.demoLinkKey, task: taskTargetKey(node), revision: targetLog(node)?.revision });
    const [choices, setChoices] = useState({}), [added, setAdded] = useState([]);
    const [adding, setAdding] = useState(false), [teammate, setTeammate] = useState("");
    const [error, setError] = useState("");
    const suggested = useMemo(() => suggestedTargetPeople(state, node.id, validDate(date) ? date : node.clubDeadline ?? state.today), [state, node.id, node.clubDeadline, date]);
    const candidates = [...suggested, ...officers(state).filter(p => added.includes(p.id) && !suggested.some(x => x.person.id === p.id)).map(person => ({ person, lead: false, tasks: [] }))]
        .sort((a, b) => Number(b.lead) - Number(a.lead) || Number(a.person.id === actorId) - Number(b.person.id === actorId));
    const selected = candidates.filter(c => choices[c.person.id] ?? (suggested.some(x => x.person.id === c.person.id) && c.person.id !== actorId)).map(c => c.person.id);
    const available = officers(state).filter(p => !candidates.some(c => c.person.id === p.id));
    function save() {
        setError("");
        if (!validDate(date) || date < state.today || date === node.clubDeadline) {
            setError("Choose a different target date, no earlier than today.");
            return;
        }
        const current = getState();
        if (current.demoLinkKey !== baseline.workspace || taskWorkActor(current, node.id, authorization) !== actorId) {
            setError("The workspace or task entry changed. Your message is kept; reopen the task to continue.");
            return;
        }
        const planned = targetImpact(current, node.id, date).after.nodes[node.id];
        if (planned && planned.club !== date) {
            setError(`Connected tasks place this target on ${fmtShort(planned.club)}. Choose that date or review the connected tasks.`);
            return;
        }
        const accepted = tryDispatch({ type: "updateTaskTarget", nodeId: node.id, authorization, input: { date, message, notifyPersonIds: selected, expectedTask: baseline.task } });
        const saved = getState().nodes.find(n => n.id === node.id), record = saved && targetLog(saved)?.changes.at(-1);
        if (!accepted || saved?.clubDeadline !== date || saved.targetDates?.revision !== (baseline.revision ?? -1) + 1 || record?.actorId !== actorId || JSON.stringify(record.notifiedPersonIds) !== JSON.stringify(selected)) {
            setError(saveFailedText(saveProblem(), "Date not saved. Try again."));
            return;
        }
        onSaved(`Target date updated. ${selected.length ? `${selected.length} ${selected.length === 1 ? "person" : "people"} notified.` : "No one selected for notification."}`);
    }
    return _jsxs("form", { className: "task-progress-form task-target-form", "aria-labelledby": heading, onSubmit: e => { e.preventDefault(); save(); }, children: [_jsx("h3", { id: heading, children: "Update the team" }), _jsxs("label", { children: ["New target date", _jsx("input", { type: "date", required: true, min: state.today, value: date, onChange: e => setDate(e.target.value) })] }), _jsxs("label", { children: ["Message (optional)", _jsx("textarea", { value: message, rows: 2, maxLength: 300, onChange: e => setMessage(e.target.value) })] }), _jsxs("fieldset", { className: "task-target-people", children: [_jsx("legend", { children: "Notify others" }), candidates.map(({ person, lead, tasks }) => _jsxs("label", { className: "task-target-person", children: [_jsx("input", { type: "checkbox", checked: selected.includes(person.id), onChange: e => setChoices({ ...choices, [person.id]: e.target.checked }) }), _jsxs("span", { children: [_jsxs("span", { children: [person.name, person.id === actorId ? " (you)" : ""] }), _jsx("span", { className: "small muted", children: [lead ? "Club lead" : "", tasks.length ? `${tasks[0].dependsOn.includes(node.id) ? "Next" : "Connected"}: ${tasks.slice(0, 2).map(n => n.title).join(" · ")}${tasks.length > 2 ? ` +${tasks.length - 2} tasks` : ""}` : !lead ? "Teammate" : ""].filter(Boolean).join(" · ") })] })] }, person.id)), !candidates.length && _jsx("p", { className: "small muted", children: "No connected teammates." }), !adding && _jsx("button", { type: "button", className: "btn small", disabled: !available.length, onClick: () => setAdding(true), children: "+ Add teammate" }), adding && _jsxs("div", { className: "task-target-add", children: [_jsxs("label", { children: ["Teammate", _jsxs("select", { value: teammate, onChange: e => setTeammate(e.target.value), children: [_jsx("option", { value: "", children: "Choose a teammate" }), available.map(p => _jsxs("option", { value: p.id, children: [p.name, p.id === actorId ? " (you)" : ""] }, p.id))] })] }), _jsxs("div", { className: "task-inline-actions", children: [_jsx("button", { type: "button", className: "btn small", disabled: !available.some(p => p.id === teammate), onClick: () => { setAdded([...added, teammate]); setChoices({ ...choices, [teammate]: true }); setTeammate(""); setAdding(false); }, children: "Add" }), _jsx("button", { type: "button", className: "btn btn-quiet small", onClick: () => setAdding(false), children: "Cancel adding" })] })] })] }), _jsxs("div", { className: "task-inline-actions", children: [_jsx("button", { type: "submit", className: "btn btn-primary", disabled: date === node.clubDeadline || !targetLog(node), children: "Update date & notify" }), _jsx("button", { type: "button", className: "btn btn-quiet small", onClick: onCancel, children: "Cancel" })] }), error && _jsx("p", { className: "small late-text", role: "alert", children: error }), !targetLog(node) && _jsx("p", { role: "alert", className: "small late-text", children: "This saved date history needs recovery before it can be changed." })] });
}
