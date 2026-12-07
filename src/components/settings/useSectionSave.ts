import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react"
import { SAVE_MESSAGES, type SaveResult } from "../../data/store"
import { sameJson } from "../../lib/sameJson"

/*
 * The one save rule for every Settings section (Settings overhaul ④B, docs/feedback-fix/SETTINGS_OVERHAUL_PLAN.md, "Saving").
 * Text waits 500 ms after the last keystroke; a choice (`now`) saves at once. A pending save is flushed when the section unmounts
 * (switching tabs, leaving the page) and on `pagehide`, so nothing typed is lost. When the saved value changes underneath (another
 * section, Undo elsewhere, the AI), the draft follows it: entirely when nothing here is unsaved, and otherwise field by field, so
 * the fields edited here keep their edits and every other field takes the new saved value. One Undo step returns to the value
 * before the last save. A refused save ("denied", "invalid") keeps the draft and shows why; a storage failure keeps it and offers Retry.
 */
export type SaveState =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "saved"; undo: () => void }
  | { kind: "refused"; message: string }
  | { kind: "failed"; message: string; retry: () => void }

export const SettingsSaves = createContext<Set<() => boolean> | null>(null)

const same = (a: unknown, b: unknown) => sameJson(a, b)
const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v)
/** The value with every string trimmed: what the store's tidying (a trimmed name) cannot tell apart. */
const trimmed = (v: unknown): unknown => typeof v === "string" ? v.trim() : Array.isArray(v) ? v.map(trimmed) : isRecord(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, trimmed(x)])) : v

/** The draft moved onto a new saved value: fields the draft changed from `base` keep the draft's value, the others take `saved`'s. */
export function rebaseDraft<T>(draft: T, base: T, saved: T): T {
  if (!isRecord(draft) || !isRecord(base) || !isRecord(saved)) return draft
  const merged: Record<string, unknown> = structuredClone(saved)
  for (const key of Object.keys(draft)) if (!same(draft[key], base[key])) merged[key] = draft[key]
  return merged as T
}

/** Only values edited in a draft, for a partial write and a scoped Undo. */
export function changedFields<T extends object>(before: T, next: T): Partial<T> {
  return Object.fromEntries(Object.entries(next).filter(([key, value]) => !same(value, before[key as keyof T]))) as Partial<T>
}

