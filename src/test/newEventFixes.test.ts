// Settings redesign §11.5 and REVIEW §6 (Juanxi 2026-12-05): a new event in a fresh server club made 31 tasks, 15 already
// past due, gave sample officers seats, and marked seats nobody held as accepted. One regression test per fix, then the
// original report end to end.
import { afterEach, describe, expect, it } from "vitest"
import { blankStart } from "../server/client/Workspace"
import { freshDraft } from "../onboarding/draft"
import { rolesForStart } from "../onboarding/founder/setup/groups"
import { finishSetup } from "../onboarding/founder/team/finish"
import { validateTeam } from "../onboarding/founder/team/rows"
import { applyForPerson, newClub } from "../server/core"
import { loadState, reducer, STORAGE_KEY } from "../data/store"
import { seedDemo } from "../data/seed"
import { eventFromForm } from "../components/rail/PlanForm"
import { addDays } from "../lib/dates"
import { holdsSeat } from "../data/seats"
import { withTeamLeads, teamLeadChoices } from "../data/teamLeads"
import { EVENT_STEPS, FUNDING_CHAIN_KEYS, stepsFor } from "../engine/playbooks"
import { getWorkflowTemplates, instantiateWorkflowTemplate, OLD_STANDARD_WORKFLOW_TEMPLATE_NAME, publishedWorkflowTemplates, STANDARD_WORKFLOW_TEMPLATE_ID, STANDARD_WORKFLOW_TEMPLATE_NAME } from "../data/workflowTemplates"
import type { DemoState, Event, Node, WorkflowTemplate } from "../data/types"

const TODAY = "2026-12-05"
const FOUNDER = "Fictional Founder"

/** A fresh server club, made the way the server makes one: blank start, founder setup with the standard roles, no sample. */
function foundedClub(today = TODAY): DemoState {
  const draft = freshDraft(blankStart(today))
  const club = { ...draft.club, ...rolesForStart("standard", draft.club), name: "Fictional Robotics Club", mission: "Build small robots." }
  const d = { ...draft, start: "standard" as const, club: { ...club, people: club.people.map(p => ({ ...p, name: FOUNDER })) } }
  const plan = finishSetup(d, validateTeam(d.club))
  if (!plan.ok) throw new Error(plan.problem)
  const made = newClub({ action: { type: "completeSetup", draft: plan.club, event: null, date: "", inviteCode: "12345678-1234-4234-8234-123456789abc", reminderMode: "auto_email", teams: plan.teams } } as never, today)
  if (!made.ok) throw new Error("The club was not made.")
  return made.state
}

/** Create an event through the New event form and its change list, as the president does. */
function createEvent(s: DemoState, date: string, prefill: Record<string, unknown> = {}, id = "made", teamLeads?: Record<string, string>): { state: DemoState; event: Event; nodes: Node[] } {
  const template = publishedWorkflowTemplates(s).find(t => t.id === STANDARD_WORKFLOW_TEMPLATE_ID)!
  const plan = eventFromForm(s, { kind: "form", id: "f1", date, prefill: { name: "Fictional Pitch Night", ...prefill } } as never, { templateId: template.id, templateVersion: template.version }, id, teamLeads)
  if ("error" in plan) throw new Error(plan.error)
  let next = reducer(s, { type: "draftChanges", changeSet: plan.changeSet })
  next = reducer(next, { type: "reviewChange", id, index: 0, decision: "applied", op: plan.op, human: plan.human })
  const event = next.events.find(e => e.id === `${id}:0`)
  if (!event) throw new Error("The event was not created.")
  return { state: next, event, nodes: next.nodes.filter(n => n.eventId === event.id) }
}

/** Add a named officer who has not joined yet and give them `fn`'s vacant seat. */
function withUnjoinedOfficer(s: DemoState, fn: string, id = "p-unjoined"): DemoState {
  const role = s.roles.find(r => r.fn === fn && !r.holderId)
  if (!role) throw new Error(`No vacant ${fn} seat.`)
  const founder = s.people.find(p => p.id === s.viewerId)!
  const person = { ...structuredClone(founder), id, roleId: role.id, name: "Fictional Treasurer", email: "treasurer@example.edu", setupCompletedOn: null }
  return { ...s, people: [...s.people, person], roles: s.roles.map(r => r.id === role.id ? { ...r, holderId: id } : r) }
}

const pastDue = (nodes: Node[], today: string) => nodes.filter(n => (n.clubDeadline !== null && n.clubDeadline < today) || (n.latestStart !== null && n.latestStart < today))

afterEach(() => localStorage.clear())

