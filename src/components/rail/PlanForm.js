import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useStore } from "../../data/store";
import { fmtLong, fmtShort } from "../../lib/dates";
import { FINALS, findPeriod } from "../../engine/calendar";
import { sanitizeOps } from "../../lib/commands";
import { canLead, draftEventNodes, eventBlocked, previewNewEvent, validateReview } from "../../data/changeReview";
import { teamLeadChoices } from "../../data/teamLeads";
import { sourceName } from "../../lib/sourceNames";
import { COMMON_EVENT_CHECKS, EVENT_CHECKLIST, OTHER_EVENT_CHECKLIST } from "../../data/eventChecklist";
import { findWorkflowTemplateVersion } from "../../data/workflowTemplates";
import { initialWorkflowChoice, WorkflowTemplatePicker } from "./WorkflowTemplatePicker";
const FOOD = { none: "none", dining: "Sun Devil Dining", offsite: "outside caterer", onsite: "made on site", tbd: "yes" };
const CHIP_LABEL = { speaker: "Guest speaker or performer" };
const COMMON = COMMON_EVENT_CHECKS.map(key => ({ key, label: CHIP_LABEL[key] ?? EVENT_CHECKLIST.find(item => item.key === key).label }));
/** The chat line that records what the person sent, as before Option A. */
export const planSummary = (c) => [c.prefill.name, c.date, `${c.prefill.headcount} people`, `food: ${c.prefill.food && c.prefill.food !== "none" ? FOOD[c.prefill.food] : "no"}`, c.prefill.speaker ? "guest speaker or performer" : null].filter(Boolean).join(" · ");
/**
 * The change set the form drafts, and the approval inputs that Create event will send: exactly what the change list sends
 * for a reviewed create_event. Checked against the current state first, so a problem shows in the form and nothing is drafted.
 */
