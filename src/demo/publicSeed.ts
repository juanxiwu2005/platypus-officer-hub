import type { DemoState, Event, FreeSlot, Node, PlaybookAnswer, PlaybookQuestion } from "../data/types"
import { seedDemo } from "../data/seed"
import { newObjects } from "../data/changeReview"
import { changeHandoff } from "../data/handoff"
import { publishedWorkflowTemplates, STANDARD_WORKFLOW_TEMPLATE_ID } from "../data/workflowTemplates"
import { ensureWorkflowPresetTeams } from "../data/workflowTeamDefaults"
import { commandContext, sanitizeOps } from "../lib/commands"
import { applySchedule } from "../engine/schedule"
import { syncBudgetFlow } from "../engine/eventBudget"

/**
 * The public demo's club (/demo/, Juanxi 2026-12-18): the fictional Desert Founders Society week of Sat Oct 31, 2026, made to show
 * every part of the app to a visitor who plays the president. Every name, email and number is invented; nothing here is real data.
 *
 * - Four events, each made from the club's "General event" workflow template through the same path as the New event form
 *   (newObjects), so their tasks, teams and team leads are what a real club gets. The three sample events keep their ids and the
 *   progress of the sample week; a fourth, a pitch workshop, is new.
 * - Six people: the five officers, each with their own weekly availability, and Leo, named as the next Treasurer.
 * - Two handovers: Treasurer (Maya to Leo, under way) and Secretary (Priya, interview notes written, nobody named yet).
 * - Thank-you points between officers for finished work, a few more club tips in the Playbook, and at most ten items on the
 *   president's reminder board.
 *
 * Dates are never written as facts: the rule engine (applySchedule) computes every step date.
 */
export const DEMO_INCOMING_NAME = "Leo Martinez"

const AVAILABILITY: Record<string, { freeSlots: FreeSlot[]; busyWeeks: string[] }> = {
  // Thursday 18:30–20:00 is the one slot everyone shares, so Find a time has an answer; the rest differs person to person.
  alex: { freeSlots: [{ day: 1, from: "18:00", to: "20:00" }, { day: 3, from: "12:00", to: "14:00" }, { day: 4, from: "18:00", to: "20:30" }], busyWeeks: [] },
  maya: { freeSlots: [{ day: 2, from: "16:00", to: "18:00" }, { day: 4, from: "18:00", to: "20:00" }, { day: 5, from: "10:00", to: "12:00" }], busyWeeks: ["2026-11-09"] },
  jordan: { freeSlots: [{ day: 1, from: "18:00", to: "20:00" }, { day: 3, from: "15:00", to: "17:00" }, { day: 4, from: "18:30", to: "20:00" }], busyWeeks: ["2026-11-23"] },
  sam: { freeSlots: [{ day: 2, from: "18:00", to: "21:00" }, { day: 4, from: "18:30", to: "20:00" }, { day: 6, from: "10:00", to: "12:00" }], busyWeeks: ["2026-11-02"] },
  priya: { freeSlots: [{ day: 1, from: "17:00", to: "19:00" }, { day: 3, from: "12:00", to: "14:00" }, { day: 4, from: "18:00", to: "20:00" }], busyWeeks: [] },
}
const INCOMING_AVAILABILITY: FreeSlot[] = [{ day: 3, from: "12:00", to: "14:00" }, { day: 4, from: "18:30", to: "20:00" }]

/** Progress copied from the sample week onto the template's tasks, by step key. */
const PROGRESS_FIELDS = ["status", "completedOn", "waitingOn", "acceptedOn", "assignedOn", "lastUpdate", "ownerVersion"] as const

/** The new pitch workshop: planning just started, nothing is late yet. */
const WORKSHOP_PROGRESS: Record<string, Partial<Node>> = {
  plan: { status: "done", completedOn: "2026-10-30", lastUpdate: "2026-10-30" },
  backup: { status: "in_progress", lastUpdate: "2026-10-30" },
}

