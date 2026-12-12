import { useCallback, useMemo } from "react"
import { useStore } from "../data/store"
import { marksOf } from "./marks"

/**
 * The signed-in person's read, archived and snoozed tiles on the Reminders board (src/reminders/marks.ts). They live in the club data
 * under that person's id, so they follow the account to any browser; on the server each member receives only their own.
 */
export interface BoardMarks { seen: ReadonlySet<string>; archived: ReadonlySet<string>; snoozed: ReadonlyMap<string, string> }

export function useBoardMarks(): BoardMarks {
  const { state } = useStore()
  const own = state.reminderMarks?.[state.viewerId]
  return useMemo(() => {
    const m = marksOf({ reminderMarks: own ? { [state.viewerId]: own } : undefined }, state.viewerId)
    return { seen: new Set(m.seen), archived: new Set(m.archived), snoozed: new Map(Object.entries(m.snoozed)) }
  }, [own, state.viewerId])
}
export const useSeen = (): ReadonlySet<string> => useBoardMarks().seen

/** Changes to the viewer's own marks. Archive counts as read; a snooze until a club day (YYYY-MM-DD) brings the tile back unread. */
export function useBoardMarkActions() {
  const { dispatch } = useStore()
  const setSeen = useCallback((key: string, on: boolean) => dispatch({ type: "reminderMark", op: { kind: "seen", key, on } }), [dispatch])
  const setArchived = useCallback((key: string, on: boolean) => dispatch({ type: "reminderMark", op: { kind: "archive", key, on } }), [dispatch])
  const setSnoozed = useCallback((key: string, until: string | null) => dispatch({ type: "reminderMark", op: { kind: "snooze", key, until } }), [dispatch])
  return useMemo(() => ({ setSeen, setArchived, setSnoozed }), [setSeen, setArchived, setSnoozed])
}

/** Why a tile is off the board today: archived, or snoozed until a later club day. */
export function hiddenAs(key: string | undefined, marks: BoardMarks, today: string): { kind: "archived" } | { kind: "snoozed"; until: string } | null {
  if (!key) return null
  if (marks.archived.has(key)) return { kind: "archived" }
  const until = marks.snoozed.get(key)
  return until && until > today ? { kind: "snoozed", until } : null
}
