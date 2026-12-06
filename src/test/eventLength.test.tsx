import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { seedDemo } from "../data/seed"
import { reducer, type Action } from "../data/store"
import { applySchedule } from "../engine/schedule"
import { applyForPerson } from "../server/core"
import { createWorkflowMilestoneGraph, workflowMilestoneDates } from "../engine/workflowMilestones"
import { eventLengthChoices, newWorkflowTemplate, publishWorkflowTemplate, saveWorkflowTemplateDraft, usualEventDays, findWorkflowTemplateVersion } from "../data/workflowTemplates"
import { addDays } from "../lib/dates"
import { ensureWorkflowPresetTeams } from "../data/workflowTeamDefaults"
import type { ChangeSet, DemoState, EventDayCount, StepTemplate, WorkflowTemplateDraft } from "../data/types"
import type { ChatCard } from "../lib/assistant"

/**
 * DECISIONS §11.14 (Juanxi, 2026-12-05): a new event is asked how long it lasts, one to three days, with the workflow's "Usually
 * lasts" as the default. The answer is stored where the event's own copy keeps its "Event lasts" (the copy's event days), so the
 * browser and the server (applyForPerson) make the same event. Drafts and events saved before the question load unchanged.
 */
const store = vi.hoisted(() => ({ state: undefined as unknown as DemoState }))
const tryCommitPlan = (actions: Action[]) => {
  const next = actions.reduce(reducer, store.state)
  if (next === store.state) return false
  store.state = next
  return true
}
vi.mock("../data/store", async importOriginal => ({ ...(await importOriginal<typeof import("../data/store")>()), useStore: () => ({ state: store.state, dispatch: (a: Action) => { store.state = reducer(store.state, a) }, tryCommitPlan, getState: () => store.state }) }))

import { eventFromForm, PlanForm } from "../components/rail/PlanForm"

/** The seed club with its preset teams, as every saved club has them after loading (withWorkflowTeams). */
const base = ensureWorkflowPresetTeams(seedDemo(undefined, "v2"))
const standard = { templateId: "standard-event", templateVersion: 1 }
const date = addDays(base.today, 60)
const form = (): Extract<ChatCard, { kind: "form" }> => ({ kind: "form", id: "f1", date, prefill: { name: "Fictional film night" } })
const daysOf = (s: DemoState, eventId = "made:0") => s.events.find(e => e.id === eventId)!.workflowRun!.snapshot.milestoneGraph?.eventDays.length ?? 1
/** Review event, then Create event, through the real reducer. */
function create(s: DemoState, eventDays?: EventDayCount, choice = standard, id = "made"): DemoState {
  const plan = eventFromForm(s, form(), choice, id, undefined, eventDays)
  if ("error" in plan) throw new Error(plan.error)
  const drafted = reducer(s, { type: "draftChanges", changeSet: plan.changeSet })
  return reducer(drafted, { type: "reviewChange", id, index: 0, decision: "applied", op: plan.op, human: plan.human })
}
/** A fictional custom workflow whose events usually last two days. */
function withTwoDayTemplate(s: DemoState, id = "festival", question?: string): DemoState {
  const ownerRoleId = s.roles.find(role => role.fn === "programs")!.id
  const step = (key: string, title: string, extra: Partial<StepTemplate> = {}): StepTemplate => ({ key, title, fn: "programs", ownerRoleId, phase: "prepare", estDays: 1, tier: "light", why: "Fictional step.", source: "Created by the club", custom: true, ...extra })
  const steps = [step("t-book", "Book the hall"), step("t-pack", "Pack up", { phase: "close", dependsOn: ["t-book"], ...(question ? { customCond: "cc-1" } : {}) })]
  const teamId = `${id}-team`
  const stepTeams = Object.fromEntries(steps.map(item => [item.key, teamId]))
  let next: DemoState = { ...s, org: { ...s.org, workflowTeams: [...(s.org.workflowTeams ?? []), { id: teamId, name: `${id} team` }] } }
  const name = question ? `Workflow for ${question}` : "Weekend festival"
  next = newWorkflowTemplate(next, id, name)
  const draft: WorkflowTemplateDraft = { name, kind: "custom", baseVersion: 0, steps, ...(question ? { customConditions: [{ id: "cc-1", label: question }] } : {}), teamMap: { version: 1, workflowId: id, stepTeams }, milestoneGraph: createWorkflowMilestoneGraph(steps, stepTeams, 2) }
  return publishWorkflowTemplate(saveWorkflowTemplateDraft(next, id, draft), id)
}
const festival = { templateId: "festival", templateVersion: 1 }

