import { useState } from "react"
import { MyAvailability, hasWeeklyAvailability } from "../../components/MyAvailability"
import { useStore } from "../../data/store"
import { useServerSession } from "../../server/session"
import { onboardingCopy } from "../copy"
import { useFlow } from "../engine/useFlow"
import { moveForward, SetupScreen } from "./setup/Screen"

const c = onboardingCopy.founder.availability

/**
 * Founder screen after Who does what (Juanxi, 2026-12-12): the president marks their usual free times, required like every officer's.
 * Who does what has just created the club, so the president's person exists; there is no Back, because going back would set the club up again.
 * On the server the club is created by a request: until it answers (the account has no seat yet) the grid waits, since a save made before
 * the club exists would not reach the server (src/server/client/sync.ts).
 */
export function FounderAvailability() {
  const { state } = useStore()
  const flow = useFlow()
  const session = useServerSession()
  const [tried, setTried] = useState(false)
  if (!flow) return null
  const me = state.people.find(p => p.id === state.viewerId)
  const creating = !!session?.test && session.test.ownPersonId === null
  const has = !creating && !!me && hasWeeklyAvailability(me, state.today)
  return <SetupScreen id="ob-availability" title={c.title} back={false} nextBlocked={!has} onNext={() => { if (has) moveForward(flow); else setTried(true) }}>
    <p className="small muted">{c.lead}</p>
    {creating
      ? <p className="small muted" role="status"><span className="spin" aria-hidden="true" />{c.creating}</p>
      : <div className="ob-avail" data-testid="onboarding-availability"><MyAvailability key={me?.id} onboarding /></div>}
    {tried && !has && !creating && <p className="ob7-error" role="alert" data-testid="availability-required">{c.required}</p>}
  </SetupScreen>
}
