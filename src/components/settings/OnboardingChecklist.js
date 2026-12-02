import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { useStore } from "../../data/store";
import { starterChecklist } from "../../data/checklistStarter";
import { CHECKLIST_WHEN, MAX_ITEM_TITLE, MAX_MODULE_TITLE, WHEN_LABEL, allRolesGet, checklistIdMaker, countEveryone, countForRole, getsItem, sanitizeChecklist, toggleCell, toggleEveryone, } from "../../lib/checklist";
import { parsePastedList, parseShorthand } from "../../lib/checklistParse";
import { sourceName } from "../../lib/sourceNames";
import { LIMIT_REASON, addPastedCounted, applyLine, canAddModule, focusAfterRemoveItem, focusAfterRemoveModule, insertItems, itemPlace, itemStepWithRoom, limitIn, limitNote, locate, mapItem, moduleFullFor, moveItemTo, moveModuleTo, newItem, newModule, pasteIntoItem, patchModule, removeItem, removeModule, roomIn, } from "./onboarding/edit";
import { columnRoles, roleColumnGroups } from "./onboarding/columns";
import { useRowDrag } from "./onboarding/useRowDrag";
import "../../styles/ck-01-onboarding-matrix.css";
/**
 * Settings → Onboarding (option C, docs/feedback-fix/CHECKLIST_MATRIX_CONTRACT.md Sections 6 and 8): the whole-club onboarding
 * checklist as a matrix, one row per item and one column per current role, grouped under the teams of Settings → Roles & teams.
 * The draft on screen is the source of truth while editing; each discrete action saves at once, typing saves after 500 ms (and
 * at once when a title field loses focus or the page is hidden or left). The store sanitizes every save. Undo walks back the
 * last 30 saved versions made here.
 * When the saved checklist changes from outside (Reset demo, an import), the editor takes it as it is: typing still waiting is
 * dropped and the Undo history, which belongs to the old checklist, is cleared.
 * Rows move with their handle: drag it (mouse, touch, pen), or press Space / Enter on it, move with the arrow keys and drop with
 * Space / Enter (Escape cancels). Either way one drop is one save and one Undo step.
 * No dates and no AI here: "when" stays a relative label.
 */
const UNDO_LIMIT = 30;
const TYPING_MS = 500;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const titleId = (id) => `ck-t-${id}`;
const moduleNameId = (id) => `ck-m-${id}`;
const hintId = (id) => `ck-h-${id}`;
const cancelId = (id) => `ck-x-${id}`;
/** The drag handle of an item or module (item and module ids never collide). */
const handleId = (id) => `ck-g-${id}`;
const deleteId = (id) => `ck-del-${id}`;
/** The empty state's first button: focus goes there when the last module is deleted. */
const START_ID = "ck-start";
const DRAG_HELP_ID = "ck-drag-help";
/** Module colours cycle through this many soft tones (`ck-mod-N`, ck-01-onboarding-matrix.css). */
const MODULE_TONES = 6;
/** The first option of an item's When list: follow the module. The closed chip shows only the value, dashed. */
const followOption = (label) => `${label} (module)`;
/** An item's title inside a control's name, cut to about 40 characters. */
function shortTitle(title) {
    const t = title.trim();
    if (!t)
        return "untitled item";
    return t.length > 40 ? `${t.slice(0, 39).trimEnd()}…` : t;
}
const moduleName = (m) => m.title.trim() || "untitled module";
/**
 * The saved checklist as the editor can show it: sanitized with the current roles, so a damaged save (a module without its
 * items list, an unknown value) never reaches the matrix. Null when nothing is saved or the saved value is not a checklist.
 */
