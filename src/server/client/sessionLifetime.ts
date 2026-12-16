export const SESSION_IDLE_MS = 14 * 24 * 60 * 60 * 1_000
const ACTIVITY_KEY = "platypus.server.sessionActivity"
type ActivityStore = Pick<Storage, "getItem" | "setItem">

function readActivity(store: ActivityStore): { id: string; at: number } | null {
  const raw = store.getItem(ACTIVITY_KEY)
  if (!raw) return null
  const value = JSON.parse(raw) as { id?: unknown; at?: unknown }
  return typeof value?.id === "string" && typeof value.at === "number" && Number.isFinite(value.at)
    ? { id: value.id, at: value.at } : null
}

/**
 * Scope inactivity to one Supabase session across tabs. Refreshes may check the limit without extending it.
 * An older tab can touch only its own matching record and cannot replace another session's activity.
 */
export function sessionLifetime(store: () => ActivityStore, now = Date.now) {
  let active: string | null = null
  const touch = () => {
    try {
      const storage = store()
      const known = readActivity(storage)
      if (known?.id === active && now() - known.at < SESSION_IDLE_MS) {
        storage.setItem(ACTIVITY_KEY, JSON.stringify({ id: active, at: now() }))
      }
    } catch { /* Supabase still owns the session when browser storage is unavailable. */ }
  }
  return {
    accepts(id: string | null, open = false): boolean {
      active = id
      if (!id) return true
      try {
        const storage = store()
        const known = readActivity(storage)
        if (known?.id === id) {
          if (now() - known.at >= SESSION_IDLE_MS) return false
          if (open) touch()
        } else if (open) storage.setItem(ACTIVITY_KEY, JSON.stringify({ id, at: now() }))
        return true
      } catch { return true }
    },
    touch,
  }
}

export function sessionId(accessToken: string): string | null {
  try {
    const payload = accessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")
    const { session_id } = JSON.parse(atob(payload)) as { session_id?: unknown }
    return typeof session_id === "string" ? session_id : null
  } catch { return null }
}

export function sameSession(previous: string, current: string): boolean {
  if (previous === current) return true
  const id = sessionId(previous)
  return !!id && sessionId(current) === id
}