describe("§11.5 fix 1: a blank club starts with only its founding member", () => {
  it("blankStart keeps one person and no sample records", () => {
    const sample = seedDemo(TODAY, "v2")
    const s = blankStart(TODAY)
    expect(s.people).toHaveLength(1)
    expect(s.roles.filter(r => r.holderId).map(r => r.holderId)).toEqual([s.people[0].id])
    expect(s.people.some(p => sample.people.some(x => x.name === p.name && p.name !== ""))).toBe(false)
    expect([s.events, s.nodes, s.contacts, s.funding]).toEqual([[], [], [], []])
  })
  it("the server founder draft (blankStart) lists only the founder", () => {
    const d = freshDraft(blankStart(TODAY))
    expect(d.club.people).toHaveLength(1)
    expect(d.club.roles.filter(r => r.holderId).map(r => r.holderId)).toEqual([d.club.people[0].id])
  })
  it("the browser demo's sample officers stay", () => {
    expect(seedDemo(TODAY, "v2").people.length).toBeGreaterThan(1)
  })
})

describe("§11.5 fix 2: a seat nobody holds yet is not an accepted assignee", () => {
  it("the founder holds their seat; a named officer who has not joined does not", () => {
    const s = withUnjoinedOfficer(foundedClub(), "finance")
    expect(holdsSeat(s, s.viewerId)).toBe(true)
    expect(holdsSeat(s, "p-unjoined")).toBe(false)
  })
  it("template tasks for an unjoined officer are named to them and, assigned, need no claim (Juanxi 2026-12-12)", () => {
    const s = withUnjoinedOfficer(foundedClub(), "finance")
    // The preset's tasks follow the team lead: an officer who has not joined is never the default, so the president picks them.
    const finance = s.org.workflowRoleTeams![s.roles.find(r => r.holderId === "p-unjoined")!.id]
    expect(createEvent(s, addDays(TODAY, 60), { funding: "usg" }).nodes.some(n => n.ownerId === "p-unjoined")).toBe(false)
    const { nodes } = createEvent(s, addDays(TODAY, 60), { funding: "usg" }, "made", { [finance]: "p-unjoined" })
    const theirs = nodes.filter(n => n.ownerId === "p-unjoined")
    expect(theirs.length).toBeGreaterThan(0)
    expect(theirs.every(n => n.status === "accepted")).toBe(true)
    expect(nodes.filter(n => n.ownerId === s.viewerId).every(n => n.status === "accepted")).toBe(true)
  })
  it("an unjoined member is never the default team lead; one chosen anyway gets the tasks unclaimed", () => {
    const base = withUnjoinedOfficer(foundedClub(), "finance")
    const role = base.roles.find(r => r.holderId === "p-unjoined")!
    const team = base.org.workflowTeams![0]
    const s: DemoState = { ...base, org: { ...base.org, workflowRoleTeams: { ...base.org.workflowRoleTeams, [role.id]: team.id } } }
    const event = { id: "lead-check", name: "Fictional lead check", date: addDays(TODAY, 60) } as Event
    const nodes = [{ id: "n1", teamId: team.id, ownerId: null, status: "unclaimed", acceptedOn: null } as unknown as Node]
    const choice = teamLeadChoices(s, nodes).find(c => c.teamId === team.id)!
    expect(choice.members).toContain("p-unjoined")
    expect(choice.defaultLeadId).not.toBe("p-unjoined")
    const led = withTeamLeads(s, event, nodes, { [team.id]: "p-unjoined" })
    expect(led.nodes[0]).toMatchObject({ ownerId: "p-unjoined", status: "unclaimed", acceptedOn: null })
  })
  it("the browser demo's sample officers still get their tasks ready in To do", () => {
    const s = seedDemo(TODAY, "v2")
    const event = { id: "demo-check", name: "Fictional demo check", date: addDays(TODAY, 60), funding: "usg", createdOn: TODAY } as unknown as Event
    const made = instantiateWorkflowTemplate(s, event, { templateId: STANDARD_WORKFLOW_TEMPLATE_ID })
    expect(made.nodes.filter(n => n.ownerId).every(n => n.status === "accepted")).toBe(true)
  })
})

describe("§11.5 fix 3: the purchasing chain needs funding", () => {
  const event = (funding: string, createdOn?: string) => ({ id: "e", name: "Fictional", date: addDays(TODAY, 60), funding, ...(createdOn ? { createdOn } : {}) }) as unknown as Event
  const keys = (e: Event) => new Set(stepsFor(e, EVENT_STEPS, undefined, { requireCore: true }).map(s => s.key))
  it("a new event with no funding gets none of it", () => {
    const k = keys(event("none", TODAY))
    expect(FUNDING_CHAIN_KEYS.filter(key => k.has(key))).toEqual([])
    expect(k.has("plan")).toBe(true)
  })
  it("a new event with funding gets all of it", () => {
    const k = keys(event("usg", TODAY))
    expect(FUNDING_CHAIN_KEYS.filter(key => !k.has(key))).toEqual([])
  })
  it("an event made before the rule keeps its chain", () => {
    const k = keys(event("none"))
    expect(FUNDING_CHAIN_KEYS.filter(key => !k.has(key))).toEqual([])
  })
})

