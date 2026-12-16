import type { ChecklistItem, ChecklistModule, ChecklistWhen, OnboardingChecklist } from "../../../data/types"
import {
  CHECKLIST_WHEN, checklistIdMaker, MAX_CHECKLIST_ITEMS, MAX_CHECKLIST_MODULES, MAX_ITEM_TITLE, MAX_MODULE_ITEMS, MAX_MODULE_TITLE, WHEN_LABEL, capText, countItems, effectiveWhen,
} from "../../../lib/checklist"
import type { PastedItem } from "../../../lib/checklistParse"

/**
 * Immutable edits for Settings › Onboarding. These build the next checklist; validation stays in sanitizeChecklist.
 */

/** A new item for every role, from a typed or pasted line. The title is capped like a saved one (MAX_ITEM_TITLE). */
export const newItem = (id: string, from: PastedItem = { title: "" }): ChecklistItem => ({
  id, title: capText(from.title, MAX_ITEM_TITLE), ...(from.when ? { when: from.when } : {}), everyone: true, roleIds: [], hiddenFor: [],
})

export const newModule = (id: string, title: string): ChecklistModule => ({ id, title: capText(title, MAX_MODULE_TITLE), when: "none", items: [] })

/** Where an item sits: module index and item index, or null. */
export function locate(c: OnboardingChecklist, itemId: string): { mi: number; ii: number } | null {
  for (let mi = 0; mi < c.modules.length; mi++) {
    const ii = c.modules[mi].items.findIndex(i => i.id === itemId)
    if (ii >= 0) return { mi, ii }
  }
  return null
}

const withModules = (c: OnboardingChecklist, modules: ChecklistModule[]): OnboardingChecklist => ({ ...c, modules })

export const patchModule = (c: OnboardingChecklist, moduleId: string, patch: Partial<Omit<ChecklistModule, "id" | "items">>) =>
  withModules(c, c.modules.map(m => m.id === moduleId ? { ...m, ...patch } : m))

export const mapItem = (c: OnboardingChecklist, itemId: string, fn: (i: ChecklistItem) => ChecklistItem) =>
  withModules(c, c.modules.map(m => m.items.some(i => i.id === itemId) ? { ...m, items: m.items.map(i => i.id === itemId ? fn(i) : i) } : m))

/** How many more items the module can take, within the module and checklist limits. */
export const roomIn = (c: OnboardingChecklist, m: ChecklistModule) => Math.max(0, Math.min(MAX_MODULE_ITEMS - m.items.length, MAX_CHECKLIST_ITEMS - countItems(c)))
export const canAddModule = (c: OnboardingChecklist) => c.modules.length < MAX_CHECKLIST_MODULES

/** Inserts items into a module at `index`, dropping what does not fit. */
export function insertItems(c: OnboardingChecklist, moduleId: string, index: number, items: ChecklistItem[]): OnboardingChecklist {
  const m = c.modules.find(x => x.id === moduleId)
  if (!m) return c
  const fit = items.slice(0, roomIn(c, m))
  if (!fit.length) return c
  return withModules(c, c.modules.map(x => x.id === moduleId ? { ...x, items: [...x.items.slice(0, index), ...fit, ...x.items.slice(index)] } : x))
}

export const removeItem = (c: OnboardingChecklist, itemId: string) =>
  withModules(c, c.modules.map(m => m.items.some(i => i.id === itemId) ? { ...m, items: m.items.filter(i => i.id !== itemId) } : m))

export const removeModule = (c: OnboardingChecklist, moduleId: string) => withModules(c, c.modules.filter(m => m.id !== moduleId))

/* ───────────── Rows grouped by When (DECISIONS §8a) ───────────── */

/** One deadline group of the list: the items whose effective "when" is `when`, in checklist order, each with its module. */
export interface WhenGroup { when: ChecklistWhen; rows: { module: ChecklistModule; item: ChecklistItem }[] }

/**
 * Rows grouped by When (Day 1 … No deadline), one group per value in CHECKLIST_WHEN order, empty ones included.
 * Modules still hold the items in storage (the handover copies their names), but the editor no longer shows them.
 */
export const whenGroups = (c: OnboardingChecklist | null): WhenGroup[] => CHECKLIST_WHEN.map(when => ({
  when, rows: (c?.modules ?? []).flatMap(module => module.items.filter(item => effectiveWhen(module, item) === when).map(item => ({ module, item }))),
}))

/** The item with its own "when" set to `when`, or dropped when that is its module's value (it then follows the module). */
function withWhen(m: ChecklistModule, i: ChecklistItem, when: ChecklistWhen): ChecklistItem {
  const { when: _old, ...rest } = i
  void _old
  return when === m.when ? rest : { ...rest, when }
}

