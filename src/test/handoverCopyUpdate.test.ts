import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { starterChecklist } from "../data/checklistStarter"
import { appendLog, reducer } from "../data/store"
import { applyForPerson } from "../server/core"
import { can } from "../data/capabilities"
import { moveItem } from "../components/settings/onboarding/edit"
import { effectiveWhen } from "../lib/checklist"
import { checklistSnapshot, copyChanges, handoverCopies, updatedCopy } from "../lib/handoverChecklist"
import { act, as } from "./handoverHelpers"
import type { DemoState, HandoverChecklistItem, OnboardingChecklist } from "../data/types"
import type { HandoffAction } from "../data/handoff"

/**
 * "Update <first name>'s copy too" (DECISIONS §11.18): naming a next officer copies the role's template items into the handover;
 * later template edits never reach that copy until someone who may change onboarding presses the button (checklistCopyUpdate).
 * Ticks are kept, Undo puts the earlier list back, and the server runs the same rule through applyForPerson. Fictional seed club.
 */
const counter = () => { let n = 0; return () => `ck-${++n}` }
/** The seed club, no season, Alex (president) viewing, the Platypus starter as the template, and Taylor named for Treasurer. */
function named(): DemoState {
  const s0 = as({ ...seedDemo(), handoff: null, handoffRoles: [] }, "alex")
  const s = { ...s0, org: { ...s0.org, onboardingChecklist: starterChecklist(s0, counter()) } }
  return act(s, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } })
}
const copy = (s: DemoState, roleId = "r-fin") => s.handoffRoles.find(r => r.roleId === roleId)!.checklist!
const update = (s: DemoState, extra: Partial<Extract<HandoffAction, { kind: "checklistCopyUpdate" }>> = {}) =>
  act(s, { kind: "checklistCopyUpdate", roleId: "r-fin", ...extra })
const tick = (s: DemoState, itemId: string) => act(s, { kind: "checklistTick", roleId: "r-fin", itemId, done: true })
/** The template edited through the store's own save: the first Treasurer item renamed, the second deleted, one new item for everyone. */
function edited(s: DemoState): DemoState {
  const c = s.org.onboardingChecklist!
  const [first, second] = checklistSnapshot(s, "r-fin")
  const modules = c.modules.map((m, k) => ({
    ...m,
    items: [...m.items.filter(i => i.id !== second.id).map(i => i.id === first.id ? { ...i, title: "Renamed first item" } : i),
      ...(k === 0 ? [{ id: "ck-new", title: "A brand new item", everyone: true, roleIds: [], hiddenFor: [] }] : [])],
  }))
  const next: OnboardingChecklist = { ...c, modules }
  const out = reducer(s, { type: "saveOnboardingChecklist", checklist: next })
  expect(out).not.toBe(s)
  return out
}

