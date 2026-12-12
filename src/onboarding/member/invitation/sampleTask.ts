import type { DemoState, Person, Role } from "../../../data/types"
import { getWorkflowTemplates } from "../../../data/workflowTemplates"

/** The task the example reminder email on the Reminders screen is about. `due` is an ISO date, `event` the event's name. */
export interface SampleTask { title: string; event: string | null; due: string | null }

const soonest = <T extends { clubDeadline: string | null }>(items: T[]) =>
  [...items].sort((a, b) => (a.clubDeadline ?? "9999-12-31").localeCompare(b.clubDeadline ?? "9999-12-31"))[0]

/**
 * A real task for the example reminder (officer onboarding, Juanxi 2026-12-12), read from the club at runtime so it stays in step:
 * 1. the officer's own open task with the nearest club date;
 * 2. otherwise a step of the club's first active workflow template that this role does (or its first step), with the club date
 *    of a task already made from that step when there is one, else the next event's name and no date;
 * 3. null when the club has neither (the screen then uses a fixed example title).
 * It only reads: nothing is sent or saved.
 */
export function sampleTask(state: DemoState, person: Person, role: Role | null): SampleTask | null {
  const eventName = (id: string | null) => state.events.find(e => e.id === id)?.name?.trim() || null
  const own = soonest(state.nodes.filter(n => n.ownerId === person.id && n.status !== "done" && n.title.trim()))
  if (own) return { title: own.title.trim(), event: eventName(own.eventId), due: own.clubDeadline }
  let steps: { key: string; title: string; fn: string; ownerRoleId?: string | null }[] = []
  try {
    const template = getWorkflowTemplates(state).find(t => !t.archivedOn && t.versions.length)
    steps = template?.versions[template.versions.length - 1].steps.filter(step => step.title.trim()) ?? []
  } catch { /* a club without a readable template: no example from it */ }
  const step = steps.find(x => role && x.ownerRoleId === role.id) ?? steps.find(x => role && !x.ownerRoleId && x.fn === role.fn) ?? steps[0]
  if (!step) return null
  const made = soonest(state.nodes.filter(n => n.stepKey === step.key && n.status !== "done" && n.clubDeadline && n.clubDeadline >= state.today))
  if (made) return { title: step.title.trim(), event: eventName(made.eventId), due: made.clubDeadline }
  const next = [...state.events].filter(e => !e.archived && !e.cancelledOn && e.date >= state.today).sort((a, b) => a.date.localeCompare(b.date))[0]
  return { title: step.title.trim(), event: next?.name?.trim() || null, due: null }
}
