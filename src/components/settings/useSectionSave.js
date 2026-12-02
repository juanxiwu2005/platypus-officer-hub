import { useCallback, useEffect, useRef, useState } from "react";
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
export function useSectionSave({ saved, save, delay = 500 }) {
    const [value, setValue] = useState(() => structuredClone(saved));
    const [status, setStatus] = useState({ kind: "idle" });
    const latest = useRef({ value, saved, save });
    latest.current = { value, saved, save };
    const timer = useRef(null);
    const pending = useRef(false);
    const commit = useCallback((next) => {
        if (timer.current) {
            clearTimeout(timer.current);
            timer.current = null;
        }
        pending.current = false;
        const before = latest.current.saved;
        if (same(next, before)) {
            setStatus({ kind: "idle" });
            return;
        }
        const result = latest.current.save(next);
        if (result.ok) {
            setStatus({ kind: "saved", undo: () => { if (latest.current.save(before).ok) {
                    setValue(structuredClone(before));
                    setStatus({ kind: "idle" });
                } } });
        }
        else if (result.reason === "storage") {
            setStatus({ kind: "failed", message: result.message, retry: () => commit(latest.current.value) });
        }
        else {
            setStatus({ kind: "refused", message: result.message });
        }
    }, []);
    const flush = useCallback(() => { if (pending.current)
        commit(latest.current.value); }, [commit]);
    /** Change the draft. Text: `set(v)`; a choice that should save at once: `set(v, true)`. */
    const set = useCallback((next, now = false) => {
        const resolved = typeof next === "function" ? next(latest.current.value) : next;
        setValue(resolved);
        latest.current.value = resolved;
        if (now) {
            commit(resolved);
            return;
        }
        pending.current = true;
        setStatus({ kind: "pending" });
        if (timer.current)
            clearTimeout(timer.current);
        timer.current = setTimeout(() => commit(latest.current.value), delay);
    }, [commit, delay]);
    // The saved value changed underneath and nothing is pending here: follow it.
    const savedKey = JSON.stringify(saved);
    useEffect(() => { if (!pending.current && !same(latest.current.value, saved))
        setValue(structuredClone(saved)); }, [savedKey]);
    // Never drop a pending save: flush on unmount and when the page is hidden.
    useEffect(() => {
        window.addEventListener("pagehide", flush);
        return () => { window.removeEventListener("pagehide", flush); flush(); };
    }, [flush]);
    return { value, set, status, flush };
}