function fromTemplate(s: DemoState, event: Event, progress: (node: Node) => Partial<Node> | undefined): DemoState {
  const template = publishedWorkflowTemplates(s).find(t => t.id === STANDARD_WORKFLOW_TEMPLATE_ID)
  if (!template) throw new Error("The General event template is missing.")
  const base = { ...s, events: s.events.filter(e => e.id !== event.id), nodes: s.nodes.filter(n => n.eventId !== event.id) }
  const op = sanitizeOps([{ op: "create_event", name: event.name, type: event.type, headcount: event.headcount, venue: event.venue, food: event.food, funding: event.funding, speaker: event.speaker, checks: event.checks }], commandContext(base))[0]
  if (!op) throw new Error(`Event ${event.name} does not pass the New event checks.`)
  const made = newObjects(base, op, event.id, { date: event.date, workflowTemplateId: template.id, workflowTemplateVersion: template.version })
  if (!made.events || !made.nodes) throw new Error(`Event ${event.name} could not be made from the template.`)
  const events = made.events.map(e => e.id === event.id ? { ...e, budgetItems: event.budgetItems, goalId: event.goalId, createdOn: event.createdOn ?? e.createdOn } : e)
  // Keep the sample events in their original order, so lists read the same as the sample club.
  const order = new Map(s.events.map((e, i) => [e.id, i]))
  events.sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99))
  const nodes = made.nodes.map(n => {
    if (n.eventId !== event.id) return n
    const patch = progress(n)
    return patch ? { ...n, ...patch } : n
  })
  return { ...base, events, nodes }
}

const EXTRA_QUESTIONS: PlaybookQuestion[] = [
  { id: "pq-13", text: "Which caterers have worked well for 30 to 60 people near Tempe campus?", category: "food", roleIds: ["r-fin", "r-events"], policyIds: [], checklistItemIds: [], origin: "seed", createdOn: "2026-10-29", createdBy: null },
  { id: "pq-14", text: "How do we get people to actually come back after their first event?", category: "people", roleIds: "all", policyIds: [], checklistItemIds: [], origin: "seed", createdOn: "2026-10-29", createdBy: null },
  { id: "pq-15", text: "What should a general meeting agenda always include?", category: "timeline", roleIds: ["r-sec", "r-pres"], policyIds: [], checklistItemIds: [], origin: "seed", createdOn: "2026-10-29", createdBy: null },
]
const answer = (a: Omit<PlaybookAnswer, "status" | "votes" | "verifiedOn">, up: string[] = []): PlaybookAnswer => ({ ...a, status: "active", votes: { up, down: [] } } as PlaybookAnswer)
const EXTRA_ANSWERS: PlaybookAnswer[] = [
  answer({ id: "pa-22", questionId: "pq-13", kind: "experience", authorId: "maya", on: "2026-10-14", text: "Ask the Catering tab in Ask for three options under $15 a person; we compare their packages side by side before getting quotes." }, ["alex", "jordan"]),
  answer({ id: "pa-23", questionId: "pq-13", kind: "club", authorId: "alex", on: "2026-09-08", text: "Always get two quotes, and order 10% fewer meals than RSVPs. About a tenth of RSVPs do not show up." }, ["maya"]),
  answer({ id: "pa-24", questionId: "pq-14", kind: "experience", authorId: "sam", on: "2026-10-20", text: "Post the photo recap within two days and tag everyone who came. Our second-event turnout went up when we did." }, ["priya", "alex"]),
  answer({ id: "pa-25", questionId: "pq-14", kind: "experience", authorId: "jordan", on: "2026-10-22", text: "Greet first-timers by name at check-in and pair them with an officer for the first ten minutes." }, ["sam"]),
  answer({ id: "pa-26", questionId: "pq-15", kind: "club", authorId: "alex", on: "2026-09-08", text: "Wins from last week, the next two events, one ask for volunteers, and five minutes for member questions. Keep it under 45 minutes." }, ["priya"]),
  answer({ id: "pa-27", questionId: "pq-15", kind: "experience", authorId: "priya", on: "2026-10-28", text: "Send the agenda the day before and put the room number in the first line; half of the questions I get are about the room." }, ["jordan"]),
]