beforeEach(() => { store.state = base })
afterEach(cleanup)

describe("the event length is stored as the event's own Event lasts", () => {
  it("defaults to the workflow's Usually lasts, leaving the event exactly as before", () => {
    expect(usualEventDays(findWorkflowTemplateVersion(base, "standard-event", 1)!)).toBe(1)
    const plain = create(base)
    const asked = create(base, 1)
    expect(asked.events).toEqual(plain.events)
    expect(asked.nodes).toEqual(plain.nodes)
    // The implicit standard workflow keeps no milestone graph for a one-day event, as before.
    expect(plain.events.find(e => e.id === "made:0")!.workflowRun!.snapshot.milestoneGraph).toBeUndefined()
    const two = withTwoDayTemplate(base)
    expect(usualEventDays(findWorkflowTemplateVersion(two, "festival", 1)!)).toBe(2)
    expect(daysOf(create(two, undefined, festival))).toBe(2)
  })

  it("two days gives the event a second day, as Event lasts does later", () => {
    const made = applySchedule(create(base, 2))
    expect(daysOf(made)).toBe(2)
    const graph = made.events.find(e => e.id === "made:0")!.workflowRun!.snapshot.milestoneGraph!
    expect(workflowMilestoneDates(graph, date)).toMatchObject({ __event__: date, __event2__: addDays(date, 1) })
    // Closing tasks count from Day 2.
    expect(Object.values(graph.taskAnchors).some(anchor => anchor.eventDayId === "__event2__")).toBe(true)
    const dependencies = (state: DemoState) => Object.fromEntries(state.nodes.filter(node => node.eventId === "made:0").map(node => [node.id, node.dependsOn]))
    expect(dependencies(made)).toEqual(dependencies(create(base, 1)))
    // One day on a two-day workflow folds Day 2 away.
    expect(daysOf(create(withTwoDayTemplate(base), 1, festival))).toBe(1)
  })

  it("refuses a length that is not one to three days, and two days where the workflow cannot have them", () => {
    expect(eventFromForm(base, form(), standard, "bad", undefined, 4 as never)).toEqual({ error: "An event lasts one to three days." })
    // Without teams the standard workflow has no valid two-day graph (its Edit flow cannot add a day either): one day only.
    const teamless = seedDemo(undefined, "v2")
    expect(eventLengthChoices(teamless, findWorkflowTemplateVersion(teamless, "standard-event", 1)!)).toEqual([1])
    expect(eventLengthChoices(base, findWorkflowTemplateVersion(base, "standard-event", 1)!)).toEqual([1, 2, 3])
    expect(eventFromForm(teamless, form(), standard, "bad", undefined, 2)).toEqual({ error: "This workflow cannot be set to that event length." })
    expect("error" in eventFromForm(teamless, form(), standard, "ok", undefined, 1)).toBe(false)
  })

  it("the server makes the same event (applyForPerson)", () => {
    const plan = eventFromForm(base, form(), standard, "made", undefined, 2)
    if ("error" in plan) throw new Error(plan.error)
    const served = applyForPerson(base, "alex", [
      { type: "draftChanges", changeSet: plan.changeSet },
      { type: "reviewChange", id: "made", index: 0, decision: "applied", op: plan.op, human: plan.human },
    ])
    expect(served.refused).toEqual([])
    expect(daysOf(served.state)).toBe(2)
    expect(served.state.events.find(e => e.id === "made:0")!.workflowRun).toEqual(create(base, 2).events.find(e => e.id === "made:0")!.workflowRun)
  })

  it("keeps the length in a draft, drops a damaged one, and an older draft without it gets the workflow's length", () => {
    const plan = eventFromForm(base, form(), standard, "made", undefined, 2)
    if ("error" in plan) throw new Error(plan.error)
    expect(reducer(base, { type: "draftChanges", changeSet: plan.changeSet }).changeSets.at(-1)!.formInputs).toEqual({ 0: { date, eventDays: 2 } })
    const damaged = { ...plan.changeSet, formInputs: { 0: { date, eventDays: 7 } } } as unknown as ChangeSet
    expect(reducer(base, { type: "draftChanges", changeSet: damaged }).changeSets.at(-1)!.formInputs).toEqual({ 0: { date } })
    // A draft saved before the question (no eventDays), applied with what the change list sends for it.
    const old = reducer(base, { type: "draftChanges", changeSet: { ...plan.changeSet, formInputs: { 0: { date } } } })
    const { eventDays: _gone, ...human } = plan.human
    void _gone
    expect(daysOf(reducer(old, { type: "reviewChange", id: "made", index: 0, decision: "applied", op: plan.op, human }))).toBe(1)
  })
})

