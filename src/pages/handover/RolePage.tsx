import { Suspense, useEffect, useRef, useState, type ReactNode } from "react"
import { Link } from "react-router-dom"
import { PageHead } from "../../components/Page"
import { useStore, useViewer } from "../../data/store"
import { useRail } from "../../components/rail/RailContext"
import { isOfficer } from "../../data/permissions"
import type { HandoffAction } from "../../data/handoff"
import type { DemoState, Node as TaskNode } from "../../data/types"
import { Avatar, Empty } from "../../components/ui"
import { addDays, fmtLong, fmtShort } from "../../lib/dates"
import { commonMeetingSlots } from "../../engine/team"
import { roleDossier, type DossierBlock, type DossierRow } from "../../lib/roleDossier"
import { withSourceNames } from "../../lib/sourceNames"
import {
  currentHandoverStep, handoverBlockers, handoverLeadId, handoverLearning, handoverSteps, myIncomingRoleId, presidentRoleWaitsFor,
  visibleHandoverRoleIds, type HandoverStep,
} from "../../lib/handoverSteps"
import "../../styles/fb-12-handover.css"

/**
 * W2 swap point (HANDOFF_FIVE_STEP_CONTRACT.md §6): until `src/pages/handover/LearnSteps.tsx` lands, this placeholder shows the
 * step's detail line. At integration, delete this function and add
 *   const LearnSteps = lazy(() => import("./LearnSteps"))
 * (and `lazy` to the React import). Every use below is already inside <Suspense>.
 */
function LearnSteps({ roleId, step }: { roleId: string; step: "read" | "cards" | "meetIncoming" }) {
  const { state } = useStore()
  const x = handoverSteps(state, roleId).find(s => s.id === (step === "meetIncoming" ? "meet" : step))
  return <p className="small" data-testid={`learn-${step}`}>{x ? cap(x.detail) : ""}</p>
}

const cap = (t: string) => t ? t[0].toUpperCase() + t.slice(1) : t
const firstName = (s: DemoState, id: string | null | undefined) => s.people.find(p => p.id === id)?.name.split(" ")[0]
const fullName = (s: DemoState, id: string | null | undefined) => s.people.find(p => p.id === id)?.name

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
 * steps reopen read-only. Steps 1, 4 and 5 are the lead's (the president, or the vice president for the President role); steps 2–3
 * and the next officer's half of step 4 come from W2's LearnSteps. Every step state comes from src/lib/handoverSteps.ts.
 */
