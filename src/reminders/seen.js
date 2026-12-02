import { useSyncExternalStore } from "react";
/**
 * "Mark as seen" on the traffic-light board (2026-12-02): a task leaves this browser's counts until its facts change
 * (the key holds its status, owner and dates, `board.ts`). It changes nothing in the shared plan and sends nothing.
 * Kept in this browser only; a reset of the sample data clears it.
 */
const KEY = "platypus.v1.reminderSeen";
const listeners = new Set();
let cache = null;
function read() {
    if (cache)
        return cache;
    try {
        const raw = JSON.parse(window.localStorage.getItem(KEY) ?? "[]");
        cache = new Set(Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : []);
    }
    catch {
        cache = new Set();
    }
    return cache;
}
function write(next) {
    cache = next;
    try {
        window.localStorage.setItem(KEY, JSON.stringify([...next].slice(-500)));
    }
    catch { /* storage unavailable: kept for this visit */ }
    listeners.forEach(fn => fn());
}
export function setSeen(key, on) {
    const next = new Set(read());
    if (on)
        next.add(key);
    else
        next.delete(key);
    write(next);
}
export function clearSeen() {
    try {
        window.localStorage.removeItem(KEY);
    }
    catch { /* storage unavailable */ }
    cache = new Set();
    listeners.forEach(fn => fn());
}
function subscribe(fn) {
    listeners.add(fn);
    const reset = () => clearSeen();
    const storage = (e) => { if (e.key === KEY || e.key === null) {
        cache = null;
        fn();
    } };
    window.addEventListener("platypus:reset", reset);
    window.addEventListener("storage", storage);
    return () => { listeners.delete(fn); window.removeEventListener("platypus:reset", reset); window.removeEventListener("storage", storage); };
}
const EMPTY = new Set();
export const useSeen = () => useSyncExternalStore(subscribe, read, () => EMPTY);
