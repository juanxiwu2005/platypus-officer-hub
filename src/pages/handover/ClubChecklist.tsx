import { useId } from "react"
import { Link } from "react-router-dom"
import { useStore } from "../../data/store"
import type { HandoverChecklistItem } from "../../data/types"
import { WHEN_LABEL } from "../../lib/checklist"
import { checklistItems, mayTickChecklist } from "../../lib/handoverChecklist"
import { handoverLeadId } from "../../lib/handoverSteps"
import "../../styles/fb-12-handover.css"

/**
 * The club checklist inside the handover (option A, Juanxi 2026-11-30; docs/feedback-fix/HANDOVER_CHECKLIST_CONTRACT.md §4): the
 * role's items from the Settings › People & teams › New officers template, as the one-on-one's outline ("Go through these together") in step 4. It
 * stays in step 4 when the step is done and after the handover (reopen step 4), and ticking is optional and never blocks a step.
 * A handover with no copy yet shows the template's items live; the first tick saves the copy (checklistItems).
 *
 * Only the role's handover lead and its named next officer see it and may tick (mayTickChecklist); everyone else sees nothing.
 * Loaded with the role page chunk (RolePage and LearnSteps import it), never in the entry bundle.
 *
 * Titles and module names are club text and are never recorded with screen events: each checkbox carries a fixed
 * `data-log-name`, and the list uses no fieldset, legend or role="group" (whose name would be recorded as the checkbox's group).
 */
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

export function ClubChecklist({ roleId }: { roleId: string }) {
  const { state, dispatch } = useStore()
  const uid = useId()
  const r = state.handoffRoles.find(h => h.roleId === roleId)
  const list = checklistItems(state, roleId)
  if (!r?.incomingId) return null
  if (!list.length) {
    // The template gives this role nothing: only the lead is told where it lives. The next officer sees nothing.
    const isLead = !!state.viewerId && state.viewerId === handoverLeadId(state, roleId)
    return isLead ? <p className="small muted" data-testid="club-checklist-setup">Set up a club checklist in <Link to="/settings?tab=people&view=officers">Settings → New officers</Link>.</p> : null
  }
  if (!mayTickChecklist(state, roleId)) return null

  const tick = (itemId: string, done: boolean) => dispatch({ type: "handoffAction", action: { kind: "checklistTick", roleId, itemId, done } })
  const done = list.filter(i => !!i.doneOn).length
  const titleId = `${uid}-title`
  return <section className="hc-list" aria-labelledby={titleId} data-testid="club-checklist">
    <div className="hc-list-head">
      <h3 className="hc-list-h" id={titleId}>Go through these together</h3>
      <span className="hc-count" data-testid="club-checklist-count">{done} of {list.length}</span>
    </div>
    {byModule(list).map((group, g) => <div className="hc-module" key={`${g}-${group.module}`}>
      {group.module && <h4 className="hc-module-h">{group.module}</h4>}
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
