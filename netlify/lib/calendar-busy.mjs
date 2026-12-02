import ICAL from "ical.js";
/**
 * Calendar option C (Juanxi, 2026-12-01): read an officer's own calendar link and keep only when they are busy.
 *
 * Privacy (docs/PROGRESS.md, Calendar C): the server reads the link once per request, keeps nothing, logs nothing about
 * the link or the events, and never sends any of it to AI. Only start and end times leave this file; event titles,
 * places, guests and notes are dropped here.
 *
 * Safety: only Google Calendar and iCloud addresses are fetched, so the server cannot be pointed at other hosts.
 */
/** Hosts we fetch from: Google's secret iCal address and iCloud's public or shared calendar links. */
export function allowedCalendarUrl(raw) {
    let text = raw.trim();
    if (/^webcals?:\/\//i.test(text))
        text = text.replace(/^webcals?:/i, "https:");
    let url;
    try {
        url = new URL(text);
    }
    catch {
        return null;
    }
    if (url.protocol !== "https:" || url.username || url.password || (url.port && url.port !== "443"))
        return null;
    const host = url.hostname.toLowerCase();
    const google = host === "calendar.google.com" && url.pathname.startsWith("/calendar/ical/");
    const icloud = (host === "icloud.com" || host.endsWith(".icloud.com")) && /^[a-z0-9.-]+$/.test(host);
    return google || icloud ? url : null;
}
/** Big enough for years of events; anything larger is refused rather than read into memory. */
export const MAX_CALENDAR_BYTES = 5000000;
export const FETCH_TIMEOUT_MS = 8000;
const MAX_REDIRECTS = 3;
/** Stops a rule like "every minute since 1990" from running for ever. */
const MAX_STEPS_PER_EVENT = 20000;
export class CalendarReadError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}
/** Fetch the calendar text, following at most three redirects and only to allowed hosts. */
export async function fetchCalendarText(start, fetcher = fetch) {
    let url = start;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        let res;
        try {
            res = await fetcher(url, { redirect: "manual", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { accept: "text/calendar, text/plain;q=0.5" } });
        }
        catch {
            throw new CalendarReadError("Could not reach that calendar. Check the link and try again.", 502);
        }
        if (res.status >= 300 && res.status < 400) {
            const next = res.headers.get("location");
            await res.body?.cancel();
            const nextUrl = next ? allowedCalendarUrl(new URL(next, url).toString()) : null;
            if (!nextUrl)
                throw new CalendarReadError("That calendar link points somewhere Platypus does not read.");
            url = nextUrl;
            continue;
        }
        if (!res.ok) {
            await res.body?.cancel();
            throw new CalendarReadError(res.status === 404 || res.status === 403 ? "That calendar link no longer works. Copy a fresh one." : "The calendar service did not answer. Try again later.", 502);
        }
        const declared = Number(res.headers.get("content-length"));
        if (declared > MAX_CALENDAR_BYTES) {
            await res.body?.cancel();
            throw new CalendarReadError("That calendar is too large to read.");
        }
        const reader = res.body?.getReader();
        const decoder = new TextDecoder();
        let text = "", bytes = 0;
        if (reader)
            while (true) {
                const { done, value } = await reader.read();
                if (done)
                    break;
                bytes += value.byteLength;
                if (bytes > MAX_CALENDAR_BYTES) {
                    await reader.cancel();
                    throw new CalendarReadError("That calendar is too large to read.");
                }
                text += decoder.decode(value, { stream: true });
            }
        return text + decoder.decode();
    }
    throw new CalendarReadError("That calendar link redirects too many times.");
}
/** Club time when an event gives no time zone ("floating" time): Arizona, UTC-7 all year. */
const PHOENIX_OFFSET_MS = 7 * 3600000;
const toMs = (t) => t.zone === ICAL.Timezone.localTimezone
    ? Date.UTC(t.year, t.month - 1, t.day, t.hour, t.minute, t.second) + PHOENIX_OFFSET_MS
    : t.toUnixTime() * 1000;
/** Free (transparent), cancelled and all-day events do not block time. */
function blocks(c, start) {
    if (start.isDate)
        return false;
    if (String(c.getFirstPropertyValue("transp") ?? "").toUpperCase() === "TRANSPARENT")
        return false;
    return String(c.getFirstPropertyValue("status") ?? "").toUpperCase() !== "CANCELLED";
}
/**
 * Busy ranges that overlap [from, to), with repeating events expanded and moved or cancelled repeats applied.
 * Overlapping ranges are merged, so nothing about separate events can be told apart.
 */
export function busyRanges(ics, from, to) {
    let root;
    try {
        root = new ICAL.Component(ICAL.parse(ics));
    }
    catch {
        throw new CalendarReadError("That link did not return a calendar.");
    }
    if (root.name !== "vcalendar")
        throw new CalendarReadError("That link did not return a calendar.");
    for (const tz of root.getAllSubcomponents("vtimezone")) {
        try {
            ICAL.TimezoneService.register(new ICAL.Timezone(tz));
        }
        catch { /* a broken zone falls back to UTC */ }
    }
    const masters = new Map();
    const loose = [];
    const exceptions = [];
    for (const c of root.getAllSubcomponents("vevent")) {
        const ev = new ICAL.Event(c);
        if (!ev.startDate)
            continue;
        if (ev.isRecurrenceException())
            exceptions.push(ev);
        else if (ev.uid && !masters.has(ev.uid))
            masters.set(ev.uid, ev);
        else
            loose.push(ev);
    }
    for (const ex of exceptions) {
        const master = masters.get(ex.uid);
        if (master)
            master.relateException(ex);
        else
            loose.push(ex);
    }
    const out = [];
    const add = (c, s, e) => {
        if (!blocks(c, s))
            return;
        const start = toMs(s), end = e ? toMs(e) : start;
        if (end > from && start < to && end > start)
            out.push({ start: Math.max(start, from), end: Math.min(end, to) });
    };
    for (const ev of [...masters.values(), ...loose]) {
        if (!ev.isRecurring()) {
            add(ev.component, ev.startDate, ev.endDate);
            continue;
        }
        const it = ev.iterator();
        for (let step = 0, next = it.next(); next && step < MAX_STEPS_PER_EVENT; step++, next = it.next()) {
            if (toMs(next) >= to)
                break;
            const d = ev.getOccurrenceDetails(next);
            add(d.item.component, d.startDate, d.endDate);
        }
    }
    out.sort((a, b) => a.start - b.start);
    const merged = [];
    for (const r of out) {
        const last = merged.at(-1);
        if (last && r.start <= last.end)
            last.end = Math.max(last.end, r.end);
        else
            merged.push({ ...r });
    }
    return merged;
}
