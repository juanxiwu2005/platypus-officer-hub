import { describe, expect, it } from "vitest"
import { reducer } from "../data/store"
import { STANDARD_WORKFLOW_TEMPLATE_ID } from "../data/workflowTemplates"
import { boardItems } from "../reminders/board"
import { digestCentre, reminderCentre } from "../reminders/centre"
import { DEMO_INCOMING_NAME, publicDemoSeed } from "./publicSeed"
import { aiSnapshot, demoSnapshot } from "../lib/aiContext"
import { installMemoryStorage, MemoryStorage, VISITOR_KEY, visitorId } from "./memoryStorage"

// The public demo club (Juanxi 2026-12-18): a small, fictional club the visitor runs as president.
describe("public demo club", () => {
  const s = publicDemoSeed()

  it("has five officers plus one incoming officer, each with their own availability", () => {
    const people = s.people
    expect(people.length).toBeGreaterThanOrEqual(5)
    expect(people.length).toBeLessThanOrEqual(6)
    expect(people.some(p => p.name === DEMO_INCOMING_NAME)).toBe(true)
    const slots = people.map(p => JSON.stringify(p.freeSlots ?? []))
    expect(new Set(slots).size).toBe(people.length)
    // Fictional addresses only.
    for (const p of people) if (p.email) expect(p.email).toMatch(/@example\.(org|com|edu)$/)
  })

  it("runs four events on the General event template", () => {
    expect(s.events).toHaveLength(4)
    for (const e of s.events) {
      expect(e.workflowRun?.templateId).toBe(STANDARD_WORKFLOW_TEMPLATE_ID)
      expect(s.nodes.some(n => n.eventId === e.id)).toBe(true)
    }
  })

  it("shows at most ten reminders on the dashboard, and has cheers, club tips and handoffs", () => {
    const q = reminderCentre(s)
    const items = boardItems(s, q, digestCentre(s, q), new Set())
    expect(items.length).toBeGreaterThan(0)
    expect(items.length).toBeLessThanOrEqual(10)
    expect(s.cheers?.cheers.length ?? 0).toBeGreaterThanOrEqual(5)
    expect(s.playbook?.answers.length ?? 0).toBeGreaterThan(20)
    const handoffs = s.handoffRoles.filter(h => h.incomingId || h.interview.length)
    expect(handoffs.length).toBeGreaterThanOrEqual(1)
    expect(handoffs.length).toBeLessThanOrEqual(2)
    expect(s.handoffRoles.some(h => h.incomingId && s.people.some(p => p.id === h.incomingId && p.name === DEMO_INCOMING_NAME))).toBe(true)
  })

  it("is the club a reset returns to", () => {
    const changed = reducer(s, { type: "setAi", enabled: !s.aiEnabled })
    expect(changed.aiEnabled).not.toBe(s.aiEnabled)
    expect(publicDemoSeed().aiEnabled).toBe(s.aiEnabled)
  })
})

describe("demo storage", () => {
  it("keeps saves in memory and the visitor id in real storage", () => {
    const real = new MemoryStorage()
    const win = { localStorage: real } as unknown as Window
    const { visitor, memory } = installMemoryStorage(win)
    expect(memory).toBe(true)
    expect(visitor).toMatch(/^[a-f0-9]{32}$/)
    expect(real.getItem(VISITOR_KEY)).toBe(visitor)
    win.localStorage.setItem("platypus.v1.demo", "{}")
    expect(real.getItem("platypus.v1.demo")).toBeNull()
    expect(visitorId(real)).toBe(visitor)
  })
})

describe("demo Ask snapshot", () => {
  it("is small enough for the model to answer in time and keeps the tasks that need attention", () => {
    const full = aiSnapshot(publicDemoSeed())
    const trimmed = demoSnapshot(full) as typeof full
    expect(JSON.stringify(full).length).toBeGreaterThan(50_000)
    expect(JSON.stringify(trimmed).length).toBeLessThan(30_000)
    const kept = new Set(trimmed.tasks.map(t => t.id))
    for (const t of full.tasks) {
      if (t.status !== "accepted" && t.status !== "done") expect(kept.has(t.id)).toBe(true)
      if ("overdue" in t && t.overdue) expect(kept.has(t.id)).toBe(true)
    }
    expect(trimmed.events).toEqual(full.events)
    expect(trimmed.people).toEqual(full.people)
  })

  it("leaves data without a date or task list as it is", () => {
    expect(demoSnapshot({ club: { name: "x" } })).toEqual({ club: { name: "x" } })
    expect(demoSnapshot(null)).toEqual({})
  })
})
