import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../data/store";
import { GRID_FROM, GRID_ROWS, GRID_STEP, GRID_TO, MEETING_DRAFT_DETAILS, MEETING_DRAFT_TITLE, availableFor, availableAt, calendarDraftUrl, hhmm, suggestMeetingTimes, teamMemberIds } from "../engine/team";
import { addDays, fromISO } from "../lib/dates";
import { officers } from "../data/permissions";
import { Avatar } from "./ui";
import { icsDataUrl, icsFileName, meetingIcs } from "../lib/ics";
import { MyAvailability, clock, dayLabel, range } from "./MyAvailability";
/** Quick lengths beside When. The grid works in half hours, so there is no 45 minutes. */
const LENGTHS = [[30, "30 min"], [60, "1 hr"], [120, "2 hr"]];
/** How far ahead When can go, in days (the same twenty weeks the availability grid offers). */
const DAYS_AHEAD = 20 * 7;
const first = (name) => name.split(" ")[0];
const rowFrom = (k) => GRID_FROM + k * GRID_STEP;
/**
 * Meeting time (v6, Juanxi 2026-12-02): "Schedule a meeting" works like a calendar app's scheduling view, with
 * attendees, When, three suggested times and one row per attendee across the chosen day; "My availability" is the
 * When2meet-style grid where you mark your own time.
 */
