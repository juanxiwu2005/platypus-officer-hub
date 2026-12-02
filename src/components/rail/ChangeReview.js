import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { lazy, Suspense, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useStore } from "../../data/store";
import { commandContext, humanEventDate, opLabel, TIERS } from "../../lib/commands";
import { canApplyOp, notAllowedText, previewNewEvent, validateReview } from "../../data/changeReview";
import { defaultTaskDue } from "../../engine/taskDates";
import { fmtLong, fmtShort } from "../../lib/dates";
import { TaskDueFields } from "./TaskFields";
import { Feedback } from "../Feedback";
import { RULES } from "../../data/rules";
import { distinctSources, withSourceNames } from "../../lib/sourceNames";
import { officers } from "../../data/permissions";
import { useRail } from "./RailContext";
import { findWorkflowTemplateVersion } from "../../data/workflowTemplates";
import { initialWorkflowChoice, WorkflowTemplatePicker } from "./WorkflowTemplatePicker";
const CreatedCard = lazy(() => import("./PlanForm").then(module => ({ default: module.CreatedCard })));
/*
 * Review option B (Juanxi 2026-11-28): a change list like tracked changes. Each change is one row with + (new) or ~ (changed)
 * and one line on what it does; unticking a row leaves it out, and one button applies the ticked rows. The same list
 * reviews a new event from the New event form, so nothing is saved and nobody gets a task until Create event is pressed.
 * Answers and reminder drafts are not changes to the plan, so they keep their own card below the list.
 */
