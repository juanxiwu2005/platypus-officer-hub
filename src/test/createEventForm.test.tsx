import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { MemoryRouter, useLocation } from "react-router-dom"
import { seedDemo } from "../data/seed"
import { reducer, type Action } from "../data/store"
import { newWorkflowTemplate, publishWorkflowTemplate, saveWorkflowTemplateDraft } from "../data/workflowTemplates"
import { addDays } from "../lib/dates"
import type { DemoState, StepTemplate, WorkflowTemplateDraft } from "../data/types"
import type { ChatCard } from "../lib/assistant"

/**
 * New event (Juanxi, 2026-11-28): one compact card. Review option B: Review event drafts the event and the change list shows
 * it; its Create event applies it through the store path every reviewed change uses (draftChanges, then reviewChange
 * "applied"), and the created card's Undo removes it again.
 */
const store = vi.hoisted(() => ({ state: undefined as unknown as DemoState }))
const rail = vi.hoisted(() => ({ requestReview: vi.fn(), show: vi.fn() }))
const dispatch = (action: Action) => { store.state = reducer(store.state, action) }
const tryCommitPlan = (actions: Action[]) => {
  const next = actions.reduce(reducer, store.state)
  if (next === store.state) return false
  store.state = next
  return true
}
vi.mock("../data/store", async importOriginal => ({ ...(await importOriginal<typeof import("../data/store")>()), useStore: () => ({ state: store.state, dispatch, tryCommitPlan, getState: () => store.state }) }))
vi.mock("../components/rail/RailContext", () => ({ useRail: () => rail }))

import PlanFormCard, { CreatedCard, eventFromForm, PlanForm } from "../components/rail/PlanForm"
import { ChangeCard } from "../components/rail/ChangeCard"

const base = seedDemo(undefined, "v2")
const as = (id: string, s: DemoState = base): DemoState => ({ ...s, viewerId: id })
const choice = { templateId: "standard-event", templateVersion: 1 }
const date = addDays(base.today, 60)
const form = (prefill: Extract<ChatCard, { kind: "form" }>["prefill"] = { name: "Fictional mixer" }): Extract<ChatCard, { kind: "form" }> => ({ kind: "form", id: "f1", date, prefill })
const everyone = (s: DemoState): DemoState => ({ ...s, org: { ...s.org, settings: { ...s.org.settings, eventCreators: "everyone" } } })
/** What Review event and then Create event dispatch, run through the real reducer. */
function create(s: DemoState, id = "made", prefill?: Extract<ChatCard, { kind: "form" }>["prefill"], workflowChoice = choice): DemoState {
  const plan = eventFromForm(s, form(prefill), workflowChoice, id)
  if ("error" in plan) throw new Error(plan.error)
  const drafted = reducer(s, { type: "draftChanges", changeSet: plan.changeSet })
  return reducer(drafted, { type: "reviewChange", id, index: 0, decision: "applied", op: plan.op, human: plan.human })
}

beforeEach(() => { vi.clearAllMocks(); store.state = base })
afterEach(cleanup)

/** A fictional custom workflow with the template's own "Livestreamed" condition and a school-rule task (owner decision, Dec 3 2026). */
function withStargazing(s: DemoState): DemoState {
  const ownerRoleId = s.roles.find(role => role.fn === "programs")!.id
  const step = (key: string, title: string, extra: Partial<StepTemplate> = {}): StepTemplate => ({ key, title, fn: "programs", ownerRoleId, phase: "prepare", estDays: 1, tier: "light", why: "Fictional step.", source: "Created by the club", custom: true, ...extra })
  const steps = [
    step("t-plan", "Sketch the night"), step("t-foodex", "Cocoa cart food exception", { cond: "externalFood", ruleIds: ["R06"], dependsOn: ["t-plan"] }), step("t-cocoa", "Order cocoa", { dependsOn: ["t-foodex"] }),
    step("t-stream", "Set up the telescope stream", { customCond: "cc-1", dependsOn: ["t-plan"] }), step("t-test", "Test the stream link", { dependsOn: ["t-stream"] }),
  ]
  let next: DemoState = { ...s, org: { ...s.org, workflowTeams: [...(s.org.workflowTeams ?? []), { id: "sky", name: "Sky team" }] } }
  next = newWorkflowTemplate(next, "stargazing", "Stargazing night")
  const draft: WorkflowTemplateDraft = { name: "Stargazing night", kind: "custom", baseVersion: 0, steps, customConditions: [{ id: "cc-1", label: "Livestreamed" }], teamMap: { version: 1, workflowId: "stargazing", stepTeams: Object.fromEntries(steps.map(item => [item.key, "sky"])) } }
  return publishWorkflowTemplate(saveWorkflowTemplateDraft(next, "stargazing", draft), "stargazing")
}
const labels = (group: HTMLElement) => within(group).getAllByRole("checkbox").map(box => box.closest("label")?.textContent)

