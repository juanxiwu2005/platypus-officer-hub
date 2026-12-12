// @vitest-environment node
import { describe, expect, it } from "vitest"
import { seedDemo } from "../../data/seed"
import type { DemoState, Node } from "../../data/types"
import { MAX_TASK_ROWS, taskUsageEvents } from "./taskEvents"

const base = seedDemo(undefined, "v2")
const template = base.nodes[0]
const ctx = { userId: "user-1", clubId: "club-1", personId: "jordan", now: Date.UTC(2026, 11, 12, 18), actionTypes: [] as string[] }

const node = (id: string, patch: Partial<Node> = {}): Node => ({
  ...template, id, title: `Secret title ${id}`, ownerId: null, status: "unclaimed", stepKey: null, workflowSource: undefined,
  clubDeadline: null, clubDeadlineOverride: null, completedOn: undefined, ...patch,
})
const club = (nodes: Node[], patch: Partial<DemoState> = {}): DemoState => ({ ...base, today: "2026-12-12", nodes, ...patch })
const events = (before: DemoState, after: DemoState, extra: Partial<typeof ctx> = {}) => taskUsageEvents(before, after, { ...ctx, ...extra })

describe("taskUsageEvents", () => {
  it("records nothing when nothing changed", () => {
    const a = node("n1")
    expect(events(club([a]), club([a]))).toEqual([])
    expect(events(club([a]), club([{ ...a }]))).toEqual([])
  })

  it("records a new task, and its assignment when it has an owner", () => {
    const rows = events(club([]), club([node("n1"), node("n2", { ownerId: "sam", status: "accepted", stepKey: "budget",
      workflowSource: { runId: "r", templateId: "tpl-1", templateVersion: 1, templateStepId: "step-9" } })]))
    expect(rows.map(r => [r.event, r.task_id])).toEqual([["task_created", "n1"], ["task_created", "n2"], ["task_assigned", "n2"]])
    expect(rows[2]).toMatchObject({ template_id: "tpl-1", step_key: "budget", to_status: "accepted", user_id: "user-1", club_id: "club-1", person_id: "jordan",
      session_id: null, route: null, device: null, occurred_at: new Date(ctx.now).toISOString() })
  })

  it("falls back to the template step id for the step key", () => {
    const rows = events(club([]), club([node("n1", { workflowSource: { runId: "r", templateId: "tpl", templateVersion: 1, templateStepId: "s-3" } })]))
    expect(rows[0]).toMatchObject({ template_id: "tpl", step_key: "s-3" })
  })

  it("tells a claim by the acting person from an assignment to someone else", () => {
    const a = node("n1")
    expect(events(club([a]), club([{ ...a, ownerId: "jordan" }])).map(r => r.event)).toEqual(["task_claimed"])
    expect(events(club([a]), club([{ ...a, ownerId: "sam" }])).map(r => r.event)).toEqual(["task_assigned"])
    expect(events(club([{ ...a, ownerId: "sam" }]), club([{ ...a, ownerId: null }]))).toEqual([])
  })

  it("counts accepting a task sent to you as a claim", () => {
    const a = node("n1", { ownerId: "jordan", status: "unclaimed" })
    const rows = events(club([a]), club([{ ...a, status: "accepted" }]))
    expect(rows.map(r => [r.event, r.from_status, r.to_status])).toEqual([["task_status", "unclaimed", "accepted"], ["task_claimed", "unclaimed", "accepted"]])
  })

  it("records status changes, done with its deadline and day, and reopening", () => {
    const a = node("n1", { ownerId: "sam", status: "in_progress", clubDeadline: "2026-12-14", clubDeadlineOverride: "2026-12-14" })
    const done = events(club([a]), club([{ ...a, status: "done", completedOn: "2026-12-13" }]))
    expect(done.map(r => r.event)).toEqual(["task_status", "task_done"])
    expect(done[1]).toMatchObject({ from_status: "in_progress", to_status: "done", props: { deadline: "2026-12-14", doneOn: "2026-12-13" } })

    const noDay = events(club([a]), club([{ ...a, status: "done", clubDeadline: null, clubDeadlineOverride: null }]))
    expect(noDay[1].props).toEqual({ doneOn: "2026-12-12" })
    expect(noDay.find(r => r.event === "task_target_changed")).toBeTruthy()

    const reopened = events(club([{ ...a, status: "done" }]), club([{ ...a, status: "in_progress" }]))
    expect(reopened.map(r => r.event)).toEqual(["task_status", "task_reopened"])
  })

  it("records a changed target date and says whether a person or the schedule moved it", () => {
    const a = node("n1", { clubDeadline: "2026-12-20" })
    expect(events(club([a]), club([{ ...a, clubDeadlineOverride: "2026-12-18", clubDeadline: "2026-12-18" }]))[0])
      .toMatchObject({ event: "task_target_changed", props: { source: "override" } })
    expect(events(club([a]), club([{ ...a, clubDeadline: "2026-12-19" }]))[0].props).toEqual({ source: "schedule" })
  })

  it("adds one action row per accepted action type, deduplicated and capped", () => {
    const types = ["setStatus", "setStatus", "claimTask", "bad type!", ...Array.from({ length: 30 }, (_, i) => `type${i}`)]
    const rows = events(club([]), club([]), { actionTypes: types })
    expect(rows.every(r => r.event === "action")).toBe(true)
    expect(rows).toHaveLength(20)
    expect(rows.slice(0, 2).map(r => r.props)).toEqual([{ type: "setStatus" }, { type: "claimTask" }])
  })

  it("never copies a title or any other text", () => {
    const a = node("n1")
    const rows = events(club([]), club([{ ...a, ownerId: "sam", instructions: "Private note", why: "Because" }]))
    const text = JSON.stringify(rows)
    expect(text).not.toContain("Secret title")
    expect(text).not.toContain("Private note")
    expect(text).not.toContain("Because")
  })

  it("caps the rows at 100", () => {
    const many = Array.from({ length: 80 }, (_, i) => node(`n${i}`, { ownerId: "sam" }))
    expect(events(club([]), club(many), { actionTypes: ["a"] })).toHaveLength(MAX_TASK_ROWS)
  })
})