export function eventFromForm(state, c, workflowChoice, id, teamLeads) {
    if (!workflowChoice)
        return { error: "Choose a saved workflow version." };
    const op = sanitizeOps([{ ...c.prefill, op: "create_event" }], state)[0];
    if (!op || op.op !== "create_event")
        return { error: "These details no longer match the current demo. Check them and try again." };
    const human = { date: c.date, buffered: false, workflowTemplateId: workflowChoice.templateId, workflowTemplateVersion: workflowChoice.templateVersion, ...(teamLeads ? { teamLeads } : {}) };
    const problem = validateReview(state, op, human);
    if (problem)
        return { error: problem };
    return { op, human, changeSet: { id, sentence: `Plan ${op.name} on ${c.date}`, ops: [op], status: "pending", source: "Your details + the saved workflow", by: state.viewerId, workflowChoices: { 0: workflowChoice }, formInputs: { 0: { date: c.date, ...(teamLeads ? { teamLeads } : {}) } } } };
}
/** The form as it sits in the chat: Review event drafts the event, and the change list below it creates it. */
export default function PlanFormCard({ card, onCreated }) {
    const { dispatch, getState } = useStore();
    return _jsx(PlanForm, { card: card, onDone: (c, workflowChoice, teamLeads) => {
            const id = `change-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            const plan = eventFromForm(getState(), c, workflowChoice, id, teamLeads);
            if ("error" in plan)
                return plan.error;
            dispatch({ type: "draftChanges", changeSet: plan.changeSet });
            if (!getState().changeSets.some(x => x.id === id))
                return "This event could not be saved in this browser. Try again.";
            onCreated(c, { changeSetId: id, name: c.prefill.name ?? "", summary: planSummary(c) });
            return null;
        } });
}
export function PlanForm({ card, onDone, mode }) {
    const { state } = useStore();
    const blocked = eventBlocked(state, "create"), allowed = !blocked;
    const [f, setF] = useState({ name: card.prefill.name ?? "", type: card.prefill.type ?? (card.prefill.speaker ? "speaker" : "social"), headcount: card.prefill.headcount ?? 30, venue: card.prefill.venue ?? "campus", food: card.prefill.food ?? "none", funding: card.prefill.funding ?? "none", speaker: card.prefill.speaker ?? false, checks: card.prefill.checks ?? {}, details: card.prefill.details ?? "" });
    const [date, setDate] = useState(card.date);
    const [workflowChoice, setWorkflowChoice] = useState(() => initialWorkflowChoice(state));
    const [error, setError] = useState("");
    // Who leads each team this time (option A, Juanxi 2026-11-28): the lead gets the team's tasks and hands them out to teammates.
    const [leads, setLeads] = useState({});
    // Fields the person changed are theirs; the assistant's later reading only fills the others.
    const touched = useRef(new Set());
    const edit = (patch) => { Object.keys(patch).forEach(k => touched.current.add(k)); setF(prev => ({ ...prev, ...patch })); };
    const [filled, setFilled] = useState(false);
    useEffect(() => {
        const ai = card.ai;
        if (!ai)
            return;
        setF(prev => {
            const next = { ...prev };
            for (const k of ["name", "headcount", "food", "speaker", "venue", "funding", "type", "checks"]) {
                const v = ai[k];
                if (v !== undefined && v !== "" && !touched.current.has(k))
                    next[k] = v;
            }
            if (ai.details && !touched.current.has("details"))
                next.details = prev.details && !ai.details.includes(prev.details) ? `${ai.details} ${prev.details}` : ai.details;
            return next;
        });
        setFilled(true);
    }, [card.ai]);
    // "Other checklists" opens by itself whenever one of its items is ticked (for example by the AI reading), so nothing ticked is hidden.
    const otherTicked = OTHER_EVENT_CHECKLIST.filter(item => f.checks[item.key] === true).length;
    const anyOther = otherTicked > 0;
    const [moreOpen, setMoreOpen] = useState(anyOther);
    useEffect(() => { if (anyOther)
        setMoreOpen(true); }, [anyOther]);
    // The teams this event's tasks fall into, from the chosen workflow and the ticked checklists, with their members.
    const teams = useMemo(() => {
        if (!workflowChoice)
            return [];
        const op = sanitizeOps([{ ...f, name: f.name.trim() || "New event", details: undefined, op: "create_event" }], state)[0];
        if (!op)
            return [];
        const human = { date: /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= state.today ? date : state.today, workflowTemplateId: workflowChoice.templateId, workflowTemplateVersion: workflowChoice.templateVersion };
        return teamLeadChoices(state, draftEventNodes(state, op, human));
    }, [state, f, date, workflowChoice]);
    // What Create event would make, for the form in Details: the same preview the change list shows.
    const preview = useMemo(() => {
        if (!mode || !workflowChoice || !f.name.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date < state.today)
            return null;
        const op = sanitizeOps([{ ...f, name: f.name.trim(), details: undefined, op: "create_event" }], state)[0];
        const human = { date, workflowTemplateId: workflowChoice.templateId, workflowTemplateVersion: workflowChoice.templateVersion };
        return op && !validateReview(state, op, human) ? previewNewEvent(state, op, human) : null;
    }, [mode, state, f, date, workflowChoice]);
    if (card.done)
        return _jsxs("div", { className: "mini-card done", children: [_jsx("b", { children: card.prefill.name }), _jsxs("span", { className: "small muted", children: ["Sent for review \u00B7 ", fmtLong(card.date)] })] });
    const hasFood = f.food !== "none";
    const checked = (key) => key === "speaker" ? f.speaker : f.checks[key] === true;
    const toggle = (key, on) => edit(key === "speaker" ? { speaker: on, checks: { ...f.checks, speaker: on } } : { checks: { ...f.checks, [key]: on } });
    const finals = /^\d{4}-\d{2}-\d{2}$/.test(date) ? findPeriod(date, FINALS) : null;
    const teamChoices = teams;
    const leadOf = (teamId, fallback) => { const t = teamChoices.find(item => item.teamId === teamId); return leads[teamId] && t && (t.members.includes(leads[teamId]) || t.others.includes(leads[teamId])) ? leads[teamId] : fallback; };
    const chosenLeads = Object.fromEntries(teamChoices.flatMap(t => { const lead = leadOf(t.teamId, t.defaultLeadId); return lead ? [[t.teamId, lead]] : []; }));
    const nameOf = (id) => state.people.find(p => p.id === id)?.name ?? "Unknown";
    return _jsxs("form", { className: "mini-card plan-form", "data-testid": "plan-form", "data-form-id": card.id, autoComplete: "off", onSubmit: e => {
            e.preventDefault();
            if (blocked)
                return setError(blocked);
            if (!f.name.trim())
                return setError("Give the event a name.");
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < state.today)
                return setError("Pick a date from today on.");
            if (!workflowChoice || !findWorkflowTemplateVersion(state, workflowChoice.templateId, workflowChoice.templateVersion))
                return setError("Choose a saved workflow version.");
            const details = f.details.trim();
            const problem = onDone({ ...card, done: true, date, prefill: { ...f, name: f.name.trim(), details: details || undefined } }, workflowChoice, Object.keys(chosenLeads).length ? chosenLeads : undefined);
            setError(problem || "");
        }, children: [_jsx("b", { children: "New event" }), card.thinking && _jsx("p", { className: "small muted", "data-testid": "ai-reading", children: "Reading\u2026" }), filled && _jsx("p", { className: "small muted", "data-testid": "ai-filled", children: "Filled from your message." }), _jsxs("label", { children: ["Event name", _jsx("input", { ref: mode?.nameRef, name: "platypus-event-title", autoComplete: "off", value: f.name, maxLength: 80, onChange: e => edit({ name: e.target.value }), placeholder: "e.g. Founder Dinner" })] }), _jsx(WorkflowTemplatePicker, { state: state, value: workflowChoice, onChange: setWorkflowChoice }), _jsxs("div", { className: "form-3", children: [_jsxs("label", { children: ["Date", _jsx("input", { type: "date", "aria-label": "Date", value: date, min: state.today, onChange: e => setDate(e.target.value) })] }), _jsxs("label", { children: ["People", _jsx("input", { type: "number", min: 1, max: 5000, value: f.headcount, onChange: e => edit({ headcount: Number(e.target.value) }) })] }), _jsxs("label", { children: ["Food", _jsxs("select", { "aria-label": "Food", value: hasFood ? "yes" : "no", onChange: e => { const yes = e.target.value === "yes"; edit({ food: yes ? (card.prefill.food && card.prefill.food !== "none" ? card.prefill.food : "tbd") : "none", checks: { ...f.checks, food: yes } }); }, children: [_jsx("option", { value: "no", children: "No" }), _jsx("option", { value: "yes", children: "Yes" })] })] })] }), finals && _jsxs("p", { className: "small late-text", role: "alert", "data-testid": "finals-warning", children: [fmtLong(date), " is during ", finals.label, ". ASU does not allow events then (", sourceName("R13"), ")."] }), _jsxs("fieldset", { className: "event-has", children: [_jsx("legend", { children: "This event has\u2026" }), _jsx("div", { className: "check-chips", children: COMMON.map(item => _jsxs("label", { className: "check-chip", children: [_jsx("input", { type: "checkbox", checked: checked(item.key), onChange: e => toggle(item.key, e.target.checked) }), item.label] }, item.key)) })] }), _jsxs("details", { className: "more-checks", "data-testid": "other-checklists", open: moreOpen, onToggle: e => setMoreOpen(e.currentTarget.open), children: [_jsxs("summary", { children: ["Other checklists ", _jsxs("span", { className: "muted", children: ["\u00B7 ", OTHER_EVENT_CHECKLIST.length, " more", otherTicked ? `, ${otherTicked} ticked` : ""] })] }), _jsxs("fieldset", { className: "checklist", children: [_jsx("legend", { className: "sr-only", children: "Other checklists" }), OTHER_EVENT_CHECKLIST.map(item => _jsxs("label", { className: "check-label", children: [_jsx("input", { type: "checkbox", checked: checked(item.key), onChange: e => toggle(item.key, e.target.checked) }), item.label] }, item.key))] })] }), teamChoices.length > 0 && _jsxs("fieldset", { className: "team-leads", "data-testid": "team-leads", children: [_jsx("legend", { children: "Team leads" }), teamChoices.map(t => _jsxs("div", { className: "team-lead-row", children: [_jsx("span", { className: "team-lead-name", children: t.name }), _jsxs("label", { children: [_jsxs("span", { className: "sr-only", children: [t.name, " lead"] }), _jsxs("select", { "aria-label": `${t.name} lead`, value: leadOf(t.teamId, t.defaultLeadId) ?? "", onChange: e => setLeads(prev => { const next = { ...prev }; if (e.target.value)
                                            next[t.teamId] = e.target.value;
                                        else
                                            delete next[t.teamId]; return next; }), children: [!t.defaultLeadId && _jsx("option", { value: "", children: "No lead yet" }), t.members.length > 0 && _jsx("optgroup", { label: `On ${t.name}`, children: t.members.map(id => _jsx("option", { value: id, children: nameOf(id) }, id)) }), t.others.length > 0 && _jsx("optgroup", { label: "Other officers", children: t.others.map(id => _jsx("option", { value: id, children: nameOf(id) }, id)) })] })] })] }, t.teamId))] }), _jsxs("label", { children: ["Details", _jsx("textarea", { rows: 3, maxLength: 500, autoComplete: "off", value: f.details, onChange: e => edit({ details: e.target.value }), placeholder: "Describe the event, agenda, audience, venue needs, partners, supplies, accessibility needs, and anything a form or assistant should know." })] }), blocked && _jsx("p", { className: "small muted", children: blocked }), error && _jsx("p", { className: "small late-text", role: "alert", children: error }), mode && preview && _jsx("p", { className: "small muted", "data-testid": "new-event-preview", children: `Makes ${preview.tasks} ${preview.tasks === 1 ? "task" : "tasks"} for ${preview.people} ${preview.people === 1 ? "person" : "people"}${preview.firstDue ? `, first due ${fmtShort(preview.firstDue)}` : ""}.` }), mode
                ? _jsxs("div", { className: "action-row", children: [_jsx("button", { className: "btn btn-primary", type: "submit", disabled: !allowed, children: mode.submitLabel }), _jsx("button", { type: "button", className: "btn", onClick: mode.onDiscard, children: "Discard" })] })
                : _jsx("button", { className: "btn btn-primary", type: "submit", disabled: !allowed, children: "Review event" })] });
}
/** The confirmation after Create event: the event's name, Open event, and Undo for its creator or a lead. */
export function CreatedCard({ card }) {
    const { state, dispatch } = useStore();
    const navigate = useNavigate();
    const location = useLocation();
    const change = state.changeSets.find(c => c.id === card.changeSetId);
    if (!change)
        return _jsx("p", { className: "small muted", children: "This event was cleared by Reset demo." });
    const ev = state.events.find(e => e.id === card.eventId);
    const steps = state.nodes.filter(n => n.eventId === card.eventId && !n.clubTask).length;
    const mayUndo = !change.undone && !!ev && (change.by === state.viewerId || canLead(state));
    const open = `/events?event=${encodeURIComponent(card.eventId)}`;
    return _jsxs("section", { className: "mini-card created-card", "aria-label": "Event created", "data-testid": "event-created", children: [_jsx("b", { children: change.undone ? `${card.name} removed` : `${ev?.name ?? card.name} created` }), _jsx("span", { className: "small muted", children: change.undone ? "Undone, with its tasks." : ev ? `${fmtLong(ev.date)} · ${steps} ${steps === 1 ? "step" : "steps"}` : "This event is no longer in the plan." }), ev && !change.undone && _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "button", className: "btn small", onClick: () => navigate(open), children: "Open event" }), mayUndo && _jsx("button", { type: "button", className: "btn btn-quiet small", "data-testid": "undo-event", onClick: () => {
                            dispatch({ type: "undoCreatedEvent", id: change.id });
                            if (location.pathname === "/events" && new URLSearchParams(location.search).get("event") === card.eventId)
                                navigate("/events");
                        }, children: "Undo" })] })] });
}
