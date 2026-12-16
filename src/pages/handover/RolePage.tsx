import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { PageHead } from "../../components/Page"
import { useStore } from "../../data/store"
import { useRail } from "../../components/rail/RailContext"
import { isOfficer } from "../../data/permissions"
import { invitationEmailProblem, reusableHandoverCandidate, takingOver, type HandoffAction } from "../../data/handoff"
import { operationalEmail } from "../../lib/operationalEmail"
import { composeUrl } from "../../lib/nudges"
import { validDate } from "../../lib/commands"
import type { DemoState, Node as TaskNode } from "../../data/types"
import { Avatar, Empty } from "../../components/ui"
import { addDays, fmtLong, fmtShort } from "../../lib/dates"
import { commonMeetingSlots } from "../../engine/team"
import { roleDossier, type DossierBlock, type DossierRow } from "../../lib/roleDossier"
import { withSourceNames } from "../../lib/sourceNames"
import {
  currentHandoverStep, handoverBlockers, handoverLeadId, handoverLearning, handoverSteps, mayManageHandover, mayNameSuccessor, myIncomingRoleId,
  successorJoined, visibleHandoverRoleIds, type HandoverStep,
} from "../../lib/handoverSteps"
import { checklistItems, checklistOpen } from "../../lib/handoverChecklist"
import { ClubChecklist } from "./ClubChecklist"
import { ConfirmDialog } from "../../components/workflowLibrary/ConfirmDialog"
import { useServerSession } from "../../server/session"
import "../../styles/fb-12-handover.css"

/** The next officer's reading, cards and half of the one-on-one (W2). Loaded lazily, so the card content never reaches the entry. */
const LearnSteps = lazy(() => import("./LearnSteps"))

const cap = (t: string) => t ? t[0].toUpperCase() + t.slice(1) : t
const firstName = (s: DemoState, id: string | null | undefined) => s.people.find(p => p.id === id)?.name.split(" ")[0]
const fullName = (s: DemoState, id: string | null | undefined) => s.people.find(p => p.id === id)?.name

/**
 * Focus after an action (WCAG 2.4.3): the button pressed often disappears with the state it changed, so `arm()` before the dispatch
 * and the element under `ref` (a status line with tabIndex -1) takes focus once the new state has rendered.
 */
function useFocusAfter<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const armed = useRef(false)
  useEffect(() => {
    if (!armed.current || !ref.current) return
    armed.current = false
    ref.current.focus()
  })
  return [ref, () => { armed.current = true }] as const
}

/** The outgoing officer's open tasks that move to the next officer at the handover (the same set the reducer moves). */
export function tasksThatMove(s: DemoState, roleId: string): TaskNode[] {
  const role = s.roles.find(r => r.id === roleId)
  const r = s.handoffRoles.find(h => h.roleId === roleId)
  if (!role || r?.completed) return []
  const holder = s.people.find(p => p.id === role.holderId)
  const from = holder?.id ?? r?.outgoingId
  return s.nodes.filter(n => !!from && n.ownerId === from && n.status !== "done" && (!!holder || n.fn === role.fn))
}

/**
 * One role's handover as a full page (Juanxi 2026-11-29): the five steps as one vertical list. Only the open step is expanded; done
 * steps reopen read-only. Steps 4 and 5 are the president's; step 1 is open to whoever manages the role (2026-12-12); steps 2–3
 * and the next officer's half of step 4 come from W2's LearnSteps. Every step state comes from src/lib/handoverSteps.ts.
 */
