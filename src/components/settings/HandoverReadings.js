import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { useStore } from "../../data/store";
import { handoverReadingList, nextClubReadingId } from "../../data/learning/readingList";
import { isHttpsUrl, READING_TITLE_MAX, READING_URL_MAX, READING_WHY_MAX, READINGS_MAX } from "../../data/learning/readings";
import "../../styles/hr-01-handover-readings.css";
/**
 * Settings → Onboarding → Handover readings (Juanxi 2026-11-30): the list the next officer opens and reads in the handover's step 2
 * (and in Rules → Study). A lead (the president or the VP) adds, edits, removes and reorders links, for example the club's website
 * or its own handoff document, or restores the six school documents. Each change saves at once through the store's validated
 * `saveHandoverReadings`; a row's Edit form saves on Save. Undo walks back the last 30 saved versions made here, like the onboarding
 * checklist. When the saved list changes from outside (Reset demo, an import), the editor takes it and clears its Undo history.
 * The section opens from its heading and starts closed (one line: how many documents), so the onboarding checklist under it,
 * whose frozen-header frame is sized to the screen, keeps its place.
 * Club text never reaches the research log: rows and buttons carry fixed `data-log-name`s, and links `data-log-href="omit"`.
 * Loaded lazily inside the Settings chunk (entry budget).
 */
