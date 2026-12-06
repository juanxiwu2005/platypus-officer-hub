import { describe, expect, it } from "vitest"
import type { ChecklistItem, ChecklistModule, OnboardingChecklist } from "../data/types"
import { MAX_CHECKLIST_ITEMS, MAX_CHECKLIST_MODULES, MAX_ITEM_TITLE, MAX_MODULE_ITEMS, MAX_MODULE_TITLE, countItems, effectiveWhen } from "../lib/checklist"
import {
  addToWhen, canAddModule, insertItems, limitIn, limitNote, locate, mapItem, newItem, newModule, patchModule, removeItem, removeItemTidy, removeModule, roomIn,
  moveItem, whenGroups,
} from "../components/settings/onboarding/edit"

// Unit tests for the list editor's immutable edits (src/components/settings/onboarding/edit.ts). Fictional items only.

const counter = (prefix = "n") => { let n = 0; return () => `${prefix}-${n++}` }
const item = (id: string, title = `Item ${id}`): ChecklistItem => ({ id, title, everyone: true, roleIds: [], hiddenFor: [] })
const mod = (id: string, items: ChecklistItem[], title = `Module ${id}`): ChecklistModule => ({ id, title, when: "week1", items })
const list = (...modules: ChecklistModule[]): OnboardingChecklist => ({ version: 1, modules, updatedOn: "2026-11-23" })
const many = (prefix: string, n: number) => Array.from({ length: n }, (_, k) => item(`${prefix}${k}`))
const titles = (c: OnboardingChecklist) => c.modules.map(m => m.items.map(i => i.id))

const sample = () => list(mod("a", [item("a1"), item("a2")]), mod("b", [item("b1")]), mod("c", []))

describe("new rows", () => {
  it("newItem goes to everyone, keeps a line's when, and caps the title", () => {
    expect(newItem("x")).toEqual({ id: "x", title: "", everyone: true, roleIds: [], hiddenFor: [] })
    expect(newItem("x", { title: "  Meet   your buddy ", when: "day3" })).toEqual({ id: "x", title: "Meet your buddy", when: "day3", everyone: true, roleIds: [], hiddenFor: [] })
    expect(newItem("x", { title: "L".repeat(150) }).title).toHaveLength(MAX_ITEM_TITLE)
  })
  it("newModule has no deadline and a capped name", () => {
    expect(newModule("m", "Tools")).toEqual({ id: "m", title: "Tools", when: "none", items: [] })
    expect(newModule("m", "M".repeat(80)).title).toHaveLength(MAX_MODULE_TITLE)
  })
})

describe("reading and patching", () => {
  it("locate finds an item's module and index", () => {
    expect(locate(sample(), "b1")).toEqual({ mi: 1, ii: 0 })
    expect(locate(sample(), "zz")).toBeNull()
  })
  it("patchModule and mapItem change one row and leave the input alone", () => {
    const c = sample()
    expect(patchModule(c, "b", { when: "day1" }).modules[1].when).toBe("day1")
    expect(mapItem(c, "a2", i => ({ ...i, title: "Renamed" })).modules[0].items[1].title).toBe("Renamed")
    expect(c.modules[1].when).toBe("week1")
    expect(c.modules[0].items[1].title).toBe("Item a2")
  })
})

