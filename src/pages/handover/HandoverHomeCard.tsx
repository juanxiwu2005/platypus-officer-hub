import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { useStore } from "../../data/store"
import { changeHandoff, type HandoffAction } from "../../data/handoff"
import { HOME_LEAD_CARD } from "./homeLeadCard"
import { currentHandoverStep, HANDOVER_STEP_IDS, handoverLine, handoverSteps, myHandoverActions, myIncomingRoleId, type MyHandoverAction } from "../../lib/handoverSteps"

/**
 * The handover cards on the Reminders home, loaded lazily by HandoverHomeEntry so the card UI stays out of the entry bundle:
 * the next officer's card first, then the lead's card (docs/feedback-fix/HANDOFF_PLACEMENT_CONTRACT.md §4).
 */
export default function HandoverHomeCard() {
  return <><NextOfficerCard />{HOME_LEAD_CARD && <LeadCard />}</>
}

/**
 * "You are taking over Treasurer · Step 2 of 5 · Continue" on the next officer's Reminders home, linking to their role page
 * (/handoff/<roleId>).
 */
function NextOfficerCard() {
  const { state } = useStore()
  const roleId = myIncomingRoleId(state)
  if (!roleId) return null
  const role = state.roles.find(r => r.id === roleId)?.displayName ?? "a role"
  // The step the role page opens on, as on the board.
  const n = currentHandoverStep(handoverSteps(state, roleId)) + 1
  return <section className="card lp-home" aria-label="Your handover" data-testid="handover-home-card">
    <p className="lp-home-text"><b>{`You are taking over ${role}`}</b><span className="muted">{` · Step ${n} of ${HANDOVER_STEP_IDS.length}`}</span></p>
    <Link className="btn btn-primary small" to={`/handoff/${encodeURIComponent(roleId)}`} aria-label={`Continue your ${role} handover`} data-log-name="handover-card-continue">Continue</Link>
  </section>
}

/** At most this many rows on the home (the seed club has five roles); the rest are counted in "All handovers (n more)", for the home word budget (contract §4). */
const LEAD_CARD_ROWS = 5

/**
 * "Handover · 3 things for you": the lead's own open handover steps (name the next officer, We talked, Confirm the handover),
 * one row per role with the role, the board's line and the board's single action, dispatched the same way (src/pages/Handoff.tsx).
 * After "We talked" or "Confirm the handover" the row leaves the card: focus moves to the next row's action, or to the heading
 * when none is left, where the card then says "done for now" until the viewer leaves the page (WCAG 2.4.3).
 */
function LeadCard() {
  const { state, dispatch } = useStore()
  const actions = myHandoverActions(state).filter(a => a.lead)
  const [shownFor, setShownFor] = useState<string | null>(null)
  if (actions.length && state.viewerId && shownFor !== state.viewerId) setShownFor(state.viewerId)
  const heading = useRef<HTMLHeadingElement>(null)
  const buttons = useRef<(HTMLElement | null)[]>([])
  const focusAt = useRef<number | null>(null)
  useEffect(() => {
    const i = focusAt.current
    if (i === null) return
    focusAt.current = null
    const rows = buttons.current.slice(0, Math.min(actions.length, LEAD_CARD_ROWS))
    ;(rows[i] ?? rows[rows.length - 1] ?? heading.current)?.focus()
  })
  if (!actions.length && shownFor !== state.viewerId) return null
  // Focus moves only after an action the store takes: a refused one (the state would stay the same) arms nothing, so focus does
  // not jump on a later, unrelated render. The same pure rule the store's reducer applies (changeHandoff).
  const act = (i: number, action: HandoffAction) => {
    focusAt.current = changeHandoff(state, action) === state ? null : i
    dispatch({ type: "handoffAction", action })
  }
  const shown = actions.slice(0, LEAD_CARD_ROWS)
  const more = actions.length - shown.length
  const title = actions.length ? `Handover · ${actions.length === 1 ? "1 thing" : `${actions.length} things`} for you` : "Handover · done for now"
  return <section className="card hp-home" aria-labelledby="hp-home-h" data-testid="handover-lead-card">
    <h2 id="hp-home-h" ref={heading} tabIndex={-1}>{title}</h2>
    {shown.length > 0 && <ul className="hp-home-list">
      {shown.map((a, i) => <LeadRow key={a.roleId} a={a} slot={el => { buttons.current[i] = el }} onAct={action => act(i, action)} />)}
    </ul>}
    {/* Below the rows, so the heading keeps its line on a phone. One link to the board, counting the rows not shown. */}
    <p className="hp-home-foot">
      <Link to="/handoff" data-testid="handover-lead-all" data-log-name="handover-card-all">{more > 0 ? `All handovers (${more} more)` : "All handovers"}</Link>
    </p>
  </section>
}

function LeadRow({ a, slot, onAct }: { a: MyHandoverAction; slot: (el: HTMLElement | null) => void; onAct: (action: HandoffAction) => void }) {
  const { state } = useStore()
  const role = state.roles.find(r => r.id === a.roleId)?.displayName ?? "Role"
  // A name row's line ("You: name the next officer") repeats its button, so only We talked and Confirm rows have one.
  const line = a.step === "name" ? null : handoverLine(state, handoverSteps(state, a.roleId)).text
  const to = `/handoff/${encodeURIComponent(a.roleId)}`
  // The board's row action; each accessible name starts with the button's text and adds the role. The role's name is club-typed
  // text (Settings), so the interaction log records a fixed name instead (data-log-name).
  const action = a.step === "name" ? <Link ref={slot} className="btn small btn-primary" to={to} aria-label={`Name… the next ${role}`} data-log-name="handover-card-name">Name…</Link>
    : a.step === "meet" ? <button ref={slot} type="button" className="btn small btn-primary" aria-label={`We talked: ${role}`} data-log-name="handover-card-met" onClick={() => onAct({ kind: "meetDone", roleId: a.roleId })}>We talked</button>
    : a.step === "handover" ? <button ref={slot} type="button" className="btn small btn-primary" aria-label={`Confirm the handover: ${role}`} data-log-name="handover-card-confirm" onClick={() => onAct({ kind: "complete", roleId: a.roleId })}>Confirm the handover</button>
    : null
  return <li className="hp-home-row" data-testid={`handover-lead-row-${a.roleId}`}>
    <span className="hp-home-role">{role}</span>
    {line && <span className="hp-home-line">{line}</span>}
    {action}
  </li>
}
