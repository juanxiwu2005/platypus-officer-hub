import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import { reducer } from "../data/store"
import type { DemoState } from "../data/types"
import { memberView } from "../server/memberView"
import { applyForPerson } from "../server/core"
import { MARK_LIMIT, marksOf, nextMarks, type ReminderMarks } from "./marks"

// Reminders board marks follow the account, not the browser (demo-leftover audit, 2026-12-12).
const base = (): DemoState => seedDemo(undefined, "v2")
const empty: ReminderMarks = { seen: [], archived: [], snoozed: {} }
const as = (s: DemoState, viewerId: string) => ({ ...s, viewerId })

describe("reminder board marks", () => {
  it("reads, archives and snoozes like an inbox", () => {
    const read = nextMarks(empty, { kind: "seen", key: "a", on: true }, "2026-10-01")
    expect(read.seen).toEqual(["a"])
    const archived = nextMarks(empty, { kind: "archive", key: "b", on: true }, "2026-10-01")
    expect(archived).toEqual({ seen: ["b"], archived: ["b"], snoozed: {} })
    const snoozed = nextMarks(archived, { kind: "snooze", key: "b", until: "2026-10-03" }, "2026-10-01")
    expect(snoozed).toEqual({ seen: [], archived: [], snoozed: { b: "2026-10-03" } })
    expect(nextMarks(snoozed, { kind: "seen", key: "c", on: true }, "2026-10-04").snoozed).toEqual({})
  })

  it("keeps each person's marks apart in the club data", () => {
    const s = base()
    const [first, second] = s.people.map(p => p.id)
    const marked = reducer(as(s, first), { type: "reminderMark", op: { kind: "seen", key: "tile-1", on: true } })
    expect(marksOf(marked, first).seen).toEqual(["tile-1"])
    expect(marksOf(marked, second).seen).toEqual([])
    const both = reducer(as(marked, second), { type: "reminderMark", op: { kind: "archive", key: "tile-2", on: true } })
    expect(marksOf(both, first).seen).toEqual(["tile-1"])
    expect(marksOf(both, second).archived).toEqual(["tile-2"])
  })

  it("ignores malformed changes and unchanged marks", () => {
    const s = base()
    expect(reducer(s, { type: "reminderMark", op: { kind: "snooze", key: "x", until: "soon" } as never })).toBe(s)
    expect(reducer(s, { type: "reminderMark", op: { kind: "seen", key: "x", on: false } })).toBe(s)
    expect(marksOf({ reminderMarks: { me: { seen: ["ok", 3, "ok"], archived: "no", snoozed: { k: "bad" } } } as never }, "me")).toEqual({ seen: ["ok"], archived: [], snoozed: {} })
  })

  it("keeps at most the newest marks", () => {
    let m = empty
    for (let i = 0; i < MARK_LIMIT + 5; i++) m = nextMarks(m, { kind: "seen", key: `k${i}`, on: true }, "2026-10-01")
    expect(m.seen).toHaveLength(MARK_LIMIT)
    expect(m.seen[0]).toBe("k5")
  })

  it("saves on the server for the signed-in account and shows each member only their own", () => {
    const s = base()
    const [first, second] = s.people.map(p => p.id)
    const one = applyForPerson(s, first, [{ type: "reminderMark", op: { kind: "seen", key: "tile-1", on: true } }])
    const two = applyForPerson(one.state, second, [{ type: "reminderMark", op: { kind: "seen", key: "tile-2", on: true } }])
    expect(two.refused).toEqual([])
    expect(memberView(two.state, first).reminderMarks).toEqual({ [first]: { seen: ["tile-1"], archived: [], snoozed: {} } })
    expect(memberView(two.state, second).reminderMarks).toEqual({ [second]: { seen: ["tile-2"], archived: [], snoozed: {} } })
  })
})
