import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Navigate, useNavigate } from "react-router-dom"
import { hasWeeklyAvailability } from "../../components/MyAvailability"
import { OrgChart } from "../../components/setup/OrgChart"
import { fmtLong } from "../../lib/dates"
import { onboardingCopy } from "../copy"
import { useFlow } from "../engine/useFlow"
import { endWalkthrough, recordEvent } from "../record"
import { clearStaged, readExtra } from "./finish/extra"
import { fill } from "./invitation/choice"
import { MemberStrip } from "./invitation/MemberStrip"
import { previewPatch, previewProblem } from "./invitation/profile"
import { StepFooter } from "./invitation/StepFooter"
import { usePreview } from "./invitation/usePreview"
import { useStore } from "../../data/store"
import { useServerSession } from "../../server/session"
import { PRIVACY_POLICY_VERSION } from "../../server/client/consent"

const c = onboardingCopy.member.done

/**
 * Member screen 4 of 4 (ob-6; Busy weeks removed 2026-12-05; Availability added before it 2026-12-12): the one place the preview is saved: name, email (on the server the
 * account's verified address), email reminders at the chosen time, and the reminder-email consent with its time (2026-12-12). On arrival the choices made on the earlier screens are checked with the same rules as
 * Settings (validateProfile) and saved once with saveProfile; if they do not pass, nothing is saved and the screen says why.
 * Since ob-6 this is also where a shared invitation link (/join) ends, so a save the browser refuses is said too (as the classic Join page did):
 * the staged choices are kept and Try again saves them. An invitation link records nothing (gate/Redirect.tsx `outside`), so here endWalkthrough
 * only completes an attempt when the member screens were reached from Invite inside a recorded walkthrough.
 * Open my tasks ends the walkthrough and goes to Tasks. It never changes who is viewing: the person walking through is the president.
 * Availability is required (Juanxi, 2026-12-12): without a usual free half hour (an address typed past that step) nothing is saved and
 * the screen goes back to Availability. The weekly times saved there are part of the person, so the patch below keeps them.
 */
export function Done() {
  const preview = usePreview()
  const { tryDispatch } = useStore()
  const server = useServerSession() !== null
  const flow = useFlow()
  const navigate = useNavigate()
  const { state, person, role, stored, accountEmail } = preview
  const saved = useRef(false)
  const [failed, setFailed] = useState(false)
  const chart = useRef<HTMLDivElement>(null)
  const missingTimes = !!person && !hasWeeklyAvailability(person, state.today)

  // What would be saved (null when nothing was staged, for example when this page is opened directly).
  const plan = useMemo(() => {
    if (!person || !stored) return null
    const extra = readExtra(person.id)
    // Busy weeks are no longer asked for (DECISIONS.md §9b): the person's stored weeks are kept as they are.
    // Since 2026-12-12: reminders go by email only; on the server the email is the account's verified one (never a typed address);
    // the reminder-email consent ticked on Invitation is saved with its time and the Privacy Policy version it was given under.
    const patch = previewPatch(person, stored, {
      busyWeeks: person.busyWeeks, careerGoal: extra?.careerGoal ?? person.careerGoal,
      interests: extra?.interests ?? person.interests, expectations: extra?.expectations ?? person.expectations,
      channels: ["email"],
      ...(server && accountEmail ? { email: accountEmail } : {}),
      ...(stored.emailsAt ? { reminderEmailConsent: { at: stored.emailsAt, policyVersion: PRIVACY_POLICY_VERSION } } : {}),
    })
    const consent = stored.emailsAt ? null : c.consentMissing
    return { patch, consent, problem: consent ?? previewProblem(state.people, person, patch) }
  }, [person, stored, state.people, server, accountEmail])

  const save = useCallback(() => {
    if (!person || !plan || plan.problem) return
    const ok = tryDispatch({ type: "saveProfile", personId: person.id, patch: plan.patch, invite: state.org.inviteCode })
    setFailed(!ok)
    if (ok) clearStaged()
  }, [tryDispatch, person, plan, state.org.inviteCode])
  // Save once. The ref also stops React's development double-run from saving twice.
  useEffect(() => {
    if (saved.current || !person || !plan || plan.problem || missingTimes) return
    saved.current = true
    save()
  }, [person, plan, save, missingTimes])

  // The chosen officer's box in the chart appears once (opacity and scale only; see the stylesheet).
  useEffect(() => {
    if (!role) return
    const card = [...(chart.current?.querySelectorAll<HTMLElement>(".org-card") ?? [])].find(el => el.getAttribute("title") === role.displayName)
    card?.classList.add("is-joined")
    return () => card?.classList.remove("is-joined")
  }, [role])

  const first = useMemo(() => {
    if (!person) return null
    const mine = state.nodes.filter(n => n.ownerId === person.id && n.status !== "done")
    return [...mine].sort((a, b) => (a.clubDeadline ?? "9999-12-31").localeCompare(b.clubDeadline ?? "9999-12-31"))[0] ?? null
  }, [person, state.nodes])

  if (!person) return null
  if (missingTimes) return <Navigate to="/welcome/member/availability" replace />
  const open = () => { if (flow) recordEvent(flow.current.id, "complete"); endWalkthrough("completed"); navigate("/tasks") }
  return <div className="ob-m-page">
    <section className="ob-card ob-m-card">
      <MemberStrip preview={preview} />
      <h1>{server ? c.joinedTitle : c.title}</h1>
      {plan?.problem && <p role="alert" className="ob-m-error" data-testid="save-problem">{fill(c.saveFailed, { problem: plan.problem })}</p>}
      {failed && <p role="alert" className="ob-m-error" data-testid="save-refused">{c.storageFailed} <button type="button" className="btn small" onClick={save}>{c.retry}</button></p>}
      <div ref={chart} className="ob-m-chart" data-testid="join-chart"><OrgChart roles={state.roles} /></div>
      <div className="ob-m-first" data-testid="first-task">
        <h2 className="ob-m-first-h">{c.first}</h2>
        {first
          ? <article className="ob-m-task"><p className="ob-m-task-title">{first.title}</p>{first.clubDeadline && <p className="small muted">{c.due} <time dateTime={first.clubDeadline} data-date={first.clubDeadline}>{fmtLong(first.clubDeadline)}</time></p>}</article>
          : <article className="ob-m-task"><p>{c.empty}</p><p className="small muted">{c.emptyPreview}</p></article>}
      </div>
    </section>
    <StepFooter onBack={plan?.problem ? () => { if (plan.consent) navigate("/welcome/member/invitation"); else flow?.back() } : undefined} onNext={open} label={c.cta} />
  </div>
}
