import type { DemoState, HandoverChecklistItem, RoleHandoff } from "../data/types"
import { effectiveWhen, isWhen, itemsForRole, capText, MAX_CHECKLIST_ITEMS, MAX_ITEM_TITLE, MAX_MODULE_TITLE } from "./checklist"
import { validDate } from "./commands"
import { handoverLeadId } from "./handoverSteps"

/**
 * The club checklist inside a handover (option A, Juanxi 2026-11-30; docs/feedback-fix/HANDOVER_CHECKLIST_CONTRACT.md). When the
 * next officer is named, the items from the Settings → Onboarding template are copied into the handover record. The list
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

/**
 * "Update <first name>'s copy too" (DECISIONS §11.18): an open handover with a named next officer keeps its own copy of the role's
 * items, made when they were named, and Settings › Onboarding offers to bring that copy up to date; it is never
 * updated silently. Only a round in progress (named, not finished) with its own copy counts.
 */
function openCopy(s: DemoState, roleId: string): HandoverChecklistItem[] | null {
  const r = s.handoffRoles.find(h => h.roleId === roleId)
  return r?.incomingId && !r.completed && r.checklist?.length ? r.checklist : null
}
const sameItem = (a: HandoverChecklistItem, b: HandoverChecklistItem) => a.title === b.title && a.module === b.module && a.when === b.when

/** Roles whose open handover has its own copy, in the club's role order. */
export const handoverCopies = (s: DemoState): string[] => s.roles.map(r => r.id).filter(id => !!openCopy(s, id))

/**
 * How many of the template's items for the role differ from the handover's copy: items added or changed (title, module or When) in
 * the template, plus unticked items it dropped. A new order of the shared items counts as one change. 0 without an open copy.
 */
export function copyChanges(s: DemoState, roleId: string): number {
  const copy = openCopy(s, roleId)
  if (!copy) return 0
  const fresh = checklistSnapshot(s, roleId), old = new Map(copy.map(i => [i.id, i])), ids = new Set(fresh.map(i => i.id))
  const oldOrder = copy.filter(i => ids.has(i.id)).map(i => i.id)
  const reordered = fresh.filter(i => old.has(i.id)).some((i, index) => i.id !== oldOrder[index])
  return fresh.filter(i => { const o = old.get(i.id); return !o || !sameItem(o, i) }).length
    + copy.filter(i => !ids.has(i.id) && !i.doneOn).length + Number(reordered)
}

/**
 * The copy brought up to date: the template's items for the role in template order, each keeping the tick of the same item in the
 * old copy. A ticked item the template dropped stays at the end, because a tick is a record of what was done. Null without an open copy.
 */
export function updatedCopy(s: DemoState, roleId: string): HandoverChecklistItem[] | null {
  const copy = openCopy(s, roleId)
  if (!copy) return null
  return keepTicks(checklistSnapshot(s, roleId), copy)
}

/**
 * `items` with every tick taken from `copy` by id (ticks in `items` are ignored), then the ticked items of `copy` that `items`
 * lacks. Undo of an update restores the earlier list this way, so it can never forge or drop a tick.
 */
export function keepTicks(items: readonly HandoverChecklistItem[], copy: readonly HandoverChecklistItem[]): HandoverChecklistItem[] {
  const old = new Map(copy.map(i => [i.id, i])), ids = new Set(items.map(i => i.id))
  const list = items.map(({ doneOn: _on, doneBy: _by, ...open }) => {
    const o = old.get(open.id)
    return o?.doneOn ? { ...open, doneOn: o.doneOn, ...(o.doneBy ? { doneBy: o.doneBy } : {}) } : open
  })
  return [...list, ...copy.filter(i => i.doneOn && !ids.has(i.id))]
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
