import { useCallback, useEffect, useState } from "react"
import { useStore } from "../../data/store"
import { draftsAfterAction } from "../../reminders/draftLoader"
import { useServerSession, type TestBridge } from "../../server/session"
import { defaultViewerId } from "./viewAs"

/** The member server mode is testing as (null: the own seat), following ClubSync. */
function useActingAs(bridge: TestBridge | undefined): string | null {
  const [acting, setActing] = useState(bridge?.actingAs ?? null)
  useEffect(() => {
    if (!bridge) return
    setActing(bridge.actingAs)
    return bridge.onActing(setActing)
  }, [bridge])
  return acting
}

export interface ViewAs {
  /** Whose own view this is: the president in the browser demo, the account's own seat in server mode. */
  me: string | undefined
  /** Whose view the app shows now. */
  current: string
  /** Whether "View as" may be used: always in the browser demo; in server mode only while the server allows it. */
  allowed: boolean
  /** Show the app as this person; null (or `me`) goes back to your own view. */
  switchTo: (personId: string | null) => void
}

/**
 * "View as" for the Test tools and the "Viewing as" line (DECISIONS.md §10), in both modes. The browser demo changes the viewer
 * (setViewer). Server mode never sends setViewer: ClubSync shows the club as the member and sends later changes as them (actAs),
 * and reminder drafts that belonged to the previous viewer are cleared, as the demo's setViewer does.
 */
export function useViewAs(): ViewAs {
  const { state, dispatch, getState } = useStore()
  const bridge = useServerSession()?.test
  const acting = useActingAs(bridge)
  const me = bridge ? bridge.ownPersonId ?? undefined : defaultViewerId(state)
  const switchTo = useCallback((personId: string | null) => {
    if (bridge) {
      const before = getState()
      if (bridge.actAs(personId)) draftsAfterAction("setViewer", before, getState())
      return
    }
    const target = personId ?? defaultViewerId(getState())
    if (target) dispatch({ type: "setViewer", viewerId: target })
  }, [bridge, dispatch, getState])
  return {
    me,
    current: bridge ? acting ?? me ?? state.viewerId : state.viewerId,
    allowed: bridge ? bridge.testViewAs && !!bridge.ownPersonId : true,
    switchTo,
  }
}
