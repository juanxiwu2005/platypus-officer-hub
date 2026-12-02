import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useMemo, useRef, useState } from "react";
import { useStore } from "../../data/store";
import { Bts, BtsRow } from "../Bts";
import { officers } from "../../data/permissions";
/**
 * The one date a new task has: Due (FB-5, PLAN 8.3). It starts at today + the club's usual task length (Settings),
 * computed by the engine; the person can pick another. The task's club deadline is this date itself: the club buffer
 * only moves event steps that have an ASU deadline.
 */
export function TaskDueFields({ due, onDue }) {
    const { state } = useStore();
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(due) && due >= state.today;
    return _jsxs(_Fragment, { children: [_jsxs("label", { children: ["Due", _jsx("input", { type: "date", "aria-label": "Due", value: due, min: state.today, onChange: e => onDue(e.target.value) })] }), valid && _jsxs(BtsRow, { children: [_jsx(Bts, { label: "Rule engine", children: "A new task has one date, its due date. Days early (Settings) apply only to event steps with an ASU deadline." }), _jsx(Bts, { label: "Data", children: "The due date is what you pick; the default is today plus the number of days set in Settings. The assistant never supplies a date." })] })] });
}
/** People first, then roles: "Maya Chen · Treasurer", "Treasurer · role (Maya Chen)". */
export function useOwnerOptions() {
    const { state } = useStore();
    return useMemo(() => [
        ...officers(state).map(p => ({ id: p.id, label: p.name, sub: state.roles.find(r => r.id === p.roleId)?.displayName ?? "Officer" })),
        ...state.roles.map(r => ({ id: r.id, label: r.displayName, sub: `role · ${state.people.find(p => p.id === r.holderId)?.name ?? "open"}` })),
    ], [state.people, state.roles]);
}
const norm = (t) => t.trim().toLowerCase();
function bestMatch(options, q) {
    const n = norm(q).replace(/^@/, "");
    if (!n)
        return undefined;
    return options.find(o => norm(o.label) === n) ?? options.find(o => norm(o.label).split(" ")[0] === n) ?? options.find(o => norm(o.label).startsWith(n)) ?? options.find(o => norm(o.label).includes(n));
}
/**
 * Owners as tags: type names or roles separated by commas or semicolons (or pick from the list on the right).
 * Several owners make one task each, so every task keeps a single owner (plan §4, mechanism 2).
 */
export function OwnerPicker({ value, onChange }) {
    const options = useOwnerOptions();
    const [query, setQuery] = useState("");
    const [open, setOpen] = useState(false);
    const [miss, setMiss] = useState("");
    const input = useRef(null);
    const add = (ids) => onChange([...new Set([...value, ...ids])]);
    function commit(parts) {
        const found = [], missing = [];
        for (const p of parts.map(x => x.trim()).filter(Boolean)) {
            const o = bestMatch(options, p);
            if (o)
                found.push(o.id);
            else
                missing.push(p);
        }
        if (found.length)
            add(found);
        setMiss(missing.length ? `No one called “${missing.join("”, “")}”.` : "");
    }
    function type(text) {
        const parts = text.split(/[,;，；]/);
        if (parts.length > 1) {
            commit(parts.slice(0, -1));
            setQuery(parts.at(-1));
        }
        else
            setQuery(text);
        setOpen(true);
    }
    const shown = options.filter(o => !value.includes(o.id) && (!query.trim() || norm(o.label).includes(norm(query).replace(/^@/, "")) || norm(o.sub).includes(norm(query))));
    return _jsxs("div", { className: "owner-field", children: [_jsx("span", { className: "owner-label", id: "owners-label", children: "Owners" }), _jsxs("div", { className: "owner-picker", onClick: () => input.current?.focus(), children: [value.map(id => { const o = options.find(x => x.id === id); return o && _jsxs("span", { className: "owner-chip", children: [o.label, _jsx("button", { type: "button", "aria-label": `Remove ${o.label}`, onClick: e => { e.stopPropagation(); onChange(value.filter(v => v !== id)); }, children: "\u00D7" })] }, id); }), _jsx("input", { ref: input, "aria-label": "Owners", value: query, placeholder: value.length ? "" : "Names or roles", onChange: e => type(e.target.value), onFocus: () => setOpen(true), onBlur: () => setTimeout(() => setOpen(false), 150), onKeyDown: e => {
                            if (e.key === "Enter" || e.key === "Tab") {
                                if (query.trim()) {
                                    e.preventDefault();
                                    commit([query]);
                                    setQuery("");
                                }
                            }
                            else if (e.key === "Backspace" && !query && value.length)
                                onChange(value.slice(0, -1));
                            else if (e.key === "Escape" && open) {
                                e.preventDefault();
                                e.stopPropagation();
                                setOpen(false);
                            }
                        } }), _jsx("button", { type: "button", className: "owner-toggle", "aria-label": "Show everyone", "aria-expanded": open, onMouseDown: e => e.preventDefault(), onClick: e => { e.stopPropagation(); setOpen(!open); input.current?.focus(); }, children: "\u25BE" })] }), open && shown.length > 0 && _jsx("ul", { className: "owner-suggest", role: "listbox", "aria-label": "People and roles", children: shown.slice(0, 8).map(o => _jsx("li", { children: _jsxs("button", { type: "button", role: "option", "aria-selected": "false", onMouseDown: e => e.preventDefault(), onClick: () => { add([o.id]); setQuery(""); setMiss(""); }, children: [_jsx("span", { children: o.label }), _jsx("span", { className: "small muted", children: o.sub })] }) }, o.id)) }), miss && _jsx("p", { className: "small late-text", role: "alert", children: miss })] });
}
/** Owner tags → one person per task (a role means whoever holds it; an empty role means no owner yet). */
export function ownersToPeople(ids, people, roles) {
    const out = ids.map(id => people.some(p => p.id === id) ? id : roles.find(r => r.id === id)?.holderId ?? null);
    const unique = [...new Set(out.filter((x) => !!x))];
    return unique.length ? unique : out.length ? [null] : [];
}
