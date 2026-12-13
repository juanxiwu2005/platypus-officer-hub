import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { PageHead } from "../../components/Page"
import { useStore } from "../../data/store"
import { useRail } from "../../components/rail/RailContext"
import { isOfficer } from "../../data/permissions"
import { invitableEmail, invitationEmailProblem, takingOver, type HandoffAction } from "../../data/handoff"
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
  visibleHandoverRoleIds, type HandoverStep,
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
 * steps reopen read-only. Steps 4 and 5 are the president's; step 1 is also open to whoever manages the role (2026-12-12); steps 2–3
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
  // Set right after a new next officer with an email is named, so the invitation panel asks whether Platypus should email them.
  const [askInvite, setAskInvite] = useState(false)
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
  if (!visible.includes(roleId)) return <><PageHead path="/handoff" title={`${role.displayName} handover`} /><Empty>Only the president and the officers handing over or taking over follow this handover. {wayBack}</Empty></>

  const r = state.handoffRoles.find(h => h.roleId === roleId)
  const me = state.viewerId
  const leadId = handoverLeadId(state, roleId)
  const incomingId = r?.incomingId ?? null
  const outgoingId = r?.completed ? r.outgoingId : (r?.outgoingId ?? role.holderId)
  const completed = !!r?.completed
  const isLead = !!leadId && leadId === me
  // Who may name, undo and invite (Juanxi 2026-12-12): the president for every role, anyone else for their own role and the roles of
  // their team or under them, nobody but the president for the President role. Steps 4 and 5 stay with the president (isLead).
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
    name: () => <NameStep roleId={roleId} isLead={isLead} canManage={canManage} onNamed={() => setAskInvite(true)} />,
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
    {canManage && !completed && <InvitePanel roleId={roleId} ask={askInvite} onAsked={() => setAskInvite(false)} />}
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

/**
 * Step 1: someone who manages this handover (mayManageHandover) names the next officer, a new person or someone already in the club,
 * takes the choice back with Undo, or (the president only) leaves the role open. On the server, naming waits for the server's yes
 * so the invitation email that follows is about a saved choice.
 */
