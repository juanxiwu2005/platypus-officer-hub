export type InboxMark = { key: string; seen: boolean; archived?: true; snoozedUntil?: string }
export type InboxMarkChange =
  | { kind: "seen" | "archive"; key: string; on: boolean }
  | { kind: "snooze"; key: string; until: string | null }

const LIMIT = 320

export function changeInboxMarks(marks: InboxMark[] | undefined, change: InboxMarkChange): InboxMark[] | undefined {
  if (!change || typeof change.key !== "string" || !change.key || change.key.length > 550) return marks
  const keep = marks ?? []
  const current = keep.find(mark => mark.key === change.key)
  const next: InboxMark = { ...(current ?? { seen: false }), key: change.key }
  switch (change.kind) {
    case "seen":
      if (typeof change.on !== "boolean" || next.seen === change.on) return marks
      next.seen = change.on
      break
    case "archive":
      if (typeof change.on !== "boolean") return marks
      if (change.on) { next.archived = true; next.seen = true }
      else delete next.archived
      delete next.snoozedUntil
      break
    case "snooze":
      if (change.until !== null && (typeof change.until !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(change.until))) return marks
      next.seen = false
      delete next.archived
      if (change.until) next.snoozedUntil = change.until
      else delete next.snoozedUntil
      break
    default: return marks
  }
  if (current && current.seen === next.seen && current.archived === next.archived && current.snoozedUntil === next.snoozedUntil) return marks
  if (!current && !next.seen && !next.archived && !next.snoozedUntil) return marks
  const nextMarks = keep.filter(mark => mark.key !== change.key)
  if (next.seen || next.archived || next.snoozedUntil) nextMarks.push(next)
  return nextMarks.slice(-LIMIT)
}
