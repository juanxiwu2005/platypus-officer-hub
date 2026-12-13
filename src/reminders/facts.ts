import { inactiveEventIds, onInactiveEvent } from "../data/eventLifecycle"
import type { DemoState, Event, Node } from "../data/types"
import { isOfficer } from "../data/permissions"
import { can, isLead } from "../data/capabilities"
import { reminderRulesOf } from "./timing"
import { clubTaskDueDays, effectiveReminderMode, reminderTimelineOf } from "../data/settingsDefaults"
import { fmtShort, fromISO, toISO } from "../lib/dates"
import { taskActionLink } from "./actionLinks"
import type { ReminderDelivery, ReminderInput, ReminderPerson, ReminderRuntime, ReminderStagePlan, ReminderTaskFacts } from "./contracts"

const text = (value: string) => value.trim().replace(/\s+/g, " ")
const sentence = (value: string) => /[.!?]$/.test(value) ? value : `${value}.`

/** Format only a valid supplied event date. */
function eventDay(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  return toISO(fromISO(value)) === value ? fmtShort(value) : null
}

const STEP_REQUIREMENTS = new Set(["venue", "registry", "quotes", "quote", "budget", "budgetRequest", "usg", "purchaseRequest", "ritm", "sap", "speakerPacket", "usgspeaker", "headcount", "feedback"])
/**
 * What Task Details shows as the task's description. Typed instructions, or the specific line for a known ASU step;
 * otherwise the task's own "why" (for a template step it says what to make), so the page does not just repeat the title.
 * Reminder emails keep requirement() as it is.
 */
export function taskDescription(state: DemoState, node: Node): string {
  const event = node.eventId ? state.events.find(e => e.id === node.eventId) : undefined
  if (node.instructions?.trim() || (node.stepKey && STEP_REQUIREMENTS.has(node.stepKey)) || !text(node.why ?? "")) return requirement(node, event)
  return sentence(text(node.why))
}

function requirement(node: Node, event: Event | undefined): string {
  if (node.instructions?.trim()) return text(node.instructions)
  const count = event && Number.isInteger(event.headcount) && event.headcount > 0 ? ` for ${event.headcount} attendees` : ""
  const name = event?.name.trim()
  const day = event && eventDay(event.date)
  const context = `${name ? ` for ${name}` : ""}${day ? ` on ${day}` : ""}`
  const submit = (kind: string) => `Submit the ${kind} request${context} and record its confirmation or current status.`
  switch (node.stepKey) {
    case "venue": {
      const outside = event?.venue === "offcampus"
      return `${outside ? "Confirm the venue" : "Reserve a room"}${count}${context} and record ${outside ? "its location and" : "the"} booking confirmation.`
    }
    case "registry": return `Register the event${context}; record confirmation.`
    case "quotes":
    case "quote": return `Collect required vendor quotes${context}; attach them to the task.`
    case "budget": return `Prepare the budget${context}: expected costs and funding source.`
    case "budgetRequest":
    case "usg": return submit("budget")
    case "purchaseRequest":
    case "ritm": return submit("purchase")
    case "sap":
    case "speakerPacket":
    case "usgspeaker": return `Collect speaker scope and agreement requirements${context}; record submission status.`
    case "headcount": return `Complete “${text(node.title)}”${context} using the confirmed attendance count.`
    case "feedback": return `Collect feedback${context}; save lessons for the next event.`
    default: return sentence(`${text(node.title)}${context}`)
  }
}

function importance(state: DemoState, node: Node, event: Event | undefined): string {
  const why = text(node.why)
  if (why) return sentence(why)
  const downstream = state.nodes.filter(n => n.dependsOn.includes(node.id)).sort((a, b) => a.id.localeCompare(b.id))[0]
  if (downstream) return `“${text(downstream.title)}” depends on this task.`
  return `Part of ${event?.name.trim() ? `the plan for ${event.name.trim()}` : "the club's work"}.`
}

/** The day a task reached its current owner: the later of the day it was created and the day it was assigned, when known. */
function addedOn(node: Pick<Node, "createdOn" | "assignedOn">): string | null {
  const created = node.createdOn ?? null, assigned = node.assignedOn ?? null
  return created && assigned ? (assigned > created ? assigned : created) : created ?? assigned
}

