import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { seedDemo } from "../data/seed"
import { reducer, type Action } from "../data/store"
import { ensureWorkflowPresetTeams } from "../data/workflowTeamDefaults"
import { addDays } from "../lib/dates"
import { draftEventNodes, validateReview, type HumanInputs } from "../data/changeReview"
import { sanitizeOps } from "../lib/commands"
import { getWorkflowTemplates } from "../data/workflowTemplates"
import { teamLeadChoices, teamLeadOf, teamMembers } from "../data/teamLeads"
import type { DemoState } from "../data/types"
import type { ChatCard } from "../lib/assistant"

/**
 * Team leads (option A, Juanxi 2026-11-28): the New event form names one lead per team for this event; the lead gets the
 * team's tasks and hands them out to teammates, so middle officers assign work themselves.
 */
const store = vi.hoisted(() => ({ state: undefined as unknown as DemoState }))
const dispatch = (action: Action) => { store.state = reducer(store.state, action) }
vi.mock("../data/store", async importOriginal => ({ ...(await importOriginal<typeof import("../data/store")>()), useStore: () => ({ state: store.state, dispatch, getState: () => store.state }) }))
vi.mock("../components/rail/RailContext", () => ({ useRail: () => ({ requestReview: vi.fn(), show: vi.fn() }) }))

import { eventFromForm, PlanForm } from "../components/rail/PlanForm"

const base = ensureWorkflowPresetTeams(seedDemo(undefined, "v2"))
const choice = { templateId: "standard-event", templateVersion: 1 }
const date = addDays(base.today, 60)
const form = (): Extract<ChatCard, { kind: "form" }> => ({ kind: "form", id: "f1", date, prefill: { name: "Pitch Workshop" } })
const teamId = (name: string) => base.org.workflowTeams!.find(team => team.name === name)!.id
const ops = teamId("Operations")
function create(s: DemoState, teamLeads?: Record<string, string>): DemoState {
  const plan = eventFromForm(s, form(), choice, "made", teamLeads)
  if ("error" in plan) throw new Error(plan.error)
  const drafted = reducer(s, { type: "draftChanges", changeSet: plan.changeSet })
  return reducer(drafted, { type: "reviewChange", id: "made", index: 0, decision: "applied", op: plan.op, human: plan.human })
}
const tasksOf = (s: DemoState, team: string) => s.nodes.filter(node => node.eventId === "made:0" && node.teamId === team)

beforeEach(() => { store.state = base })
afterEach(cleanup)

describe("team lead choices", () => {
  it("lists each team with work in the event, its current members, and the first staffed team role as fallback", () => {
    expect(teamMembers(base, ops)).toEqual(["jordan", "priya"])
    const op = sanitizeOps([{ name: "Pitch Workshop", op: "create_event" }], base)[0]
    const human: HumanInputs = { date, workflowTemplateId: "standard-event", workflowTemplateVersion: 1 }
    const operations = teamLeadChoices(base, draftEventNodes(base, op, human)).find(item => item.teamId === ops)!
    expect(operations).toMatchObject({ name: "Operations", members: ["jordan", "priya"], defaultLeadId: "jordan" })
    expect(operations.steps).toBeGreaterThan(1)
  })
  it("defaults to the officer of the team's lead role, set in Settings › People & teams (DECISIONS §4)", () => {
    const led = { ...base, org: { ...base.org, workflowTeams: base.org.workflowTeams!.map(team => team.id === ops ? { ...team, leadRoleId: "r-sec" } : team) } }
    const op = sanitizeOps([{ name: "Pitch Workshop", op: "create_event" }], led)[0]
    const human: HumanInputs = { date, workflowTemplateId: "standard-event", workflowTemplateVersion: 1 }
    expect(teamLeadChoices(led, draftEventNodes(led, op, human)).find(item => item.teamId === ops)!.defaultLeadId).toBe("priya")
    // A lead role whose officer is not in the team (or not seated) falls back to the first staffed member.
    const away = { ...led, org: { ...led.org, workflowTeams: led.org.workflowTeams!.map(team => team.id === ops ? { ...team, leadRoleId: "r-fin" } : team) } }
    expect(teamLeadChoices(away, draftEventNodes(away, op, human)).find(item => item.teamId === ops)!.defaultLeadId).toBe("jordan")
  })
})

