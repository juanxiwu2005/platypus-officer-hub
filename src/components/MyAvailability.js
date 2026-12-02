import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useRef, useState } from "react";
import { useStore } from "../data/store";
import { profilePatch } from "../data/settings";
import { GRID_FROM, GRID_ROWS, GRID_STEP, availabilityKey, cellKey, cellsToSlots, slotsToCells, sundayOf, weeklySlotsOn } from "../engine/team";
import { addDays, fmtShort, fromISO } from "../lib/dates";
/** "6:00 pm"; short form "6p" for hour ticks. */
export const clock = (m, short = false) => {
    const h = Math.floor(m / 60), mm = m % 60, h12 = ((h + 11) % 12) + 1, ap = h < 12 ? "am" : "pm";
    return short ? `${h12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${ap[0]}` : `${h12}:${String(mm).padStart(2, "0")} ${ap}`;
};
/** "6:00–7:00 pm", or "11:30 am–12:30 pm" across noon. */
export const range = (from, to) => {
    const a = clock(from), b = clock(to);
    return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)}–${b}` : `${a}–${b}`;
};
/** "Mon Oct 26": the full date, so a suggested time never needs the When field to make sense. */
export const dayLabel = (date) => `${fromISO(date).toLocaleDateString("en-US", { weekday: "short" })} ${fmtShort(date)}`;
const weekLabel = (start) => `${fmtShort(start)} – ${fmtShort(addDays(start, 6))}`;
const hourTag = (k) => k % 2 ? "" : clock(GRID_FROM + k * GRID_STEP, true);
/** Weekday evenings: Monday to Friday, 6:00 to 9:00 pm. */
const EVENINGS = [1, 2, 3, 4, 5].flatMap(day => Array.from({ length: 6 }, (_, i) => cellKey(day, (18 * 60 - GRID_FROM) / GRID_STEP + i)));
const KIND_LABEL = { week: "available every week", once: "available only this week", off: "usually available, off this week", "": "not available" };
const sameSet = (a, b) => a.size === b.size && [...a].every(x => b.has(x));
/**
 * My availability (Meeting time v6, option C, Juanxi 2026-12-02). The grid is view-only until Edit. Edit shows
 * Every week / Only this week (always starting on Every week), Weekday evenings, Clear (asked first) and Undo.
 * Every-week time is teal, only-this-week time is purple, and a usual half hour taken off this week is an empty cell
 * with a teal edge. Only this week draws a dashed purple frame that names the week.
 */
export function MyAvailability() {
    const { state, dispatch } = useStore();
    const me = state.people.find(p => p.id === state.viewerId) ?? state.people[0];
    const [week, setWeek] = useState(0);
    const [editing, setEditing] = useState(false);
    const [scope, setScope] = useState("week");
    const [confirming, setConfirming] = useState(false);
    const [draft, setDraftState] = useState(null);
    const draftRef = useRef(null);
    const setDraft = (d) => { draftRef.current = d; setDraftState(d); };
    const [cur, setCur] = useState([0, 0]);
    const history = useRef([]);
    const [, bump] = useState(0);
    const paint = useRef(null);
    const box = useRef(null);
    const start = addDays(sundayOf(state.today), week * 7);
    const dates = Array.from({ length: 7 }, (_, i) => addDays(start, i));
    const saved = { weekly: slotsToCells(weeklySlotsOn(me, state.today)), overrides: me.availabilityOverrides ?? {} };
    const now = draft ?? saved;
    // Every day of the shown week can be edited, the days before today included (Juanxi 2026-12-02).
    const kind = (date, k, d = now) => {
        const w = d.weekly.has(cellKey(fromISO(date).getDay(), k)), x = d.overrides[availabilityKey(date, GRID_FROM + k * GRID_STEP)];
        if (x === true)
            return w ? "week" : "once";
        if (x === false)
            return w ? "off" : "";
        return w ? "week" : "";
    };
    const isFree = (date, k, d = now) => { const c = kind(date, k, d); return c === "week" || c === "once"; };
    const snapshot = () => ({ freeSlots: me.freeSlots, weeklyAvailabilityHistory: me.weeklyAvailabilityHistory, availabilityOverrides: me.availabilityOverrides });
    // The weekly times are part of the profile; the one-off times are saved on their own (saveAvailability), each only when it changed.
    const save = (next) => {
        if (JSON.stringify(next.freeSlots) !== JSON.stringify(me.freeSlots) || JSON.stringify(next.weeklyAvailabilityHistory ?? []) !== JSON.stringify(me.weeklyAvailabilityHistory ?? []))
            dispatch({ type: "saveProfile", personId: me.id, patch: { ...profilePatch(me), freeSlots: next.freeSlots, weeklyAvailabilityHistory: next.weeklyAvailabilityHistory ?? [] } });
        if (JSON.stringify(next.availabilityOverrides ?? {}) !== JSON.stringify(me.availabilityOverrides ?? {}))
            dispatch({ type: "saveAvailability", personId: me.id, overrides: next.availabilityOverrides ?? {} });
    };
    /** Saves a changed draft, remembering what was there before so Undo can bring it back. */
    const commit = (d) => {
        const weeklyChanged = !sameSet(d.weekly, saved.weekly);
        const overridesChanged = JSON.stringify(d.overrides) !== JSON.stringify(saved.overrides);
        setDraft(null);
        if (!weeklyChanged && !overridesChanged)
            return;
        history.current = [...history.current.slice(-29), snapshot()];
        const freeSlots = weeklyChanged ? cellsToSlots(d.weekly, me.freeSlots) : me.freeSlots;
        const kept = me.weeklyAvailabilityHistory?.filter(v => v.startsOn < state.today) ?? [{ startsOn: "0000-01-01", freeSlots: me.freeSlots }];
        save({ freeSlots, weeklyAvailabilityHistory: weeklyChanged ? [...kept, { startsOn: state.today, freeSlots }] : me.weeklyAvailabilityHistory, availabilityOverrides: d.overrides });
    };
    const undo = () => { const last = history.current.pop(); if (last) {
        save(last);
        bump(n => n + 1);
    } };
    /** One half hour set to free or not, in the chosen scope. */
    const setCell = (d, date, k, on) => {
        const key = availabilityKey(date, GRID_FROM + k * GRID_STEP), wk = cellKey(fromISO(date).getDay(), k);
        const overrides = { ...d.overrides };
        if (scope === "week") {
            const weekly = new Set(d.weekly);
            if (on)
                weekly.add(wk);
            else
                weekly.delete(wk);
            delete overrides[key];
            return { weekly, overrides };
        }
        if (on === d.weekly.has(wk))
            delete overrides[key];
        else
            overrides[key] = on;
        return { weekly: d.weekly, overrides };
    };
    const paintTo = (d, k) => {
        const p = paint.current;
        if (!p)
            return;
        const [ld, lk] = p.last, steps = Math.max(Math.abs(d - ld), Math.abs(k - lk));
        // Pointer events can be coalesced during a quick drag; fill the straight path so no half hour is skipped.
        let next = draftRef.current ?? saved;
        for (let i = 1; i <= steps; i++) {
            const dd = Math.round(ld + (d - ld) * i / steps), kk = Math.round(lk + (k - lk) * i / steps);
            next = setCell(next, dates[dd], kk, p.on);
        }
        setDraft(next);
        p.last = [d, k];
    };
    const endPaint = () => { if (!paint.current)
        return; paint.current = null; const d = draftRef.current; if (d)
        commit(d); };
    const toggle = (d, k) => { if (editing)
        commit(setCell(saved, dates[d], k, !isFree(dates[d], k, saved))); };
    const keys = (e, d, k) => {
        const move = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowDown: [0, 1], ArrowUp: [0, -1] }[e.key];
        if (!move)
            return;
        e.preventDefault();
        const nd = Math.min(6, Math.max(0, d + move[0])), nk = Math.min(GRID_ROWS - 1, Math.max(0, k + move[1]));
        setCur([nd, nk]);
        box.current?.querySelector(`[data-pos="${nd}:${nk}"]`)?.focus();
    };
    const freeHours = (d) => scope === "week" ? d.weekly.size / 2 : dates.reduce((n, date) => n + Array.from({ length: GRID_ROWS }, (_, k) => isFree(date, k, d)).filter(Boolean).length, 0) / 2;
    const clear = () => {
        setConfirming(false);
        if (scope === "week") {
            commit({ weekly: new Set(), overrides: saved.overrides });
            return;
        }
        let d = saved;
        for (const date of dates)
            for (let k = 0; k < GRID_ROWS; k++)
                d = setCell(d, date, k, false);
        commit(d);
    };
    const evenings = () => {
        let d = saved;
        for (const date of dates)
            for (let k = 0; k < GRID_ROWS; k++)
                if (EVENINGS.includes(cellKey(fromISO(date).getDay(), k)))
                    d = setCell(d, date, k, true);
        if (scope === "week")
            d = { weekly: new Set([...d.weekly, ...EVENINGS]), overrides: d.overrides };
        commit(d);
    };
    const once = editing && scope === "once";
    const toEdit = () => { setEditing(!editing); setScope("week"); setConfirming(false); };
    return _jsxs("div", { className: "mt-mine", "data-testid": "my-availability", children: [_jsxs("div", { className: "mt-tools", children: [_jsxs("span", { className: "mt-weeknav", children: [_jsx("button", { type: "button", className: "btn small", disabled: week === 0, onClick: () => { setWeek(week - 1); setConfirming(false); }, "aria-label": "Previous week", children: "\u2039" }), _jsx("span", { children: weekLabel(start) }), _jsx("button", { type: "button", className: "btn small", disabled: week >= 20, onClick: () => { setWeek(week + 1); setConfirming(false); }, "aria-label": "Next week", children: "\u203A" })] }), _jsx("span", { className: "mt-grow" }), editing && _jsxs("div", { className: "seg", role: "group", "aria-label": "Changes apply to", children: [_jsx("button", { type: "button", "aria-pressed": scope === "week", onClick: () => { setScope("week"); setConfirming(false); }, children: "Every week" }), _jsx("button", { type: "button", "aria-pressed": scope === "once", onClick: () => { setScope("once"); setConfirming(false); }, children: "Only this week" })] }), editing && _jsxs("span", { className: "mt-etools", children: [_jsx("button", { type: "button", className: "btn small", onClick: evenings, children: "Weekday evenings" }), _jsx("button", { type: "button", className: "btn small", onClick: () => { if (freeHours(saved) > 0)
                                    setConfirming(true); }, children: "Clear" }), _jsx("button", { type: "button", className: "btn small", disabled: !history.current.length, onClick: undo, children: "\u21B6 Undo" })] }), _jsx("button", { type: "button", className: editing ? "btn small btn-primary" : "btn small", onClick: toEdit, children: editing ? "Done" : "Edit" })] }), confirming && _jsxs("div", { className: "mt-confirm", role: "alertdialog", "aria-label": "Confirm clear", "data-testid": "mt-clear-confirm", children: [_jsx("span", { className: "small", children: scope === "week"
                            ? _jsxs(_Fragment, { children: [_jsx("b", { children: "Clear your whole usual week?" }), " This removes all ", freeHours(saved), " hours you marked for every week. Your team stops seeing them right away."] })
                            : _jsxs(_Fragment, { children: [_jsxs("b", { children: ["Clear your availability for ", weekLabel(start), " only?"] }), " ", freeHours(saved), " hours that week. Your usual week stays as it is."] }) }), _jsx("span", { className: "mt-grow" }), _jsx("button", { type: "button", className: "btn small", autoFocus: true, onClick: () => setConfirming(false), children: "Cancel" }), _jsx("button", { type: "button", className: "btn small btn-danger", onClick: clear, children: scope === "week" ? "Clear every week" : "Clear this week" })] }), _jsxs("div", { className: `mt-frame${once ? " once" : ""}`, children: [once && _jsx("p", { className: "mt-cap", children: _jsxs("span", { children: ["Changes apply to ", weekLabel(start), " only"] }) }), _jsxs("div", { className: `mt-grid${editing ? "" : " view"}`, role: "grid", "aria-label": `${me.name}: availability`, "aria-readonly": !editing, "data-testid": "my-grid", ref: box, onPointerMove: e => {
                            if (!paint.current)
                                return;
                            const t = document.elementFromPoint(e.clientX, e.clientY)?.closest("[data-pos]");
                            if (!t || !box.current?.contains(t))
                                return;
                            const [d, k] = t.dataset.pos.split(":").map(Number);
                            paintTo(d, k);
                        }, onPointerUp: endPaint, onPointerCancel: endPaint, onPointerLeave: e => { if (e.buttons === 0)
                            endPaint(); }, children: [_jsxs("div", { className: "mt-gr head", role: "row", children: [_jsx("span", {}), dates.map(date => _jsxs("span", { role: "columnheader", className: date === state.today ? "today" : "", children: [fromISO(date).toLocaleDateString("en-US", { weekday: "short" }), _jsx("b", { children: fromISO(date).getDate() })] }, date))] }), Array.from({ length: GRID_ROWS }, (_, k) => _jsxs("div", { className: "mt-gr", role: "row", children: [_jsx("span", { className: "mt-h", "aria-hidden": "true", "data-h": hourTag(k) }), dates.map((date, d) => {
                                        const c = kind(date, k), free = c === "week" || c === "once";
                                        return _jsx("button", { type: "button", role: "gridcell", "data-pos": `${d}:${k}`, tabIndex: cur[0] === d && cur[1] === k ? 0 : -1, className: `mt-c${c ? ` ${c}` : ""}`, "aria-selected": free, "aria-disabled": !editing, "aria-label": `${dayLabel(date)} ${clock(GRID_FROM + k * GRID_STEP)} · ${KIND_LABEL[c]}`, onFocus: () => setCur([d, k]), onPointerDown: e => {
                                                if (!editing || e.pointerType === "touch" || e.button !== 0)
                                                    return;
                                                e.preventDefault();
                                                paint.current = { on: !free, last: [d, k] };
                                                try {
                                                    box.current?.setPointerCapture(e.pointerId);
                                                }
                                                catch { /* already released */ }
                                                setDraft(setCell(now, date, k, !free));
                                            }, onClick: e => { if (e.detail === 0 || e.nativeEvent.pointerType === "touch")
                                                toggle(d, k); }, onKeyDown: e => keys(e, d, k) }, date);
                                    })] }, k))] })] }), _jsxs("div", { className: "mt-keys", "aria-hidden": "true", children: [_jsxs("span", { children: [_jsx("i", { className: "w" }), " Every week"] }), _jsxs("span", { children: [_jsx("i", { className: "o" }), " Only this week"] }), _jsxs("span", { children: [_jsx("i", { className: "f" }), " Usually available, off this week"] })] })] });
}