describe("the form's draft", () => {
  it("keeps the person's date for the change list, and creates the event with the same approval inputs, leaving nothing pending", () => {
    const plan = eventFromForm(base, form(), choice, "made")
    expect(plan).toMatchObject({ human: { date, buffered: false, workflowTemplateId: "standard-event", workflowTemplateVersion: 1 }, changeSet: { by: "alex", status: "pending", workflowChoices: { 0: choice }, formInputs: { 0: { date } } } })
    expect(reducer(base, { type: "draftChanges", changeSet: (plan as { changeSet: DemoState["changeSets"][number] }).changeSet }).changeSets.at(-1)).toMatchObject({ status: "pending", formInputs: { 0: { date } } })
    const next = create(base)
    expect(next.events.find(e => e.id === "made:0")).toMatchObject({ name: "Fictional mixer", date })
    expect(next.nodes.some(n => n.eventId === "made:0")).toBe(true)
    expect(next.changeSets.find(c => c.id === "made")).toMatchObject({ status: "applied", reviews: ["applied"] })
  })
  it("returns the same validation the review card gives, before anything is drafted", () => {
    expect(eventFromForm(base, { ...form(), date: addDays(base.today, -1) }, choice, "x")).toEqual({ error: "Pick a date from today on." })
    expect(eventFromForm(as("maya"), form(), choice, "x")).toMatchObject({ error: expect.stringMatching(/create events/) })
    expect(eventFromForm(base, form(), { templateId: "missing", templateVersion: 1 }, "x")).toMatchObject({ error: expect.stringMatching(/saved workflow/) })
  })
})

describe("undoCreatedEvent", () => {
  it("removes the event, its tasks and their notices, and marks the change set undone, once", () => {
    const made = create(base)
    const step = made.nodes.find(n => n.eventId === "made:0")!
    const noticed = { ...made, notifications: [...made.notifications, { id: "n-test", recipientId: "maya", nodeId: step.id, kind: "info" as const, text: "Fictional notice", createdOn: made.today, read: false }] }
    const undone = reducer(noticed, { type: "undoCreatedEvent", id: "made" })
    expect(undone.events.some(e => e.id === "made:0")).toBe(false)
    expect(undone.nodes.some(n => n.eventId === "made:0")).toBe(false)
    expect(undone.notifications.some(n => n.id === "n-test")).toBe(false)
    expect(undone.changeSets.find(c => c.id === "made")?.undone).toBe(true)
    expect(undone.events).toEqual(base.events)
    expect(reducer(undone, { type: "undoCreatedEvent", id: "made" })).toBe(undone)
  })
  it("is allowed for the creator or a lead, not for another officer", () => {
    const made = create(as("maya", everyone(base)))
    expect(reducer(as("sam", made), { type: "undoCreatedEvent", id: "made" }).events.some(e => e.id === "made:0")).toBe(true)
    expect(reducer(made, { type: "undoCreatedEvent", id: "made" }).events.some(e => e.id === "made:0")).toBe(false)
    expect(reducer(as("alex", made), { type: "undoCreatedEvent", id: "made" }).events.some(e => e.id === "made:0")).toBe(false)
  })
  it("keeps a club task someone linked to the event, unlinked", () => {
    const made = create(base)
    const linked = reducer(made, { type: "createTasks", id: "ct", sentence: "Print name badges", tasks: [{ title: "Print name badges", ownerId: "alex", eventId: null, link: { eventId: "made:0", branchId: "event-lead", order: 0 } }], date: addDays(base.today, 5), buffered: false })
    expect(linked.nodes.find(n => n.id === "ct:0")?.eventId).toBe("made:0")
    const undone = reducer(linked, { type: "undoCreatedEvent", id: "made" })
    expect(undone.nodes.find(n => n.id === "ct:0")).toMatchObject({ eventId: null, clubTask: true })
    expect(undone.nodes.find(n => n.id === "ct:0")?.placement).toBeUndefined()
  })
  it("leaves change sets that created no event alone, and is written to the research log like other actions", async () => {
    const tasks = reducer(base, { type: "createTasks", id: "t", sentence: "Order name tags", tasks: [{ title: "Order name tags", ownerId: "alex", eventId: null }], date: addDays(base.today, 5), buffered: false })
    expect(reducer(tasks, { type: "undoCreatedEvent", id: "t" })).toBe(tasks)
    const { loggedReducer } = await import("../data/store")
    const root = loggedReducer({ app: create(base), log: [] }, { action: { type: "undoCreatedEvent", id: "made" }, at: 1 })
    expect(root.log.at(-1)).toMatchObject({ type: "undoCreatedEvent", payload: { id: "made" }, applied: true })
  })
})