/** Operations that are not plan changes keep their own Acknowledge / Approve draft card. */
const ownCard = (op) => op.op === "answer_question" || op.op === "propose_nudge";
const isNew = (op) => op.op === "create_event" || op.op === "add_node" || op.op === "add_contact";
function startRow(state, change, op, index) {
    const form = change.formInputs?.[index];
    // Dates come only from the person: the New event form, their own sentence, or the club's task length setting — never the AI.
    const date = form?.date ?? (humanEventDate(change.sentence, state.today) || (op.op === "add_node" && !op.eventId ? defaultTaskDue(state) : ""));
    return { op, date, workflow: op.op === "create_event" ? initialWorkflowChoice(state, change.workflowChoices?.[index]) : undefined, ticked: canApplyOp(state, op), editing: false, error: "" };
}
function humanFor(change, index, row) {
    const leads = change.formInputs?.[index]?.teamLeads;
    return { date: row.date, buffered: false, ...(row.workflow ? { workflowTemplateId: row.workflow.templateId, workflowTemplateVersion: row.workflow.templateVersion } : {}), ...(row.op.op === "create_event" && leads ? { teamLeads: leads } : {}) };
}
/** One line on what the change does: before → after for an edit, the key facts for something new. */
function consequence(state, op, row) {
    const node = (id) => state.nodes.find(n => n.id === id);
    const person = (id) => state.people.find(p => p.id === id)?.name ?? "No owner";
    switch (op.op) {
        case "create_event": {
            const version = row.workflow && findWorkflowTemplateVersion(state, row.workflow.templateId, row.workflow.templateVersion);
            return [row.date ? fmtLong(row.date) : "No date yet", `${op.headcount} people`, version ? `${version.name} · v${version.version}` : null].filter(Boolean).join(" · ");
        }
        case "add_node": return [op.eventId ? `In ${state.events.find(e => e.id === op.eventId)?.name ?? "the event"}` : row.date ? `Due ${fmtShort(row.date)}` : "No due date yet", op.ownerId ? `${person(op.ownerId)} gets it` : "Anyone can claim it"].join(" · ");
        case "assign_owner": return `${person(node(op.nodeId)?.ownerId)} → ${person(op.ownerId)}`;
        case "set_tier": return `${node(op.nodeId)?.tier ?? "—"} → ${op.tier}`;
        case "link_dependency": return `${node(op.nodeId)?.title ?? "This task"} waits until ${node(op.dependsOnId)?.title ?? "the other task"} is done`;
        case "update_event": {
            const ev = state.events.find(e => e.id === op.eventId);
            return [op.name && `${ev?.name ?? "Event"} → ${op.name}`, op.headcount && `${ev?.headcount ?? "—"} → ${op.headcount} people`].filter(Boolean).join(" · ");
        }
        case "set_funding_amount": return `$${(state.funding.find(f => f.eventId === op.eventId)?.amount ?? 0).toLocaleString("en-US")} → $${op.amount.toLocaleString("en-US")}`;
        case "add_contact": return `Kept by ${state.roles.find(r => r.id === op.ownerRoleId)?.displayName ?? "a role"}`;
        default: return "";
    }
}
export default function ChangeReview({ change, onNudge }) {
    const { state, dispatch, getState } = useStore();
    const navigate = useNavigate();
    const rail = useRail();
    const ops = change.ops;
    const listed = ops.flatMap((op, index) => ownCard(op) ? [] : [index]);
    const [rows, setRows] = useState(() => Object.fromEntries(listed.map(i => [i, startRow(state, change, ops[i], i)])));
    const patch = (i, p) => setRows(prev => ({ ...prev, [i]: { ...prev[i], ...p } }));
    const pendingRows = listed.filter(i => (change.reviews?.[i] ?? "pending") === "pending");
    const ticked = pendingRows.filter(i => rows[i]?.ticked);
    const fromForm = !!change.formInputs;
    const onlyEvent = ticked.length === 1 && ops[ticked[0]].op === "create_event";
    const ctx = commandContext(state);
    function apply() {
        const now = getState();
        for (const i of ticked) {
            const problem = validateReview(now, rows[i].op, humanFor(change, i, rows[i]));
            if (problem) {
                patch(i, { error: problem, editing: true });
                return;
            }
        }
        for (const i of pendingRows) {
            if (rows[i].ticked)
                dispatch({ type: "reviewChange", id: change.id, index: i, decision: "applied", op: rows[i].op, human: humanFor(change, i, rows[i]) });
            else
                dispatch({ type: "reviewChange", id: change.id, index: i, decision: "rejected" });
        }
        const made = ticked.find(i => ops[i].op === "create_event" && getState().events.some(e => e.id === `${change.id}:${i}`));
        if (made === undefined)
            return;
        const eventId = `${change.id}:${made}`, workflow = rows[made].workflow;
        setTimeout(() => {
            navigate(`/events?event=${encodeURIComponent(eventId)}`);
            // Manual workflows are ready to execute directly; the plan check runs for the saved standard workflows.
            const version = workflow && findWorkflowTemplateVersion(now, workflow.templateId, workflow.templateVersion);
            if (version?.kind !== "custom")
                rail.requestReview(eventId);
        }, 0);
    }
    const discard = () => pendingRows.forEach(i => dispatch({ type: "reviewChange", id: change.id, index: i, decision: "rejected" }));
    const count = listed.length;
    const heading = fromForm ? "Check before you create" : `${count} ${count === 1 ? "change" : "changes"} from your message`;
    return _jsxs("section", { className: "change-set change-list", "aria-label": "Change set", "data-testid": "change-set", children: [listed.length > 0 && _jsxs(_Fragment, { children: [_jsx("header", { children: _jsx("b", { children: heading }) }), !fromForm && _jsxs("p", { className: "small muted change-quote", children: ["\u201C", change.sentence, "\u201D", change.source ? ` · ${change.source}` : ""] }), _jsx("ul", { className: "review-list", children: listed.map(i => {
                            const row = rows[i], review = change.reviews?.[i] ?? "pending", pending = review === "pending";
                            const op = pending ? row.op : ops[i], allowed = canApplyOp(state, ops[i]), label = opLabel(op, ctx);
                            const human = humanFor(change, i, row);
                            const preview = op.op === "create_event" && (pending ? row.ticked : review === "applied") && !validateReview(state, op, human) ? previewNewEvent(state, op, human) : null;
                            const off = pending ? !row.ticked : review !== "applied";
                            return _jsxs("li", { className: `review-row${off ? " is-off" : ""}`, "data-testid": "review-row", children: [_jsxs("div", { className: "review-line", children: [pending
                                                ? _jsx("input", { type: "checkbox", "aria-label": `Apply: ${label}`, checked: row.ticked, disabled: !allowed, onChange: e => patch(i, { ticked: e.target.checked, error: "" }) })
                                                : _jsx("span", { className: "review-done", "aria-hidden": "true", children: review === "applied" ? "✓" : "–" }), _jsx("span", { className: `review-mark ${isNew(op) ? "is-new" : "is-edit"}`, "aria-hidden": "true", children: isNew(op) ? "+" : "~" }), _jsxs("span", { className: "review-text", children: [_jsx("b", { children: label }), _jsx("span", { className: "small muted", children: pending && !row.ticked ? "Not applied: unticked" : !pending ? (review === "applied" ? "Applied" : "Not applied") : consequence(state, op, row) })] }), pending && allowed && _jsx("button", { type: "button", className: "btn btn-quiet small", "aria-expanded": row.editing, onClick: () => patch(i, { editing: !row.editing }), children: row.editing ? "Done" : "Edit" })] }), preview && _jsxs("div", { className: "review-line review-sub", "data-testid": "review-tasks", children: [_jsx("span", { className: `review-mark is-new`, "aria-hidden": "true", children: "+" }), _jsxs("span", { className: "review-text", children: [_jsxs("b", { children: [preview.tasks, " ", preview.tasks === 1 ? "task" : "tasks", " for ", preview.people, " ", preview.people === 1 ? "person" : "people"] }), preview.firstDue && _jsxs("span", { className: "small muted", children: ["First due ", fmtShort(preview.firstDue)] })] })] }), pending && !allowed && _jsx("p", { className: "small muted", children: notAllowedText(ops[i]) }), pending && row.editing && _jsx(ReviewFields, { state: state, op: row.op, date: row.date, workflow: row.workflow, onOp: next => patch(i, { op: next, error: "" }), onDate: date => patch(i, { date, error: "" }), onWorkflow: workflow => patch(i, { workflow, error: "" }) }), pending && row.error && _jsx("p", { className: "small late-text", role: "alert", children: row.error }), !pending && review === "applied" && op.op === "create_event" && _jsx(Suspense, { fallback: null, children: _jsx(CreatedCard, { card: { kind: "created", changeSetId: change.id, eventId: `${change.id}:${i}`, name: op.name } }) })] }, i);
                        }) }), pendingRows.length > 0 && _jsxs("div", { className: "action-row review-actions", children: [_jsx("button", { type: "button", className: "btn", onClick: discard, children: "Discard" }), _jsx("button", { type: "button", className: "btn btn-primary", disabled: !ticked.length, onClick: apply, children: onlyEvent ? "Create event" : `Apply ${ticked.length} ${ticked.length === 1 ? "change" : "changes"}` })] }), pendingRows.length === 0 && /AI/.test(change.source ?? "") && _jsx(Feedback, { id: change.id, text: change.sentence + " · " + JSON.stringify(change.ops) })] }), ops.map((op, index) => ownCard(op) ? _jsx(ChangeItem, { change: change, initial: op, index: index, onNudge: onNudge }, index) : null)] });
}
/** The editable fields of one change, behind its Edit button. */
function ReviewFields({ state, op, date, workflow, onOp, onDate, onWorkflow }) {
    const ownerSelect = (ownerId, update) => _jsxs("label", { children: ["Owner", _jsxs("select", { "aria-label": "Owner", value: ownerId ?? "", onChange: e => update(e.target.value || null), children: [_jsx("option", { value: "", children: "No owner" }), officers(state).map(p => _jsx("option", { value: p.id, children: p.name }, p.id))] })] });
    const nodeSelect = (value, update, label = "Task") => _jsxs("label", { children: [label, _jsx("select", { "aria-label": label, value: value, onChange: e => update(e.target.value), children: state.nodes.map(n => _jsxs("option", { value: n.id, children: [n.title, " \u00B7 ", state.events.find(ev => ev.id === n.eventId)?.name ?? "Standalone"] }, n.id)) })] });
    const tierSelect = (tier, update) => _jsxs("label", { children: ["Difficulty", _jsx("select", { "aria-label": "Difficulty", value: tier, onChange: e => update(e.target.value), children: TIERS.map(t => _jsx("option", { children: t }, t)) })] });
    return _jsxs("fieldset", { className: "review-fields", children: [_jsx("legend", { className: "sr-only", children: "Edit this change" }), op.op === "create_event" && _jsxs(_Fragment, { children: [_jsxs("label", { children: ["Event name", _jsx("input", { value: op.name, maxLength: 80, onChange: e => onOp({ ...op, name: e.target.value }) })] }), _jsx(WorkflowTemplatePicker, { state: state, value: workflow, onChange: onWorkflow }), _jsxs("label", { children: ["Event date", _jsx("input", { "aria-label": "Event date", type: "date", value: date, onChange: e => onDate(e.target.value) })] }), _jsxs("label", { children: ["Expected people", _jsx("input", { type: "number", min: 1, max: 5000, value: op.headcount, onChange: e => onOp({ ...op, headcount: Number(e.target.value) }) })] }), _jsxs("label", { children: ["Food", _jsxs("select", { "aria-label": "Food", value: op.food === "none" ? "no" : "yes", onChange: e => onOp({ ...op, food: e.target.value === "yes" ? (op.food !== "none" ? op.food : "tbd") : "none" }), children: [_jsx("option", { value: "no", children: "No" }), _jsx("option", { value: "yes", children: "Yes" })] })] }), _jsxs("label", { className: "check-label", children: [_jsx("input", { type: "checkbox", checked: op.speaker, onChange: e => onOp({ ...op, speaker: e.target.checked }) }), " Guest speaker or performer"] }), _jsxs("label", { children: ["Details", _jsx("textarea", { rows: 2, maxLength: 500, value: op.details ?? "", onChange: e => onOp({ ...op, details: e.target.value }) })] })] }), op.op === "add_node" && _jsxs(_Fragment, { children: [_jsxs("label", { children: ["Task title", _jsx("input", { value: op.title, maxLength: 100, onChange: e => onOp({ ...op, title: e.target.value }) })] }), _jsxs("label", { children: ["Event", _jsxs("select", { value: op.eventId ?? "", onChange: e => onOp({ ...op, eventId: e.target.value || null }), children: [_jsx("option", { value: "", children: "Standalone task" }), state.events.map(ev => _jsx("option", { value: ev.id, children: ev.name }, ev.id))] })] }), !op.eventId && _jsx(TaskDueFields, { due: date, onDue: onDate }), ownerSelect(op.ownerId, ownerId => onOp({ ...op, ownerId })), tierSelect(op.tier, tier => onOp({ ...op, tier }))] }), op.op === "assign_owner" && _jsxs(_Fragment, { children: [nodeSelect(op.nodeId, nodeId => onOp({ ...op, nodeId })), ownerSelect(op.ownerId, ownerId => onOp({ ...op, ownerId }))] }), op.op === "set_tier" && _jsxs(_Fragment, { children: [nodeSelect(op.nodeId, nodeId => onOp({ ...op, nodeId })), tierSelect(op.tier, tier => onOp({ ...op, tier }))] }), op.op === "link_dependency" && _jsxs(_Fragment, { children: [nodeSelect(op.nodeId, nodeId => onOp({ ...op, nodeId })), nodeSelect(op.dependsOnId, dependsOnId => onOp({ ...op, dependsOnId }), "Must wait for")] }), op.op === "set_funding_amount" && _jsxs("label", { children: ["Budget ($)", _jsx("input", { type: "number", min: 0, max: 1000000, value: op.amount, onChange: e => onOp({ ...op, amount: Number(e.target.value) }) })] }), op.op === "update_event" && _jsxs(_Fragment, { children: [_jsxs("label", { children: ["Event name", _jsx("input", { value: op.name ?? state.events.find(e => e.id === op.eventId)?.name ?? "", maxLength: 80, onChange: e => onOp({ ...op, name: e.target.value }) })] }), _jsxs("label", { children: ["Expected people", _jsx("input", { type: "number", min: 1, max: 5000, value: op.headcount ?? state.events.find(e => e.id === op.eventId)?.headcount ?? 30, onChange: e => onOp({ ...op, headcount: Number(e.target.value) }) })] })] }), op.op === "add_contact" && _jsxs(_Fragment, { children: [_jsxs("label", { children: ["Partner name", _jsx("input", { value: op.name, maxLength: 80, onChange: e => onOp({ ...op, name: e.target.value }) })] }), _jsxs("label", { children: ["Organization", _jsx("input", { value: op.organization, maxLength: 80, onChange: e => onOp({ ...op, organization: e.target.value }) })] }), _jsxs("label", { children: ["Owner role", _jsx("select", { value: op.ownerRoleId, onChange: e => onOp({ ...op, ownerRoleId: e.target.value }), children: state.roles.map(r => _jsx("option", { value: r.id, children: r.displayName }, r.id)) })] })] })] });
}
/** A rule-book answer or a reminder draft: not a plan change, so it keeps its own Acknowledge / Approve draft button. */
function ChangeItem({ change, initial, index, onNudge }) {
    const { state, dispatch } = useStore();
    const [op, setOp] = useState(initial);
    const [error, setError] = useState("");
    const allowed = canApplyOp(state, initial);
    const review = change.reviews?.[index] ?? "pending";
    const pending = review === "pending";
    function apply() {
        const human = { buffered: false };
        const problem = validateReview(state, op, human);
        if (problem) {
            setError(problem);
            return;
        }
        dispatch({ type: "reviewChange", id: change.id, index, decision: "applied", op, human });
        setError("");
        if (op.op === "propose_nudge")
            onNudge(op.nodeId);
    }
    return _jsxs("article", { className: "change-item", "data-testid": "change-item", children: [_jsx("b", { children: opLabel(pending ? op : initial, commandContext(state)) }), op.op === "answer_question" ? _jsxs(_Fragment, { children: [_jsx("p", { children: withSourceNames(op.answer) }), _jsxs("details", { children: [_jsx("summary", { children: "Sources checked" }), distinctSources(op.citations).map(({ id, name }) => { const r = RULES.find(r => r.id === id); return _jsxs("div", { "data-source-id": id, children: [_jsxs("b", { children: [name, " \u00B7 checked ", r.checkedOn] }), r.sources.map(s => _jsx("p", { children: _jsx("a", { href: s.url, target: "_blank", rel: "noreferrer", children: s.label }) }, s.url))] }, id); })] }), _jsx("div", { className: "action-row", children: distinctSources(op.citations).map(({ id, name }) => { const rule = RULES.find(r => r.id === id); return _jsxs("a", { "data-source-id": id, href: rule.sources[0].url, target: "_blank", rel: "noreferrer", children: [name, " \u00B7 checked ", rule.checkedOn] }, id); }) })] }) : pending && op.op === "propose_nudge" && _jsxs("fieldset", { disabled: !allowed, className: "review-fields", children: [_jsx("legend", { className: "small muted", children: "Check before approving" }), _jsxs("label", { children: ["Task", _jsx("select", { "aria-label": "Task", value: op.nodeId, onChange: e => setOp({ ...op, nodeId: e.target.value }), children: state.nodes.map(n => _jsxs("option", { value: n.id, children: [n.title, " \u00B7 ", state.events.find(ev => ev.id === n.eventId)?.name ?? "Standalone"] }, n.id)) })] })] }), error && _jsx("p", { className: "small late-text", role: "alert", children: error }), !pending && /AI/.test(change.source ?? "") && _jsx(Feedback, { id: change.id + ":" + index, text: change.sentence + " · " + JSON.stringify(op) }), _jsx("div", { className: "action-row", children: pending ? _jsxs(_Fragment, { children: [_jsx("button", { className: "btn btn-primary", disabled: !allowed, onClick: apply, children: op.op === "answer_question" ? "Acknowledge" : "Approve draft" }), _jsx("button", { className: "btn", disabled: !allowed, onClick: () => dispatch({ type: "reviewChange", id: change.id, index, decision: "rejected" }), children: "Reject" }), !allowed && _jsx("span", { className: "small muted", children: notAllowedText(initial) })] }) : _jsx("span", { className: `tag ${review === "applied" ? "good" : ""}`, children: review === "applied" ? "Approved" : "Rejected" }) })] });
}
