import { lazy, Suspense } from "react"
import { useStore } from "../../data/store"

const HandoverHomeCard = lazy(() => import("./HandoverHomeCard"))

/**
 * The next officer's way into their handover from the Reminders home (src/pages/Today.tsx). This part ships in the entry bundle,
 * so it only checks whether the viewer is taking a role over (the same test as myIncomingRoleId) and loads the card, with the
 * step model, lazily. Everyone else gets nothing and downloads nothing.
 */
export function HandoverHomeEntry() {
  const { state } = useStore()
  if (!state.handoffRoles.some(h => !h.completed && !!h.incomingId && h.incomingId === state.viewerId)) return null
  return <Suspense fallback={null}><HandoverHomeCard /></Suspense>
}