export default function HandoverRolePage({ roleId }: { roleId: string }) {
  const { state } = useStore()
  const { canNudge } = useViewer()
  const role = state.roles.find(r => r.id === roleId)
  const steps = handoverSteps(state, roleId)
  const current = currentHandoverStep(steps)
  // A step the viewer reopened by hand; it only counts while the page is still on the same open step.
  const [manual, setManual] = useState<{ at: number; for: number } | null>(null)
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

  if (!role) return <Empty>This role no longer exists. <Link to="/handoff">All handovers</Link></Empty>
  if (!visibleHandoverRoleIds(state).includes(roleId)) return <><PageHead path="/handoff" title={`${role.displayName} handover`} /><Empty>Only the president and the officers handing over or taking over follow this handover.</Empty></>

  const r = state.handoffRoles.find(h => h.roleId === roleId)
  const me = state.viewerId
  const leadId = handoverLeadId(state, roleId)
  const incomingId = r?.incomingId ?? null
  const outgoingId = r?.completed ? r.outgoingId : (r?.outgoingId ?? role.holderId)
  const completed = !!r?.completed
  const isLead = !!leadId && leadId === me
  const isIncoming = !!incomingId && incomingId === me
  const isOutgoing = !isLead && !!outgoingId && outgoingId === me
  const m = r?.meeting
  const waits = presidentRoleWaitsFor(state, roleId)
  const incFirst = firstName(state, incomingId) ?? "The next officer"

  const stateLabel = (x: HandoverStep): string => {
    if (x.done) return "Done"
    if (x.mine) return "Your step"
    if (x.locked) return "Locked"
    if (x.id === "handover" && waits.length) return "Waiting on other roles"
    const whoId = x.id === "meet" && m?.presidentOn ? incomingId : x.actorIds[0]
    const who = whoId === me ? undefined : firstName(state, whoId)
    return who ? `Waiting on ${who}` : "Waiting"
  }
  const detailOf = (x: HandoverStep): string => {
    if (x.id === "name") return completed && !incomingId ? "Left open" : fullName(state, incomingId) ?? "Not named yet"
    if (x.id === "meet") return meetingDoneLine() ?? (m?.presidentOn ? `Waiting for ${incFirst}'s confirmation` : m?.on ? `Planned for ${fmtShort(m.on)}` : "No day planned")
    if (x.id === "handover") return completed ? (r?.completedOn ? `Handed over on ${fmtShort(r.completedOn)}` : "Handed over") : waits.length ? `After ${waits.join(", ")}` : "Not yet"
    return cap(x.detail)
  }
  function meetingDoneLine() {
    if (!m?.presidentOn || !m.incomingOn) return completed && !m?.presidentOn ? "Done" : null
    return `Talked on ${fmtShort(m.presidentOn)}`
  }
  // The lead may look ahead to steps 4 and 5 once a next officer is named: plan the day, see what will move and why it waits.
  const canOpen = (x: HandoverStep) => x.done || !x.locked || (isLead && steps[0].done && !completed && (x.id === "meet" || x.id === "handover"))
  const toggle = (i: number) => setManual({ at: open === i ? -1 : i, for: current })
  // A next officer who is not a lead opens their own handover straight from the board, so the board link would only bounce back.
  const showBoardLink = !(myIncomingRoleId(state) && !canNudge)

  const bodies: Record<HandoverStep["id"], () => ReactNode> = {
    name: () => <NameStep roleId={roleId} isLead={isLead} />,
    read: () => isIncoming ? <Suspense fallback={<p className="small muted">Loading…</p>}><LearnSteps roleId={roleId} step="read" /></Suspense> : <LearnStatus roleId={roleId} kind="read" />,
    cards: () => isIncoming ? <Suspense fallback={<p className="small muted">Loading…</p>}><LearnSteps roleId={roleId} step="cards" /></Suspense> : <LearnStatus roleId={roleId} kind="cards" />,
    meet: () => isIncoming ? <Suspense fallback={<p className="small muted">Loading…</p>}><LearnSteps roleId={roleId} step="meetIncoming" /></Suspense> : <MeetStep roleId={roleId} isLead={isLead} locked={steps[3].locked} />,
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
    {isOutgoing && !completed && <div className="hand-note" data-testid="outgoing-note">
      <p>{incomingId ? `${incFirst} is on step ${current + 1} of 5.` : "No next officer is named yet."} Nothing for you to do.</p>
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
          <span className="hand-step-detail">{detailOf(x)}</span>
        </>
        return <li key={x.id} ref={el => { items.current[i] = el }} className="hand-step" data-tone={tone} data-open={expanded ? "true" : undefined} data-testid={`step-${x.id}`}>
          <h2 className="hand-step-h">{canOpen(x)
            ? <button type="button" className="hand-step-head" aria-expanded={expanded} aria-controls={`hand-body-${x.id}`} onClick={() => toggle(i)}>{head}</button>
            : <span className="hand-step-head">{head}</span>}</h2>
          {expanded && <div className="hand-step-body" id={`hand-body-${x.id}`}>{bodies[x.id]()}</div>}
        </li>
      })}
    </ol>

    {(isLead || isOutgoing || isIncoming) && <AboutRole roleId={roleId} />}
  </div>
}

const useAct = () => { const { dispatch } = useStore(); return (action: HandoffAction) => dispatch({ type: "handoffAction", action }) }

