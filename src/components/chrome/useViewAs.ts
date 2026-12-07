import { useCallback } from "react"
import { useStore } from "../../data/store"
import { useServerSession, type TestViewResult } from "../../server/session"
import { defaultViewerId } from "./viewAs"

export interface ViewAs {
  /** Whose own view this is: the president in the browser demo, the account's own seat in server mode. */
  me: string | undefined
  /** Whose view the app shows now. */
  current: string
  /** Whether "View as" may be used: always in the browser demo; in server mode only while the server allows it. */
  allowed: boolean
  /** Show the app as this person; null (or `me`) goes back to your own view. */
  switchTo: (personId: string | null) => TestViewResult | Promise<TestViewResult>
}

/**
 * "View as" for the Test tools and the "Viewing as" line (DECISIONS.md §10), in both modes. The browser demo changes the viewer
 * (setViewer). Server mode never sends setViewer: ClubSync shows the club as the member and sends later changes as them (actAs),
 * and reminder drafts that belonged to the previous viewer are cleared, as the demo's setViewer does.
 */
export function useViewAs(): ViewAs {
  const { state, dispatch, getState } = useStore()
  const bridge = useServerSession()?.test
  const me = bridge ? bridge.ownPersonId ?? undefined : defaultViewerId(state)
  const switchTo = useCallback((personId: string | null): TestViewResult | Promise<TestViewResult> => {
    if (bridge) return bridge.actAs(personId)
    const target = personId ?? defaultViewerId(getState())
    if (target) dispatch({ type: "setViewer", viewerId: target })
    return { ok: true }
  }, [bridge, dispatch, getState])
  return {
    me,
    current: state.viewerId,
    allowed: bridge ? bridge.testViewAs && !!bridge.ownPersonId : true,
    switchTo,
  }
}