/** Move a row before another row in its deadline group, or to the end when there is no anchor. */
export function moveItem(c: OnboardingChecklist, itemId: string, toWhen: ChecklistWhen, beforeItemId: string | null): OnboardingChecklist {
  const at = locate(c, itemId)
  if (!at || beforeItemId === itemId) return c
  const { mi, ii } = at
  const original = c.modules[mi], item = original.items[ii]
  const rows = whenGroups(c).find(group => group.when === toWhen)!.rows
  const current = rows.findIndex(row => row.item.id === itemId)
  if (current >= 0 && (rows[current + 1]?.item.id ?? null) === beforeItemId) return c
  const remaining = rows.filter(row => row.item.id !== itemId)
  const anchor = beforeItemId ? remaining.find(row => row.item.id === beforeItemId) : remaining.at(-1)
  if (!anchor) return beforeItemId ? c : mapItem(c, itemId, i => withWhen(original, i, toWhen))

  const { modules } = removeItem(c, itemId)
  const target = modules.findIndex(module => module.id === anchor.module.id)
  const targetModule = modules[target]
  const index = targetModule.items.findIndex(i => i.id === anchor.item.id) + (beforeItemId ? 0 : 1)
  const items = [...targetModule.items]
  items.splice(index, 0, withWhen(targetModule, item, toWhen))
  modules[target] = { ...targetModule, items }

  // A full destination needs a slot. A spare module preserves the existing visible module name and deadlines.
  if (items.length <= MAX_MODULE_ITEMS) return withModules(c, modules)
  if (canAddModule(c)) {
    const overflow = items.splice(MAX_MODULE_ITEMS)
    modules.splice(target + 1, 0, { ...targetModule, id: checklistIdMaker(c)(), items: overflow })
    return withModules(c, modules)
  }

  // At the module limit, carry the boundary item towards the slot freed by the move. Whole checklist order
  // and effective deadlines are preserved even when the adjacent modules use different defaults.
  const direction = mi > target ? 1 : -1
  for (let i = target; modules[i].items.length > MAX_MODULE_ITEMS; i += direction) {
    const from = modules[i], to = modules[i + direction]
    const fromItems = [...from.items], toItems = [...to.items]
    const transferred = direction === 1 ? fromItems.pop()! : fromItems.shift()!
    const pinned = withWhen(to, transferred, effectiveWhen(from, transferred))
    if (direction === 1) toItems.unshift(pinned)
    else toItems.push(pinned)
    modules[i] = { ...from, items: fromItems }
    modules[i + direction] = { ...to, items: toItems }
  }
  return withModules(c, modules)
}

/**
 * Adds a new item for every role at the bottom of When group `when`. It goes into the module of the group's last row (so it shows
 * last), else a module whose own "when" is `when`, else a new module named after the When value. `checklist` is unchanged and
 * `limit` says why when nothing has room (60 items in a module, 300 in the checklist, or 20 modules).
 */
export function addToWhen(c: OnboardingChecklist | null, when: ChecklistWhen, title: string, makeId: () => string): Added & { id: string | null } {
  const base: OnboardingChecklist = c ?? { version: 1, modules: [], updatedOn: "" }
  const id = makeId()
  const last = whenGroups(base).find(g => g.when === when)!.rows.at(-1)?.module
  const candidates = last ? base.modules.slice(base.modules.indexOf(last)) : base.modules
  const target = candidates.find(m => roomIn(base, m) > 0 && (last || m.when === when))
  if (target) {
    const checklist = insertItems(base, target.id, target.items.length, [withWhen(target, newItem(id, { title }), when)])
    return { checklist, requested: 1, added: 1, limit: null, id }
  }
  if (countItems(base) >= MAX_CHECKLIST_ITEMS) return { checklist: base, requested: 1, added: 0, limit: "total", id: null }
  if (!canAddModule(base)) return { checklist: base, requested: 1, added: 0, limit: "modules", id: null }
  const module = { ...newModule(makeId(), WHEN_LABEL[when]), when }
  return { checklist: { ...base, modules: [...base.modules, { ...module, items: [newItem(id, { title })] }] }, requested: 1, added: 1, limit: null, id }
}

/** Deletes an item; a module it leaves empty goes too, since the editor no longer shows modules. */
export function removeItemTidy(c: OnboardingChecklist, itemId: string): OnboardingChecklist {
  const at = locate(c, itemId)
  if (!at) return c
  const next = removeItem(c, itemId)
  return next.modules[at.mi].items.length ? next : removeModule(next, c.modules[at.mi].id)
}

/* ───────────── Adding many items, and saying what the limits cut ───────────── */

/** Which limit cut an addition: 60 items in a module, 300 in the checklist, or 20 modules. */
export type Limit = "module" | "total" | "modules"
export const LIMIT_REASON: Readonly<Record<Limit, string>> = {
  module: `a module holds at most ${MAX_MODULE_ITEMS}`,
  total: `the checklist holds at most ${MAX_CHECKLIST_ITEMS} items`,
  modules: `the checklist holds at most ${MAX_CHECKLIST_MODULES} modules`,
}
/** An addition and how much of it went in. `limit` is set only when something was left out. */
export interface Added { checklist: OnboardingChecklist; requested: number; added: number; limit: Limit | null }

/** The limit that stops more items going into `m` (checked before inserting). */
export const limitIn = (c: OnboardingChecklist, m: ChecklistModule): Limit =>
  MAX_CHECKLIST_ITEMS - countItems(c) < MAX_MODULE_ITEMS - m.items.length ? "total" : "module"

/** "Added 57 of 60 items: a module holds at most 60." when a limit cut an addition, else null. */
export function limitNote(r: Pick<Added, "requested" | "added" | "limit">): string | null {
  if (!r.limit || r.added >= r.requested) return null
  if (r.requested === 1) return `No room for another item: ${LIMIT_REASON[r.limit]}.`
  return `Added ${r.added} of ${r.requested} items: ${LIMIT_REASON[r.limit]}.`
}