export default function HandoverRolePage({ roleId }: { roleId: string }) {
  const { state } = useStore()
  const act = useAct()
  const role = state.roles.find(r => r.id === roleId)
  const steps = handoverSteps(state, roleId)
  const current = currentHandoverStep(steps)
  // A step the viewer reopened by hand; it only counts while the page is still on the same open step.
  const [manual, setManual] = useState<{ at: number; for: number } | null>(null)
  const [askToSend, setAskToSend] = useState<string | null>(null)
  const open = manual && manual.for === current ? manual.at : current
  const items = useRef<(HTMLLIElement | null)[]>([])
  const seen = useRef(current)
  // After an action (here or in LearnSteps) the open step moves on: bring it into view, without motion when the viewer asks for less.
  useEffect(() => {
    if (seen.current === current) return
    seen.current = current
    const el = items.current[current]
    if (!el) return
    const reduce = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
    el.scrollIntoView?.({ behavior: reduce ? "auto" : "smooth", block: "nearest" })
    const active = document.activeElement
    if (!active || active === document.body || !active.isConnected) el.querySelector<HTMLElement>(".hand-step-head")?.focus({ preventScroll: true })
  }, [current])

  const visible = visibleHandoverRoleIds(state)
  // The board sends a next officer who sees only their own role straight to its page, so for them a board link would only bounce
  // back there: they get Playbook instead (the same rule as the Playbook navigation item).
  const showBoardLink = !(myIncomingRoleId(state) && visible.length === 1)
  const wayBack = showBoardLink ? <Link to="/handoff">All handovers</Link> : <Link to="/playbook">Playbook</Link>
  if (!role) return <><PageHead path="/handoff" title="Handover" /><Empty>This role no longer exists. {wayBack}</Empty></>
  if (!visible.includes(roleId)) return <><PageHead path="/handoff" title={`${role.displayName} handover`} /><Empty>{state.memberSnapshot ? "You do not have access to this handover." : "Only the president and the officers handing over or taking over follow this handover."} {wayBack}</Empty></>

  const r = state.handoffRoles.find(h => h.roleId === roleId)
  const me = state.viewerId
  const incomingId = r?.incomingId ?? null
  const outgoingId = r?.completed ? r.outgoingId : (r?.outgoingId ?? role.holderId)
  const completed = !!r?.completed
  // Juanxi 2026-12-12 (DECISIONS §16): naming, Undo and the invitation are for whoever may manage this handover; steps 4 and 5,
  // leaving the role open and starting a new round on this page stay with the president (isLead).
  const isLead = !!me && handoverLeadId(state, roleId) === me
  const canManage = mayManageHandover(state, roleId)
  const isIncoming = !!incomingId && incomingId === me
  const isOutgoing = !isLead && !!outgoingId && outgoingId === me
  const m = r?.meeting
  const incFirst = firstName(state, incomingId) ?? "The next officer"

  const stateLabel = (x: HandoverStep): string => {
    if (x.done) return "Done"
    if (x.mine) return "Your step"
    if (x.locked) return "Locked"
    const whoId = x.id === "meet" && m?.presidentOn ? incomingId : x.actorIds[0]
    const who = whoId === me ? undefined : firstName(state, whoId)
    return who ? `Waiting on ${who}` : "Waiting"
  }
  const detailOf = (x: HandoverStep, expanded: boolean): string => {
    if (x.id === "name") return completed && !incomingId ? "Left open" : isIncoming ? "You" : fullName(state, incomingId) ?? "Not named yet"
    if (x.id === "meet") return meetingDoneLine() ?? (m?.presidentOn ? (isIncoming ? "Waiting for your confirmation" : `Waiting for ${incFirst}'s confirmation`) : m?.on ? `Planned for ${fmtShort(m.on)}` : "No day planned")
    if (x.id === "handover") {
      const verb = incomingId ? "Handed over" : "Left open"
      return completed ? (r?.completedOn ? `${verb} on ${fmtShort(r.completedOn)}` : verb) : "Not yet"
    }
    // Reading and cards: after the handover the counts no longer matter (practice in Rules → Study may untick); while the next
    // officer works on the open step, its live count inside the step is the only one shown.
    if (completed) return "Done before the handover"
    if (isIncoming && expanded && !x.done) return ""
    return cap(x.detail)
  }
  function meetingDoneLine() {
    if (!m?.presidentOn || !m.incomingOn) return completed && !m?.presidentOn ? "Done" : null
    return `Talked on ${fmtShort(m.presidentOn)}`
  }
  // The lead may look ahead to steps 4 and 5 once a next officer is named: plan the day, see what will move and why it waits.
  const canOpen = (x: HandoverStep) => x.done || !x.locked || (isLead && steps[0].done && !completed && (x.id === "meet" || x.id === "handover"))
  const toggle = (i: number) => setManual({ at: open === i ? -1 : i, for: current })

  const learn = (step: "read" | "cards" | "meetIncoming", readOnly = false) =>
    <Suspense fallback={<p className="small muted">Loading…</p>}><LearnSteps roleId={roleId} step={step} readOnly={readOnly} /></Suspense>
  // A done step (and every step after the handover) reopens read-only: nothing there can undo it.
  const bodies: Record<HandoverStep["id"], (x: HandoverStep) => ReactNode> = {
    name: () => <NameStep roleId={roleId} isLead={isLead} canManage={canManage} onNamed={() => setAskToSend(roleId)} />,
    read: x => isIncoming ? learn("read", x.done) : <LearnStatus roleId={roleId} kind="read" />,
    cards: x => isIncoming ? learn("cards", x.done) : <LearnStatus roleId={roleId} kind="cards" />,
    // Both halves of step 4 place the club checklist themselves: before the step's action, as the one-on-one's outline.
    meet: () => isIncoming ? learn("meetIncoming") : <MeetStep roleId={roleId} isLead={isLead} locked={steps[3].locked} />,
    handover: () => <HandoverStepBody roleId={roleId} isLead={isLead} />,
  }

  return <div className="hand-page" data-testid="handover-role">
    {showBoardLink && <Link className="hand-back small" to="/handoff">All handovers</Link>}
    <PageHead path="/handoff" title={`${role.displayName} handover`} />
    <p className="hand-who" data-testid="handoff-who">
      <span aria-hidden="true"><Avatar name={fullName(state, outgoingId)} /></span><span>{fullName(state, outgoingId) ?? "Open role"}</span>
      <svg viewBox="0 0 40 12" aria-hidden="true"><path d="M2 6h32M28 1l6 5-6 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
      <span className="sr-only">to</span>
      <span aria-hidden="true"><Avatar name={fullName(state, incomingId)} /></span><span>{fullName(state, incomingId) ?? "Next officer not named yet"}</span>
    </p>
    {completed && <p className="good-text" data-testid="handed-over">{incomingId ? `Handed over to ${fullName(state, incomingId)}` : "Left open"}{r?.completedOn ? ` on ${fmtLong(r.completedOn)}` : ""}.</p>}
    {/* A finished round stays in handoffHistory; the lead starts the next one here (startRole). */}
    {/* The invitation for a new next officer sits right under who takes over, so the lead sees it as soon as they name someone. */}
    {canManage && !completed && (state.memberSnapshot
      ? <HostedInvitePanel key={roleId} roleId={roleId} askToSend={askToSend === roleId} closePrompt={() => setAskToSend(null)} />
      : <InvitePanel roleId={roleId} />)}
    {completed && isLead && <div className="action-row"><button type="button" className="btn small" data-testid="start-new-handover" onClick={() => act({ kind: "startRole", roleId })}>Start a new handover</button></div>}
    {isOutgoing && !completed && <div className="hand-note" data-testid="outgoing-note">
      <p>{incomingId ? `${incFirst} is on step ${current + 1} of 5.` : "No next officer is named yet."}</p>
      <Link className="btn small" to="/playbook">Leave tips in Playbook</Link>
    </div>}

    <ol className="hand-steps" aria-label="Five steps">
      {steps.map((x, i) => {
        const tone = x.done ? "done" : x.mine ? "mine" : x.locked ? "locked" : "waiting"
        const expanded = open === i && canOpen(x)
        const head = <>
          <span className="hand-step-n" aria-hidden="true">{x.done ? <svg viewBox="0 0 16 16" focusable="false"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg> : i + 1}</span>
          <span className="hand-step-title"><span className="sr-only">Step {i + 1}: </span>{x.title}</span>
          <span className="hand-step-state" data-testid={`step-state-${x.id}`}>{stateLabel(x)}</span>
          <span className="hand-step-detail">{detailOf(x, expanded)}</span>
        </>
        return <li key={x.id} ref={el => { items.current[i] = el }} className="hand-step" data-tone={tone} data-open={expanded ? "true" : undefined} data-testid={`step-${x.id}`}>
          <h2 className="hand-step-h">{canOpen(x)
            ? <button type="button" className="hand-step-head" aria-expanded={expanded} aria-controls={`hand-body-${x.id}`} onClick={() => toggle(i)}>{head}</button>
            : <span className="hand-step-head">{head}</span>}</h2>
          {expanded && <div className="hand-step-body" id={`hand-body-${x.id}`}>{bodies[x.id](x)}</div>}
        </li>
      })}
    </ol>


    {(isLead || isOutgoing || isIncoming) && <AboutRole roleId={roleId} />}
  </div>
}

