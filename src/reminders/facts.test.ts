import { describe, expect, it } from "vitest"
import { seedDemo } from "../data/seed"
import type { DemoState, Node } from "../data/types"
import { applySchedule } from "../engine/schedule"
import { isBusinessDay, shiftWork } from "../engine/calendar"
import { buildReminderFacts, buildReminderInput, reminderPeople, reminderSenderName } from "./facts"
import type { ReminderRuntime } from "./contracts"

const base = seedDemo(undefined, "v2")
const room = base.nodes.find(n => n.stepKey === "venue")!
const event = base.events.find(e => e.id === room.eventId)!
const runtime: ReminderRuntime = { version: 1, activatedOn: base.today, sequence: 0, updates: [], deliveries: [], waitingRequests: [] }
const roomState = (headcount: number, venue: "campus" | "offcampus" = "campus"): DemoState => ({
  ...base,
  events: base.events.map(e => e.id === event.id ? { ...e, name: "Speaker Night", headcount, date: "2027-04-16", venue } : e),
  nodes: base.nodes.map(n => n.id === room.id ? { ...n, clubDeadline: "2027-03-31", latestStart: "2027-03-28" } : n),
})

describe("rule-only reminder facts", () => {
  it("uses the actual activity, count and event date in a concrete booking requirement", () => {
    const facts = buildReminderFacts(roomState(40), room.id)!
    expect(facts.eventName).toBe("Speaker Night")
    expect(facts.requirement).toBe("Reserve a room for 40 attendees for Speaker Night on Apr 16 and record the booking confirmation.")
    expect(facts.due).toBe("2027-03-31")
    expect(facts.startOn).toBe("2027-03-28")
    expect(facts.requirement).not.toMatch(/Mar 31|Mar 28|Task due|Start by/)
    expect(buildReminderFacts(roomState(65), room.id)?.requirement).toContain("65 attendees")
  })

  it("omits missing or invalid counts rather than copying the illustrative 40 attendees", () => {
    for (const count of [0, -1, 3.5, Number.NaN]) {
      const facts = buildReminderFacts(roomState(count), room.id)!
      expect(facts.requirement).not.toContain("attendees")
      expect(facts.requirement).not.toContain("40")
    }
  })

  it("does not turn an invalid existing event date into a different calendar date in the requirement", () => {
    const s = roomState(40)
    s.events = s.events.map(e => e.id === event.id ? { ...e, date: "2027-02-30" } : e)
    const facts = buildReminderFacts(s, room.id)!
    expect(facts.requirement).not.toMatch(/Mar 2|Invalid Date/)
    expect(facts.requirement).toBe("Reserve a room for 40 attendees for Speaker Night and record the booking confirmation.")
  })

  it("keeps an explicitly off-campus room away from the ASU Student Unions action", () => {
    const facts = buildReminderFacts(roomState(40, "offcampus"), room.id)!
    expect(facts.requirement).toContain("Confirm the venue for 40 attendees")
    expect(facts.actionLink).toBeNull()
  })

  it("preserves an existing written why instead of generating an unsupported consequence", () => {
    const s = { ...base, nodes: base.nodes.map(n => n.id === room.id ? { ...n, why: "The accessible layout must be confirmed first" } : n) }
    expect(buildReminderFacts(s, room.id)?.importance).toBe("The accessible layout must be confirmed first.")
  })

  it("uses an actual prerequisite relationship when no why was recorded", () => {
    const s = { ...base, nodes: base.nodes.map(n => n.id === room.id ? { ...n, why: "" } : n) }
    const facts = buildReminderFacts(s, room.id)!
    const dependent = s.nodes.filter(n => n.dependsOn.includes(room.id)).sort((a, b) => a.id.localeCompare(b.id))[0]
    expect(facts.importance).toBe(`“${dependent.title}” depends on this task.`)
    expect(facts.importance).not.toContain("can start")
  })

  it("handles standalone and orphaned activity tasks without borrowing a different activity", () => {
    const standalone = buildReminderFacts(base, "t-room")!
    expect([standalone.eventId, standalone.eventName, standalone.eventDate]).toEqual([null, null, null])
    expect(standalone.requirement).toBe("Book the spring weekly meeting room.")
    const s = { ...base, events: base.events.filter(e => e.id !== event.id) }
    const orphan = buildReminderFacts(s, room.id)!
    expect([orphan.eventId, orphan.eventName, orphan.eventDate]).toEqual([null, null, null])
    expect(orphan.requirement).not.toContain("attendees")
    expect(buildReminderFacts(base, "missing-task")).toBeNull()
  })

  it("keeps a custom task's wording and has an honest fallback when purpose is missing", () => {
    const source = base.nodes.find(n => n.id === "t-room")!
    const s = { ...base, nodes: [{ ...source, title: "Call the workshop host", why: "", ruleIds: [] }] }
    const facts = buildReminderFacts(s, source.id)!
    expect(facts.requirement).toBe("Call the workshop host.")
    expect(facts.importance).toBe("Part of the club's work.")
    expect(facts.actionLink).toBeNull()
  })

  it("does not rewrite an existing date or treat title edits as a new plan", () => {
    const facts = buildReminderFacts(base, room.id)!
    expect(facts.planKey).toBe(JSON.stringify([room.id, room.ownerId, room.ownerVersion ?? 0, room.clubDeadline, room.latestStart]))
    const change = (patch: Partial<typeof room>) => buildReminderFacts({ ...base, nodes: base.nodes.map(n => n.id === room.id ? { ...n, ...patch } : n) }, room.id)!
    expect(change({ title: "A different task title", tags: ["tag-new"] }).planKey).toBe(facts.planKey)
    expect(change({ clubDeadline: "2027-05-01" }).planKey).not.toBe(facts.planKey)
    expect(change({ ownerId: "sam" }).planKey).not.toBe(facts.planKey)
    expect(change({ ownerVersion: (room.ownerVersion ?? 0) + 1 }).planKey).not.toBe(facts.planKey)
  })

  it("passes waiting text and a chosen person separately without guessing a recipient", () => {
    const s = { ...base, nodes: base.nodes.map(n => n.id === room.id ? { ...n, waitingOn: "Maya's approval", waitingOnPersonId: undefined } : n) }
    expect(buildReminderFacts(s, room.id)).toMatchObject({ waitingOn: "Maya's approval", waitingOnPersonId: null })
    const chosen = { ...s, nodes: s.nodes.map(n => n.id === room.id ? { ...n, waitingOnPersonId: "maya" } : n) }
    expect(buildReminderFacts(chosen, room.id)?.waitingOnPersonId).toBe("maya")
  })
})