/** Step 1: the lead names the next officer (a new person or someone already in the club), changes them, or leaves the role open. */
function NameStep({ roleId, isLead }: { roleId: string; isLead: boolean }) {
  const { state } = useStore(); const act = useAct()
  const [who, setWho] = useState("new"), [name, setName] = useState(""), [leaving, setLeaving] = useState(false)
  const role = state.roles.find(x => x.id === roleId)!
  const r = state.handoffRoles.find(h => h.roleId === roleId)
  const incoming = fullName(state, r?.incomingId)
  const leadFirst = firstName(state, handoverLeadId(state, roleId)) ?? "the president"
  if (r?.completed) return <p className="small">{r.incomingId ? <>Handed to <b>{incoming}</b>.</> : "Left open."}</p>
  if (r?.incomingId) return <>
    <p className="small">Next officer: <b>{incoming}</b>.</p>
    {isLead && <div className="action-row"><button type="button" className="btn small" onClick={() => act({ kind: "clearIncoming", roleId })}>Change next officer</button></div>}
  </>
  if (!isLead) return <p className="small muted">Waiting on {leadFirst} to name the next officer.</p>
  const presidentId = state.roles.find(x => x.fn === "president")?.holderId
  const choices = state.people.filter(p => p.id !== r?.outgoingId && p.id !== role.holderId && !p.incomingFor && p.id !== presidentId)
  const typed = name.trim()
  const taken = who === "new" && !!typed && state.people.some(p => p.name.toLowerCase() === typed.toLowerCase())
  const ready = who === "new" ? !!typed && !taken : choices.some(p => p.id === who)
  const vacated = who !== "new" ? state.roles.find(x => x.holderId === who && x.id !== roleId) : undefined
  // The President role always keeps a holder, and a role nobody holds is already open.
  const canLeaveOpen = role.fn !== "president" && !!role.holderId
  return <form className="form-stack" onSubmit={e => { e.preventDefault(); if (ready) act({ kind: "setIncoming", roleId, successor: who === "new" ? { kind: "new", name: typed } : { kind: "existing", personId: who } }) }}>
    <label className="field"><span>Who takes over?</span><select value={who} onChange={e => setWho(e.target.value)}>
      <option value="new">A new person</option>
      {choices.map(p => <option key={p.id} value={p.id}>{p.name} · {isOfficer(p) ? state.roles.find(x => x.id === p.roleId)?.displayName ?? "officer" : "former officer"}</option>)}
    </select></label>
    {who === "new" && <label className="field"><span>Their name</span><input name="incoming-name" maxLength={80} autoComplete="off" value={name} onChange={e => setName(e.target.value)} /></label>}
    {taken && <p className="small warn-text">Someone in the club already has this name. Choose them from the list.</p>}
    {vacated && <p className="small warn-text">{vacated.displayName} will be open until someone takes it.</p>}
    <div className="action-row">
      <button type="submit" className="btn btn-primary" disabled={!ready}>Name</button>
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
 */
function MeetStep({ roleId, isLead, locked }: { roleId: string; isLead: boolean; locked: boolean }) {
  const { state } = useStore(); const act = useAct()
  const [day, setDay] = useState("")
  const r = state.handoffRoles.find(h => h.roleId === roleId)
  const m = r?.meeting
  const leadId = handoverLeadId(state, roleId)
  const incFirst = firstName(state, r?.incomingId) ?? "the next officer"
  const leadFirst = firstName(state, leadId) ?? "The president"
  if (m?.presidentOn && m.incomingOn) return <p className="small">Talked on {fmtShort(m.presidentOn)}; {incFirst} confirmed on {fmtShort(m.incomingOn)}.</p>
  if (r?.completed) return <p className="small muted">Done before the handover.</p>
  if (!isLead) return <p className="small muted">{m?.presidentOn ? `${leadFirst} marked it done; waiting for ${incFirst} to confirm.` : m?.on ? `Planned for ${fmtLong(m.on)}.` : `${leadFirst} and ${incFirst} meet once, one on one.`}</p>
  if (m?.presidentOn) return <p className="small muted">You marked it done on {fmtShort(m.presidentOn)}. Waiting for {incFirst} to confirm.</p>
  const ids = [leadId, r?.incomingId].filter((id): id is string => !!id)
  const suggested = ids.length === 2 ? Array.from({ length: 14 }, (_, i) => addDays(state.today, i))
    .map(date => ({ date, slot: commonMeetingSlots(state, ids, date, 30).slots[0] })).filter(x => !!x.slot).slice(0, 3) : []
  return <div className="form-stack">
    {m?.on ? <div className="action-row"><span className="small">Planned for <b>{fmtLong(m.on)}</b>.</span><button type="button" className="btn small btn-quiet" onClick={() => act({ kind: "meetPlan", roleId, on: null })}>Clear the day</button></div>
      : <>
        {suggested.length > 0 && <div className="hand-days" role="group" aria-label="Days you are both free">
          <span className="small muted">Both free:</span>
          {suggested.map(x => <button key={x.date} type="button" className="btn small" onClick={() => act({ kind: "meetPlan", roleId, on: x.date })}>{fmtLong(x.date)} · {x.slot.from}</button>)}
        </div>}
        <form className="hand-day-form" onSubmit={e => { e.preventDefault(); if (day >= state.today) act({ kind: "meetPlan", roleId, on: day }) }}>
          <label className="field"><span>Plan a day (optional)</span><input type="date" min={state.today} value={day} onChange={e => setDay(e.target.value)} /></label>
          <button type="submit" className="btn small" disabled={!day || day < state.today}>Plan</button>
        </form>
      </>}
    <div className="action-row">
      <button type="button" className="btn btn-primary" disabled={locked} aria-describedby={locked ? "hand-meet-wait" : undefined} onClick={() => act({ kind: "meetDone", roleId })}>We talked</button>
    </div>
    {locked && <p className="small muted" id="hand-meet-wait">Opens when {incFirst} has read the six documents and flipped the rule cards.</p>}
  </div>
}

/** Step 5: what moves to the next officer, and "Confirm the handover", disabled with the blockers listed under it. */
function HandoverStepBody({ roleId, isLead }: { roleId: string; isLead: boolean }) {
  const { state } = useStore(); const act = useAct()
  const r = state.handoffRoles.find(h => h.roleId === roleId)
  const incFirst = firstName(state, r?.incomingId) ?? "the next officer"
  if (r?.completed) return <p className="small">{r.incomingId ? `Handed over to ${fullName(state, r.incomingId)}` : "Left open"}{r.completedOn ? ` on ${fmtLong(r.completedOn)}` : ""}.</p>
  const leadFirst = firstName(state, handoverLeadId(state, roleId)) ?? "The president"
  if (!isLead) return <p className="small muted">{leadFirst} confirms the handover after the one-on-one.</p>
  const role = state.roles.find(x => x.id === roleId)!
  const outFirst = firstName(state, r?.outgoingId ?? role.holderId) ?? "The outgoing officer"
  const moving = tasksThatMove(state, roleId)
  const blockers = handoverBlockers(state, roleId)
  return <div className="form-stack">
    <p className="small">{moving.length ? `${moving.length} open task${moving.length === 1 ? "" : "s"} move${moving.length === 1 ? "s" : ""} from ${outFirst} to ${incFirst}:` : `${outFirst} has no open tasks to move.`}</p>
    {moving.length > 0 && <ul className="hand-tasks small" data-testid="tasks-that-move">{moving.map(n => <li key={n.id}><Link to={`/tasks?node=${encodeURIComponent(n.id)}`}>{n.title}</Link></li>)}</ul>}
    <div className="action-row">
      <button type="button" className="btn btn-primary" disabled={blockers.length > 0} aria-describedby={blockers.length ? "hand-blockers" : undefined} onClick={() => act({ kind: "complete", roleId })}>Confirm the handover</button>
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