const useAct = () => { const { dispatch } = useStore(); return (action: HandoffAction) => dispatch({ type: "handoffAction", action }) }

/** Step 1: the lead names the next officer (a new person or someone already in the club), changes them, or leaves the role open. */
function NameStep({ roleId, isLead, canManage, onNamed }: { roleId: string; isLead: boolean; canManage: boolean; onNamed: () => void }) {
  const { state, confirmDispatch } = useStore(); const act = useAct()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [who, setWho] = useState("new"), [name, setName] = useState(""), [email, setEmail] = useState(""), [leaving, setLeaving] = useState(false)
  const role = state.roles.find(x => x.id === roleId)!
  const r = state.handoffRoles.find(h => h.roleId === roleId)
  const incoming = fullName(state, r?.incomingId)
  const leadFirst = firstName(state, handoverLeadId(state, roleId)) ?? "the president"
  // A role left open can still be handed to someone later: the lead names them here, which opens a new round (B5).
  if (r?.completed && (r.incomingId || !canManage)) return <p className="small">{r.incomingId ? <>Handed to <b>{incoming}</b>.</> : "Left open."}</p>
  if (r?.incomingId) return <>
    <p className="small">Next officer: <b>{incoming}</b>.</p>
    {/* Undo (Juanxi 2026-12-12) takes the choice back until the new next officer has joined; the hosted panel has its own. */}
    {canManage && !state.memberSnapshot && !successorJoined(state, roleId) && <div className="action-row"><button type="button" className="btn small" data-testid="handover-undo" onClick={() => act({ kind: "clearIncoming", roleId })}>Undo</button></div>}
  </>
  const presidentId = state.roles.find(x => x.fn === "president")?.holderId
  // Nobody is offered themself (mayNameSuccessor), nor the president. Someone already named for another open handover is not
  // offered either: the reducer refuses a second role for them (takingOver).
  const canNameNew = mayNameSuccessor(state, roleId, null)
  const choices = state.people.filter(p => p.id !== r?.outgoingId && p.id !== role.holderId && !p.incomingFor && p.id !== presidentId && !takingOver(state, p.id, roleId) && mayNameSuccessor(state, roleId, p.id))
  if (!canNameNew && !choices.length) return <p className="small muted">Waiting on {leadFirst} to name the next officer.</p>
  const pick = !canNameNew && who === "new" ? choices[0].id : who
  const typed = name.trim()
  const typedEmail = email.trim()
  const reusable = state.memberSnapshot && reusableHandoverCandidate(state, roleId, typed, typedEmail)
  const taken = pick === "new" && !!typed && !reusable && state.people.some(p => p.name.toLowerCase() === typed.toLowerCase())
  const emailProblem = pick === "new" && typedEmail ? (state.memberSnapshot && !operationalEmail(typedEmail)
    ? "Enter a real email address." : reusable ? null : invitationEmailProblem(state, typedEmail)) : null
  const ready = pick === "new" ? !!typed && !taken && !emailProblem && (!state.memberSnapshot || !!typedEmail) : choices.some(p => p.id === pick)
  const vacated = pick !== "new" ? state.roles.find(x => x.holderId === pick && x.id !== roleId) : undefined
  // The President role always keeps a holder, and a role nobody holds is already open.
  const canLeaveOpen = isLead && role.fn !== "president" && !!role.holderId
  const nameSuccessor = async () => {
    if (!ready || saving) return
    const action: HandoffAction = { kind: "setIncoming", roleId, successor: pick === "new"
      ? { kind: "new", name: typed, ...(typedEmail ? { email: typedEmail } : {}) }
      : { kind: "existing", personId: pick } }
    if (!state.memberSnapshot) { act(action); return }
    setSaving(true)
    setFailed(false)
    const saved = await confirmDispatch({ type: "handoffAction", action })
    setSaving(false)
    setFailed(!saved)
    if (saved && pick === "new") onNamed()
  }
  return <form className="form-stack" onSubmit={e => { e.preventDefault(); void nameSuccessor() }}>
    <label className="field"><span>Who takes over?</span><select value={pick} onChange={e => setWho(e.target.value)}>
      {canNameNew && <option value="new">A new person</option>}
      {choices.map(p => <option key={p.id} value={p.id}>{p.name} · {isOfficer(p) ? state.roles.find(x => x.id === p.roleId)?.displayName ?? "officer" : "former officer"}</option>)}
    </select></label>
    {pick === "new" && <label className="field"><span>Their name</span><input name="incoming-name" maxLength={80} autoComplete="off" value={name} onChange={e => setName(e.target.value)} /></label>}
    {/* The email is for the invitation (Juanxi 2026-12-01). The screen log never reads text fields, and the action log keeps only whether one was given. */}
    {pick === "new" && <label className="field"><span>Email</span><input name="incoming-email" type="email" required={state.memberSnapshot} inputMode="email" maxLength={254} autoComplete="off" value={email} aria-invalid={emailProblem ? true : undefined} aria-describedby={emailProblem ? "hand-email-problem" : undefined} onChange={e => setEmail(e.target.value)} /></label>}
    {emailProblem && <p className="small warn-text" id="hand-email-problem">{emailProblem}</p>}
    {taken && <p className="small warn-text">Someone in the club already has this name. Choose them from the list.</p>}
    {failed && <p role="alert" className="small late-text">Could not save the nomination. Try again.</p>}
    {vacated && <p className="small warn-text">{vacated.displayName} will be open until someone takes it.</p>}
    <div className="action-row">
      <button type="submit" className="btn btn-primary" disabled={!ready || saving}>Name</button>
      {canLeaveOpen && !leaving && <button type="button" className="btn btn-quiet" onClick={() => setLeaving(true)}>Leave the role open</button>}
    </div>
    {leaving && <div className="hand-confirm" role="group" aria-label="Leave the role open">
      <p className="small">{role.displayName} will have no officer, and its open tasks will have no owner.</p>
      <div className="action-row">
        <button type="button" className="btn" onClick={() => act({ kind: "complete", roleId, successor: { kind: "vacant" } })}>Leave it open</button>
        <button type="button" className="btn btn-quiet" onClick={() => setLeaving(false)}>Cancel</button>
      </div>
    </div>}
  </form>
}