describe("an open handover's own copy (DECISIONS §11.18)", () => {
  it("stays as it was when the template changes, and counts what differs", () => {
    const s = named()
    expect(handoverCopies(s)).toEqual(["r-fin"])
    expect(copyChanges(s, "r-fin")).toBe(0)
    const before = copy(s)
    const after = edited(s)
    // Never updated silently.
    expect(copy(after)).toBe(before)
    // One renamed, one new, one dropped.
    expect(copyChanges(after, "r-fin")).toBe(3)
  })

  it("the button's action makes the copy match the template, keeping ticks", () => {
    let s = named()
    const [first, second, third] = copy(s)
    s = tick(tick(s, first.id), third.id)
    s = tick(s, second.id)
    const after = edited(s)
    const done = update(after)
    const list = copy(done)
    const fresh = checklistSnapshot(after, "r-fin")
    // The template's items in its order, then the dropped item that was ticked (a tick is a record).
    expect(list.map(i => i.id)).toEqual([...fresh.map(i => i.id), second.id])
    expect(list.find(i => i.id === first.id)).toMatchObject({ title: "Renamed first item", doneOn: s.today, doneBy: "alex" })
    expect(list.find(i => i.id === third.id)!.doneOn).toBe(s.today)
    expect(list.find(i => i.id === "ck-new")!.doneOn).toBeUndefined()
    expect(copyChanges(done, "r-fin")).toBe(0)
    expect(list).toEqual(updatedCopy(after, "r-fin"))
    // Nothing left to update: the same state.
    expect(update(done)).toBe(done)
  })

  it("drops an unticked item the template no longer gives the role", () => {
    const s = named()
    const second = copy(s)[1]
    const done = update(edited(s))
    expect(copy(done).some(i => i.id === second.id)).toBe(false)
  })

  it("is refused for an officer without the right to change onboarding, and for a finished or unnamed handover", () => {
    const after = edited(named())
    const jordan = as(after, "jordan")
    expect(can(jordan, "onboarding.edit")).toBe(false)
    expect(update(jordan)).toBe(jordan)
    // The same right as editing the checklist: once the president gives it to Jordan's role, Jordan may update the copy.
    const granted = as({ ...after, org: { ...after.org, settings: { ...after.org.settings, permissions: { ...after.org.settings.permissions, "onboarding.edit": ["r-events"] } } } }, "jordan")
    expect(can(granted, "onboarding.edit")).toBe(true)
    expect(copy(update(granted))).toEqual(updatedCopy(granted, "r-fin"))
    // A finished round and a role with nobody named.
    const finished = { ...after, handoffRoles: after.handoffRoles.map(r => r.roleId === "r-fin" ? { ...r, completed: true } : r) }
    expect(copy(update(finished))).toBe(copy(finished))
    expect(act(after, { kind: "checklistCopyUpdate", roleId: "r-mkt" })).toBe(after)
  })

  it("Undo puts the earlier list back, with ticks read from the current copy (none forged, none lost)", () => {
    const s = named()
    const before = copy(s)
    let done = update(edited(s))
    const added = copy(done).find(i => i.id === "ck-new")!
    done = tick(done, added.id)
    // A forged tick in the restored list is ignored.
    const forged: HandoverChecklistItem[] = before.map((i, k) => k === 0 ? { ...i, doneOn: "2026-01-01", doneBy: "jordan" } : i)
    const undone = update(done, { items: forged })
    const list = copy(undone)
    expect(list.slice(0, before.length)).toEqual(before)
    // The item ticked after the update stays, at the end.
    expect(list[list.length - 1]).toMatchObject({ id: added.id, doneOn: s.today })
    // Not a list: refused.
    expect(update(done, { items: "nope" as unknown as HandoverChecklistItem[] })).toBe(done)
    // Undo is refused without the right, like the update.
    expect(update(as(done, "jordan"), { items: before })).toEqual(as(done, "jordan"))
  })

  it("the server runs the same rule for the signed-in person (applyForPerson)", () => {
    const after = edited(named())
    const served = applyForPerson(after, "alex", [{ type: "handoffAction", action: { kind: "checklistCopyUpdate", roleId: "r-fin" } }])
    expect(served.refused).toEqual([])
    expect(copy(served.state)).toEqual(updatedCopy(after, "r-fin"))
    const refused = applyForPerson(after, "jordan", [{ type: "handoffAction", action: { kind: "checklistCopyUpdate", roleId: "r-fin" } }])
    expect(refused.refused).toEqual([0])
    expect(copy(refused.state)).toBe(copy(after))
  })

  it("a vice president cannot update the President handover's copy (H-02)", () => {
    // Alex names a fictional next President; Jordan is made vice president, which holds onboarding.edit by default.
    const s0 = act(named(), { kind: "setIncoming", roleId: "r-pres", successor: { kind: "new", name: "Morgan Example" } })
    const s = { ...s0, roles: s0.roles.map(r => r.id === "r-events" ? { ...r, displayName: "Vice President", fn: "vice_president" as const } : r) }
    const after = edited(s)
    const vp = as(after, "jordan")
    expect(can(vp, "onboarding.edit")).toBe(true)
    expect(copy(after, "r-pres").length).toBeGreaterThan(0)
    // Neither the update nor a supplied list (the Undo form) reaches the President's copy.
    expect(act(vp, { kind: "checklistCopyUpdate", roleId: "r-pres" })).toBe(vp)
    const shorter = copy(after, "r-pres").slice(1)
    expect(act(as(after, "alex"), { kind: "checklistCopyUpdate", roleId: "r-pres", items: shorter })).not.toBe(after)
    expect(act(vp, { kind: "checklistCopyUpdate", roleId: "r-pres", items: shorter })).toBe(vp)
    const refused = applyForPerson(after, "jordan", [{ type: "handoffAction", action: { kind: "checklistCopyUpdate", roleId: "r-pres", items: shorter } }])
    expect(refused.refused).toEqual([0])
    expect(copy(refused.state, "r-pres")).toBe(copy(after, "r-pres"))
    // The vice president still updates another role's copy, and the President still updates their own.
    expect(copy(act(vp, { kind: "checklistCopyUpdate", roleId: "r-fin" }))).toEqual(updatedCopy(vp, "r-fin"))
    expect(copy(act(after, { kind: "checklistCopyUpdate", roleId: "r-pres" }), "r-pres")).toEqual(updatedCopy(after, "r-pres"))
  })

  it("persists a moved item and its changed deadline together through the server save", () => {
    const s = named(), template = s.org.onboardingChecklist!
    const first = template.modules[0].items[0]
    const target = template.modules[2]
    const when = effectiveWhen(target, target.items[0])
    const next = moveItem(template, first.id, when, target.items[0].id)
    const served = applyForPerson(s, "alex", [{ type: "saveOnboardingChecklist", checklist: next }])
    expect(served.refused).toEqual([])
    const stored = served.state.org.onboardingChecklist!
    const module = stored.modules.find(m => m.id === target.id)!
    expect(module.items.slice(0, 2).map(i => i.id)).toEqual([first.id, target.items[0].id])
    expect(effectiveWhen(module, module.items[0])).toBe(when)
    expect(copy(served.state)).toBe(copy(s))
  })

  it("never writes an item title into the interaction log", () => {
    const s = named()
    const after = edited(s)
    const action = { type: "handoffAction" as const, action: { kind: "checklistCopyUpdate" as const, roleId: "r-fin", items: copy(s) } }
    const entry = appendLog([], after, reducer(after, action), action, 1)[0]
    const text = JSON.stringify(entry)
    for (const i of [...copy(s), ...checklistSnapshot(after, "r-fin")]) expect(text).not.toContain(i.title)
    expect(entry.payload).toEqual({ action: { kind: "checklistCopyUpdate", roleId: "r-fin", restoreItems: copy(s).length } })
  })
})
