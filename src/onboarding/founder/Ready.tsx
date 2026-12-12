import { useNavigate } from "react-router-dom"
import { useStore } from "../../data/store"
import { useServerSession } from "../../server/session"
import { AccountSetupFinish } from "../AccountSetupFinish"
import { onboardingCopy } from "../copy"
import { useFlow } from "../engine/useFlow"
import { recordEvent } from "../record"
import { SetupScreen } from "./setup/Screen"
import { SetupChart } from "./setup/SetupChart"

const c = onboardingCopy.founder.ready

/**
 * Founder screen 7 (ob-7): setup is done. A check mark draws itself, the club's chart arrives card by card, and Go to Reminders ends the
 * walkthrough (completed). "See what your officers will see" continues the same attempt into the member preview, as it did from Invite
 * in ob-6. The guided tour (phase 2) will start from here once it is built.
 */
export function Ready() {
  const { state } = useStore()
  const server = useServerSession()
  const flow = useFlow()
  const navigate = useNavigate()
  if (!flow) return null
  const person = state.people.find(entry => entry.id === server?.test?.ownPersonId)
  if (person?.accountSetup === "founder") return <AccountSetupFinish person={person} onComplete={flow.next} />
  const teams = state.org.workflowTeams ?? []
  const named = state.people.filter(p => !p.leftOn && !p.incomingFor && p.name.trim() && state.roles.some(r => r.holderId === p.id)).length
  const preview = () => { recordEvent(flow.current.id, "leave"); recordEvent("member.invitation", "enter"); navigate("/welcome/member/invitation") }
  const more = !server && <button type="button" className="btn" onClick={preview}>{c.preview}</button>
  return <SetupScreen id="ob-ready" title={c.title.replace("{club}", state.org.name)} back={false} nextLabel={c.today} footer={more}>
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
