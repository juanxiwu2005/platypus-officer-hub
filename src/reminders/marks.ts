import type { DemoState } from "../data/types"

/**
 * How one person has handled tiles on the Reminders board, like an inbox (Juanxi, 2026-12-11; first "Mark as seen" 2026-12-02).
 * Kept in the club data under that person's id, so the marks follow their account to every browser (demo-leftover audit, 2026-12-12).
 * The server shows each member only their own marks (memberView). Nothing here changes the plan or sends anything.
 * - seen: read. Opening a tile's Details for five seconds marks it; "Mark as unread" undoes it. Seen tiles leave the counts.
 * - archived: off the board until the task's facts change (the key holds its status, owner and dates, `board.ts`).
 * - snoozed: off the board until a club day (`state.today`), then back as unread.
 */
export interface ReminderMarks { seen: string[]; archived: string[]; snoozed: Record<string, string> }
export type ReminderMarkOp =
  | { kind: "seen"; key: string; on: boolean }
  | { kind: "archive"; key: string; on: boolean }
  | { kind: "snooze"; key: string; until: string | null }

/** The most keys kept per list; the oldest go first. */
export const MARK_LIMIT = 500
const DAY = /^\d{4}-\d{2}-\d{2}$/
const KEY_MAX = 400
const validKey = (key: unknown): key is string => typeof key === "string" && key.length > 0 && key.length <= KEY_MAX

const list = (raw: unknown): string[] => Array.isArray(raw) ? [...new Set(raw.filter(validKey))].slice(-MARK_LIMIT) : []
function snoozes(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {}
  return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => validKey(e[0]) && typeof e[1] === "string" && DAY.test(e[1])).slice(-MARK_LIMIT))
}

/** One person's marks, cleaned of anything malformed in stored data. */
export function marksOf(state: Pick<DemoState, "reminderMarks">, personId: string): ReminderMarks {
  const all = state.reminderMarks
  const raw = all && typeof all === "object" && !Array.isArray(all) ? (all as Record<string, unknown>)[personId] : undefined
  const entry = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Partial<Record<keyof ReminderMarks, unknown>> : {}
  return { seen: list(entry.seen), archived: list(entry.archived), snoozed: snoozes(entry.snoozed) }
}

const toggled = (items: string[], key: string, on: boolean) => on ? [...items.filter(k => k !== key), key].slice(-MARK_LIMIT) : items.filter(k => k !== key)
const without = (record: Record<string, string>, key: string) => Object.fromEntries(Object.entries(record).filter(([k]) => k !== key))

/** The viewer's marks after one change. Archive counts as read and clears a snooze; a snooze brings the tile back unread when it ends. */
export function nextMarks(m: ReminderMarks, op: ReminderMarkOp, today: string): ReminderMarks {
  // Snoozes that have ended are dropped as the marks change, so the record does not grow with old days.
  const snoozed = Object.fromEntries(Object.entries(m.snoozed).filter(([, until]) => until > today))
  if (op.kind === "seen") return { ...m, snoozed, seen: toggled(m.seen, op.key, op.on) }
  if (op.kind === "archive") return { seen: op.on ? toggled(m.seen, op.key, true) : m.seen, archived: toggled(m.archived, op.key, op.on), snoozed: without(snoozed, op.key) }
  return { seen: toggled(m.seen, op.key, false), archived: toggled(m.archived, op.key, false), snoozed: op.until ? { ...without(snoozed, op.key), [op.key]: op.until } : without(snoozed, op.key) }
}

const validOp = (op: unknown): op is ReminderMarkOp => {
  if (!op || typeof op !== "object") return false
  const o = op as Record<string, unknown>
  if (!validKey(o.key)) return false
  if (o.kind === "seen" || o.kind === "archive") return typeof o.on === "boolean"
  return o.kind === "snooze" && (o.until === null || (typeof o.until === "string" && DAY.test(o.until)))
}

/** The reducer step for `reminderMark`: it changes only the viewer's own marks. Returns the same object when nothing changed. */
export function applyReminderMark(state: DemoState, op: unknown): DemoState {
  if (!validOp(op) || !state.people.some(p => p.id === state.viewerId)) return state
  const before = marksOf(state, state.viewerId)
  const after = nextMarks(before, op, state.today)
  if (JSON.stringify(after) === JSON.stringify(before)) return state
  const all = state.reminderMarks && typeof state.reminderMarks === "object" && !Array.isArray(state.reminderMarks) ? state.reminderMarks : {}
  return { ...state, reminderMarks: { ...all, [state.viewerId]: after } }
}