describe("reminder people and input", () => {
  it("excludes former and incoming officers from active recipients while retaining history identity", () => {
    const s = { ...base, people: base.people.map(p => p.id === "jordan" ? { ...p, leftOn: base.today } : p.id === "sam" ? { ...p, incomingFor: "r-mkt" } : p) }
    const people = reminderPeople(s)
    expect(people.find(p => p.id === "jordan")).toMatchObject({ active: false, name: "Jordan Patel" })
    expect(people.find(p => p.id === "sam")?.active).toBe(false)
    expect(people.find(p => p.id === "maya")?.active).toBe(true)
  })

  it("requires current role ownership for leadership and keeps actual recipient channel preferences", () => {
    expect(reminderPeople(base).find(p => p.id === "alex")?.lead).toBe(true)
    expect(reminderPeople(base).find(p => p.id === "jordan")?.channel).toBe("sms")
    const s = { ...base, roles: base.roles.map(r => r.fn === "president" ? { ...r, holderId: null } : r) }
    expect(reminderPeople(s).find(p => p.id === "alex")?.lead).toBe(false)
    const former = { ...base, people: base.people.map(p => p.id === "alex" ? { ...p, leftOn: base.today } : p) }
    expect(reminderPeople(former).find(p => p.id === "alex")?.lead).toBe(false)
  })

  it("adapts settings and runtime without side effects or requiring AI/network access", () => {
    const s = structuredClone(base)
    const before = structuredClone(s)
    const input = buildReminderInput(s, runtime)
    // The sample club starts on "I review, Platypus sends" (S2); an old save without a choice, or with the withdrawn manual choice,
    // reads the same (DECISIONS §7a).
    expect(input.mode).toBe("review_then_auto")
    const { reminderMode: _gone, ...settings } = s.org.settings; void _gone
    expect(buildReminderInput({ ...s, org: { ...s.org, settings } }, runtime).mode).toBe("review_then_auto")
    expect(buildReminderInput({ ...s, org: { ...s.org, settings: { ...settings, reminderMode: "review_then_self" } } }, runtime).mode).toBe("review_then_auto")
    expect(input.maxPerTask).toBe(base.org.settings.maxRemindersPerTask)
    expect(input.today).toBe(base.today)
    expect(input.runtime).toBe(runtime)
    expect(input.tasks).toHaveLength(base.nodes.length)
    expect(s).toEqual(before)
    expect(runtime.deliveries).toEqual([])
    const mode = { ...s, org: { ...s.org, settings: { ...s.org.settings, reminderMode: "auto_email" as const } } }
    expect(buildReminderInput(mode, runtime).mode).toBe("auto_email")
  })
})

