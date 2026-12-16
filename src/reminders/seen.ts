import { useCallback, useMemo, useSyncExternalStore } from "react"
import { useStore } from "../data/store"
import type { InboxMarkChange } from "./inboxMarks"

/**
 * How this browser has handled tiles on the traffic-light board, like an inbox (Juanxi, 2026-12-11; first "Mark as seen" 2026-12-02):
 * - seen: read. Opening a tile's Details for five seconds marks it; "Mark as unread" undoes it. Seen tiles leave the counts.
 * - archived: off the board until the task's facts change (the key holds its status, owner and dates, `board.ts`).
 * - snoozed: off the board until a club day (`state.today`), then back as unread.
 * Signed-in members save marks to their own seat. The demo stores them in this browser and clears them when the sample resets.
 */
const KEY = "platypus.v1.reminderSeen"
const ARCHIVE_KEY = "platypus.v1.reminderArchived"
const SNOOZE_KEY = "platypus.v1.reminderSnoozed"
const LIMIT = 500
export interface BoardMarks { seen: ReadonlySet<string>; archived: ReadonlySet<string>; snoozed: ReadonlyMap<string, string> }
const listeners = new Set<() => void>()
let cache: BoardMarks | null = null

const readList = (key: string): string[] => {
  try {
    const raw = JSON.parse(window.localStorage.getItem(key) ?? "[]")
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []
  } catch { return [] }
}
const readSnoozes = (): Map<string, string> => {
  try {
    const raw = JSON.parse(window.localStorage.getItem(SNOOZE_KEY) ?? "{}")
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return new Map()
    return new Map(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(e[1])))
  } catch { return new Map() }
}
function read(): BoardMarks {
  if (cache) return cache
  cache = { seen: new Set(readList(KEY)), archived: new Set(readList(ARCHIVE_KEY)), snoozed: readSnoozes() }
  return cache
}
function write(next: BoardMarks) {
  cache = next
  try {
    window.localStorage.setItem(KEY, JSON.stringify([...next.seen].slice(-LIMIT)))
    window.localStorage.setItem(ARCHIVE_KEY, JSON.stringify([...next.archived].slice(-LIMIT)))
    window.localStorage.setItem(SNOOZE_KEY, JSON.stringify(Object.fromEntries([...next.snoozed].slice(-LIMIT))))
  } catch { /* storage unavailable: kept for this visit */ }
  listeners.forEach(fn => fn())
}
const toggled = (set: ReadonlySet<string>, key: string, on: boolean) => { const next = new Set(set); if (on) next.add(key); else next.delete(key); return next }

export function setSeen(key: string, on: boolean) {
  const m = read()
  if (m.seen.has(key) === on) return
  write({ ...m, seen: toggled(m.seen, key, on) })
}
/** Archive takes the tile off the board; it counts as read. Moving it back leaves it read. */
export function setArchived(key: string, on: boolean) {
  const m = read()
  const snoozed = new Map(m.snoozed); snoozed.delete(key)
  write({ seen: on ? toggled(m.seen, key, true) : m.seen, archived: toggled(m.archived, key, on), snoozed })
}
/** Snooze until a club day (YYYY-MM-DD), or null to bring it back now. It comes back unread. */
export function setSnoozed(key: string, until: string | null) {
  const m = read()
  const snoozed = new Map(m.snoozed)
  if (until) snoozed.set(key, until); else snoozed.delete(key)
  write({ seen: toggled(m.seen, key, false), archived: toggled(m.archived, key, false), snoozed })
}
export function clearSeen() {
  try { for (const key of [KEY, ARCHIVE_KEY, SNOOZE_KEY]) window.localStorage.removeItem(key) } catch { /* storage unavailable */ }
  cache = { seen: new Set(), archived: new Set(), snoozed: new Map() }; listeners.forEach(fn => fn())
}
function subscribe(fn: () => void) {
  listeners.add(fn)
  const reset = () => clearSeen()
  const storage = (e: StorageEvent) => { if (e.key === KEY || e.key === ARCHIVE_KEY || e.key === SNOOZE_KEY || e.key === null) { cache = null; fn() } }
  window.addEventListener("platypus:reset", reset)
  window.addEventListener("storage", storage)
  return () => { listeners.delete(fn); window.removeEventListener("platypus:reset", reset); window.removeEventListener("storage", storage) }
}
const EMPTY: BoardMarks = { seen: new Set(), archived: new Set(), snoozed: new Map() }
const empty = () => EMPTY
const ignore = () => () => {}

export function useBoardMarks(): BoardMarks & { update(change: InboxMarkChange): void } {
  const { state, serverBacked, tryDispatch } = useStore()
  const local = useSyncExternalStore(serverBacked ? ignore : subscribe, serverBacked ? empty : read, empty)
  const stored = state.people.find(person => person.id === state.viewerId)?.reminderInbox
  const remote = useMemo<BoardMarks>(() => stored ? {
    seen: new Set(stored.filter(mark => mark.seen).map(mark => mark.key)),
    archived: new Set(stored.filter(mark => mark.archived).map(mark => mark.key)),
    snoozed: new Map(stored.flatMap(mark => mark.snoozedUntil ? [[mark.key, mark.snoozedUntil] as const] : [])),
  } : EMPTY, [stored])
  const update = useCallback((change: InboxMarkChange) => {
    if (serverBacked) { tryDispatch({ type: "setReminderInboxMark", change }); return }
    if (change.kind === "seen") setSeen(change.key, change.on)
    else if (change.kind === "archive") setArchived(change.key, change.on)
    else if (change.kind === "snooze") setSnoozed(change.key, change.until)
  }, [serverBacked, tryDispatch])
  return useMemo(() => ({ ...(serverBacked ? remote : local), update }), [serverBacked, remote, local, update])
}

/** Why a tile is off the board today: archived, or snoozed until a later club day. */
export function hiddenAs(key: string | undefined, marks: BoardMarks, today: string): { kind: "archived" } | { kind: "snoozed"; until: string } | null {
  if (!key) return null
  if (marks.archived.has(key)) return { kind: "archived" }
  const until = marks.snoozed.get(key)
  return until && until > today ? { kind: "snoozed", until } : null
}