/**
 * The invitation for a new next officer (Juanxi 2026-12-01): a Gmail draft to their email with the club's join link for them
 * (`/join?invite=<club code>&person=<id>`, the same link the founder's Invite screen shares), which opens the member welcome
 * pages where they confirm their name and email and set their reminders. Platypus sends no email itself: the lead sends the draft.
 * In the demo build everything lives in one browser, so the link opens their welcome page in this browser only. On the server the
 * link opens the club's open seats with theirs chosen, and they sign in with their own email.
 */
function InvitePanel({ roleId }: { roleId: string }) {
  const { state, tryDispatch } = useStore()
  const server = !!useServerSession()
  const [copied, setCopied] = useState<"yes" | "no" | null>(null)
  const [draftRecipient, setDraftRecipient] = useState<string | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const r = state.handoffRoles.find(h => h.roleId === roleId)
  const p = state.people.find(x => x.id === r?.incomingId)
  if (!p || p.incomingFor !== roleId) return null
  const role = state.roles.find(x => x.id === roleId)?.displayName ?? "a role"
  const first = p.name.split(" ")[0]
  const lead = firstName(state, handoverLeadId(state, roleId)) ?? ""
  const link = `${window.location.origin}${window.location.pathname}#/join?invite=${encodeURIComponent(state.org.inviteCode)}&person=${encodeURIComponent(p.id)}`
  const subject = `Join ${state.org.name} on Platypus`
  const linkNote = server ? `Anyone with this link can join ${state.org.name}. Send it only to ${first}.` : "Works only in the browser where the club was set up."
  const body = server
    ? `Hi ${first},\n\nHere is your link to join ${state.org.name} on Platypus as the next ${role}. Open it, check that your position is chosen and sign in with your own email.\n${link}\n\n${lead}`
    : `Hi ${first},\n\nThis is a handover demo link for ${role} in ${state.org.name}. ${linkNote}\n${link}\n\n${lead}`
  const confirmedOn = p.invitationConfirmedOn && validDate(p.invitationConfirmedOn) ? p.invitationConfirmedOn : null
  const legacyOn = p.invitedOn && validDate(p.invitedOn) ? p.invitedOn : null
  const copy = () => {
    const done = (ok: boolean) => setCopied(ok ? "yes" : "no")
    try { navigator.clipboard.writeText(link).then(() => done(true), () => done(false)) } catch { done(false) }
  }
  if (p.setupCompletedOn) return <p className="small good-text" data-testid="invite-status">{server ? `${first} completed setup.` : `${first} completed setup in this browser.`}</p>
  return <div className="hand-invite" data-testid="handover-invite">
    <p className="small" role="status" data-testid="invite-status">{confirmedOn ? `You reported sending the invitation on ${fmtShort(confirmedOn)}.`
      : draftRecipient === p.id ? "Gmail draft requested. Confirm here after you send it."
      : legacyOn ? `Gmail draft requested on ${fmtShort(legacyOn)}. Delivery is unconfirmed.` : `Prepare an invitation for ${first}.`}</p>
    <p className="small muted">{linkNote}</p>
    <div className="action-row">
      <a className="btn small btn-primary" href={composeUrl("email", body, subject, p.email)} target="_blank" rel="noopener noreferrer" onClick={() => setDraftRecipient(p.id)}>Open Gmail draft</a>
      <button type="button" className="btn small" onClick={copy}>{copied === "yes" ? "Copied" : "Copy link"}</button>
      <button type="button" className="btn small" disabled={confirmedOn === state.today} onClick={() => {
        setSaveFailed(!tryDispatch({ type: "handoffAction", action: { kind: "invite", roleId } }))
      }}>I sent the invitation</button>
    </div>
    {saveFailed && <p role="alert" className="small late-text">Could not record your confirmation. Try again.</p>}
    {copied === "no" && <p className="small" data-testid="invite-link">Copy this link: <span className="hand-invite-link">{link}</span></p>}
  </div>
}