function NameStep({ roleId, isLead, canManage, onNamed }: { roleId: string; isLead: boolean; canManage: boolean; onNamed: () => void }) {
  const { state, serverBacked, confirmDispatch, tryDispatch } = useStore(); const act = useAct()
  const session = useServerSession()
  const [who, setWho] = useState("new"), [name, setName] = useState(""), [email, setEmail] = useState(""), [leaving, setLeaving] = useState(false)
  const [saving, setSaving] = useState(false), [failed, setFailed] = useState(false), [confirmUndo, setConfirmUndo] = useState(false)
  const role = state.roles.find(x => x.id === roleId)!
  const r = state.handoffRoles.find(h => h.roleId === roleId)
  const incoming = fullName(state, r?.incomingId)
  const leadFirst = firstName(state, handoverLeadId(state, roleId)) ?? "the president"
  // A role left open can still be handed to someone later: the lead names them here, which opens a new round (B5).
  if (r?.completed && (r.incomingId || !isLead)) return <p className="small">{r.incomingId ? <>Handed to <b>{incoming}</b>.</> : "Left open."}</p>
  if (r?.incomingId) {
    const named = state.people.find(p => p.id === r.incomingId)
    const undo = () => { setConfirmUndo(false); act({ kind: "clearIncoming", roleId }) }
    return <>
      <p className="small">Next officer: <b>{incoming}</b>.</p>
      {/* Once a new next officer has joined with their own account, Undo is gone: their seat belongs to that account. */}
      {canManage && !(named?.incomingFor === roleId && named.setupCompletedOn) && <div className="action-row">
        <button type="button" className="btn small" data-testid="handover-undo" onClick={() => named?.invitationConfirmedOn ? setConfirmUndo(true) : undo()}>Undo</button>
      </div>}
      {confirmUndo && <ConfirmDialog title={`Take ${incoming} off this handover?`} confirmLabel="Undo" onConfirm={undo} onCancel={() => setConfirmUndo(false)}
        message={`The link in the invitation already sent to ${named?.name.split(" ")[0] ?? "them"} stops working. If you name them again, send them the new invitation.`} />}
    </>
  }
  const presidentId = state.roles.find(x => x.fn === "president")?.holderId
  // Nobody is offered themself, and the President role is named only by the president. Someone already named for another open
  // handover is not offered either: the reducer refuses a second role for them (takingOver).
  const canNameNew = mayNameSuccessor(state, roleId, null)
  const choices = state.people.filter(p => p.id !== r?.outgoingId && p.id !== role.holderId && !p.incomingFor && p.id !== presidentId && !takingOver(state, p.id, roleId) && mayNameSuccessor(state, roleId, p.id))
  if (!canNameNew && !choices.length) return <p className="small muted">Waiting on {leadFirst} to name the next officer.</p>
  const pick = !canNameNew && who === "new" ? choices[0].id : who
  const typed = name.trim()
  const taken = pick === "new" && !!typed && state.people.some(p => p.name.toLowerCase() === typed.toLowerCase())
  const typedEmail = email.trim()
  const emailProblem = pick === "new" && typedEmail ? invitationEmailProblem(state, typedEmail) : null
  const ready = !saving && (pick === "new" ? !!typed && !taken && !emailProblem : choices.some(p => p.id === pick))
  const vacated = pick !== "new" ? state.roles.find(x => x.holderId === pick && x.id !== roleId) : undefined
  // The President role always keeps a holder, and a role nobody holds is already open.
  const canLeaveOpen = isLead && role.fn !== "president" && !!role.holderId
  const submit = async () => {
    const action = { type: "handoffAction" as const, action: { kind: "setIncoming" as const, roleId, successor: pick === "new" ? { kind: "new" as const, name: typed, ...(typedEmail ? { email: typedEmail } : {}) } : { kind: "existing" as const, personId: pick } } }
    setSaving(true); setFailed(false)
    const accepted = serverBacked ? await confirmDispatch(action) : tryDispatch(action)
    setSaving(false)
    if (!accepted) { setFailed(true); return }
    setName(""); setEmail("")
    // A new person with a real address gets the question at once: should Platypus email them their join link?
    if (pick === "new" && invitableEmail(typedEmail) && session?.handoverInvite?.available) onNamed()
  }
  return <form className="form-stack" onSubmit={e => { e.preventDefault(); if (ready) void submit() }}>
    <label className="field"><span>Who takes over?</span><select value={pick} onChange={e => setWho(e.target.value)}>
      {canNameNew && <option value="new">A new person</option>}
      {choices.map(p => <option key={p.id} value={p.id}>{p.name} · {isOfficer(p) ? state.roles.find(x => x.id === p.roleId)?.displayName ?? "officer" : "former officer"}</option>)}
    </select></label>
    {pick === "new" && <label className="field"><span>Their name</span><input name="incoming-name" maxLength={80} autoComplete="off" value={name} onChange={e => setName(e.target.value)} /></label>}
    {/* The email is for the invitation (Juanxi 2026-12-01). The screen log never reads text fields, and the action log keeps only whether one was given. */}
    {pick === "new" && <label className="field"><span>Email</span><input name="incoming-email" type="email" inputMode="email" maxLength={254} autoComplete="off" value={email} aria-invalid={emailProblem ? true : undefined} aria-describedby={emailProblem ? "hand-email-problem" : undefined} onChange={e => setEmail(e.target.value)} /></label>}
    {emailProblem && <p className="small warn-text" id="hand-email-problem">{emailProblem}</p>}
    {taken && <p className="small warn-text">Someone in the club already has this name. Choose them from the list.</p>}
    {vacated && <p className="small warn-text">{vacated.displayName} will be open until someone takes it.</p>}
    {failed && <p role="alert" className="small late-text">Could not save the next officer. Try again.</p>}
    <div className="action-row">
      <button type="submit" className="btn btn-primary" disabled={!ready}>{saving ? "Saving…" : "Name"}</button>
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
 * The invitation for a new next officer. On the server (Juanxi 2026-12-12), Platypus emails them itself: right after they are named
 * a window asks "Send email invitation to …?", and the Send button here asks the same. The email carries the club's join link for
 * their own seat (`/join?invite=<club code>&person=<id>`), which also stays here to copy. While the server has no email set up for
 * this club, and in a browser-only club, the lead opens a Gmail draft and confirms sending it (browser-only: the link works only
 * in that browser).
 */
function InvitePanel({ roleId, ask, onAsked }: { roleId: string; ask: boolean; onAsked: () => void }) {
  const { state, tryDispatch, serverBacked } = useStore()
  const session = useServerSession()
  const mailer = session?.handoverInvite?.available ? session.handoverInvite : undefined
  const [copied, setCopied] = useState<"yes" | "no" | null>(null)
  const [draftRecipient, setDraftRecipient] = useState<string | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const [dialog, setDialog] = useState(false), [sending, setSending] = useState(false)
  const [sendProblem, setSendProblem] = useState<string | null>(null), [sentTo, setSentTo] = useState<string | null>(null)
  const r = state.handoffRoles.find(h => h.roleId === roleId)
  const p = state.people.find(x => x.id === r?.incomingId)
  const open = !!p && p.incomingFor === roleId && !p.setupCompletedOn
  const confirmedOn = p?.invitationConfirmedOn && validDate(p.invitationConfirmedOn) ? p.invitationConfirmedOn : null
  const emailable = !!p && invitableEmail(p.email)
  // The question right after naming: shown once, and only when an email can actually go out today.
  useEffect(() => {
    if (!ask) return
    onAsked()
    if (open && mailer && emailable && confirmedOn !== state.today) { setSendProblem(null); setDialog(true) }
  }, [ask, onAsked, open, mailer, emailable, confirmedOn, state.today])
  if (!p || p.incomingFor !== roleId) return null
  const first = p.name.split(" ")[0]
  if (p.setupCompletedOn) return <p className="small good-text" data-testid="invite-status">{first} has joined Platypus.</p>
  const role = state.roles.find(x => x.id === roleId)?.displayName ?? "a role"
  const lead = firstName(state, state.viewerId) ?? ""
  const link = `${window.location.origin}${window.location.pathname}#/join?invite=${encodeURIComponent(state.org.inviteCode)}&person=${encodeURIComponent(p.id)}`
  const copy = () => {
    const done = (ok: boolean) => setCopied(ok ? "yes" : "no")
    try { navigator.clipboard.writeText(link).then(() => done(true), () => done(false)) } catch { done(false) }
  }
  const copyButton = <button type="button" className="btn small" data-log-name="handover-invite-copy" onClick={copy}>{copied === "yes" ? "Copied" : "Copy link"}</button>
  const linkFallback = copied === "no" && <p className="small" data-testid="invite-link">Copy this link: <span className="hand-invite-link">{link}</span></p>

  if (mailer) {
    const send = async () => {
      setSending(true); setSendProblem(null)
      try {
        const result = await mailer.send(roleId)
        setSentTo(result.sentTo); setDialog(false)
      } catch (e) {
        setSendProblem(e instanceof Error && e.message ? e.message : "The email could not be sent. Try again.")
      } finally { setSending(false) }
    }
    const status = confirmedOn ? `Platypus emailed the invitation to ${p.email} on ${fmtShort(confirmedOn)}.`
      : sentTo ? `Platypus emailed the invitation to ${sentTo}.`
      : emailable ? `Platypus can email ${first} the link to join as the next ${role}.`
      : `There is no email for ${first}. Undo and name them again with their email, or copy the link and send it yourself.`
    return <div className="hand-invite" data-testid="handover-invite">
      <p className="small" role="status" data-testid="invite-status">{status}</p>
      <div className="action-row">
        {emailable && <button type="button" className="btn small btn-primary" data-testid="handover-invite-send" disabled={confirmedOn === state.today || !!sentTo}
          onClick={() => { setSendProblem(null); setDialog(true) }}>{confirmedOn || sentTo ? "Invitation sent" : "Send invitation email"}</button>}
        {copyButton}
      </div>
      {confirmedOn === state.today && <p className="small muted">You can send it again tomorrow.</p>}
      {sendProblem && !dialog && <p role="alert" className="small late-text">{sendProblem}</p>}
      {linkFallback}
      {dialog && <ConfirmDialog title={`Send email invitation to ${first}?`} confirmLabel={sending ? "Sending…" : "Send"} busy={sending} onConfirm={() => void send()} onCancel={() => setDialog(false)}
        message={`Platypus will email ${p.email} a link to join ${state.org.name} as the next ${role}.`}>
        {sendProblem && <p role="alert" className="small late-text">{sendProblem}</p>}
      </ConfirmDialog>}
    </div>
  }

  const subject = `Join ${state.org.name} on Platypus`
  const localLinkNote = "Works only in the browser where the club was set up."
  const body = `Hi ${first},\n\nYou are taking over ${role} in ${state.org.name}. Start your handover here:\n${link}\n\n${lead}`
  const legacyOn = p.invitedOn && validDate(p.invitedOn) ? p.invitedOn : null
  return <div className="hand-invite" data-testid="handover-invite">
    <p className="small" role="status" data-testid="invite-status">{confirmedOn ? `You reported sending the invitation on ${fmtShort(confirmedOn)}.`
      : draftRecipient === p.id ? "Gmail draft requested. Confirm here after you send it."
      : legacyOn ? `Gmail draft requested on ${fmtShort(legacyOn)}. Delivery is unconfirmed.` : `Prepare an invitation for ${first}.`}</p>
    {!serverBacked && <p className="small muted">{localLinkNote}</p>}
    <div className="action-row">
      <a className="btn small btn-primary" href={composeUrl("email", body, subject, p.email)} target="_blank" rel="noopener noreferrer" data-log-name="handover-invite-email" onClick={() => setDraftRecipient(p.id)}>Open Gmail draft</a>
      {copyButton}
      <button type="button" className="btn small" disabled={confirmedOn === state.today} onClick={() => {
        setSaveFailed(!tryDispatch({ type: "handoffAction", action: { kind: "invite", roleId } }))
      }}>I sent the invitation</button>
    </div>
    {saveFailed && <p role="alert" className="small late-text">Could not record your confirmation. Try again.</p>}
    {linkFallback}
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