describe("the compact New event card", () => {
  it("asks the chosen version's questions once, keeps ASU requirements in their own section, and previews what it makes", () => {
    render(<PlanForm card={form()} onDone={vi.fn()} />)
    const workflow = screen.getByRole("group", { name: "This event has…" })
    // §11.5 (2026-12-05): the purchasing chain is made only when the event needs funding, so the standard version asks it.
    expect(labels(workflow)).toEqual(["Need funding or reimbursement", "Guest speaker or performer", "Partner, sponsor, or vendor", "Accessibility accommodation or access support", "RSVP registration needed"])
    // The standard version uses food only through its outside-caterer task: one Food question that asks the provider.
    expect(within(workflow).getAllByRole("combobox").map(select => select.getAttribute("aria-label"))).toEqual(["Food"])
    expect([...(screen.getByLabelText("Food") as HTMLSelectElement).options].map(option => option.textContent)).toEqual(["No", "Yes, provider not decided", "Sun Devil Dining", "Outside caterer", "Made on site"])
    expect((screen.getByLabelText("Need funding or reimbursement") as HTMLInputElement).checked).toBe(false)
    const school = screen.getByRole("group", { name: "ASU requirements" })
    expect(within(school).getByLabelText("Venue")).toBeTruthy()
    // Juanxi, 2026-12-04: advisor and prize are ASU questions, asked for every event.
    expect(within(school).getByLabelText("Advisor involvement required")).toBeTruthy()
    expect(within(school).getByLabelText("Prize, raffle, fundraising, ticket, or donation activity")).toBeTruthy()
    expect(labels(school)).toEqual(["Advisor involvement required", "Prize, raffle, fundraising, ticket, or donation activity", "Security, EMS, VIP, or elevated safety risk", "Alcohol", "Drone or model aircraft", "School or college-specific approval"])
    expect(screen.getByLabelText("Date")).toBeTruthy()
    expect(screen.getByLabelText("People")).toBeTruthy()
    expect(screen.queryByTestId("other-checklists")).toBeNull()
    const before = screen.getByTestId("question-preview-count").textContent!
    expect(before).toMatch(/^Creates \d+ tasks · \d+ not needed$/)
    fireEvent.change(screen.getByLabelText("Food"), { target: { value: "offsite" } })
    const count = (text: string) => Number(text.match(/Creates (\d+)/)![1])
    expect(count(screen.getByTestId("question-preview-count").textContent!)).toBe(count(before) + 1)
    // Funding adds the seven purchasing steps (budget to order placed).
    fireEvent.click(screen.getByLabelText("Need funding or reimbursement"))
    expect(count(screen.getByTestId("question-preview-count").textContent!)).toBe(count(before) + 8)
    expect(screen.getByRole("button", { name: "Review event" })).toBeTruthy()
  })
  it("shows AI-filled answers in their question, and does not save a tick the version never asks about", () => {
    const done = vi.fn()
    const { rerender } = render(<PlanForm card={form()} onDone={done} />)
    rerender(<PlanForm card={{ ...form(), ai: { checks: { alcohol: true, media: true } } }} onDone={done} />)
    expect((within(screen.getByRole("group", { name: "ASU requirements" })).getByLabelText("Alcohol") as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole("button", { name: "Review event" }))
    expect(done.mock.calls[0][0].prefill.checks).toEqual({ alcohol: true })
  })
  it("asks a template's own condition, shows the waits a skipped task changes, and creates the event with the answer", () => {
    store.state = withStargazing(base)
    const done = vi.fn()
    render(<PlanForm card={form()} onDone={done} />)
    fireEvent.change(screen.getByLabelText("Workflow template"), { target: { value: "stargazing@1" } })
    expect(labels(screen.getByRole("group", { name: "This event has…" }))).toEqual(["Livestreamed"])
    expect(screen.getByTestId("question-preview-count").textContent).toBe("Creates 3 tasks · 2 not needed")
    expect(screen.getByTestId("wait-changes").hasAttribute("open")).toBe(false)
    expect(screen.getByTestId("wait-changes").querySelector("summary")!.textContent).toBe("2 tasks wait differently for these answers")
    expect(screen.getByTestId("flagged-waits").textContent).toBe("Order cocoa usually waits for Cocoa cart food exception, which this event skips.")
    expect(screen.getByTestId("rewired-waits").textContent).toBe("Test the stream link waits for Sketch the night instead of Set up the telescope stream.")
    fireEvent.click(screen.getByLabelText("Livestreamed"))
    expect(screen.getByTestId("question-preview-count").textContent).toBe("Creates 4 tasks · 1 not needed")
    expect(screen.queryByTestId("rewired-waits")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Review event" }))
    const [card, workflowChoice] = done.mock.calls[0]
    expect(card.prefill.customChecks).toEqual({ "cc-1": true })
    const made = create(store.state, "sky", card.prefill, workflowChoice)
    expect(made.events.find(e => e.id === "sky:0")?.customChecks).toEqual({ "cc-1": true })
    expect(made.nodes.filter(n => n.eventId === "sky:0").map(n => n.stepKey)).toEqual(["t-plan", "t-cocoa", "t-stream", "t-test"])
  })
  it("the speaker chip sets the speaker field and its checklist item", () => {
    const done = vi.fn()
    render(<PlanForm card={form()} onDone={done} />)
    fireEvent.click(screen.getByLabelText("Guest speaker or performer"))
    fireEvent.click(screen.getByLabelText("RSVP registration needed"))
    fireEvent.click(screen.getByRole("button", { name: "Review event" }))
    expect(done.mock.calls[0][0].prefill).toMatchObject({ speaker: true, checks: { speaker: true, rsvp: true } })
  })
  it("shows a problem the form's owner returns in the form itself", () => {
    render(<PlanForm card={form()} onDone={() => "Choose a saved workflow version before creating this event."} />)
    fireEvent.click(screen.getByRole("button", { name: "Review event" }))
    expect(screen.getByRole("alert").textContent).toBe("Choose a saved workflow version before creating this event.")
  })
})

describe("a new event in the chat", () => {
  const Where = () => { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search}</output> }
  it("Review event saves no event; the change list shows what it makes, and its Create event creates, opens and checks it", async () => {
    const created = vi.fn()
    render(<MemoryRouter><PlanFormCard card={form()} onCreated={created} /></MemoryRouter>)
    fireEvent.click(screen.getByRole("button", { name: "Review event" }))
    const result = created.mock.calls[0][1]
    expect(result).toMatchObject({ name: "Fictional mixer" })
    const eventId = `${result.changeSetId}:0`
    expect(store.state.events.some(e => e.id === eventId)).toBe(false)
    expect(store.state.nodes.some(n => n.eventId === eventId)).toBe(false)
    expect(store.state.changeSets.find(c => c.id === result.changeSetId)).toMatchObject({ status: "pending", formInputs: { 0: { date } } })
    cleanup()
    render(<MemoryRouter><ChangeCard id={result.changeSetId} /><Where /></MemoryRouter>)
    const row = await screen.findByTestId("review-row")
    expect(screen.getByText("Check before you create")).toBeTruthy()
    expect(row.textContent).toContain("Create event: Fictional mixer")
    expect(row.textContent).toContain("30 people")
    expect(within(row).getByTestId("review-tasks").textContent).toMatch(/\d+ tasks for \d+ people/)
    expect(screen.queryByRole("button", { name: "Apply this change" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Create event" }))
    expect(store.state.events.find(e => e.id === eventId)).toMatchObject({ name: "Fictional mixer", date })
    expect(store.state.changeSets.find(c => c.id === result.changeSetId)).toMatchObject({ status: "applied" })
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe(`/events?event=${encodeURIComponent(eventId)}`))
    expect(rail.requestReview).toHaveBeenCalledWith(eventId, { waitForEventPage: true })
  })
  it("Discard in the change list saves nothing", async () => {
    const created = vi.fn()
    render(<MemoryRouter><PlanFormCard card={form()} onCreated={created} /></MemoryRouter>)
    fireEvent.click(screen.getByRole("button", { name: "Review event" }))
    const { changeSetId } = created.mock.calls[0][1]
    cleanup()
    render(<MemoryRouter><ChangeCard id={changeSetId} /></MemoryRouter>)
    fireEvent.click(await screen.findByRole("button", { name: "Discard" }))
    expect(store.state.changeSets.find(c => c.id === changeSetId)).toMatchObject({ status: "rejected" })
    expect(store.state.events.some(e => e.id === `${changeSetId}:0`)).toBe(false)
  })
  it("the created card opens the event and Undo removes it", () => {
    store.state = create(base)
    render(<MemoryRouter><CreatedCard card={{ kind: "created", changeSetId: "made", eventId: "made:0", name: "Fictional mixer" }} /><Where /></MemoryRouter>)
    expect(screen.getByTestId("event-created").textContent).toContain("Fictional mixer created")
    fireEvent.click(screen.getByRole("button", { name: "Open event" }))
    expect(screen.getByTestId("where").textContent).toBe("/events?event=made%3A0")
    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(store.state.events.some(e => e.id === "made:0")).toBe(false)
    expect(store.state.changeSets.find(c => c.id === "made")?.undone).toBe(true)
  })
  it("another officer sees no Undo on someone else's event", () => {
    store.state = as("sam", create(as("maya", everyone(base))))
    render(<MemoryRouter><CreatedCard card={{ kind: "created", changeSetId: "made", eventId: "made:0", name: "Fictional mixer" }} /></MemoryRouter>)
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
  })
})