/** The public demo's starting club, built fresh on every page load. */
export function publicDemoSeed(): DemoState {
  let s = ensureWorkflowPresetTeams(seedDemo(undefined, "v2"))

  // Everyone keeps their own week.
  s = { ...s, people: s.people.map(p => AVAILABILITY[p.id] ? { ...p, ...AVAILABILITY[p.id] } : p) }

  // The sample events, rebuilt from the General event template with the week's progress.
  for (const event of [...s.events]) {
    const old = new Map(s.nodes.filter(n => n.eventId === event.id).map(n => [n.stepKey, n]))
    s = fromTemplate(s, { ...event, createdOn: event.createdOn ?? "2026-10-08" }, node => {
      const was = old.get(node.stepKey)
      if (!was) return undefined
      return Object.fromEntries(PROGRESS_FIELDS.filter(k => was[k] !== undefined).map(k => [k, was[k]])) as Partial<Node>
    })
  }

  // A fourth event, a workshop the club created this week from the same template.
  const workshop: Event = { id: "e-pitch", name: "Startup Pitch Workshop", date: "2027-02-04", type: "workshop", headcount: 25, venue: "campus", food: "none", funding: "dues", speaker: false, budgetItems: [], checks: { partner: false, rsvp: true }, goalId: "g-events", playbookId: "seo-event", createdOn: "2026-10-30" }
  s = { ...s, events: [...s.events, workshop] }
  s = fromTemplate(s, workshop, node => WORKSHOP_PROGRESS[node.stepKey ?? ""] ?? { assignedOn: "2026-10-30", lastUpdate: "2026-10-30", ownerVersion: 0 })

  // A few more thank-you points between officers, for work they finished.
  const cheers = s.cheers?.cheers ?? []
  s = { ...s, cheers: { ...s.cheers, cheers: [...cheers,
    { id: "ch-5", fromId: "jordan", toIds: ["priya"], points: 150, note: "The minutes were up the next morning, so I could send the room details straight away.", nodeId: "t-minutes", card: "thanks", on: "2026-10-29", email: true, seenBy: ["priya"] },
    { id: "ch-6", fromId: "priya", toIds: ["sam", "jordan"], points: 200, note: "The workshop recap and the check-in sheet made this week's newsletter easy to write.", card: "teamwork", on: "2026-10-30", email: true, seenBy: ["sam", "jordan"] },
    { id: "ch-7", fromId: "sam", toIds: ["jordan"], points: 100, note: "Thanks for recording attendance so quickly. I used the numbers in the recap.", nodeId: "t-checkin", card: "thanks", on: "2026-10-28", email: true, seenBy: ["jordan"] },
  ] } as DemoState["cheers"] }

  // More club tips in the Playbook.
  if (s.playbook) s = { ...s, playbook: { questions: [...s.playbook.questions, ...EXTRA_QUESTIONS], answers: [...s.playbook.answers, ...EXTRA_ANSWERS] } }

  // Two handovers. The president names Leo as the next Treasurer (a new person, as the Handoff page does)...
  s = changeHandoff({ ...s, viewerId: "alex" }, { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: DEMO_INCOMING_NAME, email: "leo.martinez@example.org" } })
  const leo = s.people.find(p => p.name === DEMO_INCOMING_NAME)
  if (leo) s = { ...s, people: s.people.map(p => p === leo ? { ...p, freeSlots: INCOMING_AVAILABILITY, careerGoal: "Accounting", interests: "Spreadsheets, startups" } : p) }
  // ...and Priya, the Secretary, has written her notes for whoever comes next.
  s = { ...s, handoffRoles: s.handoffRoles.map(r => r.roleId === "r-sec" ? { ...r, interview: [
    "Example: Book the general meeting room for the whole semester in the first week; rooms go fast in September.",
    "Example: The member roster lives in the shared drive; update it after every general meeting.",
    "Example: Keep last year's agendas; they are the fastest way to write a new one.",
  ] } : r) }
  // Only these two handovers are under way: the other seats start with no notes.
  s = { ...s, handoffRoles: s.handoffRoles.map(r => r.roleId === "r-fin" || r.roleId === "r-sec" ? r : { ...r, interview: [] }) }

  // At most ten items on the president's reminder board: the workshop checklist was confirmed this week.
  s = { ...s, nodes: s.nodes.map(n => n.id === "t-silence" ? { ...n, status: "done", completedOn: "2026-10-30", lastUpdate: "2026-10-30" } : n) }

  s = applySchedule({ ...s, viewerId: "alex" })
  return s.events.reduce((state, event) => syncBudgetFlow(state, event.id), s)
}