const UNDO_LIMIT = 30;
const plain = (list) => list.map(({ id, title, url, why, kind }) => ({ id, title, url, ...(why ? { why } : {}), kind }));
const rowId = (id, part) => `hr-${part}-${id}`;
export default function HandoverReadings() {
    const { state, tryDispatch, getState, saveProblem } = useStore();
    const raw = state.org.handoverReadings;
    const list = plain(handoverReadingList(state));
    const [undoStack, setUndoStack] = useState([]);
    const [status, setStatus] = useState(null);
    const [editing, setEditing] = useState(null);
    const [open, setOpen] = useState(false);
    const base = useRef(raw);
    const focusNext = useRef(null);
    const [, setTick] = useState(0);
    // Reset demo or an import replaced the list: show it as it is now, with no Undo history and no open form.
    useEffect(() => {
        if (raw === base.current)
            return;
        base.current = raw;
        setUndoStack([]);
        setEditing(null);
        setStatus(null);
    }, [raw]);
    useEffect(() => {
        const id = focusNext.current;
        if (!id)
            return;
        focusNext.current = null;
        document.getElementById(id)?.focus();
    });
    const focusLater = (id) => { focusNext.current = id; setTick(n => n + 1); };
    /** Saves `next` (null: the school documents); a version that changed the store goes on the Undo stack. */
    const save = (next, focus) => {
        const before = getState().org.handoverReadings ?? null;
        if (!tryDispatch({ type: "saveHandoverReadings", readings: next })) {
            if (saveProblem())
                setStatus({ text: "Saving failed. Nothing was changed.", failed: true });
            return false;
        }
        base.current = getState().org.handoverReadings;
        setUndoStack(s => [...s, before ? plain(before) : null].slice(-UNDO_LIMIT));
        setStatus({ text: "Saved." });
        if (focus)
            focusLater(focus);
        return true;
    };
    const undo = () => {
        const prev = undoStack[undoStack.length - 1];
        if (prev === undefined)
            return;
        if (!tryDispatch({ type: "saveHandoverReadings", readings: prev })) {
            if (saveProblem())
                setStatus({ text: "Saving failed. Nothing was changed.", failed: true });
            return;
        }
        base.current = getState().org.handoverReadings;
        setUndoStack(undoStack.slice(0, -1));
        setEditing(null);
        setStatus({ text: "Undid the last change." });
        focusLater("hr-add");
    };
    const move = (i, dir) => {
        const j = i + dir;
        if (j < 0 || j >= list.length)
            return;
        const next = [...list];
        [next[i], next[j]] = [next[j], next[i]];
        // Focus stays on the same button of the moved row, or on its other move button once it reaches an end.
        const end = j === 0 || j === list.length - 1;
        save(next, rowId(list[i].id, end ? (dir < 0 ? "down" : "up") : dir < 0 ? "up" : "down"));
    };
    const remove = (i) => {
        if (list.length <= 1)
            return;
        const next = list.filter((_, k) => k !== i);
        save(next, next[Math.min(i, next.length - 1)] ? rowId(next[Math.min(i, next.length - 1)].id, "edit") : "hr-add");
    };
    const startEdit = (r) => { setStatus(null); setEditing({ id: r.id, isNew: false, title: r.title, url: r.url, why: r.why ?? "", error: null }); focusLater("hr-f-title"); };
    const startAdd = () => {
        if (list.length >= READINGS_MAX)
            return;
        setStatus(null);
        setEditing({ id: nextClubReadingId(getState(), list, undoStack), isNew: true, title: "", url: "https://", why: "", error: null });
        focusLater("hr-f-title");
    };
    const cancel = () => {
        const e = editing;
        setEditing(null);
        focusLater(e && !e.isNew ? rowId(e.id, "edit") : "hr-add");
    };
    const submit = (ev) => {
        ev.preventDefault();
        const e = editing;
        if (!e)
            return;
        const title = e.title.replace(/\s+/g, " ").trim(), url = e.url.trim(), why = e.why.replace(/\s+/g, " ").trim();
        const error = !title ? "Add a title." : !isHttpsUrl(url) ? "Use a full link that starts with https://." : null;
        if (error) {
            setEditing({ ...e, error });
            focusLater(!title ? "hr-f-title" : "hr-f-url");
            return;
        }
        const kind = e.isNew ? "club" : list.find(r => r.id === e.id)?.kind ?? "club";
        const item = { id: e.id, title, url, ...(why ? { why } : {}), kind };
        const next = e.isNew ? [...list, item] : list.map(r => r.id === e.id ? item : r);
        // Nothing changed: just close the form.
        if (JSON.stringify(next) === JSON.stringify(list) && raw) {
            setEditing(null);
            focusLater(rowId(e.id, "edit"));
            return;
        }
        if (save(next, rowId(e.id, "edit")))
            setEditing(null);
    };
    const restore = () => { setEditing(null); save(null, "hr-add"); };
    const formKey = (ev) => { if (ev.key === "Escape") {
        ev.preventDefault();
        ev.stopPropagation();
        cancel();
    } };
    // noValidate: the form's own one-line messages (and focus on the field) replace the browser's bubbles, the same on every browser.
    const form = (e) => _jsxs("form", { className: "hr-form", noValidate: true, onSubmit: submit, onKeyDown: formKey, "aria-label": e.isNew ? "Add a link" : "Edit reading", "data-testid": "handover-reading-form", children: [_jsxs("label", { className: "field", children: [_jsx("span", { children: "Title" }), _jsx("input", { id: "hr-f-title", value: e.title, maxLength: READING_TITLE_MAX, required: true, "aria-invalid": e.error === "Add a title." || undefined, "aria-describedby": e.error ? "hr-f-error" : undefined, onChange: x => setEditing({ ...e, title: x.target.value, error: null }) })] }), _jsxs("label", { className: "field", children: [_jsx("span", { children: "Link" }), _jsx("input", { id: "hr-f-url", type: "url", inputMode: "url", value: e.url, maxLength: READING_URL_MAX, required: true, "aria-invalid": (!!e.error && e.error !== "Add a title.") || undefined, "aria-describedby": e.error ? "hr-f-error" : undefined, onChange: x => setEditing({ ...e, url: x.target.value, error: null }) })] }), _jsxs("label", { className: "field", children: [_jsx("span", { children: "Why read it (optional)" }), _jsx("input", { id: "hr-f-why", value: e.why, maxLength: READING_WHY_MAX, onChange: x => setEditing({ ...e, why: x.target.value, error: null }) })] }), e.error && _jsx("p", { id: "hr-f-error", className: "hr-error", role: "alert", children: e.error }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "submit", className: "btn btn-primary small", children: e.isNew ? "Add" : "Save" }), _jsx("button", { type: "button", className: "btn btn-quiet small", onClick: cancel, children: "Cancel" })] })] });
    const clubCount = list.filter(r => r.kind === "club").length;
    const summary = `${list.length} ${list.length === 1 ? "document" : "documents"}${clubCount ? `, ${clubCount} from the club` : raw === undefined ? " from the school" : ""}`;
    return _jsxs("section", { className: "card form-stack hr-root", "aria-labelledby": "hr-heading", "data-testid": "handover-readings", children: [_jsxs("div", { className: "hr-head", children: [_jsx("h2", { id: "hr-heading", children: _jsxs("button", { type: "button", className: "hr-toggle", "aria-expanded": open, "aria-controls": "hr-body", onClick: () => { setOpen(o => !o); setEditing(null); }, children: [_jsx("svg", { className: "hr-chev", viewBox: "0 0 16 16", "aria-hidden": "true", children: _jsx("path", { d: "M6 4l4 4-4 4", fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round" }) }), "Handover readings"] }) }), _jsx("span", { className: "small muted", "data-testid": "handover-readings-summary", children: summary })] }), open && _jsxs("div", { id: "hr-body", className: "form-stack", children: [_jsxs("ol", { className: "hr-list", "data-testid": "handover-reading-rows", children: [list.map((r, i) => _jsx("li", { className: "hr-row", "data-testid": "handover-reading-row", "data-reading-id": r.id, children: editing && !editing.isNew && editing.id === r.id ? form(editing) : _jsxs(_Fragment, { children: [_jsxs("span", { className: "hr-main", children: [_jsx("a", { href: r.url, target: "_blank", rel: "noopener noreferrer", "aria-label": `${r.title} (opens in a new tab)`, "data-log-name": "Handover reading link", "data-log-href": "omit", children: r.title }), _jsx("span", { className: `tag${r.kind === "club" ? " accent" : ""}`, children: r.kind === "club" ? "Club" : "School" }), r.why && _jsx("span", { className: "hr-why", children: r.why })] }), _jsxs("span", { className: "hr-actions", children: [_jsx("button", { type: "button", id: rowId(r.id, "up"), className: "btn small btn-quiet", "aria-label": `Move up: ${r.title}`, "data-log-name": "Move reading up", disabled: i === 0, onClick: () => move(i, -1), children: "\u2191" }), _jsx("button", { type: "button", id: rowId(r.id, "down"), className: "btn small btn-quiet", "aria-label": `Move down: ${r.title}`, "data-log-name": "Move reading down", disabled: i === list.length - 1, onClick: () => move(i, 1), children: "\u2193" }), _jsx("button", { type: "button", id: rowId(r.id, "edit"), className: "btn small", "aria-label": `Edit: ${r.title}`, "data-log-name": "Edit reading", onClick: () => startEdit(r), children: "Edit" }), _jsx("button", { type: "button", className: "btn small", "aria-label": `Remove: ${r.title}`, "data-log-name": "Remove reading", disabled: list.length <= 1, onClick: () => remove(i), children: "Remove" })] })] }) }, r.id)), editing?.isNew && _jsx("li", { className: "hr-row", "data-testid": "handover-reading-new", children: form(editing) })] }), _jsxs("div", { className: "action-row hr-toolbar", children: [!editing?.isNew && _jsx("button", { type: "button", id: "hr-add", className: "btn small", disabled: list.length >= READINGS_MAX, onClick: startAdd, children: "Add a link" }), raw !== undefined && _jsx("button", { type: "button", className: "btn small btn-quiet", onClick: restore, children: "Restore the school documents" }), status && _jsxs("p", { role: "status", className: `save-status ${status.failed ? "err" : "ok"}`, "data-testid": "handover-readings-status", children: [status.text, !!undoStack.length && !status.failed && _jsx("button", { type: "button", className: "link", onClick: undo, children: "Undo" })] })] })] })] });
}
