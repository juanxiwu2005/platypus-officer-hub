import { describe, expect, it } from "vitest"
import { reducer } from "../data/store"
import { seedDemo } from "../data/seed"
import type { ReminderMode } from "../data/types"
import { digestCentre, reminderCentre } from "./centre"
import { bands, boardItems, isOpenItem, seenKeyOf, waitingPhrase } from "./board"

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
    expect(red).toEqual(["mail:maya", "mail:jordan", "mail:priya", "task:t-photos", "task:t-tabling",
      "task:t-recon", "task:t-silence", "task:e-founder:materials", "task:t-room", "task:t-agenda"])
    expect(items.filter(x => x.band === "amber").map(x => x.kind)).toEqual(["waiting", "waiting", "waiting", "waiting", "stuck", "stuck"])
    expect(lights.map(b => [b.heading, b.summary, b.count])).toEqual([
      ["Needs you now", "3 simulations to approve · 2 without an owner · 5 behind schedule", 10],
      ["Keep an eye on", "4 waiting on someone · 2 stuck", 6],
      ["Drafts are ready", "Review drafts before simulating.", 0],
    ])
    // Every item is listed once.
    expect(new Set(items.map(x => x.id)).size).toBe(items.length)
  })

  it("auto_email: today's emails are in green as going out, never in red", () => {
    const { items, lights } = board("auto_email")
    expect(items.some(x => x.kind === "mail")).toBe(false)
    expect(items.filter(x => x.band === "green").map(x => x.id)).toEqual(["going:maya", "going:jordan", "going:priya"])
    expect(lights[2].heading).toBe("Reminder activity")
    expect(lights[0].summary).toBe("2 without an owner · 5 behind schedule")
  })

  // DECISIONS §7a: a club without a saved choice reviews its reminders; they are never off and never sent by hand.
  it("no mode: the same as review, with emails to approve and drafts ready", () => {
    const { items, lights } = board(null)
    expect(items.filter(x => x.kind === "mail").map(x => x.group)).toEqual(["Email simulations to approve", "Email simulations to approve", "Email simulations to approve"])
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
})
