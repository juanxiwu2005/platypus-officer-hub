import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import type { DemoState, Node } from "../data/types"
import { addDays } from "../lib/dates"
import { URGENT_OVERDUE_DAYS, urgentDigestText, urgentItems } from "./urgency"

const base = seedDemo(undefined, "v2")
const template = base.nodes.find(n => n.eventId && base.events.some(e => e.id === n.eventId))!
const event = base.events.find(e => e.id === template.eventId)!
const task = (id: string, patch: Partial<Node>): Node => ({ ...template, id, title: id, status: "in_progress", ...patch })
const club = (nodes: Node[], eventDate = addDays(base.today, 30)): DemoState =>
  ({ ...base, nodes, events: base.events.map(e => e.id === event.id ? { ...e, date: eventDate } : e) })

describe("urgency rule (Juanxi, Dec 12: overdue 3 days)", () => {
  it("a task is urgent from 3 days past its due date, never before, and never once done", () => {
    const s = club([
      task("two-days", { clubDeadline: addDays(base.today, -2) }),
      task("three-days", { clubDeadline: addDays(base.today, -URGENT_OVERDUE_DAYS) }),
      task("ten-days", { clubDeadline: addDays(base.today, -10) }),
      task("done", { clubDeadline: addDays(base.today, -10), status: "done" }),
    ])
    expect(urgentItems(s).map(u => [u.nodeId, u.reason, u.daysLate])).toEqual([["ten-days", "overdue", 10], ["three-days", "overdue", 3]])
  })

  it("an event within a week makes a task with no owner urgent, and a forecast red one when the forecast is given", () => {
    const soon = club([
      task("no-owner", { ownerId: null, clubDeadline: addDays(base.today, 2) }),
      task("red", { clubDeadline: addDays(base.today, 2) }),
      task("fine", { clubDeadline: addDays(base.today, 2) }),
    ], addDays(base.today, 5))
    const forecast = { nodes: { red: { color: "red" }, fine: { color: "green" } } }
    expect(urgentItems(soon).map(u => u.nodeId)).toEqual(["no-owner"])
    expect(urgentItems(soon, forecast).map(u => [u.nodeId, u.reason])).toEqual([["no-owner", "unowned_soon"], ["red", "forecast_red_soon"]])
    // The same tasks with the event a month away are not urgent.
    expect(urgentItems({ ...soon, events: club([]).events }, forecast)).toEqual([])
  })

  it("the president's email groups the tasks by event, club tasks last, with no links", () => {
    const s = club([task("late", { clubDeadline: addDays(base.today, -4) }), task("club", { eventId: null, clubDeadline: addDays(base.today, -5) })])
    const mail = urgentDigestText(s, urgentItems(s))
    expect(mail.subject).toBe(`2 urgent tasks in ${s.org.name}`)
    expect(mail.body.indexOf(event.name)).toBeLessThan(mail.body.indexOf("Club tasks"))
    expect(mail.body).toContain("- late: 4 days overdue")
    expect(mail.body).not.toMatch(/https?:/)
  })
})
