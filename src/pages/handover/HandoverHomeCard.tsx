import { Link } from "react-router-dom"
import { useStore } from "../../data/store"
import { currentHandoverStep, HANDOVER_STEP_IDS, handoverSteps, myIncomingRoleId } from "../../lib/handoverSteps"

/**
 * "You are taking over Treasurer · Step 2 of 5 · Continue" on the next officer's Reminders home, linking to their role page
 * (/handoff/<roleId>). Loaded lazily by HandoverHomeEntry, so the step model stays out of the entry bundle.
 */
export default function HandoverHomeCard() {
  const { state } = useStore()
  const roleId = myIncomingRoleId(state)
  if (!roleId) return null
  const role = state.roles.find(r => r.id === roleId)?.displayName ?? "a role"
  // The step the role page opens on, as on the board.
  const n = currentHandoverStep(handoverSteps(state, roleId)) + 1
  return <section className="card lp-home" aria-label="Your handover" data-testid="handover-home-card">
    <p className="lp-home-text"><b>{`You are taking over ${role}`}</b><span className="muted">{` · Step ${n} of ${HANDOVER_STEP_IDS.length}`}</span></p>
    <Link className="btn btn-primary small" to={`/handoff/${encodeURIComponent(roleId)}`} aria-label={`Continue your ${role} handover`}>Continue</Link>
  </section>
}
