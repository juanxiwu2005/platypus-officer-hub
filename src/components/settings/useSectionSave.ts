import { useCallback, useEffect, useRef, useState } from "react"
import type { SaveResult } from "../../data/store"

/*
 * The one save rule for every Settings section (Settings overhaul ④B, docs/feedback-fix/SETTINGS_OVERHAUL_PLAN.md, "Saving").
 * Text waits 500 ms after the last keystroke; a choice (`now`) saves at once. A pending save is flushed when the section unmounts
 * (switching tabs, leaving the page) and on `pagehide`, so nothing typed is lost. When the saved value changes underneath (another
 * section, Undo elsewhere, the AI) and nothing is pending here, the draft follows it. One Undo step returns to the value before the last save.
 */
export type SaveState =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "saved"; undo: () => void }
  | { kind: "refused"; message: string }
  | { kind: "failed"; message: string; retry: () => void }

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function useSectionSave<T>({ saved, save, delay = 500 }: { saved: T; save: (value: T) => SaveResult; delay?: number }) {
  const [value, setValue] = useState<T>(() => structuredClone(saved))
  const [status, setStatus] = useState<SaveState>({ kind: "idle" })
  const latest = useRef({ value, saved, save })
  latest.current = { value, saved, save }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pending = useRef(false)

  const commit = useCallback((next: T) => {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    pending.current = false
    const before = latest.current.saved
    if (same(next, before)) { setStatus({ kind: "idle" }); return }
    const result = latest.current.save(next)
    if (result.ok) {
      setStatus({ kind: "saved", undo: () => { if (latest.current.save(before).ok) { setValue(structuredClone(before)); setStatus({ kind: "idle" }) } } })
    } else if (result.reason === "storage") {
      setStatus({ kind: "failed", message: result.message, retry: () => commit(latest.current.value) })
    } else {
      setStatus({ kind: "refused", message: result.message })
    }
  }, [])

  const flush = useCallback(() => { if (pending.current) commit(latest.current.value) }, [commit])

  /** Change the draft. Text: `set(v)`; a choice that should save at once: `set(v, true)`. */
  const set = useCallback((next: T | ((current: T) => T), now = false) => {
    const resolved = typeof next === "function" ? (next as (current: T) => T)(latest.current.value) : next
    setValue(resolved)
    latest.current.value = resolved
    if (now) { commit(resolved); return }
    pending.current = true
    setStatus({ kind: "pending" })
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => commit(latest.current.value), delay)
  }, [commit, delay])

  // The saved value changed underneath and nothing is pending here: follow it.
  const savedKey = JSON.stringify(saved)
  useEffect(() => { if (!pending.current && !same(latest.current.value, saved)) setValue(structuredClone(saved)) }, [savedKey])

  // Never drop a pending save: flush on unmount and when the page is hidden.
  useEffect(() => {
    window.addEventListener("pagehide", flush)
    return () => { window.removeEventListener("pagehide", flush); flush() }
  }, [flush])

  return { value, set, status, flush }
}
