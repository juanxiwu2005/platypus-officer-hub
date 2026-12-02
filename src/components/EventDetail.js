import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { EVENT_FOODS, useStore } from "../data/store";
import { canChangeEvent, canLead, eventBlocked } from "../data/changeReview";
import { eventKind, eventTaskCount, mayEditEvent } from "../data/eventLifecycle";
import { EVENT_CHECKLIST } from "../data/eventChecklist";
import { useRail } from "./rail/RailContext";
import { fmtLong } from "../lib/dates";
import { Empty } from "./ui";
/*
 * An event's Details (Events design A v2, Juanxi 2026-12-02). The facts are plain text, so a number cannot be changed by a
 * stray tap; Edit (bottom left) turns them into fields with Save and Cancel. Name, date, people and food follow who
 * may change events; Details stay open to every officer. Changing Food updates its checklist ticks but adds or removes no
 * planned step; the other checklists are shown, not edited. Cancel event asks whether to only cancel it or delete it; a held
 * or cancelled event can be archived (hidden from the list, every record kept). The event menu in the list (right click)
 * opens this panel at Edit, Cancel or Delete with the same questions (round 2, Juanxi 2026-12-02).
 */
const FOOD = { none: "No food", dining: "Sun Devil Dining", offsite: "Outside caterer", onsite: "Food made on site", tbd: "Yes, how to be decided" };
const TAG = { upcoming: null, held: "Held", cancelled: "Cancelled", archived: "Archived" };
const draftOf = (event) => ({ name: event.name, date: event.date, headcount: event.headcount, food: event.food, details: event.details ?? "" });
export function EventDetail({ eventId, created, action }) {
    const { state, dispatch } = useStore();
    const rail = useRail();
    const navigate = useNavigate();
    const location = useLocation();
    const event = state.events.find(item => item.id === eventId);
    const [editing, setEditing] = useState(false);
    const [confirm, setConfirm] = useState(null);
    const [copied, setCopied] = useState(false);
    const [draft, setDraft] = useState({ name: "", date: "", headcount: 0, food: "none", details: "" });
    const [error, setError] = useState("");
    useEffect(() => { setCopied(false); }, [event?.details]);
    // Opened from the event menu: start at the matching step, only where the footer would offer that button.
    useEffect(() => {
        if (!event || !action)
            return;
        const k = eventKind(state, event);
        const may = canChangeEvent(state);
        if (action === "edit" && mayEditEvent(state, k)) {
            setDraft(draftOf(event));
            setEditing(true);
        }
        if (action === "cancel" && may && k === "upcoming")
            setConfirm("cancel");
        if (action === "delete" && may)
            setConfirm("delete");
    }, []);
    if (!event)
        return _jsx(Empty, { children: "This event no longer exists." });
    const kind = eventKind(state, event);
    const mayChange = canChangeEvent(state);
    const blocked = eventBlocked(state, "change");
    const tasks = eventTaskCount(state, event.id);
    const has = EVENT_CHECKLIST.filter(item => item.key === "speaker" ? event.speaker || event.checks?.speaker : event.checks?.[item.key] === true && item.key !== "food").map(item => item.label);
    const startEdit = () => { setDraft(draftOf(event)); setError(""); setConfirm(null); setEditing(true); };
    const save = () => {
        const name = draft.name.trim();
        if (mayChange && !name)
            return setError("Give the event a name.");
        if (mayChange && !/^\d{4}-\d{2}-\d{2}$/.test(draft.date))
            return setError("Pick a date.");
        if (mayChange && (!Number.isInteger(draft.headcount) || draft.headcount < 1 || draft.headcount > 5000))
            return setError("People must be a whole number from 1 to 5000.");
        const patch = {};
        if (mayChange && name !== event.name)
            patch.name = name;
        if (mayChange && draft.date !== event.date)
            patch.date = draft.date;
        if (mayChange && draft.headcount !== event.headcount)
            patch.headcount = draft.headcount;
        if (mayChange && draft.food !== event.food)
            patch.food = draft.food;
        if (draft.details.trim() !== (event.details ?? ""))
            patch.details = draft.details.trim();
        if (Object.keys(patch).length)
            dispatch({ type: "updateEvent", id: event.id, patch });
        setEditing(false);
    };
    const remove = () => {
        dispatch({ type: "deleteEvent", id: event.id });
        rail.closeDetail();
        navigate("/events");
    };
    // Moved here from the task details (FB-4): the text belongs to the event, and forms for any of its steps reuse it.
    const copy = async () => { try {
        await navigator.clipboard.writeText(event.details ?? "");
        setCopied(true);
    }
    catch {
        setCopied(false);
    } };
    // Right after Create event: what was made, with Undo for its creator or a lead (as in the chat's confirmation).
    const change = created ? state.changeSets.find(c => c.id === created) : undefined;
    const mayUndo = !!change && !change.undone && (change.by === state.viewerId || canLead(state));
    const undo = () => {
        if (!change)
            return;
        dispatch({ type: "undoCreatedEvent", id: change.id });
        rail.closeDetail();
        if (location.pathname === "/events")
            navigate("/events");
    };
    return _jsxs("section", { className: "event-detail", "aria-label": "Event details", "data-testid": "event-detail", "data-kind": kind, children: [change && !change.undone && _jsxs("div", { className: "mini-card created-card", role: "status", "data-testid": "event-created", children: [_jsxs("b", { children: [event.name, " created"] }), _jsxs("span", { className: "small muted", children: [tasks, " ", tasks === 1 ? "step" : "steps", " for ", fmtLong(event.date), "."] }), mayUndo && _jsx("div", { className: "action-row", children: _jsx("button", { type: "button", className: "btn btn-quiet small", "data-testid": "undo-event", onClick: undo, children: "Undo" }) })] }), _jsxs("header", { className: "event-detail-head", children: [_jsx("h2", { children: event.name }), TAG[kind] && _jsx("span", { className: `event-tag event-tag-${kind}`, "data-testid": "event-kind", children: TAG[kind] })] }), kind === "cancelled" && _jsxs("p", { className: "small muted", "data-testid": "event-cancelled-note", children: ["Cancelled on ", fmtLong(event.cancelledOn), ". Its open tasks are off every list and no reminders go out."] }), kind === "archived" && _jsx("p", { className: "small muted", "data-testid": "event-archived-note", children: "Archived: hidden from the event list. Every record is kept." }), !editing ? _jsxs(_Fragment, { children: [_jsxs("dl", { className: "event-facts", "data-testid": "event-facts", children: [_jsxs("div", { children: [_jsx("dt", { children: "Date" }), _jsx("dd", { children: _jsx("time", { dateTime: event.date, children: fmtLong(event.date) }) })] }), _jsxs("div", { children: [_jsx("dt", { children: "People" }), _jsxs("dd", { children: ["About ", event.headcount] })] }), _jsxs("div", { children: [_jsx("dt", { children: "Food" }), _jsx("dd", { children: FOOD[event.food] })] }), _jsxs("div", { className: "event-facts-wide", children: [_jsx("dt", { children: "This event has" }), _jsx("dd", { children: has.length ? _jsx("ul", { className: "event-has-list", "data-testid": "event-has-list", children: has.map(item => _jsx("li", { children: item }, item)) }) : "None of the checklist items" })] }), _jsxs("div", { className: "event-facts-wide", children: [_jsx("dt", { children: "Event Details" }), _jsx("dd", { className: "event-details-text", "data-testid": "event-details-text", children: event.details?.trim() || _jsx("span", { className: "muted", children: "No details yet. Press Edit to add them." }) })] })] }), _jsx("div", { className: "event-copy", children: _jsx("button", { type: "button", className: "btn small", disabled: !event.details?.trim(), onClick: copy, children: copied ? "Event details copied" : "Copy details" }) })] }) : _jsxs("form", { className: "event-edit", "data-testid": "event-edit-form", onSubmit: e => { e.preventDefault(); save(); }, children: [_jsxs("label", { className: "field", children: [_jsx("span", { children: "Event name" }), _jsx("input", { "data-testid": "event-edit-name", value: draft.name, maxLength: 80, disabled: !mayChange, onChange: e => setDraft(d => ({ ...d, name: e.target.value })) })] }), _jsxs("div", { className: "form-3", children: [_jsxs("label", { className: "field", children: [_jsx("span", { children: "Date" }), _jsx("input", { type: "date", "data-testid": "event-edit-date", value: draft.date, disabled: !mayChange, onChange: e => setDraft(d => ({ ...d, date: e.target.value })) })] }), _jsxs("label", { className: "field", children: [_jsx("span", { children: "People" }), _jsx("input", { type: "number", "data-testid": "event-edit-people", min: 1, max: 5000, value: draft.headcount, disabled: !mayChange, onChange: e => setDraft(d => ({ ...d, headcount: Number(e.target.value) })) })] }), _jsxs("label", { className: "field", children: [_jsx("span", { children: "Food" }), _jsx("select", { "data-testid": "event-edit-food", value: draft.food, disabled: !mayChange, onChange: e => setDraft(d => ({ ...d, food: e.target.value })), children: EVENT_FOODS.map(f => _jsx("option", { value: f, children: FOOD[f] }, f)) })] })] }), !mayChange && blocked && _jsxs("p", { className: "small muted", children: [blocked, " You can still edit Event Details."] }), _jsxs("label", { className: "field", children: [_jsx("span", { children: "Event Details" }), _jsx("textarea", { "data-testid": "event-edit-details", rows: 10, maxLength: 5000, value: draft.details, placeholder: "Describe the event, agenda, audience, venue needs, partners, supplies, accessibility needs, and anything a form or assistant should know.", onChange: e => setDraft(d => ({ ...d, details: e.target.value })) })] }), _jsx("p", { className: "small muted", children: "Changing Food does not add or remove planned steps. The other checklists stay as planned." }), error && _jsx("p", { className: "small late-text", role: "alert", children: error }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "submit", className: "btn btn-primary", "data-testid": "event-save", children: "Save" }), _jsx("button", { type: "button", className: "btn", "data-testid": "event-discard", onClick: () => { setEditing(false); setError(""); }, children: "Cancel" })] })] }), confirm === "cancel" && _jsxs("div", { className: "event-confirm", role: "group", "aria-label": `Cancel ${event.name}?`, "data-testid": "event-cancel-confirm", children: [_jsxs("b", { children: ["Cancel ", event.name, "?"] }), _jsxs("button", { type: "button", className: "event-choice", "data-testid": "event-cancel-only", onClick: () => { dispatch({ type: "cancelEvent", id: event.id }); setConfirm(null); }, children: [_jsx("b", { children: "Cancel event" }), _jsx("span", { className: "small muted", children: "It stays in the list, marked Cancelled. Reminders stop. You can restore it." })] }), _jsxs("button", { type: "button", className: "event-choice event-choice-danger", "data-testid": "event-cancel-delete", onClick: remove, children: [_jsx("b", { children: "Delete" }), _jsxs("span", { className: "small muted", children: ["Removes the event with its ", tasks, " ", tasks === 1 ? "task" : "tasks", " and records. You can undo right after."] })] }), _jsx("button", { type: "button", className: "btn btn-quiet small", onClick: () => setConfirm(null), children: "Go back" })] }), confirm === "delete" && _jsxs("div", { className: "event-confirm", role: "group", "aria-label": `Delete ${event.name}?`, "data-testid": "event-delete-confirm", children: [_jsxs("b", { children: ["Delete ", event.name, "?"] }), _jsxs("span", { className: "small muted", children: ["Removes the event with its ", tasks, " ", tasks === 1 ? "task" : "tasks", " and records. You can undo right after."] }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "button", className: "btn btn-danger", "data-testid": "event-delete-yes", onClick: remove, children: "Delete" }), _jsx("button", { type: "button", className: "btn", onClick: () => setConfirm(null), children: "Go back" })] })] }), !editing && !confirm && _jsxs("footer", { className: "event-detail-foot", "data-testid": "event-detail-foot", children: [mayEditEvent(state, kind) && _jsx("button", { type: "button", className: "btn", "data-testid": "event-edit", onClick: startEdit, children: "Edit" }), _jsx("span", { className: "spacer" }), mayChange && kind === "upcoming" && _jsx("button", { type: "button", className: "btn", "data-testid": "event-cancel", onClick: () => setConfirm("cancel"), children: "Cancel event" }), mayChange && kind === "cancelled" && _jsx("button", { type: "button", className: "btn", "data-testid": "event-restore", onClick: () => dispatch({ type: "restoreEvent", id: event.id }), children: "Restore" }), mayChange && (kind === "held" || kind === "cancelled") && _jsx("button", { type: "button", className: "btn", "data-testid": "event-archive", onClick: () => dispatch({ type: "archiveEvent", id: event.id }), children: "Archive" }), mayChange && kind === "archived" && _jsx("button", { type: "button", className: "btn", "data-testid": "event-unarchive", onClick: () => dispatch({ type: "unarchiveEvent", id: event.id }), children: "Unarchive" }), mayChange && (kind === "cancelled" || kind === "archived") && _jsx("button", { type: "button", className: "btn btn-quiet late-text", "data-testid": "event-delete", onClick: () => setConfirm("delete"), children: "Delete" })] })] });
}
