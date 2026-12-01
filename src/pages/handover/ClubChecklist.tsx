import { useEffect, useId, useRef } from "react"
import { Link } from "react-router-dom"
import { useStore } from "../../data/store"
import type { DemoState, HandoverChecklistItem } from "../../data/types"
import { WHEN_LABEL } from "../../lib/checklist"
import { checklistCount, checklistSnapshot, mayAddChecklist, mayTickChecklist } from "../../lib/handoverChecklist"
import { handoverLeadId, handoverSteps } from "../../lib/handoverSteps"
import "../../styles/fb-12-handover.css"

/**
 * The club checklist inside the handover (option A, Juanxi 2026-11-30; docs/feedback-fix/HANDOVER_CHECKLIST_CONTRACT.md §4): the
 * role's items from the Settings → Onboarding template, copied into the handover when the next officer is named. In step 4 they are
 * the one-on-one's outline ("Go through these together"); once step 4 is done, and after the handover, the same list is its own
 * "Club checklist" section under the five steps. Ticking is optional and never blocks a step.
 *
 * Only the role's handover lead and its named next officer see it and may tick (mayTickChecklist); everyone else sees nothing.
 * Loaded with the role page chunk (RolePage and LearnSteps import it), never in the entry bundle.
 *
 * Titles and module names are club text and are never recorded with screen events: each checkbox carries a fixed
 * `data-log-name`, and the list uses no fieldset, legend or role="group" (whose name would be recorded as the checkbox's group).
 */
export interface ClubChecklistProps {
  roleId: string
  /** "step": inside step 4, until step 4 is done. "section": under the five steps, once step 4 is done or the handover is. */
  variant?: "step" | "section"
}

/** Whether the list has moved out of step 4 into its own section: step 4 is done, or the handover is (so it is never shown twice). */
export function checklistInSection(s: DemoState, roleId: string): boolean {
  if (s.handoffRoles.find(h => h.roleId === roleId)?.completed) return true
  return !!handoverSteps(s, roleId).find(x => x.id === "meet")?.done
}

/** Consecutive items of one module, in list order (the list keeps the template's order, so a module is one run). */
function byModule(list: HandoverChecklistItem[]): { module: string; items: HandoverChecklistItem[] }[] {
  const out: { module: string; items: HandoverChecklistItem[] }[] = []
  for (const item of list) {
    const last = out[out.length - 1]
    if (last && last.module === item.module) last.items.push(item)
    else out.push({ module: item.module, items: [item] })
  }
  return out
}

export function ClubChecklist({ roleId, variant = "step" }: ClubChecklistProps) {
  const { state, dispatch } = useStore()
  const uid = useId()
  // After "Add the club checklist" the button is gone: focus goes to the list's heading (WCAG 2.4.3).
  const heading = useRef<HTMLHeadingElement>(null)
  const armed = useRef(false)
  useEffect(() => {
    if (!armed.current || !heading.current) return
    armed.current = false
    heading.current.focus()
  })
  const inSection = checklistInSection(state, roleId)
  if (inSection !== (variant === "section")) return null
  const r = state.handoffRoles.find(h => h.roleId === roleId)
  const count = checklistCount(r)

  if (!r || !count) {
    // No checklist: only the lead, in step 4, is offered one (or told where the template lives). The next officer sees nothing.
    const isLead = !!state.viewerId && state.viewerId === handoverLeadId(state, roleId)
    if (variant !== "step" || !isLead || !r?.incomingId || r.completed || r.checklist !== undefined) return null
    if (mayAddChecklist(state, roleId)) return <div className="action-row hc-add">
      <button type="button" className="btn small" data-testid="club-checklist-add" onClick={() => { armed.current = true; dispatch({ type: "handoffAction", action: { kind: "checklistAdd", roleId } }) }}>Add the club checklist</button>
    </div>
    if (!checklistSnapshot(state, roleId).length) return <p className="small muted" data-testid="club-checklist-setup">Set up a club checklist in <Link to="/settings?tab=onboarding">Settings → Onboarding</Link>.</p>
    return null
  }
  if (!mayTickChecklist(state, roleId)) return null

  const tick = (itemId: string, done: boolean) => dispatch({ type: "handoffAction", action: { kind: "checklistTick", roleId, itemId, done } })
  const section = variant === "section"
  const H = section ? "h2" : "h3"
  const M = section ? "h3" : "h4"
  const titleId = `${uid}-title`
  return <section className="hc-list" data-variant={variant} aria-labelledby={titleId} data-testid={section ? "club-checklist-section" : "club-checklist"}>
    <div className="hc-list-head">
      <H className="hc-list-h" id={titleId} ref={heading} tabIndex={-1}>{section ? "Club checklist" : "Go through these together"}</H>
      <span className="hc-count" data-testid="club-checklist-count">{count.done} of {count.total}</span>
    </div>
    {byModule(r.checklist!).map((group, g) => <div className="hc-module" key={`${g}-${group.module}`}>
      {group.module && <M className="hc-module-h">{group.module}</M>}
      <ul className="hc-items">
        {group.items.map(item => {
          const whenId = `${uid}-when-${item.id}`
          const when = item.when !== "none" ? WHEN_LABEL[item.when] : null
          return <li key={item.id} className="hc-item" data-done={item.doneOn ? "true" : undefined}>
            {/* The whole row, the when label included, is the hit area. The when label is hidden from the accessible name (the
                name is the title alone) and read as the checkbox's description instead. */}
            <label>
              {/* The title is the club's own text: screen events record this fixed name instead. */}
              <input type="checkbox" data-log-name="handover-checklist-item" checked={!!item.doneOn} aria-describedby={when ? whenId : undefined} onChange={e => tick(item.id, e.currentTarget.checked)} />
              <span className="hc-title">{item.title}</span>
              {when && <span className="hc-when" id={whenId} aria-hidden="true">{when}</span>}
            </label>
          </li>
        })}
      </ul>
    </div>)}
  </section>
}

export default ClubChecklist