export function MeetingFinder() {
    const [view, setView] = useState("schedule");
    return _jsxs("section", { className: "card mt", "data-testid": "meeting-finder", "aria-labelledby": "mf-h", children: [_jsxs("header", { className: "mt-head", children: [_jsx("h2", { id: "mf-h", children: "Meeting time" }), _jsxs("div", { className: "seg", role: "group", "aria-label": "Meeting time view", children: [_jsx("button", { type: "button", "aria-pressed": view === "schedule", onClick: () => setView("schedule"), children: "Schedule a meeting" }), _jsx("button", { type: "button", "aria-pressed": view === "mine", onClick: () => setView("mine"), children: "My availability" })] })] }), view === "schedule" ? _jsx(ScheduleMeeting, {}) : _jsx(MyAvailability, {})] });
}
function ScheduleMeeting() {
    const { state } = useStore();
    const meId = state.viewerId;
    const team = officers(state);
    const [title, setTitle] = useState("Officer check-in");
    const [ids, setIds] = useState(() => [...new Set([meId, ...team.map(p => p.id)])]);
    const [length, setLength] = useState(60);
    const suggestions = useMemo(() => suggestMeetingTimes(state, ids, length), [state, ids, length]);
    // Start on the first suggestion, or today at 6:00 pm when nothing fits.
    const [pick, setPick] = useState(() => { const s = suggestions[0]; return s ? { date: s.date, from: s.from } : { date: state.today, from: 18 * 60 }; });
    const { date, from } = pick;
    const to = Math.min(GRID_TO, from + length);
    const dayIndex = Math.round((fromISO(date).getTime() - fromISO(state.today).getTime()) / 864e5);
    const people = ids.map(id => state.people.find(p => p.id === id)).filter(p => !!p);
    const freeNow = people.filter(p => availableFor(p, date, from, to));
    const setStart = (start) => setPick({ date, from: Math.max(GRID_FROM, Math.min(start, GRID_TO - length)) });
    const setLen = (n) => { setLength(n); if (from + n > GRID_TO)
        setPick({ date, from: GRID_TO - n }); };
    // Everyone picked except you goes on the draft's guest list; Google Calendar sends nothing until you save there.
    const draft = calendarDraftUrl(date, hhmm(from), hhmm(to), title, people.filter(p => p.id !== meId).map(p => p.email));
    // Calendar option A: the same meeting as a file for Apple Calendar or any other calendar app.
    const ics = icsDataUrl(meetingIcs({ date, from: hhmm(from), to: hhmm(to), title: title.trim() || MEETING_DRAFT_TITLE, details: MEETING_DRAFT_DETAILS, stampDate: state.today }));
    return _jsxs("div", { className: "mt-schedule", children: [_jsxs("div", { className: "mt-form", children: [_jsx("label", { htmlFor: "mt-title", children: "Title" }), _jsx("input", { id: "mt-title", className: "mt-title", value: title, onChange: e => setTitle(e.target.value) }), _jsx("span", { className: "mt-fl", id: "mt-att-l", children: "Attendees" }), _jsx(Attendees, { ids: ids, setIds: setIds, meId: meId }), _jsx("span", { className: "mt-fl", children: "When" }), _jsxs("div", { className: "mt-when", children: [_jsxs("span", { className: "mt-date", children: [_jsx("button", { type: "button", className: "btn small", "aria-label": "Previous day", disabled: dayIndex <= 0, onClick: () => setPick({ date: addDays(date, -1), from }), children: "\u2039" }), _jsx("span", { "data-testid": "mt-date", children: dayLabel(date) }), _jsx("button", { type: "button", className: "btn small", "aria-label": "Next day", disabled: dayIndex >= DAYS_AHEAD, onClick: () => setPick({ date: addDays(date, 1), from }), children: "\u203A" })] }), _jsx("select", { "aria-label": "Start time", value: from, onChange: e => setStart(Number(e.target.value)), children: Array.from({ length: GRID_ROWS }, (_, k) => _jsx("option", { value: rowFrom(k), children: clock(rowFrom(k)) }, k)) }), _jsx("span", { className: "muted", children: "to" }), _jsx("select", { "aria-label": "End time", value: to, onChange: e => setLen(Number(e.target.value) - from), children: Array.from({ length: GRID_ROWS }, (_, k) => rowFrom(k + 1)).filter(m => m > from).map(m => _jsx("option", { value: m, children: clock(m) }, m)) }), _jsx("span", { className: "mt-lens", role: "group", "aria-label": "Length", children: LENGTHS.map(([n, label]) => _jsx("button", { type: "button", className: "chip", "aria-pressed": length === n, onClick: () => setLen(n), children: label }, n)) })] }), _jsx("span", { className: "mt-fl", children: "Suggested" }), _jsx("div", { className: "mt-sugg", "data-testid": "mt-suggestions", children: ids.length < 2 ? _jsx("span", { className: "small muted", children: "Add attendees to see suggested times." })
                            : suggestions.length ? suggestions.map(s => {
                                const on = s.date === date && s.from === from;
                                const busy = s.busy.map(id => first(state.people.find(p => p.id === id).name));
                                return _jsxs("button", { type: "button", className: `mt-sg${busy.length ? " near" : ""}`, "aria-pressed": on, onClick: () => setPick({ date: s.date, from: s.from }), children: [dayLabel(s.date), " \u00B7 ", range(s.from, s.to), busy.length ? ` · ${busy[0]} busy` : ""] }, s.date);
                            })
                                : _jsx("span", { className: "small muted", children: "No time works in the next 4 weeks. Try a shorter meeting or another date." }) })] }), _jsxs("div", { className: "mt-dayhead", children: [_jsxs("h3", { "data-testid": "mt-day-summary", children: [dayLabel(date), " \u00B7 ", freeNow.length, " of ", people.length, " free"] }), _jsxs("span", { className: "mt-legend", "aria-hidden": "true", children: [_jsx("i", { className: "f" }), " Free ", _jsx("i", { className: "x" }), " Not free"] })] }), _jsx(DayBoard, { date: date, from: from, length: length, people: people, meId: meId, freeIds: freeNow.map(p => p.id), onMove: start => setStart(start), onResize: n => setLen(Math.max(GRID_STEP, Math.min(n, GRID_TO - from))) }), _jsxs("div", { className: "mt-actions", children: [_jsx("a", { className: "btn", href: ics, download: icsFileName(date, hhmm(from)), "data-testid": "mt-ics", children: "Apple (.ics)" }), _jsx("a", { className: "btn btn-primary", target: "_blank", rel: "noreferrer", href: draft, "data-testid": "mt-draft", children: "Draft invite" })] })] });
}
/** Attendee chips with a picker: Settings teams for quick add, then people. You always attend. */
function Attendees({ ids, setIds, meId }) {
    const { state } = useStore();
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState("");
    const box = useRef(null);
    const team = officers(state);
    const teams = [{ id: "all", name: "Whole team", ids: team.map(p => p.id) },
        ...(state.org.workflowTeams ?? []).map(t => ({ id: t.id, name: t.name, ids: teamMemberIds(state, t.id).filter(id => team.some(p => p.id === id)) })).filter(t => t.ids.some(id => id !== meId))];
    useEffect(() => {
        if (!open)
            return;
        const away = (e) => { if (!box.current?.contains(e.target)) {
            setOpen(false);
            setQ("");
        } };
        document.addEventListener("pointerdown", away);
        return () => document.removeEventListener("pointerdown", away);
    }, [open]);
    const match = (s) => s.toLowerCase().includes(q.trim().toLowerCase());
    const role = (roleId) => state.roles.find(r => r.id === roleId)?.displayName ?? "";
    const shownTeams = teams.filter(t => match(t.name));
    const shownPeople = team.filter(p => p.id !== meId && (match(p.name) || match(role(p.roleId))));
    const toggleTeam = (t) => {
        const all = t.ids.every(id => ids.includes(id));
        setIds(all ? ids.filter(id => id === meId || !t.ids.includes(id)) : [...new Set([...ids, ...t.ids])]);
    };
    const togglePerson = (id) => setIds(ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id]);
    return _jsxs("div", { className: "mt-att", ref: box, role: "group", "aria-labelledby": "mt-att-l", "data-testid": "mt-attendees", onKeyDown: e => { if (e.key === "Escape" && open) {
            setOpen(false);
            setQ("");
        } }, children: [ids.map(id => {
                const p = state.people.find(x => x.id === id);
                if (!p)
                    return null;
                return _jsxs("span", { className: "mt-pc", children: [_jsx(Avatar, { name: p.name, size: "sm" }), id === meId ? "You" : first(p.name), id !== meId && _jsx("button", { type: "button", "aria-label": `Remove ${first(p.name)}`, onClick: () => togglePerson(id), children: "\u00D7" })] }, id);
            }), _jsx("button", { type: "button", className: "mt-add", "aria-expanded": open, onClick: () => { setOpen(!open); setQ(""); }, children: "+ Add" }), open && _jsxs("div", { className: "mt-pop", role: "dialog", "aria-label": "Add attendees", children: [_jsx("input", { autoFocus: true, "aria-label": "Search a name, role or team", placeholder: "Search a name, role or team", value: q, onChange: e => setQ(e.target.value) }), shownTeams.length > 0 && _jsxs(_Fragment, { children: [_jsx("h4", { children: "Teams" }), shownTeams.map(t => _jsxs("button", { type: "button", className: "mt-it", "aria-pressed": t.ids.every(id => ids.includes(id)), onClick: () => toggleTeam(t), children: [_jsx("span", { className: "ck", "aria-hidden": "true", children: t.ids.every(id => ids.includes(id)) ? "✓" : "" }), t.name, _jsx("span", { className: "r", children: t.ids.filter(id => id !== meId).map(id => first(state.people.find(p => p.id === id).name)).join(", ") })] }, t.id))] }), shownPeople.length > 0 && _jsxs(_Fragment, { children: [_jsx("h4", { children: "People" }), shownPeople.map(p => _jsxs("button", { type: "button", className: "mt-it", "aria-pressed": ids.includes(p.id), onClick: () => togglePerson(p.id), children: [_jsx("span", { className: "ck", "aria-hidden": "true", children: ids.includes(p.id) ? "✓" : "" }), _jsx(Avatar, { name: p.name, size: "sm" }), p.name, _jsx("span", { className: "r", children: role(p.roleId) })] }, p.id))] }), !shownTeams.length && !shownPeople.length && _jsx("p", { className: "small muted", children: "Nobody by that name." })] })] });
}
/** One row per attendee across the chosen day. Click a row to move the meeting; drag the box, or its right edge to resize. */
function DayBoard({ date, from, length, people, meId, freeIds, onMove, onResize }) {
    const { state } = useStore();
    const board = useRef(null);
    const drag = useRef(null);
    const k0 = (from - GRID_FROM) / GRID_STEP, span = length / GRID_STEP;
    const slotAt = (x) => {
        const track = board.current?.querySelector(".mt-track")?.getBoundingClientRect();
        if (!track || !track.width)
            return k0;
        return Math.max(0, Math.min(GRID_ROWS - 1, Math.floor((x - track.left) / (track.width / GRID_ROWS))));
    };
    const clash = freeIds.length < people.length;
    return _jsx("div", { className: "mt-scroll", children: _jsxs("div", { className: "mt-board", ref: board, "data-testid": "mt-board", onPointerDown: e => {
                const t = e.target;
                if (e.button || !t.closest(".mt-track, .mt-band"))
                    return;
                e.preventDefault();
                const s = slotAt(e.clientX);
                if (t.classList.contains("mt-grip"))
                    drag.current = { kind: "len", off: 0 };
                else if (t.closest(".mt-band"))
                    drag.current = { kind: "move", off: s - k0 };
                else {
                    drag.current = { kind: "move", off: 0 };
                    onMove(rowFrom(s));
                }
                try {
                    e.currentTarget.setPointerCapture(e.pointerId);
                }
                catch { /* the pointer already left */ }
            }, onPointerMove: e => {
                const d = drag.current;
                if (!d)
                    return;
                const s = slotAt(e.clientX);
                if (d.kind === "len")
                    onResize(Math.max(1, s - k0 + 1) * GRID_STEP);
                else
                    onMove(rowFrom(s - d.off));
            }, onPointerUp: () => { drag.current = null; }, onPointerCancel: () => { drag.current = null; }, children: [_jsxs("div", { className: "mt-row axis", "aria-hidden": "true", children: [_jsx("span", {}), _jsx("div", { className: "mt-ticks", children: Array.from({ length: GRID_ROWS }, (_, k) => _jsx("span", { "data-h": k % 2 ? "" : clock(rowFrom(k), true) }, k)) })] }), people.map(p => {
                    const yes = freeIds.includes(p.id), person = state.people.find(x => x.id === p.id);
                    return _jsxs("div", { className: "mt-row", "data-testid": `mt-row-${p.id}`, children: [_jsxs("span", { className: "mt-who", children: [_jsx("span", { className: `mt-mark ${yes ? "ok" : "no"}`, role: "img", "aria-label": yes ? "Free" : "Not free", children: yes ? "✓" : "✕" }), _jsx(Avatar, { name: p.name, size: "sm" }), p.id === meId ? "You" : p.name] }), _jsx("div", { className: "mt-track", "aria-hidden": "true", children: Array.from({ length: GRID_ROWS }, (_, k) => _jsx("i", { className: availableAt(person, date, rowFrom(k)) ? "on" : "off" }, k)) })] }, p.id);
                }), _jsx("div", { className: `mt-band${clash ? " clash" : ""}`, style: { "--k": k0, "--n": span }, "aria-hidden": "true", children: _jsx("span", { className: "mt-grip" }) })] }) });
}
