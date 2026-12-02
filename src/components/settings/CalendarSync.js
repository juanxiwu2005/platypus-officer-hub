import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { useStore, useViewer } from "../../data/store";
import { mondayOf } from "../../engine/team";
import { addDays, fmtShort } from "../../lib/dates";
import { SYNC_DAYS, busyKeys, looksLikeCalendarLink, readBusyTimes, readCalendarLink, saveCalendarLink } from "../../lib/calendarSync";
/**
 * Settings → My preferences → Calendar sync (calendar option C, Juanxi 2026-12-01; placed in Settings at his request).
 * The officer pastes their own Google or iCloud calendar link; "Mark busy times" turns the half-hours they are busy
 * there into "not free" for Meeting time over the next four weeks, with Undo. Its own chunk, so the entry bundle does
 * not grow.
 */
export default function CalendarSync() {
    const { state, dispatch } = useStore();
    const { person } = useViewer();
    const [link, setLink] = useState(() => readCalendarLink(person.id));
    const [saved, setSaved] = useState(link);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState(null);
    const valid = looksLikeCalendarLink(link);
    const keep = (next) => {
        const kept = saveCalendarLink(person.id, next);
        setSaved(next);
        setStatus(kept ? null : { text: "This browser could not save the link; it lasts until you reload.", ok: false });
    };
    const mark = async () => {
        if (!valid)
            return;
        if (link !== saved)
            keep(link);
        setBusy(true);
        setStatus(null);
        const from = mondayOf(state.today);
        try {
            const keys = busyKeys(await readBusyTimes(link, from, SYNC_DAYS), from, SYNC_DAYS);
            const before = { ...(person.availabilityOverrides ?? {}) };
            const range = `${fmtShort(from)} to ${fmtShort(addDays(from, SYNC_DAYS - 1))}`;
            if (!keys.length) {
                setStatus({ text: `No busy times in your calendar from ${range}.`, ok: true });
                return;
            }
            const overrides = { ...before };
            for (const k of keys)
                overrides[k] = false;
            dispatch({ type: "saveAvailability", personId: person.id, overrides });
            setStatus({ text: `Marked ${keys.length} busy half-hours as not free, ${range}.`, ok: true, undo: before });
        }
        catch (e) {
            setStatus({ text: e instanceof Error && e.message ? e.message : "Could not read that calendar.", ok: false });
        }
        finally {
            setBusy(false);
        }
    };
    const undo = (before) => {
        dispatch({ type: "saveAvailability", personId: person.id, overrides: before });
        setStatus({ text: "Undone.", ok: true });
    };
    return _jsxs("div", { className: "form-stack", "data-testid": "calendar-sync", children: [_jsx("p", { className: "small", children: "Paste your Google Calendar secret iCal address or an iCloud calendar link. Meeting time then counts your busy hours as not free." }), _jsxs("label", { children: ["Calendar link", _jsx("input", { value: link, onChange: e => setLink(e.target.value), autoComplete: "off", spellCheck: false, placeholder: "https://calendar.google.com/calendar/ical/\u2026" })] }), link && !valid && _jsx("p", { role: "status", className: "save-status err", children: "Use a Google secret iCal address or an iCloud link." }), _jsxs("div", { className: "action-row", children: [_jsx("button", { type: "button", className: "btn", disabled: !valid || busy, onClick: mark, children: busy ? "Reading…" : "Mark busy times" }), saved && _jsx("button", { type: "button", className: "btn", onClick: () => { setLink(""); keep(""); }, children: "Remove link" })] }), _jsx("p", { className: "small muted", children: "Others see only that a time is taken, never what it is; event details are not kept and nothing goes to AI. The link stays in this browser; anyone with it can read your calendar." }), status && _jsxs("p", { role: "status", className: `save-status ${status.ok ? "ok" : "err"}`, children: [status.text, status.undo && _jsx("button", { type: "button", className: "link", onClick: () => undo(status.undo), children: "Undo" })] })] });
}
