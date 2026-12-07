import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react"
import { SAVE_MESSAGES, type SaveResult } from "../../data/store"
import { sameJson } from "../../lib/sameJson"
import { useServerSession } from "../../server/session"
import { SettingsDraftRecovery } from "./draftRecovery"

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
  | { kind: "recovered"; save: () => void; discard: () => void }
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

export function useSectionSave<T>({ saved, save, delay = 500, rebase = rebaseDraft, recoveryKey }: {
  saved: T; save: (value: T, before: T) => SaveResult | Promise<SaveResult>; delay?: number; rebase?: (draft: T, base: T, saved: T) => T; recoveryKey?: string
}) {
  const saves = useContext(SettingsSaves)
  const recovery = useContext(SettingsDraftRecovery)
  const test = useServerSession()?.test
  const editor = useRef(test?.actingAs ?? test?.ownPersonId)
  const mounted = useRef(true)
  const currentEditor = useCallback(() => (!recovery || recovery.current())
    && (!test || editor.current === (test.actingAs ?? test.ownPersonId)), [recovery, test])
  const [restored] = useState(() => {
    const stored = recoveryKey ? recovery?.read<T>(recoveryKey) : null
    if (!stored || typeof stored.base !== typeof saved || typeof stored.value !== typeof saved
      || (Array.isArray(saved) !== Array.isArray(stored.base)) || (Array.isArray(saved) !== Array.isArray(stored.value))
      || (saved !== null && (stored.base === null || stored.value === null))) return null
    try {
      const rebased = rebase(stored.value, stored.base, saved)
      const value = stored.sent === undefined ? rebased : rebase(stored.value, stored.sent, rebased)
      return { ...stored, value }
    } catch { return null }
  })
  const [value, setValue] = useState<T>(() => structuredClone(restored?.value ?? saved))
  const [status, setStatus] = useState<SaveState>({ kind: "idle" })
  const latest = useRef({ value, saved, save })
  latest.current = { value: latest.current.value, saved, save }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  /** A save is waiting for its timer. */
  const pending = useRef(false)
  const awaiting = useRef(false)
  const sending = useRef<T | undefined>(undefined)
  const retryStorage = useRef<(() => boolean) | null>(null)
  /** The draft holds something the store does not have: typed and not yet saved, refused, or not stored. */
  const dirty = useRef(false)
  const revision = useRef(restored?.revision ?? null)
  const waitingForChoice = useRef(!!restored && (!same(trimmed(restored.value), trimmed(saved))
    || restored.sent !== undefined && !same(trimmed(restored.value), trimmed(restored.sent))))
  /** The saved value the draft was made from, for the field-by-field rebase. */
  const base = useRef<T>(saved)
  /** What our own last save sent. When the saved value comes back as that, tidied (a trimmed name), the draft is not replaced while
   *  typing. Anything else that arrives with it (a role closed in the same render) is another change, and the draft follows it. */
  const own = useRef<{ sent: T } | null>(null)

  const stash = useCallback((before: T, next: T, expected?: string, sent?: T) => {
    if (!recovery || !recoveryKey) return
    const stored = recovery.stage(recoveryKey, before, next, expected, sent)
    if (stored) revision.current = stored
  }, [recovery, recoveryKey])
  const clear = useCallback((accepted: string | null = revision.current) => {
    if (!recoveryKey || !accepted) return
    recovery?.clear(recoveryKey, accepted)
    if (revision.current === accepted) revision.current = null
  }, [recovery, recoveryKey])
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
    if (!currentEditor()) { pending.current = false; return false }
    if (awaiting.current) { pending.current = true; return false }
    pending.current = false
    retryStorage.current = null
    const before = base.current
    if (same(next, before)) { clear(); dirty.current = false; setStatus({ kind: "idle" }); return true }
    const sentRevision = revision.current
    const result = latest.current.save(next, before)
    if (result instanceof Promise) sending.current = next
    return complete(result, outcome => {
      sending.current = undefined
      if (result instanceof Promise) {
        const current = latest.current.value
        const hasNewEdits = !same(current, next)
        // The server reply can update the store before or after React renders this section.
        // Merge accepted edits into the baseline before sending any edits typed while waiting.
        const confirmed = outcome.ok ? rebase(next, before, latest.current.saved) : latest.current.saved
        base.current = confirmed
        const follow = rebase(current, outcome.ok && hasNewEdits ? next : before, confirmed)
        if (!same(current, follow)) put(structuredClone(follow))
        if (hasNewEdits && revision.current) stash(confirmed, follow, revision.current)
        if (pending.current && hasNewEdits) {
          if (recovery && !mounted.current) return false
          if (!timer.current) return commit(latest.current.value)
          setStatus({ kind: "pending" })
          return false
        }
        pending.current = false
      }
      if (outcome.ok) {
        clear(sentRevision)
        dirty.current = false
        own.current = { sent: next }
        const undo = (): boolean => {
          if (!currentEditor()) return false
          retryStorage.current = null
          const atUndo = latest.current.value
          stash(next, before)
          const undoRevision = revision.current
          const reversing = latest.current.save(before, next)
          if (reversing instanceof Promise) sending.current = before
          return complete(reversing, back => {
            sending.current = undefined
            if (back.ok) {
              clear(undoRevision)
              own.current = null
              dirty.current = pending.current
              const restored = rebase(before, next, latest.current.saved)
              if (reversing instanceof Promise) base.current = restored
              put(structuredClone(rebase(latest.current.value, atUndo, restored)))
              if (pending.current) return (timer.current || recovery && !mounted.current) ? false : commit(latest.current.value)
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
  }, [clear, complete, currentEditor, put, rebase, recovery, stash])

  useEffect(() => {
    if (!restored) return
    if (!waitingForChoice.current) { clear(restored.revision); return }
    dirty.current = true
    setStatus({ kind: "recovered", save: () => {
      waitingForChoice.current = false
      commit(latest.current.value)
    }, discard: () => {
      waitingForChoice.current = false
      clear()
      dirty.current = false
      put(structuredClone(latest.current.saved))
      setStatus({ kind: "idle" })
    } })
  }, [clear, commit, put, restored])

  const flush = useCallback(() => {
    if (waitingForChoice.current) return true
    if (awaiting.current) return false
    if (pending.current) return commit(latest.current.value)
    return retryStorage.current?.() ?? true
  }, [commit])

  /** Change the draft. Text: `set(v)`; a choice that should save at once: `set(v, true)`. */
  const set = useCallback((next: T | ((current: T) => T), now = false) => {
    const resolved = typeof next === "function" ? (next as (current: T) => T)(latest.current.value) : next
    put(resolved)
    stash(base.current, resolved, undefined, waitingForChoice.current ? restored?.sent : sending.current)
    dirty.current = true
    own.current = null
    if (waitingForChoice.current) return
    if (now) { commit(resolved); return }
    pending.current = true
    setStatus({ kind: "pending" })
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => commit(latest.current.value), delay)
  }, [commit, delay, put, restored, stash])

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
    const rebased = dirty.current ? rebase(current, from, saved) : saved
    const sent = waitingForChoice.current ? restored?.sent : undefined
    const next = sent === undefined ? rebased : rebase(current, sent, rebased)
    if (waitingForChoice.current && same(trimmed(next), trimmed(saved)) && (sent === undefined || same(trimmed(next), trimmed(sent)))) {
      waitingForChoice.current = false
      dirty.current = false
      clear()
      setStatus({ kind: "idle" })
    } else if (dirty.current && revision.current && (!same(from, saved) || !same(current, next))) {
      stash(saved, next, revision.current, sent)
    }
    if (!same(current, next)) put(structuredClone(next))
  }, [savedKey])
  // Never drop a pending save: flush on unmount and when the page is hidden.
  useEffect(() => {
    mounted.current = true
    saves?.add(flush)
    window.addEventListener("pagehide", flush)
    return () => {
      mounted.current = false
      saves?.delete(flush)
      window.removeEventListener("pagehide", flush)
      if (pending.current) flush()
    }
  }, [flush, saves])

  return { value, set, status, flush }
}
