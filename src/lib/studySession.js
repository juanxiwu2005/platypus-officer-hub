import { attemptLastAt, pruneAttempts } from "./onboardingRecord";
export const SESSION_KEY = "platypus.v1.session";
/** Data older than this, outside a session that began within it, belongs to an earlier sitting. */
export const SITTING_MS = 6 * 3600000;
const SESSION_LIMIT = 20;
const emptyBook = () => ({ sessions: [], seqCleared: 0 });
let memory = emptyBook();
/** Saving failed (storage full or blocked): this tab keeps the book in memory. */
let memoryOnly = false;
const listeners = new Set();
function newId() {
    const bytes = new Uint8Array(8);
    try {
        globalThis.crypto.getRandomValues(bytes);
    }
    catch {
        for (let i = 0; i < bytes.length; i++)
            bytes[i] = Math.floor(Math.random() * 256);
    }
    return `s-${Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("")}`;
}
const count = (n) => (Number.isInteger(n) && n >= 0 ? n : 0);
function validSession(v) {
    const s = v;
    return !!s && typeof s === "object" && typeof s.id === "string" && /^s-[0-9a-f]{4,32}$/.test(s.id) && Number.isFinite(s.startedAt);
}
export function loadBook() {
    if (memoryOnly)
        return memory;
    try {
        const raw = window.localStorage.getItem(SESSION_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        if (!parsed || !Array.isArray(parsed.sessions))
            return (memory = emptyBook());
        const sessions = parsed.sessions.filter(validSession).map(s => ({ id: s.id, startedAt: s.startedAt, previousEntriesCleared: count(s.previousEntriesCleared), previousAttemptsCleared: count(s.previousAttemptsCleared) }));
        return (memory = { sessions: sessions.slice(-SESSION_LIMIT), seqCleared: count(parsed.seqCleared) });
    }
    catch {
        return memory;
    }
}
function save(book) {
    memory = book;
    try {
        window.localStorage.setItem(SESSION_KEY, JSON.stringify(book));
        memoryOnly = false;
    }
    catch {
        memoryOnly = true;
    }
}
/** The session this browser is in (the latest one), or null when no recorded walkthrough has begun here. */
export function currentSession() {
    const { sessions } = loadBook();
    return sessions[sessions.length - 1] ?? null;
}
/** The keep rule as it stands at time `now`, given the sessions known then. */
export function keeper(sessions, now) {
    const cutoff = now - SITTING_MS;
    const recent = new Set(sessions.filter(s => s.startedAt >= cutoff).map(s => s.id));
    return (at, sessionId) => at >= cutoff || (!!sessionId && recent.has(sessionId));
}
/**
 * Begin a new session. Listeners (the store) remove log entries from an earlier sitting and say how many they removed and kept;
 * walkthrough attempts from an earlier sitting go too. Synchronous: when this returns, new entries belong to the new session.
 */
export function beginSession(now = Date.now()) {
    const book = loadBook();
    const keep = keeper(book.sessions, now);
    const session = { id: newId(), startedAt: now, previousEntriesCleared: 0, previousAttemptsCleared: 0 };
    let heard = false, kept = 0;
    for (const listener of listeners) {
        const r = listener(session, keep);
        if (r) {
            heard = true;
            session.previousEntriesCleared += r.cleared;
            kept += r.kept;
        }
    }
    session.previousAttemptsCleared = pruneAttempts(a => keep(attemptLastAt(a), a.sessionId));
    // An emptied log starts numbering again at 1; otherwise the removed entries were the oldest numbers of the same numbering.
    const seqCleared = !heard ? book.seqCleared : kept > 0 ? book.seqCleared + session.previousEntriesCleared : 0;
    save({ sessions: [...book.sessions, session].slice(-SESSION_LIMIT), seqCleared });
    return session;
}
export function onSessionStart(listener) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
}
/** Forget every session (tests only). */
export function resetSessionForTests() {
    memory = emptyBook();
    memoryOnly = false;
    try {
        window.localStorage.removeItem(SESSION_KEY);
    }
    catch { /* nothing */ }
}
/** Arizona time (America/Phoenix: UTC−7 all year, no daylight saving), e.g. "2026-11-07 10:46:40.337". Empty for a missing time. */
export function azTime(ms) {
    if (typeof ms !== "number" || !Number.isFinite(ms))
        return "";
    return new Date(ms - 7 * 3600000).toISOString().replace("T", " ").replace("Z", "");
}