describe("the New event form asks how long the event lasts", () => {
  const lasts = () => screen.getByRole("group", { name: "Event lasts" })
  const pressed = () => within(lasts()).getAllByRole("button").map(b => [b.textContent, b.getAttribute("aria-pressed")])

  it("starts on the workflow's Usually lasts and sends the choice", () => {
    const done = vi.fn()
    render(<PlanForm card={form()} onDone={done} />)
    expect(pressed()).toEqual([["1 day", "true"], ["2 days", "false"], ["3 days", "false"]])
    fireEvent.click(within(lasts()).getByRole("button", { name: "2 days" }))
    expect(pressed()).toEqual([["1 day", "false"], ["2 days", "true"], ["3 days", "false"]])
    fireEvent.click(screen.getByRole("button", { name: "Review event" }))
    expect(done.mock.calls[0][3]).toBe(2)
  })

  it("is not asked when the workflow can only last one day", () => {
    store.state = seedDemo(undefined, "v2")
    const done = vi.fn()
    render(<PlanForm card={form()} onDone={done} />)
    expect(screen.queryByTestId("event-lasts")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Review event" }))
    expect(done.mock.calls[0][3]).toBeUndefined()
  })

  it("follows the chosen workflow's default until the person picks", () => {
    store.state = withTwoDayTemplate(base)
    const done = vi.fn()
    render(<PlanForm card={form()} onDone={done} />)
    expect(pressed()[0][1]).toBe("true")
    fireEvent.change(screen.getByLabelText("Workflow template"), { target: { value: "festival@1" } })
    expect(pressed()).toEqual([["1 day", "false"], ["2 days", "true"], ["3 days", "false"]])
    fireEvent.click(screen.getByRole("button", { name: "Review event" }))
    expect(done.mock.calls[0][3]).toBe(2)
  })

  it("keeps answers scoped to a published version when templates reuse a question ID", () => {
    store.state = withTwoDayTemplate(withTwoDayTemplate(base, "livestream", "Stream online"), "photo", "Take photos")
    const done = vi.fn()
    render(<PlanForm card={form()} onDone={done} />)
    const picker = screen.getByLabelText("Workflow template")
    fireEvent.change(picker, { target: { value: "livestream@1" } })
    fireEvent.click(screen.getByRole("checkbox", { name: "Stream online" }))
    expect((screen.getByRole("checkbox", { name: "Stream online" }) as HTMLInputElement).checked).toBe(true)
    fireEvent.change(picker, { target: { value: "photo@1" } })
    expect((screen.getByRole("checkbox", { name: "Take photos" }) as HTMLInputElement).checked).toBe(false)
    fireEvent.change(picker, { target: { value: "livestream@1" } })
    expect((screen.getByRole("checkbox", { name: "Stream online" }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Review event" }))
    expect(done.mock.calls[0][0].prefill.customChecks).toEqual({ "cc-1": true })
  })

})
