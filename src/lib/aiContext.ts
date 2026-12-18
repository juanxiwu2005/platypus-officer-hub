import type { DemoState } from "../data/types"
import { canCreateEvent, canLead } from "../data/changeReview"
import { can, youCan } from "../data/capabilities"
import { BUDGET_SOURCES, budgetFor, budgetTotal } from "../engine/eventBudget"
import { forecastFor } from "../engine/forecast"
import { workload } from "../engine/team"
import { personalBuffer } from "../engine/schedule"
import { RULES } from "../data/rules"
import { dutiesOf } from "../data/structure"
import { nextStep, orgName, visibleContacts } from "../data/crm"
import { officers } from "../data/permissions"
import { visibleHandoverRoleIds } from "./handoverSteps"

/**
 * Everything the signed-in officer can see in the app, as one compact object for the assistant (v1.2,
 * Juanxi 2026-10-23: "AI can access all data managed under the current account"). Same visibility as the pages:
 * - other officers' personal buffers, private notices and private replies are left out;
 * - uploaded files, the demo signing key and officer links never leave the browser.
 * `you.can` lists what the asker may do (capabilities.ts `can`, one true or false per right), so Ask knows it without guessing; it names
 * rights only, which every officer can already read in Settings › Permissions.
 * No email addresses: the model never needs them, and they would leave the club for ASU AIR (AI harness, 2026-12-12).
 * All dates here come from the rule engine or from people; the assistant may repeat them, never invent them.
 */
export function aiSnapshot(s: DemoState) {
  const me = s.people.find(p => p.id === s.viewerId)
  const lead = canLead(s)
  const f = forecastFor(s)
  const name = (id: string | null | undefined) => s.people.find(p => p.id === id)?.name ?? null
  const role = (id: string | null | undefined) => s.roles.find(r => r.id === id)?.displayName ?? null
  const seenRoles = new Set(visibleHandoverRoleIds(s))
  return {
    today: s.today,
    you: me && { id: me.id, name: me.name, role: role(me.roleId), can: youCan(s), canApprove: can(s, "changes.approve"), canCreateEvents: canCreateEvent(s), personalBufferDays: personalBuffer(s, me).days, remindAt: me.remindAt, channels: me.channels },
    club: { name: s.org.name, school: s.org.school, mission: s.org.mission, goals: s.org.goals.map(({ label, target, current, unit }) => ({ label, target, current, unit })), clubBufferBusinessDays: s.org.settings.clubBufferBusinessDays, sendMode: s.org.settings.sendMode, tags: (s.org.board?.tags ?? []).map(({ id, label }) => ({ id, label })), planningNotes: s.org.workspace.planningNotes.slice(0, 1500) },
    roles: s.roles.map(r => ({ id: r.id, title: r.displayName, function: r.fn, holder: name(r.holderId), holderId: r.holderId, reportsTo: role(r.reportsToId), duties: dutiesOf(r) })),
    people: officers(s).map(p => {
      const w = workload(s, p.id)
      return { id: p.id, name: p.name, role: role(p.roleId), channels: p.channels, careerGoal: p.careerGoal, interests: p.interests, workload: w.band }
    }),
    events: s.events.map(e => ({ id: e.id, name: e.name, date: e.date, type: e.type, headcount: e.headcount, venue: e.venue, food: e.food, funding: e.funding, speaker: e.speaker, details: e.details ?? null, risk: f.events[e.id]?.color ?? null })),
    tasks: s.nodes.map(n => n.status === "done"
      ? { id: n.id, title: n.title, eventId: n.eventId, status: n.status, owner: name(n.ownerId), completedOn: n.completedOn ?? null }
      : {
        id: n.id, title: n.title, eventId: n.eventId, phase: n.phase, status: n.status, ownerId: n.ownerId, owner: name(n.ownerId), tier: n.tier, tags: n.tags ?? [],
        startBy: n.latestStart, clubDeadline: n.clubDeadline, officialDeadline: n.officialDeadline, overdue: !!n.clubDeadline && n.clubDeadline < s.today,
        risk: f.nodes[n.id]?.color ?? null, onTimeChance: f.nodes[n.id] ? Math.round(f.nodes[n.id].probability * 100) : null,
        waitsFor: n.dependsOn, waitingOn: n.waitingOn, rules: n.ruleIds, why: n.why.slice(0, 200),
      }),
    funding: s.events.flatMap(event => {
      const budget = budgetFor(s, event), allocation = budget.allocation
      if (!budget.lines.length && !allocation) return []
      const requestedBySource = BUDGET_SOURCES.flatMap(({ id }) => {
        const lines = budget.lines.filter(line => line.source === id)
        return lines.length ? [{ source: id, amount: budgetTotal(lines) }] : []
      })
      return [{ eventId: event.id, event: event.name, source: budget.source, requested: budget.requested, requestedBySource,
        allocated: allocation?.amount ?? null, spent: allocation ? (allocation.spent ?? 0) : null,
        stage: allocation ? budget.stage : null, spendBy: allocation?.spendBy ?? null }]
    }),
    partners: visibleContacts(s).map(c => ({ id: c.id, name: c.name, title: c.title, organization: orgName(s, c.organizationId), relation: c.relation, stage: c.stage, tags: c.tags, owner: role(c.ownerRoleId), lastContact: c.lastContact, cadenceDays: c.cadenceDays, events: c.eventIds, nextStep: nextStep(s, c.id)?.nextStep ?? null })),
    // The five-step handover (2026-11-29), with the board's visibility: only the roles the viewer can see there, and only who and
    // a coarse state. The step id is NOT sent: steps 2–4 depend on the next officer's readings and cards, and learning progress
    // must never reach the AI (src/test/learningProgress.test.ts), so the AI only learns "not named", "in progress" or "handed over".
    handoff: s.handoff && { from: s.handoff.from, to: s.handoff.to, roles: s.handoffRoles.filter(h => seenRoles.has(h.roleId)).map(h => ({ roleId: h.roleId, outgoing: name(h.outgoingId), incoming: name(h.incomingId), completed: h.completed, state: h.completed ? "handed over" : h.incomingId ? "in progress" : "not named" })) },
    yourUpdates: s.notifications.filter(n => n.recipientId === s.viewerId && n.kind !== "cheer").slice(-15).map(n => ({ text: n.text, on: n.createdOn, read: n.read, taskId: n.nodeId })),
    extensionRequests: s.extensionRequests.filter(r => lead || r.ownerId === s.viewerId).map(r => ({ taskId: r.nodeId, owner: name(r.ownerId), requestedDate: r.requestedDate, reason: r.reason.slice(0, 200), status: r.status })),
    silentTasks: lead ? s.silenceCases.filter(c => !c.closedOn).map(c => ({ taskId: c.nodeId, owner: name(c.ownerId), since: c.startedOn })) : [],
    remindersSent: lead ? s.nudges.slice(-10).map(n => ({ taskId: n.nodeId, on: n.sentOn, channel: n.channel })) : [],
    ruleBook: RULES.map(r => ({ id: r.id, short: r.short ?? r.text.slice(0, 80), timing: r.timing ?? null })),
  }
}
export type AiSnapshot = ReturnType<typeof aiSnapshot>