const readSaved = (raw, roleIds, today) => raw == null ? null : sanitizeChecklist(raw, roleIds, today);
/** "Position 2 of 5 in Learn the club." / "Position 2 of 5." */
function placeText(c, kind, id) {
    if (kind === "module")
        return `Position ${c.modules.findIndex(m => m.id === id) + 1} of ${c.modules.length}.`;
    const p = itemPlace(c, id);
    return p ? `Position ${p.position} of ${p.of} in ${moduleName(p.module)}.` : "";
}
const fullText = (m) => `No room in ${moduleName(m)}: ${LIMIT_REASON.module}.`;
export default function OnboardingChecklist() {
    const { state, tryDispatch, getState, saveProblem, persistenceFailed } = useStore();
    const raw = state.org.onboardingChecklist ?? null;
    const roles = state.roles;
    const roleKey = roles.map(r => r.id).join("\n");
    const roleIds = useMemo(() => roleKey ? roleKey.split("\n") : [], [roleKey]);
    const saved = useMemo(() => readSaved(raw, roleIds, state.today), [raw, roleIds, state.today]);
    // Teams are read live from Settings → Roles & teams: renaming a team or moving a role regroups the columns at once.
    const groups = useMemo(() => roleColumnGroups(roles, state.org.workflowTeams, state.org.workflowRoleTeams), [roles, state.org.workflowTeams, state.org.workflowRoleTeams]);
    const cols = useMemo(() => columnRoles(roles, groups), [roles, groups]);
    const [draft, setDraftState] = useState(saved);
    const draftRef = useRef(draft);
    /** The stored value (by identity) this draft builds on. A save goes ahead only while the store still holds it. */
    const base = useRef(raw);
    const [undoStack, setUndoStack] = useState([]);
    const undoRef = useRef(undoStack);
    const [failed, setFailed] = useState(false);
    const [pending, setPending] = useState(false);
    const timer = useRef(null);
    const focusNext = useRef(null);
    const focusFallback = useRef(null);
    const [, rerender] = useReducer((n) => n + 1, 0);
    const [pasteOpen, setPasteOpen] = useState(false);
    const [confirmModule, setConfirmModule] = useState(null);
    /** A short visible note (what a limit cut) and what the live region says (notes, Undo, moves). Typing saves are never announced. */
    const [note, setNote] = useState(null);
    const [spoken, setSpoken] = useState("");
    const [lift, setLiftState] = useState(null);
    const liftRef = useRef(lift);
    const wrapRef = useRef(null);
    const ghostRef = useRef(null);
    // The side panel used to step aside here for the matrix; it now stays on every page (Juanxi, 2026-12-02) and > hides it.
    const hasRows = !!draft?.modules.length;
    // Frozen header (contract Section 8 item 8): the frame is the matrix's vertical scroll box, so its sticky header stays in view.
    // Its height is what the screen has left once the top bar and everything below the frame (legend, card and page padding) fit:
    // then even at the very end of the page the frame's top, and so its header, sits just under the top bar, never behind it.
    // Only when that space cannot show the header and one row (a very short window, a high zoom) is it taller, and never taller
    // than the screen below the top bar. The header's own height (--ck-head-h) keeps a focused row clear of it (scroll-padding).
    useLayoutEffect(() => {
        const wrap = wrapRef.current;
        if (!wrap || typeof ResizeObserver === "undefined")
            return;
        const fit = () => {
            const bar = document.querySelector(".topbar")?.getBoundingClientRect().height ?? 0;
            const below = Math.max(0, document.documentElement.scrollHeight - (wrap.getBoundingClientRect().bottom + window.scrollY));
            const head = Math.ceil(wrap.querySelector("thead")?.getBoundingClientRect().height ?? 0);
            const row = Math.ceil(wrap.querySelector("tbody tr")?.getBoundingClientRect().height ?? 0);
            const screen = window.innerHeight - bar - 8;
            const floor = Math.min(head + row, screen);
            wrap.style.setProperty("--ck-head-h", `${head}px`);
            wrap.style.setProperty("--ck-frame-h", `${Math.floor(Math.max(floor, screen - below))}px`);
        };
        fit();
        const watch = new ResizeObserver(fit);
        watch.observe(document.body);
        const thead = wrap.querySelector("thead");
        if (thead)
            watch.observe(thead);
        window.addEventListener("resize", fit);
        return () => { watch.disconnect(); window.removeEventListener("resize", fit); };
    }, [hasRows]);
    const setDraft = (next) => { draftRef.current = next; setDraftState(next); };
    const setUndo = (next) => { undoRef.current = next; setUndoStack(next); };
    const setLift = (next) => { liftRef.current = next; setLiftState(next); };
    const say = (text, visible = true) => { setNote(visible ? text : null); setSpoken(text ?? ""); };
    /** Focus an element after the next render (and make sure there is one); `fallback` when no element has that id any more. */
    const focusLater = (id, fallback) => { focusNext.current = id; focusFallback.current = fallback ?? null; rerender(); };
    const readNow = (value) => { const s = getState(); return readSaved(value, s.roles.map(r => r.id), s.today); };
    /** Saves `next` to the store. A version that changed the store goes on the Undo stack. */
    const save = (next) => {
        const before = getState().org.onboardingChecklist ?? null;
        // Reset demo or an import replaced the checklist since this draft was read: never write the old draft over it.
        if (before !== base.current)
            return;
        if (tryDispatch({ type: "saveOnboardingChecklist", checklist: next })) {
            setUndo([...undoRef.current, readNow(before)].slice(-UNDO_LIMIT));
            base.current = getState().org.onboardingChecklist ?? null;
            setFailed(false);
        }
        else if (saveProblem())
            setFailed(true);
    };
    /** Saves typing still waiting for its pause. */
    const flush = () => {
        if (!timer.current)
            return;
        clearTimeout(timer.current);
        timer.current = null;
        setPending(false);
        save(draftRef.current);
    };
    /** A row picked up from the keyboard goes back where it was (Escape, a click elsewhere, focus leaving its handle). */
    const cancelLift = (announce = true) => {
        const l = liftRef.current;
        if (!l)
            return;
        setLift(null);
        setDraft(l.original);
        if (announce)
            say("Move cancelled.", false);
    };
    /** A discrete change: saved at once (after any typing still waiting). */
    const act = (fn, focus) => {
        cancelLift(false);
        flush();
        say(null);
        const current = draftRef.current;
        if (!current)
            return;
        const next = fn(current);
        if (next === current)
            return;
        if (focus)
            focusNext.current = focus;
        setDraft(next);
        save(next);
    };
    /** Typing: on screen now, saved after a pause. */
    const typeIn = (fn) => {
        const current = draftRef.current;
        if (!current)
            return;
        setDraft(fn(current));
        if (timer.current)
            clearTimeout(timer.current);
        setPending(true);
        timer.current = setTimeout(() => { timer.current = null; setPending(false); save(draftRef.current); }, TYPING_MS);
    };
    const start = (next, focus) => { flush(); say(null); if (focus)
        focusNext.current = focus; setDraft(next); save(next); };
    const undo = () => {
        cancelLift(false);
        flush();
        const stack = undoRef.current;
        if (!stack.length)
            return;
        const prev = stack[stack.length - 1];
        if (!tryDispatch({ type: "saveOnboardingChecklist", checklist: prev }) && saveProblem()) {
            setFailed(true);
            return;
        }
        setUndo(stack.slice(0, -1));
        base.current = getState().org.onboardingChecklist ?? null;
        setDraft(readNow(base.current));
        setFailed(false);
        setConfirmModule(null);
        say("Undid the last change.", false);
    };
    // Typing still waiting is saved when the page is hidden or left (reload, tab closed) and when the editor closes.
    // Leaving a title field saves it too (onBlur below). A click or a changed control anywhere on the page also saves it first:
    // these listeners run in the capture phase, before React's handlers, so a View as switch to an officer who cannot edit the
    // checklist saves the typing while the viewer can still save it, even when the switch never moved focus.
    // A row picked up from the keyboard is put back when the pointer goes down anywhere or focus moves off its handle. Putting it
    // back can rebuild the rows the focus went to (the row returns to its module), so focus follows the element it went to by id,
    // or, when that element has none, stays on it while it is still there and otherwise goes to the row's grip.
    const flushRef = useRef(flush);
    flushRef.current = flush;
    const cancelLiftRef = useRef(cancelLift);
    cancelLiftRef.current = cancelLift;
    const focusLaterRef = useRef(focusLater);
    focusLaterRef.current = focusLater;
    useEffect(() => {
        const leave = () => flushRef.current();
        const hidden = () => { if (document.visibilityState === "hidden")
            flushRef.current(); };
        // A click into a text field changes nothing by itself (leaving the old field already saved it), so typing keeps one Undo step.
        const clicked = (e) => { if (!(e.target instanceof HTMLTextAreaElement))
            flushRef.current(); };
        const pressed = () => cancelLiftRef.current();
        const focused = (e) => {
            const l = liftRef.current, to = e.target instanceof HTMLElement ? e.target : null;
            if (!l || to?.id === handleId(l.id))
                return;
            cancelLiftRef.current();
            if (to?.id)
                focusLaterRef.current(to.id, handleId(l.id));
            else
                window.requestAnimationFrame(() => { if (!to?.isConnected)
                    document.getElementById(handleId(l.id))?.focus(); });
        };
        window.addEventListener("pagehide", leave);
        document.addEventListener("visibilitychange", hidden);
        document.addEventListener("click", clicked, true);
        document.addEventListener("change", leave, true);
        document.addEventListener("pointerdown", pressed, true);
        document.addEventListener("focusin", focused);
        return () => {
            window.removeEventListener("pagehide", leave);
            document.removeEventListener("visibilitychange", hidden);
            document.removeEventListener("click", clicked, true);
            document.removeEventListener("change", leave, true);
            document.removeEventListener("pointerdown", pressed, true);
            document.removeEventListener("focusin", focused);
            flushRef.current();
        };
    }, []);
    // The saved checklist changed from outside (Reset demo, an import): show it, drop typing still waiting and the old Undo history.
    useEffect(() => {
        if (raw === base.current)
            return;
        if (timer.current) {
            clearTimeout(timer.current);
            timer.current = null;
        }
        base.current = raw;
        setLift(null);
        setPending(false);
        setDraft(saved);
        setUndo([]);
        setConfirmModule(null);
        setFailed(false);
        say(null);
    }, [raw]);
    useEffect(() => {
        const id = focusNext.current, fallback = focusFallback.current;
        if (!id)
            return;
        focusNext.current = null;
        focusFallback.current = null;
        (document.getElementById(id) ?? (fallback ? document.getElementById(fallback) : null))?.focus();
    });
    const makeId = () => checklistIdMaker(draftRef.current);
    /** Says that a single new item did not fit `m`. */
    const noRoom = (c, m) => say(limitNote({ requested: 1, added: 0, limit: limitIn(c, m) }));
    const addModule = () => {
        const c = draftRef.current;
        const id = makeId()();
        if (!c) {
            start({ version: 1, modules: [newModule(id, "New module")], updatedOn: "" }, moduleNameId(id));
            return;
        }
        if (!canAddModule(c))
            return;
        act(x => ({ ...x, modules: [...x.modules, newModule(id, "New module")] }), moduleNameId(id));
    };
    /** "+ Add item" on a module row (at its end) or Enter in its name (at its start). */
    const addItemTo = (moduleId, at) => {
        const c = draftRef.current, m = c?.modules.find(x => x.id === moduleId);
        if (!c || !m)
            return;
        if (!roomIn(c, m)) {
            noRoom(c, m);
            return;
        }
        const id = makeId()();
        act(x => insertItems(x, moduleId, at === "start" ? 0 : m.items.length, [newItem(id)]), titleId(id));
    };
    const addPastedList = (text) => {
        const c = draftRef.current;
        const r = addPastedCounted(c, parsePastedList(text), checklistIdMaker(c));
        if (c)
            act(() => r.checklist);
        else
            start(r.checklist);
        setPasteOpen(false);
        const cut = limitNote(r);
        if (cut)
            say(cut);
    };
    const deleteModule = (id) => {
        const c = draftRef.current;
        if (!c)
            return;
        const near = focusAfterRemoveModule(c, id);
        act(x => removeModule(x, id), near ? moduleNameId(near) : START_ID);
    };
    /* ───────────── Moving rows: the pointer drag and the handle's keyboard mode ───────────── */
    const rowName = (c, kind, id) => {
        if (kind === "item")
            return shortTitle(c.modules.flatMap(m => m.items).find(i => i.id === id)?.title ?? "");
        const m = c.modules.find(x => x.id === id);
        return m ? `module ${moduleName(m)}` : "module";
    };
    const applyMove = (c, kind, id, to) => kind === "module" ? moveModuleTo(c, id, to.index) : moveItemTo(c, id, to.moduleId, to.index);
    const { view: dragView, handleProps, handleRef } = useRowDrag({
        wrap: wrapRef, ghost: ghostRef,
        isFull: (itemId, moduleId) => { const c = draftRef.current; return !!c && moduleFullFor(c, itemId, moduleId); },
        onStart: () => { cancelLift(false); flush(); say(null); setConfirmModule(null); },
        onDrop: (kind, id, drop) => {
            const c = draftRef.current;
            if (!c)
                return;
            if (drop.full) {
                const m = c.modules.find(x => x.id === drop.moduleId);
                if (m)
                    say(fullText(m));
                focusLater(handleId(id));
                return;
            }
            const next = applyMove(c, kind, id, drop);
            if (next === c) {
                say("Not moved.", false);
                focusLater(handleId(id));
                return;
            }
            act(() => next, handleId(id));
            say(`Moved ${rowName(next, kind, id)}. ${placeText(next, kind, id)}`, false);
        },
        onCancel: (_kind, id) => { say("Move cancelled.", false); focusLater(handleId(id)); },
    });
    /** Space / Enter picks a row up or drops it, the arrow keys move it, Escape puts it back. */
    const handleKey = (kind, id, e) => {
        const l = liftRef.current, mine = l?.id === id;
        const c = draftRef.current;
        if (!c)
            return;
        // A held key repeats: only its first press picks up or drops (and a held arrow moves one place per press).
        if (e.repeat) {
            if (mine || e.key === " " || e.key === "Enter")
                e.preventDefault();
            return;
        }
        if (e.key === " " || e.key === "Enter") {
            e.preventDefault();
            if (!mine) {
                cancelLift(false);
                flush();
                setConfirmModule(null);
                const current = draftRef.current;
                setLift({ kind, id, original: current });
                say(`Picked up ${rowName(current, kind, id)}. ${placeText(current, kind, id)} Arrow keys move it, Space drops it, Escape cancels.`, false);
                return;
            }
            setLift(null);
            if (c !== l.original)
                save(c);
            say(`Dropped ${rowName(c, kind, id)}. ${placeText(c, kind, id)}`, false);
            return;
        }
        if (!mine)
            return;
        if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            cancelLift();
            focusLater(handleId(id));
            return;
        }
        if (e.key !== "ArrowUp" && e.key !== "ArrowDown")
            return;
        e.preventDefault();
        const dir = e.key === "ArrowUp" ? -1 : 1;
        if (kind === "module") {
            const i = c.modules.findIndex(m => m.id === id), next = moveModuleTo(c, id, i + dir);
            if (next === c) {
                say(dir < 0 ? "Already first." : "Already last.", false);
                return;
            }
            setDraft(next);
            focusLater(handleId(id));
            say(placeText(next, kind, id), false);
            return;
        }
        // Like a pointer drag, the arrows pass over a full module to the next one with room, and say which they passed.
        const to = itemStepWithRoom(c, id, dir);
        if (!to) {
            say(dir < 0 ? "Already first." : "Already last.", false);
            return;
        }
        if ("full" in to) {
            say(fullText(to.full), false);
            return;
        }
        const next = moveItemTo(c, id, to.moduleId, to.index);
        const skipped = to.skipped.length ? `Skipped ${to.skipped.map(moduleName).join(", ")}, which ${to.skipped.length === 1 ? "is" : "are"} full. ` : "";
        setDraft(next);
        focusLater(handleId(id));
        say(`${skipped}${placeText(next, kind, id)}`, false);
    };
    const handle = (kind, id, label) => ({
        id: handleId(id), label, lifted: lift?.id === id, ref: handleRef,
        props: { ...handleProps(kind, id, label), onKeyDown: (e) => handleKey(kind, id, e) },
    });
    const hasModules = !!draft?.modules.length;
    const untitled = draft ? draft.modules.reduce((n, m) => n + m.items.filter(i => !i.title.trim()).length, 0) : 0;
    const saveFailed = failed || (persistenceFailed && undoStack.length > 0);
    // Visible only: a screen reader is not told about every pause in typing. A failure is an alert.
    const status = saveFailed
        ? _jsx("span", { className: "ck-status is-err", role: "alert", children: "Saving failed. Changes are only on screen." })
        : untitled ? _jsxs("span", { className: "ck-status is-warn", children: [plural(untitled, "item"), " ", untitled === 1 ? "needs" : "need", " a title"] })
            : raw ? _jsx("span", { className: "ck-status", children: pending ? "Saving…" : "Saved" }) : null;
    const drop = dragView?.drop ?? null;
    return _jsxs("section", { className: `card form-stack ck-root${dragView ? " is-dragging" : ""}`, "data-testid": "onboarding-settings", "aria-labelledby": "ck-heading", children: [_jsx("h2", { id: "ck-heading", children: "Onboarding checklist" }), hasModules && draft && _jsxs("div", { className: "ck-toolbar", children: [_jsx("button", { type: "button", className: "btn", onClick: addModule, disabled: !canAddModule(draft), children: "+ Add module" }), _jsx("button", { type: "button", className: "btn", "aria-expanded": pasteOpen, onClick: () => setPasteOpen(o => !o), children: "Paste a list" }), _jsxs("div", { className: "ck-toolbar-end", children: [_jsx("span", { "data-testid": "onboarding-status", children: status }), _jsx("button", { type: "button", className: "btn btn-quiet", onClick: undo, disabled: !undoStack.length, children: "Undo" })] })] }), _jsx("div", { className: "sr-only", role: "status", "data-testid": "onboarding-announce", children: spoken }), _jsx("span", { id: DRAG_HELP_ID, className: "sr-only", children: "Drag to move, or press Space, then the arrow keys." }), note && _jsx("p", { className: "ck-note", "data-testid": "onboarding-note", children: note }), pasteOpen && _jsx(PastePanel, { checklist: draft, onAdd: addPastedList, onCancel: () => setPasteOpen(false) }), !hasModules && _jsxs("div", { className: "ck-empty", "data-testid": "onboarding-empty", children: [raw !== null && saved === null && _jsx("p", { className: "ck-unreadable", children: "The saved checklist could not be read." }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "button", id: START_ID, className: "btn btn-primary", onClick: () => start(starterChecklist(state)), children: "Start from Platypus starter" }), _jsx("button", { type: "button", className: "btn", "aria-expanded": pasteOpen, onClick: () => setPasteOpen(o => !o), children: "Paste a list" }), _jsx("button", { type: "button", className: "btn", onClick: addModule, children: "Add module" }), !!undoStack.length && _jsx("button", { type: "button", className: "btn btn-quiet", onClick: undo, children: "Undo" })] })] }), hasModules && draft && _jsxs(_Fragment, { children: [_jsxs("div", { className: "ck-wrap", ref: wrapRef, "data-testid": "onboarding-frame", children: [_jsxs("table", { className: "tbl ck-table", "data-testid": "onboarding-matrix", children: [_jsxs("colgroup", { children: [_jsx("col", {}), _jsx("col", {}), _jsx("col", {})] }), groups.map(g => _jsx("colgroup", { span: g.roleIds.length }, g.teamId ?? "none")), _jsx("colgroup", { children: _jsx("col", {}) }), _jsxs("thead", { children: [_jsxs("tr", { className: "ck-team-row", children: [_jsx("th", { scope: "col", rowSpan: 2, className: "ck-corner", children: "Item" }), _jsx("th", { scope: "col", rowSpan: 2, children: "When" }), _jsx("th", { scope: "col", rowSpan: 2, className: "ck-col", children: "Everyone" }), groups.map(g => _jsx(TeamHeader, { group: g }, g.teamId ?? "none")), _jsx("th", { scope: "col", rowSpan: 2, className: "ck-actions-head", children: _jsx("span", { className: "sr-only", children: "Actions" }) })] }), _jsx("tr", { className: "ck-role-row", children: cols.map(r => _jsx("th", { scope: "col", className: "ck-col", children: r.displayName }, r.id)) })] }), draft.modules.map((m, mi) => _jsx(ModuleRows, { module: m, tone: mi % MODULE_TONES, roles: cols, roleIds: roleIds, confirming: confirmModule === m.id, dragged: dragView?.kind === "module" && dragView.id === m.id, draggedItem: dragView?.kind === "item" ? dragView.id : null, handle: handle, room: roomIn(draft, m) > 0, onModule: {
                                            rename: title => typeIn(c => patchModule(c, m.id, { title })),
                                            when: when => act(c => patchModule(c, m.id, { when })),
                                            // × only asks: the module goes only from the prompt's Delete button, so a double press cannot delete it.
                                            remove: () => { if (!m.items.length) {
                                                deleteModule(m.id);
                                                return;
                                            } setConfirmModule(m.id); focusLater(cancelId(m.id)); },
                                            confirmRemove: () => { setConfirmModule(null); deleteModule(m.id); },
                                            cancelRemove: () => { setConfirmModule(null); focusLater(deleteId(m.id)); },
                                            addFirst: () => addItemTo(m.id, "start"),
                                            addLast: () => addItemTo(m.id, "end"),
                                            flush,
                                        }, onItem: {
                                            retitle: (id, title) => typeIn(c => mapItem(c, id, i => ({ ...i, title }))),
                                            when: (id, when) => act(c => mapItem(c, id, i => { const { when: _w, ...rest } = i; void _w; return when ? { ...rest, when } : rest; })),
                                            cell: (id, roleId) => act(c => mapItem(c, id, i => toggleCell(i, roleId, roleIds))),
                                            everyone: id => act(c => mapItem(c, id, i => toggleEveryone(i, roleIds))),
                                            remove: id => {
                                                const c = draftRef.current;
                                                if (!c)
                                                    return;
                                                const near = focusAfterRemoveItem(c, id);
                                                act(x => removeItem(x, id), !near ? undefined : "item" in near ? titleId(near.item) : moduleNameId(near.module));
                                            },
                                            enter: id => {
                                                const c = draftRef.current, at = c && locate(c, id);
                                                if (!c || !at)
                                                    return;
                                                const module = c.modules[at.mi];
                                                if (!module.items[at.ii].title.trim())
                                                    return;
                                                const room = roomIn(c, module), nextId = makeId()();
                                                act(x => insertItems(mapItem(x, id, i => applyLine(i, parseShorthand(i.title))), module.id, at.ii + 1, [newItem(nextId)]), titleId(nextId));
                                                if (!room)
                                                    noRoom(c, module);
                                            },
                                            backspace: id => {
                                                const c = draftRef.current, at = c && locate(c, id);
                                                if (!c || !at)
                                                    return;
                                                const prev = c.modules[at.mi].items[at.ii - 1];
                                                act(x => removeItem(x, id), prev ? titleId(prev.id) : moduleNameId(c.modules[at.mi].id));
                                            },
                                            paste: (id, text) => {
                                                const c = draftRef.current;
                                                if (!c)
                                                    return;
                                                // Lines before any "Section:" line go below this row; "Section:" lines place what follows as Paste a list does.
                                                const r = pasteIntoItem(c, id, parsePastedList(text, ""), makeId());
                                                if (!r.requested)
                                                    return;
                                                act(() => r.checklist, r.focus ? titleId(r.focus) : undefined);
                                                const cut = limitNote(r);
                                                if (cut)
                                                    say(cut);
                                            },
                                            flush,
                                        } }, m.id)), _jsx("tfoot", { children: _jsxs("tr", { "data-testid": "onboarding-totals", children: [_jsx("th", { scope: "row", children: "Items per role" }), _jsx("td", {}), _jsx("td", { className: "ck-col", "data-testid": "count-everyone", children: countEveryone(draft, roleIds) }), cols.map(r => _jsx("td", { className: "ck-col", "data-testid": `count-${r.id}`, children: countForRole(draft, r.id) }, r.id)), _jsx("td", {})] }) })] }), drop && _jsx("div", { className: `ck-drop-line${drop.full ? " is-full" : ""}`, "data-testid": "onboarding-drop-line", "aria-hidden": "true", style: { "--ck-drop-y": `${drop.line}px`, "--ck-drop-w": `${drop.width}px` } })] }), dragView && _jsx("div", { ref: ghostRef, className: "ck-ghost", "aria-hidden": "true", children: dragView.label }), _jsx("div", { className: "ck-legend-row", children: _jsxs("ul", { className: "ck-legend", "aria-label": "Legend", children: [_jsxs("li", { children: [_jsx("span", { className: "ck-dot is-on", "aria-hidden": "true" }), "Gets it"] }), _jsxs("li", { children: [_jsx("span", { className: "ck-dot is-off", "aria-hidden": "true" }), "Does not get it"] }), _jsxs("li", { children: [_jsx("span", { className: "ck-chip-swatch", "aria-hidden": "true" }), "Follows the module"] })] }) })] })] });
}
/** One team over its role columns, in the team's Roles & teams colour; "Not in a team" is plain and dashed. */
function TeamHeader({ group: g }) {
    return _jsx("th", { scope: "colgroup", colSpan: g.roleIds.length, className: `ck-team ${g.tone === null ? "is-none wfx-tone-none" : `wfx-tone-${g.tone}`}`, "data-testid": "onboarding-team", "data-team-id": g.teamId ?? "", title: g.name, children: _jsx("span", { className: "ck-team-name", children: g.name }) });
}
/** The grip at the start of a row: drag it, or use it from the keyboard (WCAG 2.5.7). */
function Grip({ info }) {
    return _jsx("button", { type: "button", ref: info.ref, id: info.id, className: `ck-grip${info.lifted ? " is-lifted" : ""}`, "aria-label": info.label, "aria-describedby": DRAG_HELP_ID, title: "Drag to move", ...info.props });
}
function ModuleRows({ module: m, tone, roles, roleIds, confirming, dragged, draggedItem, handle, room, onModule, onItem }) {
    const nameKey = (e) => { if (e.key === "Enter") {
        e.preventDefault();
        onModule.addFirst();
    } };
    // Escape anywhere in the row closes the delete prompt and gives focus back to ×.
    const rowKey = (e) => { if (confirming && e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onModule.cancelRemove();
    } };
    const name = moduleName(m);
    return _jsxs("tbody", { className: `ck-mod-${tone}${dragged ? " is-dragged" : ""}`, "data-module-id": m.id, "data-testid": "onboarding-module-group", children: [_jsxs("tr", { className: "ck-module", "data-testid": "onboarding-module", onKeyDown: rowKey, children: [_jsx("th", { scope: "row", children: _jsxs("div", { className: "ck-lead", children: [_jsx(Grip, { info: handle("module", m.id, `Move module ${name}`) }), _jsx(GrowField, { id: moduleNameId(m.id), className: "ck-name", "aria-label": "Module name", value: m.title, maxLength: MAX_MODULE_TITLE, onText: onModule.rename, onKeyDown: nameKey, onBlur: onModule.flush })] }) }), _jsx("td", { children: _jsx(ChipSelect, { kind: "is-module", label: "Module when", shown: WHEN_LABEL[m.when], value: m.when, options: CHECKLIST_WHEN.map(w => [w, WHEN_LABEL[w]]), onPick: v => onModule.when(v) }) }), _jsx("td", { colSpan: roles.length + 1, className: "ck-module-info", children: _jsxs("div", { className: "ck-module-bar", children: [confirming
                                    ? _jsxs("span", { className: "ck-confirm", role: "group", "aria-label": "Delete module", children: [_jsxs("span", { role: "alert", children: ["Delete ", plural(m.items.length, "item"), " too?"] }), _jsx("button", { type: "button", className: "btn small", onClick: onModule.confirmRemove, children: "Delete" }), _jsx("button", { type: "button", id: cancelId(m.id), className: "btn small btn-quiet", onClick: onModule.cancelRemove, children: "Cancel" })] })
                                    : _jsx("span", { className: "muted ck-module-count", children: plural(m.items.length, "item") }), !confirming && _jsx("button", { type: "button", className: "btn small ck-add-item", "aria-label": `+ Add item to ${name}`, disabled: !room, onClick: onModule.addLast, children: "+ Add item" })] }) }), _jsx("td", { className: "ck-actions", children: _jsx("button", { type: "button", id: deleteId(m.id), className: "ck-act", "aria-label": "Delete module", title: "Delete", onClick: onModule.remove, children: "\u00D7" }) })] }), m.items.map(item => _jsx(ItemRow, { module: m, item: item, roles: roles, roleIds: roleIds, dragged: draggedItem === item.id, handle: handle, on: onItem }, item.id))] });
}
function ItemRow({ module: m, item, roles, roleIds, dragged, handle, on }) {
    const key = (e) => {
        if (e.key === "Enter") {
            e.preventDefault();
            on.enter(item.id);
        }
        else if (e.key === "Backspace" && !item.title) {
            e.preventDefault();
            on.backspace(item.id);
        }
    };
    const paste = (e) => {
        const text = e.clipboardData.getData("text");
        if (!/\r?\n/.test(text.trim()))
            return;
        e.preventDefault();
        on.paste(item.id, text);
    };
    const name = shortTitle(item.title);
    // sanitizeChecklist drops an item without a title, so the row says it is not saved yet.
    const untitled = !item.title.trim();
    const all = allRolesGet(item, roleIds);
    return _jsxs("tr", { className: `ck-item${dragged ? " is-dragged" : ""}`, "data-testid": "onboarding-item", "data-item-id": item.id, children: [_jsx("th", { scope: "row", children: _jsxs("div", { className: "ck-lead", children: [_jsx(Grip, { info: handle("item", item.id, `Move ${name}`) }), _jsxs("div", { className: "ck-title-cell", children: [_jsx(GrowField, { id: titleId(item.id), className: "ck-title", "aria-label": "Item title", "aria-describedby": untitled ? hintId(item.id) : undefined, value: item.title, maxLength: MAX_ITEM_TITLE, onText: title => on.retitle(item.id, title), onKeyDown: key, onPaste: paste, onBlur: on.flush }), untitled && _jsx("span", { id: hintId(item.id), className: "ck-hint", children: "Add a title to save" }), item.source && _jsx("span", { className: "rule-id", "data-source-id": item.source, title: sourceName(item.source), children: "ASU rule" })] })] }) }), _jsx("td", { children: _jsx(ChipSelect, { kind: item.when ? "is-set" : "is-follow", label: item.when ? `When for ${name}` : `When for ${name}: follows module, ${WHEN_LABEL[m.when]}`, shown: WHEN_LABEL[item.when ?? m.when], value: item.when ?? "", options: [["", followOption(WHEN_LABEL[m.when])], ...CHECKLIST_WHEN.map(w => [w, WHEN_LABEL[w]])], onPick: v => on.when(item.id, (v || null)) }) }), _jsx("td", { className: "ck-col", children: _jsx("button", { type: "button", className: "ck-cell", "aria-pressed": all, "aria-label": `Everyone: ${all ? "all roles get" : "not all roles get"} ${name}`, onClick: () => on.everyone(item.id), children: _jsx("span", { className: `ck-dot ${all ? "is-on" : "is-off"}`, "aria-hidden": "true" }) }) }), roles.map(r => {
                const gets = getsItem(item, r.id);
                return _jsx("td", { className: "ck-col", children: _jsx("button", { type: "button", className: "ck-cell", "aria-pressed": gets, "aria-label": `${r.displayName}: ${gets ? "gets" : "does not get"} ${name}`, onClick: () => on.cell(item.id, r.id), children: _jsx("span", { className: `ck-dot ${gets ? "is-on" : "is-off"}`, "aria-hidden": "true" }) }) }, r.id);
            }), _jsx("td", { className: "ck-actions", children: _jsx("button", { type: "button", className: "ck-act", "aria-label": "Delete item", title: "Delete", onClick: () => on.remove(item.id), children: "\u00D7" }) })] });
}
/**
 * A When chip: the visible pill shows only the value (dashed when it follows the module), and a transparent native select
 * on top of it opens the list. The select carries the accessible name; its first option names the module value, e.g. "Week 1 (module)".
 */
