import type { DemoState, HandoverChecklistItem, RoleHandoff } from "../data/types"
import { effectiveWhen, isWhen, itemsForRole, capText, MAX_CHECKLIST_ITEMS, MAX_ITEM_TITLE, MAX_MODULE_TITLE } from "./checklist"
import { validDate } from "./commands"
import { handoverLeadId } from "./handoverSteps"

/**
 * The club checklist inside a handover (option A, Juanxi 2026-11-30; docs/feedback-fix/HANDOVER_CHECKLIST_CONTRACT.md). When the
 * next officer is named, the role's items from the Settings → Onboarding template are copied into the handover record. The list
 * shows in step 4 (the one-on-one) as the conversation's outline, and it never blocks a step: handoverBlockers does not read it.
 *
 * Pure functions over DemoState, frozen in Stage A: no store and no React. This file joins the entry bundle (the store imports it),
 * so keep it small.
 */

/** The role's items from the club's template, in template order, as handover items (none ticked); [] without a template. */
export function checklistSnapshot(s: DemoState, roleId: string): HandoverChecklistItem[] {
  const c = s.org.onboardingChecklist
  if (!c || !Array.isArray(c.modules) || !s.roles.some(r => r.id === roleId)) return []
  return itemsForRole(c, roleId).map(({ module, item }) => ({ id: item.id, title: item.title, module: module.title, when: effectiveWhen(module, item) }))
}

/**
 * The list a handover shows (Juanxi 2026-11-30, after the first preview): its own copy once it has one; until then, for a handover
 * with a named next officer, the role's items read live from the template, so a handover named before the template (or before this
 * feature) still shows the Settings → Onboarding list in step 4. The first tick saves the copy (checklistTick).
 */
export function checklistItems(s: DemoState, roleId: string): HandoverChecklistItem[] {
  const r = s.handoffRoles.find(h => h.roleId === roleId)
  if (!r?.incomingId) return []
  return r.checklist?.length ? r.checklist : checklistSnapshot(s, roleId)
}

/** Ticked and total items of a handover's checklist; null when the handover has no checklist (nothing to show). */
export function checklistCount(r: Pick<RoleHandoff, "checklist"> | undefined | null): { done: number; total: number } | null {
  const list = r?.checklist
  if (!list?.length) return null
  return { done: list.filter(i => !!i.doneOn).length, total: list.length }
}

/** Items not ticked yet, in list order (step 5's reminder line). */
export const checklistOpen = (r: Pick<RoleHandoff, "checklist"> | undefined | null): HandoverChecklistItem[] => (r?.checklist ?? []).filter(i => !i.doneOn)

/**
 * Whether the viewer may tick or untick items: the role's handover lead or its named next officer, also after the handover
 * (Week 2 and Month 1 items are often done later). The outgoing officer and everyone else may not.
 */
export function mayTickChecklist(s: DemoState, roleId: string): boolean {
  const r = s.handoffRoles.find(h => h.roleId === roleId)
  const me = s.viewerId
  if (!me || !r?.incomingId || !checklistItems(s, roleId).length) return false
  return me === r.incomingId || me === handoverLeadId(s, roleId)
}

/**
 * Whether the lead may add the checklist now (checklistAdd): a next officer is named, the handover is not finished, the record has
 * no checklist yet, and the template gives the role at least one item.
 */
export function mayAddChecklist(s: DemoState, roleId: string): boolean {
  const r = s.handoffRoles.find(h => h.roleId === roleId)
  return !!s.viewerId && s.viewerId === handoverLeadId(s, roleId) && !!r?.incomingId && !r.completed && r.checklist === undefined && checklistSnapshot(s, roleId).length > 0
}

/**
 * Loading and import: a saved checklist that is not an array becomes absent; items without an id or a title, with a duplicate id,
 * or with an unknown `when` are dropped; text is trimmed and capped; a `doneOn` that is not a real day drops both `doneOn` and
 * `doneBy`. Returns the same array when nothing is wrong, and undefined when nothing valid is left.
 */
export function sanitizeHandoverChecklist(raw: unknown): HandoverChecklistItem[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const seen = new Set<string>()
  let changed = raw.length > MAX_CHECKLIST_ITEMS
  const out: HandoverChecklistItem[] = []
  for (const x of raw.slice(0, MAX_CHECKLIST_ITEMS)) {
    const o = x && typeof x === "object" ? x as Record<string, unknown> : null
    const id = typeof o?.id === "string" ? o.id : ""
    const title = capText(o?.title, MAX_ITEM_TITLE)
    if (!o || !id || !title || seen.has(id) || !isWhen(o.when)) { changed = true; continue }
    seen.add(id)
    const item: HandoverChecklistItem = { id, title, module: capText(o.module, MAX_MODULE_TITLE), when: o.when }
    if (typeof o.doneOn === "string" && validDate(o.doneOn)) {
      item.doneOn = o.doneOn
      if (typeof o.doneBy === "string" && o.doneBy) item.doneBy = o.doneBy
    }
    const same = o.title === item.title && o.module === item.module && o.doneOn === item.doneOn && o.doneBy === item.doneBy && Object.keys(o).every(k => k in item)
    if (!same) changed = true
    out.push(same ? x as HandoverChecklistItem : item)
  }
  if (!out.length) return undefined
  return changed ? out : raw as HandoverChecklistItem[]
}