describe("room and limits", () => {
  it("roomIn is the smaller of the module's and the checklist's room", () => {
    expect(roomIn(sample(), sample().modules[0])).toBe(MAX_MODULE_ITEMS - 2)
    const full = list(mod("a", many("a", MAX_MODULE_ITEMS)))
    expect(roomIn(full, full.modules[0])).toBe(0)
    const nearlyFull = list(...Array.from({ length: 5 }, (_, k) => mod(`m${k}`, many(`m${k}-`, k < 4 ? 60 : 50))), mod("last", many("l", 0)))
    expect(countItems(nearlyFull)).toBe(290)
    expect(roomIn(nearlyFull, nearlyFull.modules[5])).toBe(MAX_CHECKLIST_ITEMS - 290)
  })
  it("limitIn names the limit that stops the module", () => {
    const full = list(mod("a", many("a", MAX_MODULE_ITEMS)))
    expect(limitIn(full, full.modules[0])).toBe("module")
    const total = list(...Array.from({ length: 5 }, (_, k) => mod(`m${k}`, many(`m${k}-`, 60))), mod("last", []))
    expect(limitIn(total, total.modules[5])).toBe("total")
  })
  it("canAddModule stops at 20 modules", () => {
    expect(canAddModule(list(...Array.from({ length: MAX_CHECKLIST_MODULES - 1 }, (_, k) => mod(`m${k}`, []))))).toBe(true)
    expect(canAddModule(list(...Array.from({ length: MAX_CHECKLIST_MODULES }, (_, k) => mod(`m${k}`, []))))).toBe(false)
  })
  it("limitNote says what was cut, and nothing when everything went in", () => {
    expect(limitNote({ requested: 60, added: 57, limit: "module" })).toBe("Added 57 of 60 items: a module holds at most 60.")
    expect(limitNote({ requested: 5, added: 2, limit: "total" })).toBe("Added 2 of 5 items: the checklist holds at most 300 items.")
    expect(limitNote({ requested: 4, added: 1, limit: "modules" })).toBe("Added 1 of 4 items: the checklist holds at most 20 modules.")
    expect(limitNote({ requested: 1, added: 0, limit: "module" })).toBe("No room for another item: a module holds at most 60.")
    expect(limitNote({ requested: 3, added: 3, limit: null })).toBeNull()
  })
})

describe("insertItems", () => {
  it("inserts at the index", () => {
    expect(titles(insertItems(sample(), "a", 1, [item("x"), item("y")]))[0]).toEqual(["a1", "x", "y", "a2"])
  })
  it("drops what does not fit the module, and returns the same checklist when nothing fits", () => {
    const c = list(mod("a", many("a", MAX_MODULE_ITEMS - 1)))
    const next = insertItems(c, "a", 0, [item("x"), item("y")])
    expect(next.modules[0].items).toHaveLength(MAX_MODULE_ITEMS)
    expect(next.modules[0].items[0].id).toBe("x")
    expect(insertItems(next, "a", 0, [item("z")])).toBe(next)
  })
  it("respects the 300-item total", () => {
    const c = list(...Array.from({ length: 5 }, (_, k) => mod(`m${k}`, many(`m${k}-`, 60))), mod("last", []))
    expect(insertItems(c, "last", 0, [item("x")])).toBe(c)
  })
  it("ignores an unknown module", () => {
    const c = sample()
    expect(insertItems(c, "nope", 0, [item("x")])).toBe(c)
  })
})

describe("removing", () => {
  it("removeItem and removeModule take one row out", () => {
    expect(titles(removeItem(sample(), "a1"))).toEqual([["a2"], ["b1"], []])
    expect(removeModule(sample(), "b").modules.map(m => m.id)).toEqual(["a", "c"])
    expect(removeModule(sample(), "nope").modules.map(m => m.id)).toEqual(["a", "b", "c"])
  })
})