/**
 * The parts of the snapshot needed to fill a new event or task form from a message: who you are, the club, its
 * roles, people and events. Measured on the sample club (2026-11-07): the full Ask payload is about 42,000
 * characters (tasks alone about 20,000), this one about 14,000 with the prompt, so ASU AIR reads it much faster.
 * The server applies the same cut, whatever the browser sends.
 */
export const FORM_KEYS = ["today", "you", "club", "roles", "people", "events"] as const
export function formSnapshot(data: unknown): Record<string, unknown> {
  const d = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {}
  return Object.fromEntries(FORM_KEYS.filter(k => k in d).map(k => [k, d[k]]))
}

/**
 * The public demo club's snapshot for Ask, trimmed so ASU AIR can answer inside the time budget. Production 2026-12-18:
 * the demo club's full snapshot was about 68,000 characters (163 tasks, most of them accepted steps months away), and
 * /api/chat ran out of time on every question. This keeps every open task that needs attention (anything not simply
 * accepted), accepted tasks that start within DEMO_TASK_DAYS days or are overdue, and tasks done in the last 30 days:
 * about 23,000 characters. Applied on the server to the demo only; a member's club is sent as it is.
 */
export const DEMO_TASK_DAYS = 21
export function demoSnapshot(data: unknown): Record<string, unknown> {
  const d = data && typeof data === "object" && !Array.isArray(data) ? data as Record<string, unknown> : {}
  const today = typeof d.today === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d.today) ? d.today : null
  if (!today || !Array.isArray(d.tasks)) return d
  const shift = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
  const soon = shift(DEMO_TASK_DAYS), monthAgo = shift(-30)
  const text = (v: unknown) => typeof v === "string" ? v : ""
  const tasks = d.tasks.filter(t => {
    if (!t || typeof t !== "object") return false
    const task = t as Record<string, unknown>
    if (task.status === "done") return text(task.completedOn) >= monthAgo
    if (task.status !== "accepted") return true
    return task.overdue === true || (!!text(task.startBy) && text(task.startBy) <= soon)
  })
  return { ...d, tasks }
}

/** Every date the app itself knows. Only these may appear in the assistant's words. */
export function knownDates(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === "string") { for (const m of value.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)) out.add(m[0]) }
  else if (Array.isArray(value)) value.forEach(v => knownDates(v, out))
  else if (value && typeof value === "object") Object.values(value).forEach(v => knownDates(v, out))
  return out
}