/** Whether the owner already had the real assignment email for this very assignment (Tasks › "Email X about this task?"). */
function assignmentEmailed(state: DemoState, node: Pick<Node, "id" | "ownerId" | "ownerVersion">): boolean {
  return !!node.ownerId && (state.taskEmails ?? []).some(mail => mail.nodeId === node.id && mail.toId === node.ownerId
    && mail.deliveryRequested === true && mail.ownerVersion === (node.ownerVersion ?? 0))
}

/** Facts for rules, mail and task pages. */
export function buildReminderFacts(state: DemoState, nodeId: string): ReminderTaskFacts | null {
  const node = state.nodes.find(n => n.id === nodeId)
  if (!node) return null
  const event = state.events.find(e => e.id === node.eventId)
  // Campus routing does not apply to off-campus venues.
  const actionLink = node.stepKey === "venue" && event?.venue === "offcampus" ? null : taskActionLink(node)
  return {
    nodeId: node.id,
    eventId: event?.id ?? null,
    eventName: event?.name ?? null,
    eventDate: event?.date ?? null,
    title: node.title,
    requirement: requirement(node, event),
    completionCriteria: node.completionCriteria?.trim() || null,
    importance: importance(state, node, event),
    ownerId: node.ownerId,
    ownerVersion: node.ownerVersion ?? 0,
    status: node.status,
    // The due date is the task's own (Juanxi 2026-12-12). The latest start already holds the owner's extra days: the rule engine
    // dates it (src/engine/schedule.ts), so the latest-start reminder goes out on the day every view shows.
    due: node.clubDeadline,
    startOn: node.latestStart,
    // The "task created" reminder goes out the day the task reached its current owner: when it was created, or assigned later.
    createdOn: addedOn(node),
    waitingOn: node.waitingOn,
    waitingOnPersonId: node.waitingOnPersonId ?? null,
    actionLink,
    source: node.source,
    planKey: JSON.stringify([node.id, node.ownerId, node.ownerVersion ?? 0, node.clubDeadline, node.latestStart]),
    ...(assignmentEmailed(state, node) ? { announcedByEmail: true as const } : {}),
  }
}

/** Keep identities for history; only current officers are active. */
export function reminderPeople(state: DemoState): ReminderPerson[] {
  return state.people.map(person => {
    const active = isOfficer(person)
    return {
      id: person.id, name: person.name, email: person.email, active,
      lead: isLead(state, person.id),
      channel: person.channels[0] ?? "email",
    }
  })
}

/**
 * Who signs a reminder email (C2, 2026-11-27): the president or VP who is preparing it, by their saved name. An automatic
 * email is prepared by nobody, so it has no sign-off; the app never signs one with a name it guessed.
 */
export function reminderSenderName(state: DemoState, via?: ReminderDelivery["via"]): string | null {
  if (via === "automatic" || !can(state, "reminders.edit")) return null
  return state.people.find(p => p.id === state.viewerId)?.name ?? null
}

/** The club's reminder timeline as the engine reads it (DECISIONS §7b): the start reminder's offset is the task length. */
export function reminderStagePlan(state: Pick<DemoState, "org">): ReminderStagePlan {
  const t = reminderTimelineOf(state.org.settings)
  return { rules: reminderRulesOf(state.org.settings), startDays: clubTaskDueDays(state.org.settings), nudgeDays: t.nudgeDays, overdueDays: t.overdueDays,
    on: { start: t.stages.start, nudge: t.stages.nudge, club: t.stages.club, over: t.stages.over } }
}

/** Adapt facts without effects or runtime changes. */
export function buildReminderInput(state: DemoState, runtime: ReminderRuntime): ReminderInput {
  const inactive = inactiveEventIds(state)
  return {
    today: state.today,
    mode: effectiveReminderMode(state.org.settings),
    stages: reminderStagePlan(state),
    // Kept in step with the stage switches; it still limits the reminders about one waiting request.
    maxPerTask: state.org.settings.maxRemindersPerTask,
    people: reminderPeople(state),
    // A cancelled or archived event's tasks get no reminders (Events design A v2, 2026-12-02); their history is kept.
    tasks: state.nodes.flatMap(node => {
      if (onInactiveEvent(state, node, inactive)) return []
      const facts = buildReminderFacts(state, node.id)
      return facts ? [facts] : []
    }),
    runtime,
  }
}