describe("rows grouped by When (DECISIONS §8a)", () => {
  const sampleWhen = () => list(
    { id: "a", title: "First days", when: "day3", items: [item("a1"), { ...item("a2"), when: "day1" }] },
    { id: "b", title: "Learn", when: "week1", items: [item("b1"), { ...item("b2"), when: "day3" }] },
  )
  const ids = (c: OnboardingChecklist | null) => whenGroups(c).map(g => [g.when, g.rows.map(r => r.item.id)])

  it("whenGroups lists every When in order, empty ones too, each item under its own or its module's When", () => {
    expect(ids(sampleWhen())).toEqual([["day1", ["a2"]], ["day3", ["a1", "b2"]], ["week1", ["b1"]], ["week2", []], ["month1", []], ["none", []]])
    expect(ids(null).every(([, rows]) => !rows.length)).toBe(true)
  })
  it("moves within a group and across groups, including an empty group", () => {
    const c = list({ ...mod("a", [item("a1"), item("a2")]), when: "day3" }, { ...mod("b", [item("b1"), item("b2")]), when: "day3" })
    const idsIn = (checklist: OnboardingChecklist, when: ChecklistModule["when"]) => whenGroups(checklist).find(g => g.when === when)?.rows.map(r => r.item.id)
    const first = moveItem(c, "b2", "day3", "a1")
    expect(idsIn(first, "day3")).toEqual(["b2", "a1", "a2", "b1"])
    const last = moveItem(first, "a1", "day3", null)
    expect(idsIn(last, "day3")).toEqual(["b2", "a2", "b1", "a1"])
    const empty = moveItem(last, "b2", "week2", null)
    expect(idsIn(empty, "week2")).toEqual(["b2"])
    const next = moveItem(empty, "a1", "week2", "b2")
    expect(idsIn(next, "week2")).toEqual(["a1", "b2"])
    expect(moveItem(next, "a1", "week2", "b2")).toBe(next)
    expect(moveItem(next, "a1", "day1", "b2")).toBe(next)
    expect(moveItem(next, "unknown", "day1", null)).toBe(next)
  })

  it("moves into a full module at the module limit without losing any items or changing unrelated deadlines", () => {
    const full = { ...mod("full", many("full-", MAX_MODULE_ITEMS)), when: "day3" as const }
    const source = mod("src", [item("moving"), item("keep")])
    const c = list(full, source, ...Array.from({ length: MAX_CHECKLIST_MODULES - 2 }, (_, i) => mod(`other-${i}`, [])))
    const next = moveItem(c, "moving", "day3", full.items[0].id)
    const groups = whenGroups(next)
    expect(next.modules).toHaveLength(MAX_CHECKLIST_MODULES)
    expect(next.modules.every(module => module.items.length <= MAX_MODULE_ITEMS)).toBe(true)
    expect(groups.find(g => g.when === "day3")?.rows.map(r => r.item.id)).toEqual(["moving", ...full.items.map(i => i.id)])
    expect(groups.find(g => g.when === "week1")?.rows.map(r => r.item.id)).toEqual(["keep"])
  })
  it("addToWhen puts a new item for every role at the bottom of its group", () => {
    const r = addToWhen(sampleWhen(), "day3", "  Meet   your buddy ", counter())
    expect(r).toMatchObject({ added: 1, requested: 1, limit: null, id: "n-0" })
    const day3 = whenGroups(r.checklist).find(g => g.when === "day3")!.rows
    expect(day3.map(x => x.item.id)).toEqual(["a1", "b2", "n-0"])
    // It joined the module of the group's last row, with its own When since that module is Week 1.
    expect(r.checklist.modules[1].items[2]).toEqual({ id: "n-0", title: "Meet your buddy", when: "day3", everyone: true, roleIds: [], hiddenFor: [] })
  })
  it("addToWhen uses a module of that When for an empty group, else starts one named after it; from nothing too", () => {
    const own = addToWhen(list(mod("w", [])), "week1", "Read the constitution", counter())
    expect(own.checklist.modules).toHaveLength(1)
    expect(own.checklist.modules[0].items.map(i => [i.title, i.when])).toEqual([["Read the constitution", undefined]])
    const fresh = addToWhen(null, "month1", "Day 30 review", counter())
    expect(fresh.checklist.modules).toEqual([{ id: "n-1", title: "Month 1", when: "month1", items: [{ id: "n-0", title: "Day 30 review", everyone: true, roleIds: [], hiddenFor: [] }] }])
    expect(effectiveWhen(fresh.checklist.modules[0], fresh.checklist.modules[0].items[0])).toBe("month1")
  })
  it("addToWhen says which limit stopped it and changes nothing", () => {
    const full = list(...Array.from({ length: MAX_CHECKLIST_ITEMS / MAX_MODULE_ITEMS }, (_, k) => mod(`m${k}`, many(`m${k}-`, MAX_MODULE_ITEMS))))
    const r = addToWhen(full, "week1", "One more", counter())
    expect(r).toMatchObject({ added: 0, limit: "total", id: null })
    expect(r.checklist).toBe(full)
    const modules = list(...Array.from({ length: MAX_CHECKLIST_MODULES }, (_, k) => mod(`m${k}`, [])))
    expect(addToWhen(modules, "day1", "One more", counter())).toMatchObject({ added: 0, limit: "modules" })
    expect(limitNote(addToWhen(modules, "day1", "One more", counter()))).toBe(`No room for another item: the checklist holds at most ${MAX_CHECKLIST_MODULES} modules.`)
  })
  it("removeItemTidy deletes an item and the module it leaves empty", () => {
    const c = list(mod("a", [item("a1")]), mod("b", [item("b1"), item("b2")]))
    expect(titles(removeItemTidy(c, "a1"))).toEqual([["b1", "b2"]])
    expect(titles(removeItemTidy(c, "b1"))).toEqual([["a1"], ["b2"]])
    expect(removeItemTidy(c, "zz")).toBe(c)
  })
})