describe("who signs a reminder email (C2)", () => {
  const nameOf = (id: string) => base.people.find(p => p.id === id)!.name
  // The seed club has no vice president, so the treasurer's role becomes one here.
  const maya = base.people.find(p => p.id === "maya")!
  const withVp: DemoState = { ...base, roles: base.roles.map(r => r.id === maya.roleId ? { ...r, fn: "vice_president" } : r) }
  it("is the president or vice president preparing it, by their saved name", () => {
    for (const [state, viewerId] of [[base, "alex"], [withVp, "maya"]] as const) {
      expect(reminderSenderName({ ...state, viewerId })).toBe(nameOf(viewerId))
      expect(reminderSenderName({ ...state, viewerId }, "manual")).toBe(nameOf(viewerId))
      expect(reminderSenderName({ ...state, viewerId }, "platypus")).toBe(nameOf(viewerId))
    }
  })
  it("is nobody for an automatic email or a viewer who cannot lead", () => {
    expect(reminderSenderName({ ...base, viewerId: "alex" }, "automatic")).toBeNull()
    expect(reminderSenderName({ ...base, viewerId: "maya" })).toBeNull()
  })
})

describe("the owner's extra days and the task-created date (Juanxi 2026-12-12)", () => {
  it("keeps the task's own due date and takes the latest start the rule engine set with the owner's extra days", () => {
    const s = roomState(40)
    const owner = s.nodes.find(n => n.id === room.id)!.ownerId!
    const early = (days: number) => {
      const planned = applySchedule({ ...s, people: s.people.map(p => p.id === owner ? { ...p, daysEarly: days } : p) })
      return { facts: buildReminderFacts(planned, room.id)!, node: planned.nodes.find(n => n.id === room.id)! }
    }
    const none = early(0), two = early(2)
    expect(two.facts.due).toBe(none.facts.due)
    expect(two.facts.due).toBe(two.node.clubDeadline)
    expect(two.facts.startOn).toBe(two.node.latestStart)
    expect(two.facts.startOn).toBe(shiftWork(none.facts.startOn!, -2, isBusinessDay))
    expect(two.facts.planKey).not.toBe(none.facts.planKey)
  })
  it("dates the task-created reminder on the day the task reached its current owner", () => {
    const s = roomState(40)
    const facts = (patch: Partial<Node>) => buildReminderFacts({ ...s, nodes: s.nodes.map(n => n.id === room.id ? { ...n, ...patch } : n) }, room.id)!.createdOn
    expect(facts({ createdOn: undefined, assignedOn: "2027-03-01" })).toBe("2027-03-01")
    expect(facts({ createdOn: "2027-03-01", assignedOn: "2027-03-04" })).toBe("2027-03-04")
    expect(facts({ createdOn: "2027-03-05", assignedOn: "2027-03-04" })).toBe("2027-03-05")
    expect(facts({ createdOn: undefined, assignedOn: undefined })).toBeNull()
  })
  it("marks a task whose owner already had the real assignment email for this assignment, and no other", () => {
    const s = roomState(40)
    const node = s.nodes.find(n => n.id === room.id)!
    const mail = { id: `mail:${room.id}`, nodeId: room.id, toId: node.ownerId!, fromId: "alex", sentOn: s.today }
    const announced = (taskEmails: NonNullable<typeof s.taskEmails>, patch: Partial<Node> = {}) =>
      buildReminderFacts({ ...s, taskEmails, nodes: s.nodes.map(n => n.id === room.id ? { ...n, ...patch } : n) }, room.id)!.announcedByEmail
    expect(announced([{ ...mail, deliveryRequested: true, ownerVersion: node.ownerVersion ?? 0 }])).toBe(true)
    // A demo record (no real email asked for), another owner, or a later assignment of the same task is not announced.
    expect(announced([mail])).toBeUndefined()
    expect(announced([{ ...mail, toId: "someone-else", deliveryRequested: true, ownerVersion: node.ownerVersion ?? 0 }])).toBeUndefined()
    expect(announced([{ ...mail, deliveryRequested: true, ownerVersion: node.ownerVersion ?? 0 }], { ownerVersion: (node.ownerVersion ?? 0) + 1 })).toBeUndefined()
  })
})
