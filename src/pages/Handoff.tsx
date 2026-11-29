import { Link, Navigate, useSearchParams } from "react-router-dom"
import { PageHead } from "../components/Page"
import { useStore, useViewer } from "../data/store"
import { WEEK_ONE } from "../lib/handbook"
import { currentHandoverStep, handoverDoneCount, handoverLeadId, handoverLine, handoverSteps, HANDOVER_STEP_IDS, myIncomingRoleId, visibleHandoverRoleIds, type HandoverStep } from "../lib/handoverSteps"
import { Avatar, Empty } from "../components/ui"
import type { HandbookSource, RoleHandoff } from "../data/types"
import "../styles/fb-12-handover.css"

/**
 * What goes to /api/handbook/draft: the outgoing officer's own words first, so the server's 100-record cap can never cut them off,
 * then the other records in their usual order. The server maps refs back to these ids, so order does not change any wording.
 * Kept for old saved handbooks; the five-step handover no longer drafts one.
 */
export const draftPayload = (sources: HandbookSource[]) => [...sources.filter(s => s.kind === "interview"), ...sources.filter(s => s.kind !== "interview")].slice(0, 100).map(({ id, kind, text }) => ({ id, kind, text }))
const STEPS = ["Interview", "Handbook", "Confirmed", "Approved", "Handed over", "First week", "Day 30"]
/** Seven checkpoints of the old record (kept for the record's own tests; the screens use src/lib/handoverSteps.ts). */
export function roleProgress(r: RoleHandoff | undefined): { done: number; stage: string } {
  if (!r) return { done: 0, stage: "Not started" }
  const flags = [r.interview.length > 0, r.entries.length > 0, r.confirmed, r.approved, r.completed, r.checks.length === WEEK_ONE.length, r.reviewed]
  const done = flags.filter(Boolean).length
  const next = flags.findIndex(f => !f)
  return { done, stage: next < 0 ? "Complete" : STEPS[next] }
}

/** The five bar labels, shown once above the list. "Hand over" is two words on purpose: it is the verb, as in the step's button. */
const BAR_LABELS: Record<HandoverStep["id"], string> = { name: "Name", read: "Read", cards: "Cards", meet: "Meet", handover: "Hand over" }

/**
 * Handoff board (Juanxi 2026-11-29, five steps): one row per role the viewer may see, with who hands over to whom, a five-part bar,
 * one line saying who acts next, and the lead's single action when it is theirs. Rows that need the viewer come first. The role's
 * own page (/handoff/<roleId>) holds the steps. A next officer who is not a lead goes straight to their own handover.
 */
export default function Handoff() {
  const { state, dispatch } = useStore()
  const { canNudge } = useViewer()
  const [params] = useSearchParams()
  // Old links to the former "My path" view open the study page in Rules.
  if (params.get("view") === "path" || params.get("station")) return <Navigate to="/rules?view=study" replace />
  const mine = myIncomingRoleId(state)
  if (mine && !canNudge) return <Navigate to={`/handoff/${encodeURIComponent(mine)}`} replace />
  const me = state.viewerId
  const visible = new Set(visibleHandoverRoleIds(state))
  const rows = state.roles.map((role, i) => { const steps = handoverSteps(state, role.id); return { role, i, steps, line: handoverLine(state, steps) } })
    .filter(c => visible.has(c.role.id))
    .sort((a, b) => Number(b.line.mine) - Number(a.line.mine) || Number(a.line.done) - Number(b.line.done) || a.i - b.i)
  const act = (action: import("../data/handoff").HandoffAction) => dispatch({ type: "handoffAction", action })
  if (!rows.length) return <>
    <PageHead path="/handoff" />
    <Empty>Nothing to hand over for you right now. <Link to="/rules?view=study">Study the club rules</Link> any time.</Empty>
  </>
  return <div className="hand-page">
    <PageHead path="/handoff" />
    <div className="hand-board" data-testid="role-handbooks">
      <div className="hand-head" aria-hidden="true" data-testid="hand-labels">
        <span className="hand-labels">{HANDOVER_STEP_IDS.map(id => <span key={id}>{BAR_LABELS[id]}</span>)}</span>
      </div>
      <ul className="hand-list" aria-label="Role handovers">
        {rows.map(({ role, steps, line }) => {
          const r = state.handoffRoles.find(x => x.roleId === role.id)
          const outId = r?.completed ? r.outgoingId : (r?.outgoingId ?? role.holderId)
          const out = state.people.find(p => p.id === outId)
          const inc = state.people.find(p => p.id === r?.incomingId)
          const done = handoverDoneCount(steps)
          const at = currentHandoverStep(steps)
          const isLead = handoverLeadId(state, role.id) === me
          const outgoingView = !isLead && !line.done && !!outId && outId === me
          const step = steps.find(x => x.mine)
          const to = `/handoff/${encodeURIComponent(role.id)}`
          // The lead's one action: name (on the role page), "We talked", or "Confirm the handover". Nobody else acts from the board.
          const action = !isLead || !step ? null
            : step.id === "name" ? <Link className="btn small btn-primary" to={to}>Name…</Link>
            : step.id === "meet" ? <button type="button" className="btn small btn-primary" onClick={() => act({ kind: "meetDone", roleId: role.id })}>We talked</button>
            : step.id === "handover" ? <button type="button" className="btn small btn-primary" onClick={() => act({ kind: "complete", roleId: role.id })}>Confirm the handover</button>
            : null
          const text = outgoingView ? `${inc ? `${inc.name.split(" ")[0]} is on step ${at + 1} of 5.` : "No next officer yet."} Nothing for you to do.` : line.text
          return <li key={role.id} className="hand-row" data-mine={line.mine ? "true" : undefined} data-testid={`hand-row-${role.id}`}>
            <Link className="hand-role" to={to}>{role.displayName}<span className="sr-only"> handover</span></Link>
            {/* One name for the pair, so screen readers hear who hands over to whom; the avatars themselves are decoration. */}
            <span className="hand-people" role="img" aria-label={`${out?.name ?? "Open role"} to ${inc?.name ?? "next officer not named yet"}`}><span aria-hidden="true">
              <Avatar name={out?.name} title={out?.name ?? "Open role"} />
              <svg viewBox="0 0 40 12"><path d="M2 6h32M28 1l6 5-6 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></svg>
              <Avatar name={inc?.name} title={inc?.name ?? "Next officer not named yet"} />
            </span></span>
            <span className="hand-bar" role="img" aria-label={line.done ? "Handed over" : `${done} of 5 steps done`} data-testid="hand-bar">
              {steps.map((x, i) => <i key={x.id} data-part={x.done ? "done" : i === at ? "current" : "todo"} />)}
            </span>
            <span className="hand-line" data-testid="handoff-next">{text}</span>
            <span className="hand-act">{outgoingView ? <Link className="btn small" to="/playbook">Leave tips in Playbook</Link> : action}</span>
          </li>
        })}
      </ul>
    </div>
  </div>
}

/**
 * The rail's handoff kind (until W4 retires it): the steps now live on the role's own page, so the rail only points there.
 */
export function HandoffRoleDetail({ roleId }: { roleId: string }) {
  const { state } = useStore()
  const role = state.roles.find(r => r.id === roleId)
  if (!role) return <Empty>This role no longer exists.</Empty>
  return <p className="small"><Link to={`/handoff/${encodeURIComponent(roleId)}`}>Open the {role.displayName} handover</Link></p>
}
