import { describe, expect, it } from "vitest"
import { reducer } from "../data/store"
import { seedDemo } from "../data/seed"
import type { ReminderMode } from "../data/types"
import { digestCentre, reminderCentre } from "./centre"
import { bands, boardItems, CLUB_SCOPE, GROUP_AT, groupByScope, isOpenItem, seenKeyOf, waitingPhrase, type BoardItem } from "./board"

const club = (mode: ReminderMode | null) => {
  const s = seedDemo(undefined, "v2")
  return reducer({ ...s, org: { ...s.org, settings: { ...s.org.settings, reminderMode: mode ?? undefined } } }, { type: "upgradeReminderPlan" })
}
const board = (mode: ReminderMode | null, seen: ReadonlySet<string> = new Set()) => {
  const s = club(mode), q = reminderCentre(s), dc = digestCentre(s, q), items = boardItems(s, q, dc, seen)
  return { s, items, lights: bands(s, q, dc, items, seen) }
}

describe("traffic-light board (z1 v4)", () => {
  it("review modes: emails to approve, no owner, then behind schedule in red; waiting and stuck in amber; green on hold", () => {
    const { items, lights } = board("review_then_auto")
    const red = items.filter(x => x.band === "red").map(x => x.id)
    // Tasks 3+ days overdue lead as urgent; the light counts only them.
    // Speaker Night's tasks were assigned today, so all five owners get today's email (the "created" reminder, Juanxi 2026-12-12).
    expect(red).toEqual(["task:t-recon", "task:t-silence", "mail:maya", "mail:jordan", "mail:sam", "mail:alex", "mail:priya", "task:t-photos",
      "task:t-tabling", "task:e-founder:materials"])
    expect(items.filter(x => x.urgent).map(x => x.group)).toEqual(["Urgent", "Urgent"])
    expect(items.filter(x => x.band === "amber").map(x => x.kind)).toEqual(["waiting", "waiting", "waiting", "waiting", "stuck", "stuck"])
    expect(lights.map(b => [b.heading, b.summary, b.count])).toEqual([
      ["Needs you now", "2 urgent tasks · 5 simulations to approve · 2 without an owner · 1 behind schedule", 2],
      ["Keep an eye on", "4 waiting on someone · 2 stuck", 6],
      ["Drafts are ready", "Review drafts before simulating.", 0],
    ])
    // Every item is listed once.
    expect(new Set(items.map(x => x.id)).size).toBe(items.length)
  })

  it("auto_email: today's emails are in green as going out, never in red", () => {
    const { items, lights } = board("auto_email")
    expect(items.some(x => x.kind === "mail")).toBe(false)
    expect(items.filter(x => x.band === "green").map(x => x.id)).toEqual(["going:maya", "going:jordan", "going:sam", "going:alex", "going:priya"])
    expect(lights[2].heading).toBe("Reminder activity")
    expect(lights[0].summary).toBe("2 urgent tasks · 2 without an owner · 1 behind schedule")
  })

  // DECISIONS §7a: a club without a saved choice reviews its reminders; they are never off and never sent by hand.
  it("no mode: the same as review, with emails to approve and drafts ready", () => {
    const { items, lights } = board(null)
    expect(items.filter(x => x.kind === "mail").map(x => x.group)).toEqual(Array(5).fill("Email simulations to approve"))
    expect(lights[2]).toMatchObject({ heading: "Drafts are ready", summary: "Review drafts before simulating." })
  })

  it("a seen item leaves the count; the seen key changes when the task's owner, status or dates change", () => {
    const first = board("review_then_auto")
    const news = first.items.find(x => x.nodeId === "t-news")!
    const seen = new Set([news.seenKey!])
    const after = board("review_then_auto", seen)
    expect(isOpenItem(after.items.find(x => x.nodeId === "t-news")!, seen)).toBe(false)
    expect(after.lights[1].summary).toBe("3 waiting on someone · 2 stuck")
    const node = first.s.nodes.find(n => n.id === "t-news")!
    expect(seenKeyOf({ ...node, ownerId: "maya" }, "waiting")).not.toBe(news.seenKey)
    expect(seenKeyOf({ ...node, clubDeadline: "2026-12-01" }, "waiting")).not.toBe(news.seenKey)
    expect(seenKeyOf(node, "waiting")).toBe(news.seenKey)
  })

  it("free text after Waiting on reads mid-sentence, keeping acronyms", () => {
    expect(waitingPhrase("A reply from the USG office")).toBe("a reply from the USG office")
    expect(waitingPhrase("USG finance")).toBe("USG finance")
    expect(waitingPhrase(undefined)).toBe("")
  })

  it("plan A: a crowded light groups its task tiles by event, most unread first, with a count line per event", () => {
    const task = (i: number, scope: { id: string; name: string }, kind: BoardItem["kind"]): BoardItem =>
      ({ id: `task:n${i}`, band: "red", kind, nodeId: `n${i}`, seenKey: `k${i}`, scope, group: "Behind schedule", title: `Task ${i}`, meta: "", tag: { label: "", tone: "late" } })
    const gala = { id: "e-gala", name: "Spring Gala" }, pitch = { id: "e-pitch", name: "Pitch Night" }
    const mail: BoardItem = { id: "mail:maya", band: "red", kind: "mail", recipientId: "maya", group: "Email simulations to approve", title: "Maya", meta: "", tag: { label: "", tone: "plain" } }
    const items = [mail, ...Array.from({ length: GROUP_AT + 1 }, (_, i) => task(i, i < 4 ? gala : i < 10 ? pitch : CLUB_SCOPE, i % 3 ? "overdue" : "behind"))]
    // Short lights stay flat, and so does a crowded light with a single event.
    expect(groupByScope(items.slice(0, GROUP_AT + 1), new Set())).toBeNull()
    expect(groupByScope([mail, ...Array.from({ length: GROUP_AT + 1 }, (_, i) => task(i, gala, "overdue"))], new Set())).toBeNull()
    const groups = groupByScope(items, new Set(["k4", "k5", "k6"]))!
    expect(groups.map(g => [g.name, g.items.length, g.open])).toEqual([["Spring Gala", 4, 4], ["Pitch Night", 6, 3], ["Club tasks", 3, 3]])
    expect(groups[0].counts).toBe("2 overdue · 2 behind")
    // Emails are never inside an event group.
    expect(groups.flatMap(g => g.items).some(x => x.kind === "mail")).toBe(false)
  })

  it("every task tile names its event, or Club tasks", () => {
    const { s, items } = board("review_then_auto")
    for (const x of items.filter(i => i.nodeId)) {
      const n = s.nodes.find(m => m.id === x.nodeId)!
      expect(x.scope?.name).toBe(n.eventId ? s.events.find(e => e.id === n.eventId)!.name : "Club tasks")
    }
  })
})