/** Confirm mail only after the server has saved the nominee and their invitation. */
function HostedInvitePanel({ roleId, askToSend, closePrompt }: { roleId: string; askToSend: boolean; closePrompt: () => void }) {
  const { state, confirmDispatch } = useStore()
  const mail = useServerSession()?.handoverMail
  const [showPrompt, setShowPrompt] = useState(false)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<"yes" | "no" | null>(null)
  const [status, setStatus] = useState<{ personId: string; text: string } | null>(null)
  const [draftFallback, setDraftFallback] = useState(false)
  const record = state.handoffRoles.find(entry => entry.roleId === roleId)
  const person = state.people.find(entry => entry.id === record?.incomingId)
  if (!record || !person) return null
  const pending = person.incomingFor === roleId && !person.setupCompletedOn
  const joined = successorJoined(state, roleId)
  const link = record.inviteCode
    ? `${window.location.origin}${window.location.pathname}#/join?${new URLSearchParams({ invite: record.inviteCode, person: person.id })}`
    : null
  // The fallback when Platypus cannot send (email paused, or the send failed): a Gmail draft with the same targeted link.
  const address = operationalEmail(person.email)
  const draft = link && address ? composeUrl("email",
    `Hi ${person.name.split(" ")[0]},\n\nYou are taking over as ${state.roles.find(role => role.id === roleId)?.displayName ?? "an officer"} in ${state.org.name}. Sign in with this email address to join the club and open your handover:\n${link}`,
    `Join ${state.org.name} on Platypus`, address) : null
  const openDraft = () => { if (draft) window.open(draft, "_blank", "noopener,noreferrer") }
  const act = async (kind: "prepareInvite" | "clearIncoming") => {
    setBusy(true)
    const action: HandoffAction = kind === "prepareInvite" ? { kind, roleId, expectedIncomingId: person.id }
      : { kind, roleId, expectedIncomingId: person.id, expectedNominationVersion: record.nominationVersion }
    const saved = await confirmDispatch({ type: "handoffAction", action })
    setBusy(false)
    if (!saved) setStatus({ personId: person.id, text: "The handover could not be saved. Try again." })
    else if (kind === "clearIncoming") { closePrompt(); setShowPrompt(false); setStatus(null); setCopied(null) }
  }
  const copy = async () => {
    if (!link) return
    try { await navigator.clipboard.writeText(link); setCopied("yes") } catch { setCopied("no") }
  }
  const close = () => { if (!busy) { closePrompt(); setShowPrompt(false) } }
  const send = async () => {
    if (!mail?.canSendHandoverInvite || busy) return
    setBusy(true)
    const result = await mail.sendHandoverInvite(roleId, person.id)
    setBusy(false)
    setShowPrompt(false)
    closePrompt()
    const message = result === "accepted" ? "The mail service accepted the handover invitation."
      : result === "not_allowed" ? "Platypus could not send to this address. Send it from a Gmail draft or copy the invitation link."
      : "Platypus could not confirm a new send. Send it from a Gmail draft, copy the invitation link, or try again later."
    setDraftFallback(result !== "accepted")
    setStatus({ personId: person.id, text: message })
  }
  return <div className="hand-invite" data-testid="handover-invite">
    {status?.personId === person.id && <p className="small" role="status">{status.text}</p>}
    {person.incomingFor === roleId && person.setupCompletedOn && <p className="small good-text">{person.name} finished officer setup.</p>}
    <div className="action-row">
      {pending && link && mail?.canSendHandoverInvite && <button type="button" className="btn small btn-primary" disabled={busy} onClick={() => setShowPrompt(true)}>Send invitation</button>}
      {pending && draft && (draftFallback || !mail?.canSendHandoverInvite) && <a className="btn small" href={draft} target="_blank" rel="noopener noreferrer" data-log-name="handover-invite-email">Open Gmail draft</a>}
      {pending && link && <button type="button" className="btn small" disabled={busy} onClick={() => void copy()}>{copied === "yes" ? "Copied" : "Copy link"}</button>}
      {pending && !link && operationalEmail(person.email) && <button type="button" className="btn small" disabled={busy} onClick={() => void act("prepareInvite")}>Create invitation link</button>}
      {/* Undo stays until the new next officer has joined (Juanxi 2026-12-12); the server refuses it after that too. */}
      {!joined && <button type="button" className="btn small" data-testid="handover-undo" disabled={busy} onClick={() => void act("clearIncoming")}>Undo</button>}
    </div>
    {copied === "no" && link && <p className="small">Copy this link: <span className="hand-invite-link">{link}</span></p>}
    {/* The owner's wording (2026-12-12): "Send email invitation to {name}?" with Send and Cancel. Platypus sends it itself; while
        email is paused the same question opens a Gmail draft instead. */}
    {pending && link && (showPrompt || askToSend) && <ConfirmDialog
      title={`Send email invitation to ${person.name}?`}
      message={mail?.canSendHandoverInvite
        ? `Platypus will email ${person.name} a link to join the club and open this handover.`
        : draft ? "Platypus can't send email right now. Send opens a Gmail draft with the invitation."
        : "Platypus can't send email right now. Copy the link to share the invitation yourself."}
      confirmLabel={mail?.canSendHandoverInvite || draft ? "Send" : "Copy link"}
      cancelLabel="Cancel"
      busy={busy}
      onConfirm={() => {
        if (mail?.canSendHandoverInvite) void send()
        else if (draft) { openDraft(); close() }
        else void copy().then(close)
      }}
      onCancel={close}
    />}
  </div>
}