export function useSectionSave<T>({ saved, save, delay = 500, rebase = rebaseDraft }: {
  saved: T; save: (value: T, before: T) => SaveResult | Promise<SaveResult>; delay?: number; rebase?: (draft: T, base: T, saved: T) => T
}) {
  const saves = useContext(SettingsSaves)
  const [value, setValue] = useState<T>(() => structuredClone(saved))
  const [status, setStatus] = useState<SaveState>({ kind: "idle" })
  const latest = useRef({ value, saved, save })
  latest.current = { value: latest.current.value, saved, save }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** A save is waiting for its timer. */
  const pending = useRef(false)
  const awaiting = useRef(false)
  const retryStorage = useRef<(() => boolean) | null>(null)
  /** The draft holds something the store does not have: typed and not yet saved, refused, or not stored. */
  const dirty = useRef(false)
  /** The saved value the draft was made from, for the field-by-field rebase. */
  const base = useRef<T>(saved)
  /** What our own last save sent. When the saved value comes back as that, tidied (a trimmed name), the draft is not replaced while
   *  typing. Anything else that arrives with it (a role closed in the same render) is another change, and the draft follows it. */
  const own = useRef<{ sent: T } | null>(null)

  const put = useCallback((next: T) => { latest.current.value = next; setValue(next) }, [])

  const complete = useCallback((result: SaveResult | Promise<SaveResult>, finish: (result: SaveResult) => boolean) => {
    if (!(result instanceof Promise)) return finish(result)
    awaiting.current = true
    setStatus({ kind: "pending" })
    const settle = (settled: SaveResult) => {
      awaiting.current = false
      finish(settled)
    }
    void result.then(settle, () => settle({ ok: false, reason: "storage", message: SAVE_MESSAGES.server }))
    return false
  }, [])

  const commit = useCallback(function commit(next: T): boolean {
    if (timer.current) { clearTimeout(timer.current); timer.current = null }
    if (awaiting.current) { pending.current = true; return false }
    pending.current = false
    retryStorage.current = null
    const before = base.current
    if (same(next, before)) { dirty.current = false; setStatus({ kind: "idle" }); return true }
    const result = latest.current.save(next, before)
    return complete(result, outcome => {
      if (result instanceof Promise) {
        const current = latest.current.value
        const hasNewEdits = !same(current, next)
        // The server reply can update the store before or after React renders this section.
        // Merge accepted edits into the baseline before sending any edits typed while waiting.
        const confirmed = outcome.ok ? rebase(next, before, latest.current.saved) : latest.current.saved
        base.current = confirmed
        const follow = rebase(current, outcome.ok && hasNewEdits ? next : before, confirmed)
        if (!same(current, follow)) put(structuredClone(follow))
        if (pending.current && hasNewEdits) {
          if (!timer.current) return commit(latest.current.value)
          setStatus({ kind: "pending" })
          return false
        }
        pending.current = false
      }
      if (outcome.ok) {
        dirty.current = false
        own.current = { sent: next }
        const undo = (): boolean => {
          retryStorage.current = null
          const atUndo = latest.current.value
          const reversing = latest.current.save(before, next)
          return complete(reversing, back => {
            if (back.ok) {
              own.current = null
              dirty.current = pending.current
              const restored = rebase(before, next, latest.current.saved)
              if (reversing instanceof Promise) base.current = restored
              put(structuredClone(rebase(latest.current.value, atUndo, restored)))
              if (pending.current) return timer.current ? false : commit(latest.current.value)
              setStatus({ kind: "idle" })
            } else if (back.reason === "storage") {
              retryStorage.current = undo
              setStatus({ kind: "failed", message: back.message, retry: undo })
              return false
            } else setStatus({ kind: "refused", message: back.message })
            return true
          })
        }
        setStatus({ kind: "saved", undo })
      } else if (outcome.reason === "storage") {
        dirty.current = true
        const retry = () => commit(latest.current.value)
        retryStorage.current = retry
        setStatus({ kind: "failed", message: outcome.message, retry })
        return false
      } else {
        dirty.current = true
        setStatus({ kind: "refused", message: outcome.message })
      }
      return true
    })
  }, [complete, put, rebase])

  const flush = useCallback(() => {
    if (awaiting.current) return false
    if (pending.current) return commit(latest.current.value)
    return retryStorage.current?.() ?? true
  }, [commit])

  /** Change the draft. Text: `set(v)`; a choice that should save at once: `set(v, true)`. */
  const set = useCallback((next: T | ((current: T) => T), now = false) => {
    const resolved = typeof next === "function" ? (next as (current: T) => T)(latest.current.value) : next
    put(resolved)
    dirty.current = true
    own.current = null
    if (now) { commit(resolved); return }
    pending.current = true
    setStatus({ kind: "pending" })
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => commit(latest.current.value), delay)
  }, [commit, delay, put])

  // The saved value changed underneath: follow it (see the comment at the top).
  const savedKey = JSON.stringify(saved)
  useEffect(() => {
    if (awaiting.current) return
    const from = base.current
    base.current = saved
    const mine = own.current
    own.current = null
    if (mine && same(trimmed(saved), trimmed(mine.sent))) return
    const current = latest.current.value
    const next = dirty.current ? rebase(current, from, saved) : saved
    if (!same(current, next)) put(structuredClone(next))
  }, [savedKey])
  // Never drop a pending save: flush on unmount and when the page is hidden.
  useEffect(() => {
    saves?.add(flush)
    window.addEventListener("pagehide", flush)
    return () => {
      saves?.delete(flush)
      window.removeEventListener("pagehide", flush)
      if (pending.current) flush()
    }
  }, [flush, saves])

  return { value, set, status, flush }
}