describe("creating an event with team leads", () => {
  it("gives every preset task to the Team lead chosen for its team (Juanxi 2026-12-12)", () => {
    const next = create(base, { [ops]: "maya" })
    const event = next.events.find(item => item.id === "made:0")!
    expect(event.teamLeads).toMatchObject({ [ops]: "maya", [teamId("Finance")]: "maya" })
    expect(tasksOf(next, ops).length).toBeGreaterThan(1)
    expect(tasksOf(next, ops).every(node => node.ownerId === "maya" && node.status === "accepted")).toBe(true)
    // The event's own copy names no person: its tasks follow the team lead.
    expect(event.workflowRun!.snapshot.steps.filter(step => event.workflowRun!.snapshot.teamMap!.stepTeams[step.key] === ops).every(step => step.teamDefaultOwner && !step.ownerRoleId)).toBe(true)
  })
  it("preserves a fixed owner that a custom workflow sets", () => {
    const standard = getWorkflowTemplates(base)[0].versions[0]
    const custom = {
      id: "fixture-custom", updatedOn: base.today,
      versions: [{ ...standard, name: "Fictional custom workflow", kind: "custom" as const, teamMap: { version: 1 as const, workflowId: "fixture-custom", stepTeams: standard.teamMap!.stepTeams },
        steps: standard.steps.map(step => step.key === "plan" ? { ...step, ownerRoleId: "r-sec", teamDefaultOwner: undefined, fn: "secretary" as const } : step) }],
    }
    const s = { ...base, org: { ...base.org, workflowTemplates: [...getWorkflowTemplates(base), custom] } }
    const plan = eventFromForm(s, form(), { templateId: "fixture-custom", templateVersion: 1 }, "made", { [ops]: "maya" })
    if ("error" in plan) throw new Error(plan.error)
    const next = reducer(reducer(s, { type: "draftChanges", changeSet: plan.changeSet }), { type: "reviewChange", id: "made", index: 0, decision: "applied", op: plan.op, human: plan.human })
    expect(tasksOf(next, ops).find(node => node.stepKey === "plan")).toMatchObject({ ownerId: "priya" })
    expect(tasksOf(next, ops).filter(node => node.stepKey !== "plan").every(node => node.ownerId === "maya")).toBe(true)
  })
  it("gives a template task on a team with no owner to that team's lead in the new event (Juanxi 2026-12-12)", () => {
    const templates = getWorkflowTemplates(base).map(template => ({
      ...template,
      versions: template.versions.map(version => ({ ...version, steps: version.steps.map(step => step.key === "plan" ? { ...step, ownerRoleId: null, teamDefaultOwner: undefined } : step) })),
    }))
    const unset = { ...base, org: { ...base.org, workflowTemplates: templates } }
    const chosen = create(unset, { [ops]: "maya" })
    expect(tasksOf(chosen, ops).find(node => node.stepKey === "plan")).toMatchObject({ ownerId: "maya", status: "accepted" })
    expect(chosen.events.find(item => item.id === "made:0")!.workflowRun!.snapshot.steps.find(step => step.key === "plan")).toMatchObject({ ownerRoleId: null, teamDefaultOwner: true })
    // With no lead chosen, the team's default lead does it instead of leaving it unassigned.
    expect(tasksOf(create(unset), ops).find(node => node.stepKey === "plan")).toMatchObject({ ownerId: "jordan", status: "accepted" })
    // The saved template itself is unchanged.
    expect(unset.org.workflowTemplates![0].versions[0].steps.find(step => step.key === "plan")!.teamDefaultOwner).toBeUndefined()
  })
  it("gives each team's tasks to its default lead when no leads are given, as the review card does", () => {
    const next = create(base)
    expect(next.events.find(item => item.id === "made:0")!.teamLeads).toBeUndefined()
    // Operations has no lead role set, so its first staffed role (Events lead) is the default.
    expect(new Set(tasksOf(next, ops).map(node => node.ownerId))).toEqual(new Set(["jordan"]))
  })
  it("offers and accepts the same lead choices as the saved-workflow resolver", () => {
    const advisor = { ...base.people.find(person => person.id === "maya")!, id: "fixture-advisor", roleId: "fixture-advisor-role", name: "Fictional Advisor", setupCompletedOn: base.today }
    const setup = {
      ...base,
      org: { ...base.org, setupCompletedOn: base.today },
      people: [...base.people.map(person => ({ ...person, setupCompletedOn: person.id === "maya" ? null : base.today })), advisor],
      roles: [...base.roles, { id: advisor.roleId, displayName: "Faculty Advisor", fn: "advisor" as const, holderId: advisor.id, reportsToId: null, duties: "Advise the fictional club" }],
    }
    const op = sanitizeOps([{ name: "Pitch Workshop", op: "create_event" }], setup)[0]
    const human: HumanInputs = { date, workflowTemplateId: "standard-event", workflowTemplateVersion: 1 }
    const operations = teamLeadChoices(setup, draftEventNodes(setup, op, human)).find(item => item.teamId === ops)!
    // An officer who has not joined yet can be chosen (Juanxi 2026-12-11); an advisor still cannot.
    expect(operations.others).toContain("maya")
    expect(operations.defaultLeadId).not.toBe("maya")
    expect(operations.others).not.toContain(advisor.id)
    expect(validateReview(setup, op, { ...human, teamLeads: { [ops]: "maya" } })).toBeNull()
    const unjoined = create(setup, { [ops]: "maya" })
    expect(unjoined.events.find(item => item.id === "made:0")!.teamLeads?.[ops]).toBe("maya")
    // Assigned when the event is made, so the tasks need no claim (Juanxi 2026-12-12), even before Maya joins.
    expect(tasksOf(unjoined, ops).length).toBeGreaterThan(0)
    expect(tasksOf(unjoined, ops).every(node => node.ownerId === "maya" && node.status === "accepted")).toBe(true)
    expect(validateReview(setup, op, { ...human, teamLeads: { [ops]: advisor.id } })).toMatch(/Choose a current officer/)
    const next = create(setup, { [ops]: "priya" })
    const task = tasksOf(next, ops)[0]
    expect(teamLeadOf(next, task)).toBe("priya")
  })
  it("takes eligible officers from other teams as a team's lead, refuses anyone else, before anything is drafted", () => {
    const next = create(base, { [ops]: "maya" })
    expect(next.events.find(item => item.id === "made:0")!.teamLeads?.[ops]).toBe("maya")
    expect(tasksOf(next, ops).every(node => node.ownerId === "maya")).toBe(true)
    expect(eventFromForm(base, form(), choice, "x", { [ops]: "nobody" })).toEqual({ error: "Choose a current officer to lead the Operations team." })
    const op = sanitizeOps([{ name: "Pitch Workshop", op: "create_event" }], base)[0]
    expect(validateReview(base, op, { date, workflowTemplateId: "standard-event", workflowTemplateVersion: 1, teamLeads: { [ops]: "jordan" } })).toBeNull()
  })
})

