import { useCallback, useEffect, useMemo, useState } from "react"
import type { Action } from "../data/store"
import type { DemoState } from "../data/types"
import { automaticReminderEligible } from "./activation"
import { isReminderRuntime } from "./runtime"
import { planReminderDigests, sendReminderDigests } from "./digest"

/** Schedule simulated deliveries while the app is open. The server still controls eligibility in server mode. */
export function useAutomaticReminders(state: DemoState, suspended: boolean, getState: () => DemoState, tryDispatch: (a: Action) => boolean, clock: () => number | null) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null), [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt(n => n + 1), [])
  useEffect(() => {
    let current = true
    if (suspended || state.org.settings.reminderMode !== "auto_email" || !isReminderRuntime(state.reminderRuntime) || state.reminderRuntime.version !== 2) { setBusy(false); setError(null); return }
    const activation = state.org.settings.automaticReminderActivation
    const now = clock()
    if (!automaticReminderEligible(state, now, activation?.generation)) {
      setBusy(false); setError(null)
      // The client schedules an attempt. The server still checks its own clock and generation before recording.
      if (now === null || activation?.notBefore == null) return
      const timer = setTimeout(retry, Math.max(50, activation.notBefore - now + 200))
      return () => clearTimeout(timer)
    }
    // One email per person today (person digest); each group is recorded all-or-nothing in one store action.
    const ids = planReminderDigests(state).groups.map(g => g.id)
    if (!ids.length) { setBusy(false); setError(null); return }
    setBusy(true); setError(null)
    Promise.resolve().then(() => current ? sendReminderDigests({getState, tryDispatch}, ids, window.location.origin, "automatic", () => current) : null)
      .then(result => { if (current && result) setError(result.error) })
      .catch(() => { if (current) setError("Automatic reminders were not recorded. Please try again.") })
      .finally(() => { if (current) setBusy(false) })
    return () => { current = false }
  }, [state, suspended, getState, tryDispatch, attempt, retry, clock])
  return useMemo(() => ({ busy, error, retry }), [busy, error, retry])
}