/** Steps 2–3 for anyone but the next officer: one read-only line. */
function LearnStatus({ roleId, kind }: { roleId: string; kind: "read" | "cards" }) {
  const { state } = useStore()
  const r = state.handoffRoles.find(h => h.roleId === roleId)
  if (r?.completed) return <p className="small muted">Done before the handover.</p>
  const who = firstName(state, r?.incomingId) ?? "The next officer"
  const l = handoverLearning(state, r?.incomingId ?? null)
  return <p className="small muted" data-testid={`learn-status-${kind}`}>{kind === "read" ? `${who} has read ${l.read} of ${l.readings} documents.` : `${who} knows ${l.cards} of ${l.required} rule cards.`}</p>
}

/**
 * Step 4 for the lead: an optional day (days when both have shared free time come first, else any date from today) and
 * "We talked", allowed only once steps 1–3 are done. The next officer's half is LearnSteps "meetIncoming".
 * The club checklist ("Go through these together") is the conversation's outline, so it comes after the day and before
 * "We talked" (HANDOVER_CHECKLIST_CONTRACT.md §4); ClubChecklist itself decides whether this viewer sees it.
 */
function MeetStep({ roleId, isLead, locked }: { roleId: string; isLead: boolean; locked: boolean }) {
  const { state } = useStore(); const act = useAct()
  const [day, setDay] = useState("")
  // After Plan, a suggested day, Clear the day or We talked, focus goes to the step's status line (the pressed button is gone).
  const [status, focusStatus] = useFocusAfter<HTMLParagraphElement>()
  const run = (action: HandoffAction) => { focusStatus(); act(action) }
  const r = state.handoffRoles.find(h => h.roleId === roleId)
  const m = r?.meeting
  const leadId = handoverLeadId(state, roleId)
  const incFirst = firstName(state, r?.incomingId) ?? "the next officer"
  const leadFirst = firstName(state, leadId) ?? "The president"
  const list = <ClubChecklist roleId={roleId} />
  // Done, and after the handover, step 4 still shows the club checklist (still tickable): it is where the list lives.
  if (m?.presidentOn && m.incomingOn) return <><p className="small" ref={status} tabIndex={-1} data-testid="meet-status">Talked on {fmtShort(m.presidentOn)}; {incFirst} confirmed on {fmtShort(m.incomingOn)}.</p>{list}</>
  if (r?.completed) return <><p className="small muted">Done before the handover.</p>{list}</>
  if (!isLead) return <>{(m?.presidentOn || m?.on) && <p className="small muted">{m?.presidentOn ? `${leadFirst} marked it done; waiting for ${incFirst} to confirm.` : `Planned for ${fmtLong(m!.on!)}.`}</p>}{list}</>
  if (m?.presidentOn) return <><p className="small muted" ref={status} tabIndex={-1} data-testid="meet-status">You marked it done on {fmtShort(m.presidentOn)}. Waiting for {incFirst} to confirm.</p>{list}</>
  const ids = [leadId, r?.incomingId].filter((id): id is string => !!id)
  const suggested = ids.length === 2 ? Array.from({ length: 14 }, (_, i) => addDays(state.today, i))
    .map(date => ({ date, slot: commonMeetingSlots(state, ids, date, 30).slots[0] })).filter(x => !!x.slot).slice(0, 3) : []
  return <div className="form-stack">
    <p className="small" ref={status} tabIndex={-1} data-testid="meet-status">{m?.on ? <>Planned for <b>{fmtLong(m.on)}</b>.</> : "No day planned yet."}</p>
    {m?.on ? <div className="action-row"><button type="button" className="btn small btn-quiet" onClick={() => run({ kind: "meetPlan", roleId, on: null })}>Clear the day</button></div>
      : <>
        {suggested.length > 0 && <div className="hand-days" role="group" aria-label="Days you are both free">
          <span className="small muted">Both free:</span>
          {suggested.map(x => <button key={x.date} type="button" className="btn small" onClick={() => run({ kind: "meetPlan", roleId, on: x.date })}>{fmtLong(x.date)} · {x.slot.from}</button>)}
        </div>}
        <form className="hand-day-form" onSubmit={e => { e.preventDefault(); if (day >= state.today) run({ kind: "meetPlan", roleId, on: day }) }}>
          <label className="field"><span>Plan a day (optional)</span><input type="date" min={state.today} value={day} onChange={e => setDay(e.target.value)} /></label>
          <button type="submit" className="btn small" disabled={!day || day < state.today}>Plan</button>
        </form>
      </>}
    {list}
    <div className="action-row">
      <button type="button" className="btn btn-primary" disabled={locked} aria-describedby={locked ? "hand-meet-wait" : undefined} onClick={() => run({ kind: "meetDone", roleId })}>We talked</button>
    </div>
    {locked && <p className="small muted" id="hand-meet-wait">Opens after the readings.</p>}
  </div>
}