describe("§11.5 fix 4: no generated date falls before the club's today", () => {
  for (const days of [1, 3, 10]) {
    it(`an event ${days} day(s) out has no task due or starting before today, and finish order holds`, () => {
      const { nodes } = createEvent(foundedClub(), addDays(TODAY, days), { funding: "usg" })
      expect(nodes.length).toBeGreaterThan(0)
      expect(pastDue(nodes, TODAY).map(n => n.stepKey)).toEqual([])
      const byId = new Map(nodes.map(n => [n.id, n]))
      const broken = nodes.flatMap(n => n.dependsOn.map(id => byId.get(id)).filter((d): d is Node => !!d && !!d.clubDeadline && !!n.clubDeadline && d.clubDeadline > n.clubDeadline).map(d => `${d.stepKey} after ${n.stepKey}`))
      expect(broken).toEqual([])
    })
  }
  it("an event far from today keeps its planned dates", () => {
    const far = addDays(TODAY, 120)
    const { nodes } = createEvent(foundedClub(), far, { funding: "usg" })
    const plan = nodes.find(n => n.stepKey === "plan")!
    expect(plan.clubDeadline! > TODAY).toBe(true)
  })
})

describe("§11.5 fix 5: the standard template is a General event with plain titles", () => {
  const stored = (s: DemoState, name: string): DemoState => {
    const templates = getWorkflowTemplates(s).map(t => t.id !== STANDARD_WORKFLOW_TEMPLATE_ID ? t : { ...t, versions: t.versions.map(v => ({ ...v, name })) }) as WorkflowTemplate[]
    return { ...s, org: { ...s.org, workflowTemplates: templates } }
  }
  const standardName = (s: DemoState) => s.org.workflowTemplates!.find(t => t.id === STANDARD_WORKFLOW_TEMPLATE_ID)!.versions[0].name
  it("is named General event, and its step ids are unchanged", () => {
    const s = seedDemo(TODAY, "v2")
    const standard = getWorkflowTemplates(s).find(t => t.id === STANDARD_WORKFLOW_TEMPLATE_ID)!
    expect(standard.versions[0].name).toBe(STANDARD_WORKFLOW_TEMPLATE_NAME)
    expect(EVENT_STEPS.map(step => step.key)).toEqual(expect.arrayContaining(["plan", "budget", "purchaseRequest", "finalcheck", ...FUNDING_CHAIN_KEYS]))
    expect(EVENT_STEPS.find(step => step.key === "plan")!.title).toBe("Write the event plan")
    expect(EVENT_STEPS.find(step => step.key === "finalcheck")!.title).toBe("Run the final check")
  })
  it("the browser load renames a stored old default, and keeps a name the club chose", () => {
    const s = seedDemo(TODAY, "v2")
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored(s, OLD_STANDARD_WORKFLOW_TEMPLATE_NAME)))
    expect(standardName(loadState())).toBe(STANDARD_WORKFLOW_TEMPLATE_NAME)
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored(s, "Fictional robot night")))
    expect(standardName(loadState())).toBe("Fictional robot night")
  })
  it("the server renames a stored old default before it applies actions, and keeps a chosen name", () => {
    const s = foundedClub()
    // An applied action saves the migrated club; with nothing applied the stored club is left as it was (core.ts applyForPerson).
    const change = [{ type: "saveClubProfile" as const, profile: { mission: "Teach robotics through shared projects." } }]
    expect(standardName(applyForPerson(stored(s, OLD_STANDARD_WORKFLOW_TEMPLATE_NAME), s.viewerId, change).state)).toBe(STANDARD_WORKFLOW_TEMPLATE_NAME)
    expect(standardName(applyForPerson(stored(s, "Fictional robot night"), s.viewerId, change).state)).toBe("Fictional robot night")
  })
})

describe("the original report, end to end (§11.5, REVIEW §6)", () => {
  it("a fresh club with only a founder creates an event: no sample officers, nothing past due, no unclaimed seat accepted", () => {
    const sample = seedDemo(TODAY, "v2")
    const s = foundedClub()
    expect(s.people.map(p => p.name)).toEqual([FOUNDER])
    const { state, event, nodes } = createEvent(s, addDays(TODAY, 21))
    expect(event.createdOn).toBe(TODAY)
    expect(state.people.map(p => p.name)).toEqual([FOUNDER])
    expect(state.people.some(p => sample.people.some(x => x.id === p.id && p.id !== s.viewerId))).toBe(false)
    expect(nodes.length).toBeGreaterThan(0)
    expect(nodes.length).toBeLessThan(31)
    expect(pastDue(nodes, TODAY).map(n => n.stepKey)).toEqual([])
    expect(nodes.filter(n => n.status === "accepted" && n.ownerId !== s.viewerId).map(n => n.stepKey)).toEqual([])
    expect(nodes.filter(n => n.ownerId === null).every(n => n.status === "unclaimed" && n.acceptedOn === null)).toBe(true)
  })
})