describe("a team lead hands out the team's tasks", () => {
  const made = () => create(base, { [ops]: "priya" })
  it("lets the lead give an open team task to a teammate, who is told", () => {
    const s = { ...made(), viewerId: "priya" }
    const task = tasksOf(s, ops).find(node => node.ownerId === "priya")!
    const next = reducer(s, { type: "assignTeamTask", nodeId: task.id, ownerId: "jordan" })
    expect(next.nodes.find(node => node.id === task.id)).toMatchObject({ ownerId: "jordan", status: "accepted" })
    expect(next.notifications.some(notice => notice.nodeId === task.id && notice.recipientId === "jordan")).toBe(true)
  })
  it("refuses someone who is not the lead, a person off the team, and a done task", () => {
    const s = made(), task = tasksOf(s, ops)[0]
    const asJordan = { ...s, viewerId: "jordan" }
    expect(reducer(asJordan, { type: "assignTeamTask", nodeId: task.id, ownerId: "jordan" })).toBe(asJordan)
    const asPriya = { ...s, viewerId: "priya" }
    expect(reducer(asPriya, { type: "assignTeamTask", nodeId: task.id, ownerId: "maya" })).toBe(asPriya)
    const done = { ...asPriya, nodes: asPriya.nodes.map(node => node.id === task.id ? { ...node, status: "done" as const } : node) }
    expect(reducer(done, { type: "assignTeamTask", nodeId: task.id, ownerId: "jordan" })).toBe(done)
  })
})