/** How many of the moving tasks step 5 lists by name; the rest is a count. */
const SHOWN_TASKS = 5
/** Step 5: what moves to the next officer, and "Confirm the handover", disabled with the blockers listed under it. */
function HandoverStepBody({ roleId, isLead }: { roleId: string; isLead: boolean }) {
  const { state } = useStore(); const act = useAct()
  // After "Confirm the handover" the button is gone: focus goes to the line saying it is done.
  const [doneLine, focusDone] = useFocusAfter<HTMLParagraphElement>()
  const r = state.handoffRoles.find(h => h.roleId === roleId)
  const incFirst = firstName(state, r?.incomingId) ?? "the next officer"
  if (r?.completed) return <p className="small" ref={doneLine} tabIndex={-1} data-testid="handover-done">{r.incomingId ? `Handed over to ${fullName(state, r.incomingId)}` : "Left open"}{r.completedOn ? ` on ${fmtLong(r.completedOn)}` : ""}.</p>
  const leadFirst = firstName(state, handoverLeadId(state, roleId)) ?? "The president"
  if (!isLead) return <p className="small muted">Waiting on {leadFirst}.</p>
  const role = state.roles.find(x => x.id === roleId)!
  const outFirst = firstName(state, r?.outgoingId ?? role.holderId) ?? "The outgoing officer"
  const moving = tasksThatMove(state, roleId)
  const blockers = handoverBlockers(state, roleId)
  const openItems = checklistOpen({ checklist: checklistItems(state, roleId) }).length
  return <div className="form-stack">
    <p className="small">{moving.length ? `${moving.length} open task${moving.length === 1 ? "" : "s"} move${moving.length === 1 ? "s" : ""} from ${outFirst} to ${incFirst}${moving.length > SHOWN_TASKS ? `, including:` : ":"}` : `${outFirst} has no open tasks to move.`}</p>
    {moving.length > 0 && <ul className="hand-tasks small" data-testid="tasks-that-move">{moving.slice(0, SHOWN_TASKS).map(n => {
      const event = state.events.find(e => e.id === n.eventId)?.name
      return <li key={n.id}><Link to={`/tasks?node=${encodeURIComponent(n.id)}`}>{n.title}</Link>{event && <span className="muted"> · {event}</span>}</li>
    })}</ul>}
    {moving.length > SHOWN_TASKS && <p className="small muted" data-testid="tasks-that-move-more">and {moving.length - SHOWN_TASKS} more</p>}
    {/* The club checklist never blocks the handover (handoverBlockers does not read it): a reminder, not a gate. */}
    {/* "You can still confirm" only when nothing else blocks the handover; otherwise the blockers below say why it waits. */}
    {openItems > 0 && <p className="small muted" data-testid="club-checklist-open">{openItems} club item{openItems === 1 ? " is" : "s are"} not ticked yet.</p>}
    <div className="action-row">
      <button type="button" className="btn btn-primary" disabled={blockers.length > 0} aria-describedby={blockers.length ? "hand-blockers" : undefined} onClick={() => { focusDone(); act({ kind: "complete", roleId }) }}>Confirm the handover</button>
    </div>
    {blockers.length > 0 && <ul className="hand-blockers small" id="hand-blockers" data-testid="handover-blockers">{blockers.map(b => <li key={b}>{b}</li>)}</ul>}
  </div>
}

