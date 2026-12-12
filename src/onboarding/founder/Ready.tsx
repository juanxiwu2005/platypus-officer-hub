import { Navigate } from "react-router-dom"
import { hasWeeklyAvailability } from "../../components/MyAvailability"
import { useStore } from "../../data/store"
import { onboardingCopy } from "../copy"
import { useFlow } from "../engine/useFlow"
import { SetupScreen } from "./setup/Screen"
import { SetupChart } from "./setup/SetupChart"

const c = onboardingCopy.founder.ready

/**
 * Founder screen 7 (ob-7): setup is done. A check mark draws itself, the club's chart arrives card by card, and Go to Reminders ends the
 * walkthrough (completed). The guided tour (phase 2) will start from here once it is built.
 * "See what your officers will see" was removed (Juanxi, 2026-12-12): on the server it opened the president's own seat ("You joined as
 * President"), which is not what an officer sees. Officers set themselves up from the invitation link instead.
 * Availability is required (Juanxi, 2026-12-12): a president without a usual free half hour (an address typed past that step) is sent
 * back to it, so setup cannot finish without it. Reminders is required the same way: without the reminder-email consent it saves, Ready
 * sends the president back to that step.
 */
export function Ready() {
  const { state } = useStore()
  const flow = useFlow()
  if (!flow) return null
  const me = state.people.find(p => p.id === state.viewerId)
  if (me && !hasWeeklyAvailability(me, state.today)) return <Navigate to="/welcome/founder/availability" replace />
  if (me && !me.reminderEmailConsent) return <Navigate to="/welcome/founder/reminders" replace />
  const teams = state.org.workflowTeams ?? []
  const named = state.people.filter(p => !p.leftOn && !p.incomingFor && p.name.trim() && state.roles.some(r => r.holderId === p.id)).length
  return <SetupScreen id="ob-ready" title={c.title.replace("{club}", state.org.name)} back={false} nextLabel={c.today}>
    <div className="ob7-ready">
      <svg className="ob7-check" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="32" r="29" /><path d="M19 33l9 9 17-19" /></svg>
      <dl className="ob7-stats">
        <div><dt>{c.roles}</dt><dd>{state.roles.length}</dd></div>
        <div><dt>{c.groups}</dt><dd>{teams.length}</dd></div>
        <div><dt>{c.named}</dt><dd>{named}</dd></div>
      </dl>
      <div className="ob7-panel"><SetupChart roles={state.roles} people={state.people} teams={teams} roleTeams={state.org.workflowRoleTeams ?? {}} /></div>
    </div>
  </SetupScreen>
}