function ChipSelect({ kind, label, shown, value, options, onPick }) {
    return _jsxs("span", { className: `ck-chip ${kind}`, children: [_jsx("span", { "aria-hidden": "true", children: shown }), _jsx("select", { className: "ck-select", "aria-label": label, value: value, onChange: e => onPick(e.target.value), children: options.map(([v, text]) => _jsx("option", { value: v, children: text }, v)) })] });
}
/** Browsers that size a text area to its content from CSS alone (field-sizing); elsewhere GrowField measures it. */
const SIZES_ITSELF = typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("field-sizing", "content");
/** Sets --ck-h (read by the CSS) to the height the text needs, for browsers without field-sizing. */
function fitHeight(el) {
    el.style.setProperty("--ck-h", "auto");
    el.style.setProperty("--ck-h", `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`);
}
/**
 * A one-line title that wraps instead of hiding its end: a text area that grows with its text, so a long title in a narrow
 * Item column stays readable without hovering. Line breaks are never kept: the row handles Enter, and other breaks become spaces.
 */
function GrowField({ value, onText, ...rest }) {
    const ref = useRef(null);
    useLayoutEffect(() => { if (!SIZES_ITSELF && ref.current)
        fitHeight(ref.current); }, [value]);
    useEffect(() => {
        const el = ref.current;
        if (SIZES_ITSELF || !el || typeof ResizeObserver === "undefined")
            return;
        let width = el.clientWidth;
        const watch = new ResizeObserver(() => { if (el.clientWidth !== width) {
            width = el.clientWidth;
            fitHeight(el);
        } });
        watch.observe(el);
        return () => watch.disconnect();
    }, []);
    return _jsx("textarea", { ref: ref, rows: 1, ...rest, value: value, onChange: e => onText(e.target.value.replace(/\s*\r?\n\s*/g, " ")) });
}
/** The Paste a list panel. Its preview counts what will actually be added, after the 20 / 60 / 300 limits. */
function PastePanel({ checklist, onAdd, onCancel }) {
    const [text, setText] = useState("");
    const parsed = parsePastedList(text);
    const r = addPastedCounted(checklist, parsed, checklistIdMaker(checklist));
    const preview = r.limit ? `${r.added} of ${plural(r.requested, "item")} fit: ${LIMIT_REASON[r.limit]}.` : `${plural(r.requested, "item")} in ${plural(parsed.modules.length, "module")}`;
    return _jsxs("div", { className: "ck-paste", "data-testid": "onboarding-paste", children: [_jsx("label", { htmlFor: "ck-paste-text", children: "Paste a list" }), _jsx("textarea", { id: "ck-paste-text", rows: 6, value: text, onChange: e => setText(e.target.value), "aria-describedby": "ck-paste-hint", autoFocus: true }), _jsx("p", { id: "ck-paste-hint", className: "muted", children: "A line ending with ':' starts a module." }), _jsxs("div", { className: "action-row", children: [_jsx("span", { role: "status", "data-testid": "onboarding-paste-preview", children: preview }), _jsx("button", { type: "button", className: "btn btn-primary", disabled: !r.added, onClick: () => onAdd(text), children: "Add to checklist" }), _jsx("button", { type: "button", className: "btn", onClick: onCancel, children: "Cancel" })] })] });
}