const DOSSIER_BLOCKS: { key: DossierBlock; label: string }[] = [
  { key: "calendar", label: "Calendar" }, { key: "inFlight", label: "In flight" }, { key: "people", label: "People" }, { key: "lessons", label: "Lessons" },
]
/** "About this role": the role dossier from the club's own records, closed by default and out of the steps. */
function AboutRole({ roleId }: { roleId: string }) {
  const { state } = useStore()
  const rail = useRail()
  const [opened, setOpened] = useState(false)
  const role = state.roles.find(r => r.id === roleId)
  const openRow = (row: DossierRow) => row.contactId ? <button type="button" className="row-btn" onClick={() => rail.show({ kind: "partner", id: row.contactId! })}>{withSourceNames(row.text)}</button>
    : row.nodeId ? <Link to={`/tasks?node=${encodeURIComponent(row.nodeId)}`}>{withSourceNames(row.text)}</Link> : <span>{withSourceNames(row.text)}</span>
  // The dossier is worked out only once the disclosure opens, so a closed one costs nothing and adds no words.
  const d = opened ? roleDossier(state, roleId) : null
  return <details className="hand-about" data-testid="role-dossier" onToggle={e => setOpened((e.currentTarget as HTMLDetailsElement).open)}>
    <summary>About this role</summary>
    {d && <div className="hand-about-body">
      {!!role?.formerNames?.length && <p className="small muted" data-testid="former-names">Formerly {role.formerNames.map(n => `${n.name} (until ${fmtShort(n.until)})`).join(", ")}</p>}
      {DOSSIER_BLOCKS.map(({ key, label }) => <div key={key} data-testid={`dossier-${key}`}>
        <p className="small"><b>{label}</b> <span className="muted">{d.blocks[key].length}</span></p>
        {d.blocks[key].length ? <ul className="small">{d.blocks[key].slice(0, 6).map(row => <li key={row.id}>{openRow(row)}</li>)}</ul>
          : <p className="small muted">{key === "lessons" ? "Nothing recorded yet." : key === "people" ? "No contacts owned by this role." : "None."}</p>}
        {d.blocks[key].length > 6 && <p className="small muted">and {d.blocks[key].length - 6} more</p>}
      </div>)}
    </div>}
  </details>
}