describe("the New event form", () => {
  it("asks who leads every team in a dropdown, members first, then other officers, and sends the choice", () => {
    const done = vi.fn(() => null)
    render(<PlanForm card={form()} onDone={done} />)
    const group = screen.getByRole("group", { name: "Team leads" })
    const select = within(group).getByLabelText("Operations lead") as HTMLSelectElement
    expect(select.value).toBe("jordan")
    expect(within(group).getByLabelText("Finance lead")).toBeTruthy()
    expect([...select.querySelectorAll("optgroup")].map(g => g.label)).toEqual(["On Operations", "Other officers"])
    expect([...select.querySelectorAll("option")].some(o => o.textContent === "Maya Chen")).toBe(true)
    fireEvent.change(select, { target: { value: "priya" } })
    fireEvent.click(screen.getByRole("button", { name: "Review event" }))
    expect(done).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ [ops]: "priya", [teamId("Finance")]: "maya" }), 1)
  })

  // Juanxi 2026-12-11: only he could be picked, because no other officer had finished joining yet.
  // Juanxi 2026-12-16: the leads are never folded, because a folded section was skipped and leadless teams broke tasks later.
  it("always shows the leads with the count line and offers officers who have not joined, labelled as such", () => {
    store.state = { ...base, org: { ...base.org, setupCompletedOn: base.today }, people: base.people.map(person => ({ ...person, setupCompletedOn: person.id === base.viewerId ? base.today : null })) }
    render(<PlanForm card={form()} onDone={vi.fn(() => null)} />)
    expect(screen.queryByTestId("team-leads-more")).toBeNull()
    expect(screen.getByTestId("team-leads").closest("details")).toBeNull()
    expect(screen.getByTestId("team-leads-count").textContent).toMatch(/^Team leads · \d+ teams/)
    const select = within(screen.getByRole("group", { name: "Team leads" })).getByLabelText("Operations lead") as HTMLSelectElement
    expect([...select.querySelectorAll("option")].some(o => o.textContent === "Maya Chen (not joined yet)")).toBe(true)
    expect(screen.queryByTestId("unjoined-lead-note")).toBeNull()
    fireEvent.change(select, { target: { value: "maya" } })
    expect(screen.getByTestId("unjoined-lead-note").textContent).toBe("A lead who has not joined yet can see their assigned tasks after joining.")
  })
  it("keeps a team with no lead in view and counts it in the heading", () => {
    // Every officer sits on Operations, so the other teams start with no lead.
    store.state = { ...base, org: { ...base.org, workflowRoleTeams: Object.fromEntries(base.roles.map(role => [role.id, ops])) } }
    render(<PlanForm card={form()} onDone={vi.fn(() => null)} />)
    const heading = screen.getByTestId("team-leads-count").textContent!
    const leadless = within(screen.getByRole("group", { name: "Team leads" })).getAllByRole("combobox").filter(select => (select as HTMLSelectElement).value === "").length
    expect(leadless).toBeGreaterThan(0)
    expect(heading).toContain(` · ${leadless} without a lead`)
  })
})
