import { useCallback, useEffect, useMemo, useState } from "react";
import { isReminderRuntime } from "./runtime";
import { planReminderDigests, sendReminderDigests } from "./digest";
/** Local demonstration while the app is open; no timers, network mail or identity impersonation. */
export function useAutomaticReminders(state, suspended, getState, tryDispatch) {
    const [busy, setBusy] = useState(false), [error, setError] = useState(null), [attempt, setAttempt] = useState(0);
    const retry = useCallback(() => setAttempt(n => n + 1), []);
    useEffect(() => {
        let current = true;
        if (suspended || state.org.settings.reminderMode !== "auto_email" || !isReminderRuntime(state.reminderRuntime) || state.reminderRuntime.version !== 2) {
            setBusy(false);
            setError(null);
            return;
        }
        // One email per person today (person digest); each group is recorded all-or-nothing in one store action.
        const ids = planReminderDigests(state).groups.map(g => g.id);
        if (!ids.length) {
            setBusy(false);
            setError(null);
            return;
        }
        setBusy(true);
        setError(null);
        Promise.resolve().then(() => current ? sendReminderDigests({ getState, tryDispatch }, ids, window.location.origin, "automatic", () => current) : null)
            .then(result => { if (current && result)
            setError(result.error); })
            .catch(() => { if (current)
            setError("Automatic reminders were not recorded. Please try again."); })
            .finally(() => { if (current)
            setBusy(false); });
        return () => { current = false; };
    }, [state, suspended, getState, tryDispatch, attempt]);
    return useMemo(() => ({ busy, error, retry }), [busy, error, retry]);
}
