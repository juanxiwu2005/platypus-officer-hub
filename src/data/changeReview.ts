import type { Contact, DemoState, Event, EventDayCount, Node, NodeStatus } from "./types"
import { canLead, isOfficer } from "./permissions"
import { canMoveTask } from "./board"
import { blockedReason, can, isRecommended, seatsOf } from "./capabilities"
import { commandContext, sanitizeOps, validDate, type CommandOp } from "../lib/commands"
import type { ChangeSet, Tier } from "./types"
import { applySchedule } from "../engine/schedule"
import { stableJson } from "../lib/sameJson"
import { topoOrder } from "../engine/schedule"
import { budgetFor, fundingAdvanceProblem, type FundingAdvanceBasis } from "../engine/eventBudget"
import { taskAnchor } from "../engine/taskDates"
import { addNotices } from "./taskWorkflow"
import { teamLeadsError, withTeamLeads } from "./teamLeads"
import { findActiveWorkflowTemplateVersion, instantiateWorkflowTemplate, publishedWorkflowTemplates, STANDARD_WORKFLOW_TEMPLATE_ID, workflowTemplateRunError } from "./workflowTemplates"

export { canLead }
/**
 * Who may create events (Juanxi, 2026-10-27; by role since the Settings overhaul, 2026-12-02): the president and VP by default; the
 * president can give it to other roles in Settings › Permissions. The rule lives in capabilities.ts (`events.create`).
 */
export const canCreateEvent = (s: DemoState) => can(s, "events.create")
/**
 * Who may change an event's date, name and headcount, and cancel, archive or delete it (S0, Juanxi 2026-11-22): the same people who
 * may create events, and only while they are a current officer (`events.change`).
 */
export const canChangeEvent = (s: DemoState) => can(s, "events.change")
/**
 * The one permission line for events (S3), for "+ New event", Ask's event forms and the event date. It names who can: the president
 * or VP by default; the president, VP and the officers the president chose; otherwise the roles that hold the right. Null when this viewer may.
 */
export function eventBlocked(s: DemoState, verb: "create" | "change"): string | null {
  if (s.people.some(p => p.id === s.viewerId && !isOfficer(p))) return `Only current officers can ${verb} events.`
  const capability = verb === "create" ? "events.create" : "events.change"
  if (can(s, capability)) return null
  if (isRecommended(s, "events.create")) return `Only the president or VP can ${verb} events.`
  const seats = seatsOf(s, "events.create"), vps = s.roles.filter(r => r.fn === "vice_president")
  if (seats !== "everyone" && vps.every(r => seats.includes(r.id))) return `Only the president, VP and officers they choose can ${verb} events.`
  return blockedReason(s, capability)?.replace(/ can (create|change, cancel or delete) events\.$/, ` can ${verb} events.`) ?? null
}
/**
 * Why the viewer may not make this small edit themselves, or null when they may (owner decision O-5, audit H-04). Since the AI's small
 * edits wait for Apply like every other change, Apply checks the viewer's own rights, exactly as the older auto-apply did (store.tsx
 * aiAutoApply): a status move as on the task board (canMoveTask), task details for the president or VP, a contact log for the partner's
 * owner or a lead. Undefined for any other operation.
 */
export function ownEditProblem(s: DemoState, op: { op: string; nodeId?: unknown; status?: unknown; contactId?: unknown }): string | null | undefined {
  switch (op.op) {
    case "set_status": {
      const node = s.nodes.find(n => n.id === op.nodeId)
      return node ? canMoveTask(s, node, op.status as NodeStatus) : "This task is no longer in the plan."
    }
    case "rename_task":
    case "set_tags":
    case "set_tier":
      return canLead(s) ? null : "Only the president or VP can edit task details."
    case "mark_contacted": {
      const contact = s.contacts.find(c => c.id === op.contactId)
      if (!contact) return "This partner is no longer in the list."
      return canLead(s) || s.roles.find(r => r.id === contact.ownerRoleId)?.holderId === s.viewerId ? null : "Only the partner's owner or a lead can log contact."
    }
    default: return undefined
  }
}

/** Tasks are open to everyone: for yourself, or for anyone else in the club (Juanxi, 2026-10-27). */
export function canApplyOp(s: DemoState, op: { op: string; eventId?: string | null; nodeId?: unknown; status?: unknown; contactId?: unknown }): boolean {
  // Administrative tasks are open to all officers. Adding a step to an event is `events.editSteps`, even when Platypus drafted it;
  // a small edit follows the viewer's own rights (ownEditProblem); every other change Ask suggests is approved by those who hold
  // `changes.approve` (Settings › Permissions).
  const own = ownEditProblem(s, op)
  if (own !== undefined) return own === null
  if (op.op === "add_node") return !op.eventId || can(s, "events.editSteps")
  if (op.op === "create_event") return canCreateEvent(s)
  if (op.op === "set_funding_amount" || op.op === "advance_funding") {
    return can(s, "changes.approve") && can(s, "funding.advance") && (op.op !== "advance_funding" || can(s, "budget.edit"))
  }
  return can(s, "changes.approve")
}
export function notAllowedText(op: { op: string; nodeId?: unknown; status?: unknown; contactId?: unknown }, s?: DemoState): string {
  const own = s && ownEditProblem(s, op)
  if (own) return own
  if (op.op === "create_event") return "The president chooses who can create, change, cancel and delete events (Settings › Permissions)."
  if (op.op === "set_funding_amount") return "Approving an allocation needs permission to approve changes and manage funding."
  if (op.op === "advance_funding") return "Approving this stage change needs permission to approve changes, manage funding and edit the budget."
  return "The president or VP approves changes."
}

/** `date` is the event date, or a standalone task's due date; `buffered` sets its club deadline earlier. */
export interface HumanInputs {
  date?: string
  buffered?: boolean
  /** The funding stage and source lines shown to the approver, outside the AI command. */
  funding?: FundingAdvanceBasis
  /** Chosen by the organizer, outside the AI command whitelist. The version is pinned before approval. */
  workflowTemplateId?: string
  workflowTemplateVersion?: number
  /** New event only: the lead chosen for each organization team (team id → person id), from the New event form. Absent keeps the workflow's owners. */
  teamLeads?: Record<string, string>
  /** New event only: how many days it lasts (DECISIONS §11.14), stored as the event's own "Event lasts". Absent: the workflow's "Usually lasts". */
  eventDays?: EventDayCount
}

function eventWorkflowChoice(s: DemoState, human: HumanInputs) {
  if (human.workflowTemplateId !== undefined || human.workflowTemplateVersion !== undefined) {
    return { templateId: human.workflowTemplateId ?? "", templateVersion: human.workflowTemplateVersion, ...(human.eventDays !== undefined ? { eventDays: human.eventDays } : {}) }
  }
  const published = publishedWorkflowTemplates(s)
  const templateId = s.org.defaultWorkflowTemplateId ?? STANDARD_WORKFLOW_TEMPLATE_ID
  const selected = published.find(template => template.id === templateId)
  return { templateId, templateVersion: selected?.version, ...(human.eventDays !== undefined ? { eventDays: human.eventDays } : {}) }
}

/** Validate against fresh state before any mutation. No arbitrary patch or AI date reaches store. */
export function validateReview(s: DemoState, raw: unknown, human: HumanInputs = {}): string | null {
  const op = sanitizeOps([raw], commandContext(s))[0]
  if (!op) return "This change no longer matches your club's current plan. Please draft it again."
  if (!canApplyOp(s, op)) {
    const own = ownEditProblem(s, op)
    if (own) return own
    if (op.op === "set_funding_amount" || op.op === "advance_funding") return notAllowedText(op)
    return op.op === "create_event" ? "Only the president, VP or officers they choose can create events." : "Only the president or vice president can approve changes."
  }
  if (unchangedEdit(s, op)) return "Nothing to change: it is already like this."
  // A standalone task needs a due date. An event adjustment inherits the event's
  // rule-engine schedule, so it must never ask the president to invent one.
  if ((op.op === "create_event" || (op.op === "add_node" && !op.eventId)) && !validDate(human.date ?? "")) return "Choose and confirm a date before applying this change."
  if ((op.op === "create_event" || (op.op === "add_node" && !op.eventId)) && human.date! < s.today) return "Pick a date from today on."
  if (op.op === "create_event") {
    const choice = eventWorkflowChoice(s, human)
    const version = Number.isInteger(choice.templateVersion) ? findActiveWorkflowTemplateVersion(s, choice.templateId, choice.templateVersion) : undefined
    if (!version) return "Choose a saved workflow version from an active workflow before creating this event."
    const problem = workflowTemplateRunError(s, version)
    if (problem) return problem
    if (human.eventDays !== undefined) {
      const length = instantiateWorkflowTemplate(s, newEvent(s, op, "length-check", human), { ...choice, runId: "length-check" }).error
      if (length) return length
    }
    if (human.teamLeads !== undefined) {
      const draft = instantiateWorkflowTemplate(s, newEvent(s, op, "team-lead-check", human), { ...choice, runId: "team-lead-check" })
      const leads = teamLeadsError(s, draft.nodes, human.teamLeads)
      if (leads) return leads
    }
  }
  if (op.op === "link_dependency") {
    const n = s.nodes.find(n => n.id === op.nodeId)!
    const upstream = s.nodes.find(n => n.id === op.dependsOnId)!
    if (n.eventId !== upstream.eventId) return "Dependencies must belong to the same event or standalone task group."
    const nodes = s.nodes.map(x => x.id === n.id ? { ...x, dependsOn: [...new Set([...x.dependsOn, upstream.id])] } : x)
    if (topoOrder(nodes).looped.length) return "This link would create a loop. Choose a different dependency."
  }
  if (op.op === "set_funding_amount" || op.op === "advance_funding") {
    const event = s.events.find(event => event.id === op.eventId)
    const budget = event && budgetFor(s, event)
    if (!budget?.allocation) return "Start the funding application for this event in Event Budget."
    if (op.op === "set_funding_amount") {
      if (op.amount < (budget.allocation.spent ?? 0)) return "The allocation cannot be lower than what is already spent."
      if (op.amount === budget.allocation.amount) return "That amount is already allocated."
    } else return fundingAdvanceProblem(budget, human.funding)
  }
  if (op.op === "propose_nudge") {
    const n = s.nodes.find(n => n.id === op.nodeId)!
    if (n.status === "done" || !n.ownerId) return "Choose an open task with an owner before drafting a reminder."
  }
  return null
}

/** A small edit that would leave its task as it is (the older auto-apply noted "Already there." and changed nothing). */
function unchangedEdit(s: DemoState, op: CommandOp): boolean {
  const node = "nodeId" in op ? s.nodes.find(n => n.id === op.nodeId) : undefined
  if (!node) return false
  if (op.op === "set_status") return node.status === op.status
  if (op.op === "rename_task") return node.title === op.title
  if (op.op === "set_tier") return node.tier === op.tier
  if (op.op === "set_tags") return stableJson([...(node.tags ?? [])].sort()) === stableJson([...op.tags].sort())
  return false
}

function newEvent(s: DemoState, op: Extract<CommandOp, { op: "create_event" }>, id: string, human: HumanInputs): Event {
  const { op: _kind, ...fields } = op
  // createdOn: its tasks are never due before today, and the purchasing chain needs a funding answer (§11.5).
  return { ...fields, id, date: human.date!, goalId: s.org.goals[0]?.id ?? null, playbookId: "seo-event", createdOn: s.today }
}

/** The tasks a new event would get from the chosen workflow, before any team lead is applied: what the New event form shows. */
export function draftEventNodes(s: DemoState, op: CommandOp, human: HumanInputs): Node[] {
  if (op.op !== "create_event" || !validDate(human.date ?? "")) return []
  const choice = eventWorkflowChoice(s, human)
  if (!Number.isInteger(choice.templateVersion) || !findActiveWorkflowTemplateVersion(s, choice.templateId, choice.templateVersion)) return []
  const result = instantiateWorkflowTemplate(s, newEvent(s, op, "draft-event", human), { ...choice, runId: "draft-event" })
  return result.error ? [] : result.nodes
}

/**
 * What creating this event would do, for the review checklist (option B, Juanxi 2026-11-28): how many tasks, how many
 * people get one, and the first due date. Call it only once validateReview passes. Nothing is saved.
 */
export function previewNewEvent(s: DemoState, op: CommandOp, human: HumanInputs): { tasks: number; people: number; firstDue: string | null } | null {
  if (op.op !== "create_event") return null
  const made = newObjects(s, op, "preview-event", human)
  if (!made.events) return null
  const nodes = applySchedule({ ...s, ...made }).nodes.filter(n => n.eventId === "preview-event" && !n.clubTask)
  const dues = nodes.flatMap(n => n.clubDeadline ? [n.clubDeadline] : []).sort()
  return { tasks: nodes.length, people: new Set(nodes.flatMap(n => n.ownerId ? [n.ownerId] : [])).size, firstDue: dues[0] ?? null }
}

/** New objects only; all edits to existing nodes are routed through store.updateNode. */
export function newObjects(s: DemoState, op: CommandOp, id: string, human: HumanInputs): { events?: Event[]; nodes?: Node[] } {
  if (op.op === "create_event") {
    // Replaying the same approved request must never duplicate tasks or reset their work.
    if (s.events.some(event => event.id === id) || s.nodes.some(node => node.eventId === id)) return {}
    const event = newEvent(s, op, id, human)
    const choice = eventWorkflowChoice(s, human)
    if (!Number.isInteger(choice.templateVersion) || !findActiveWorkflowTemplateVersion(s, choice.templateId, choice.templateVersion)) return {}
    const result = instantiateWorkflowTemplate(s, event, choice)
    if (result.error) return {}
    // Team leads (option A, Juanxi 2026-11-28): only when the New event form chose them; other paths keep the workflow's owners.
    const led = human.teamLeads === undefined ? result : withTeamLeads(s, result.event, result.nodes, human.teamLeads)
    return { events: [...s.events, led.event], nodes: [...s.nodes, ...led.nodes] }
  }
  if (op.op === "add_node") {
    if (op.eventId) {
      const event = s.events.find(e => e.id === op.eventId)
      if (!event) return {}
      const person = s.people.find(p => p.id === op.ownerId)
      const fn = s.roles.find(r => r.id === person?.roleId)?.fn ?? "programs"
      const node: Node = { id, title: op.title, eventId: event.id, stepKey: null, phase: op.phase ?? "prepare", fn, ownerId: op.ownerId, approverRoleId: s.roles.find(r => r.fn === "president")?.id ?? null, consultedRoleIds: [], informedRoleIds: [], dependsOn: [], tier: op.tier, estDays: op.tier === "heavy" ? 3 : op.tier === "medium" ? 2 : 1, anchor: { kind: "target", days: 14, unit: "calendar", label: "President-added event adjustment" }, clubDeadlineOverride: null, officialDeadline: null, clubDeadline: null, latestStart: null, ruleIds: [], status: op.ownerId ? "accepted" : "unclaimed", acceptedOn: op.ownerId ? s.today : null, waitingOn: null, draftLink: null, why: op.why ?? "President-requested adjustment to the event workflow.", source: "President-reviewed event adjustment", lastUpdate: s.today, assignedOn: s.today, ownerVersion: 0 }
      return { nodes: [...s.nodes, node] }
    }
    const person = s.people.find(p => p.id === op.ownerId)
    const fn = s.roles.find(r => r.id === person?.roleId)?.fn ?? "programs"
    const node: Node = { id, title: op.title, eventId: null, stepKey: null, phase: null, fn, ownerId: op.ownerId, approverRoleId: s.roles.find(r => r.fn === "president")?.id ?? null, consultedRoleIds: [], informedRoleIds: [], dependsOn: [], tier: op.tier, estDays: op.tier === "heavy" ? 3 : op.tier === "medium" ? 2 : 1, anchor: taskAnchor(s, human.date!, human.buffered ?? false), clubDeadlineOverride: null, officialDeadline: null, clubDeadline: null, latestStart: null, ruleIds: [], status: op.ownerId ? "accepted" : "unclaimed", acceptedOn: op.ownerId ? s.today : null, waitingOn: null, draftLink: null, why: op.why ?? "Supports our club's plan.", source: canLead(s) ? "President-reviewed command" : "Added by an officer", lastUpdate: s.today, assignedOn: s.today, ownerVersion: 0 }
    return { nodes: [...s.nodes, node] }
  }
  return {}
}

/**
 * The optional "new task" email (Juanxi, 2026-11-28): asked once, right after the maker gives someone else a task. Only the task's
 * maker, once, and only to another current officer who owns it. Demo: recorded, nothing leaves the app. Reminders never see it.
 */
export function sendTaskEmail(s: DemoState, nodeId: string, delivery?: import("./types").TaskEmailDelivery): DemoState {
  const node = s.nodes.find(n => n.id === nodeId)
  const made = s.changeSets.some(c => c.by === s.viewerId && !c.undone && c.createdIds?.includes(nodeId))
  const to = s.people.find(p => p.id === node?.ownerId && isOfficer(p))
  if (!node || !made || !to || to.id === s.viewerId || (s.taskEmails ?? []).some(e => e.nodeId === nodeId)) return s
  if (delivery !== undefined && (!delivery || delivery.ownerId !== to.id || delivery.ownerVersion !== (node.ownerVersion ?? 0))) return s
  return { ...s, taskEmails: [...(s.taskEmails ?? []), {
    id: `mail:${nodeId}`, nodeId, toId: to.id, fromId: s.viewerId, sentOn: s.today,
    ...(delivery ? { deliveryRequested: true, ownerVersion: delivery.ownerVersion } : {}),
  }] }
}

/** The notice the new owner gets when someone else gives them a task. */
export function assignedNotice(s: DemoState, node: Node): DemoState {
  if (!node.ownerId || node.ownerId === s.viewerId) return s
  const who = s.people.find(p => p.id === s.viewerId)?.name.split(" ")[0] ?? "A teammate"
  return addNotices(s, node.id, [node.ownerId], "info", `${who} gave you a new task: “${node.title}”.`, `assigned:${node.id}`)
}

/**
 * `link`: a club task linked to an upcoming event, with the branch place the Tasks page worked out (src/data/clubTasks.ts, kept
 * out of the startup bundle); `eventId` stays null for club tasks.
 */
export interface TaskLink { eventId: string; branchId: string; order: number; teamId?: string }
export const MAX_NEW_TASK_NOTES = 1200
export interface NewTask { title: string; ownerId: string | null; eventId: string | null; tier?: Tier; link?: TaskLink; notes?: string }
/** A 53-bit string hash (cyrb53), enough to notice that a record changed; not a security measure. */
function fingerprint(text: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}
/**
 * What Undo compares (F-16). Left out: the dates the rule engine writes after every change, when the task was first stored, and
 * the fields a member's snapshot leaves out or cuts (src/taskDetails/memberWork.ts projectNode), so the browser and the server
 * reach the same answer. Saved work still counts, through its revision, which every snapshot keeps.
 */
function nodeMark(n: Node): string {
  const { officialDeadline: _o, clubDeadline: _c, latestStart: _l, createdOn: _created, matching: _m, targetDates: _t, priorSubmissionCount: _p, taskWork, ...rest } = n
  void _o; void _c; void _l; void _created; void _m; void _t; void _p
  return fingerprint(stableJson({ ...rest, workRevision: taskWork?.revision ?? null }))
}
const contactMark = (c: Contact) => fingerprint(stableJson(c))

/** What an Undo button says when the change can no longer be put back (F-16). */
export const UNDO_UNAVAILABLE = "Changed since. Undo is no longer available."

/** The fingerprints a change keeps for Undo, read from the state right after it applied. */
export function undoMarks(s: DemoState, nodeIds: Iterable<string>, contactIds: Iterable<string>): NonNullable<ChangeSet["after"]> {
  const nodes = new Set(nodeIds), contacts = new Set(contactIds)
  return {
    nodes: Object.fromEntries(s.nodes.filter(n => nodes.has(n.id)).map(n => [n.id, nodeMark(n)])),
    contacts: Object.fromEntries(s.contacts.filter(c => contacts.has(c.id)).map(c => [c.id, contactMark(c)])),
  }
}

/**
 * Whether Undo may still put this applied change back (F-16): only while every task and contact it touched or created is exactly as
 * the change left it, and no task it created has saved work or is done. A change saved before fingerprints were kept is refused.
 */
export function undoStillSafe(s: DemoState, change: ChangeSet): boolean {
  const after = change.after
  if (!after || typeof after.nodes !== "object" || !after.nodes || typeof after.contacts !== "object" || !after.contacts) return false
  const created = change.createdIds ?? []
  const touched = [...(change.before?.nodes ?? []).map(n => n.id), ...created]
  for (const id of touched) {
    const node = s.nodes.find(n => n.id === id)
    if (!node) { if (created.includes(id)) continue; return false }
    if (after.nodes[id] !== nodeMark(node)) return false
    if (created.includes(id) && (node.taskWork !== undefined || node.status === "done")) return false
  }
  for (const contact of change.before?.contacts ?? []) {
    const current = s.contacts.find(c => c.id === contact.id)
    if (!current || after.contacts[contact.id] !== contactMark(current)) return false
  }
  return true
}

/**
 * The Ask task form and the Tasks page form (M2b, FB-5): one task per owner, applied at once as the viewer, with Undo.
 * An assigned task is ready for its owner. Standalone tasks need a due date from today on.
 * Both forms send `buffered: false` (one
 * date, Due); the parameter stays so older change records still read (engine/taskDates.ts).
 */
export function createTasks(s: DemoState, a: { id: string; sentence: string; tasks: NewTask[]; date: string; buffered: boolean; source?: string }): DemoState {
  if (s.changeSets.some(c => c.id === a.id) || !a.tasks.length || a.tasks.length > 10) return s
  if (a.tasks.some(task => task.eventId !== null || (task.notes !== undefined && (typeof task.notes !== "string" || task.notes.length > MAX_NEW_TASK_NOTES)))) return s
  // A linked club task needs an event still ahead and a due date before its event day (clubTasks.ts linkError says why to the user).
  // A malformed branch place is harmless: placementOf (engine/workflowBranches.ts) shows it as an unrecognized branch.
  if (a.tasks.some(({ link }) => link && !(s.events.some(e => e.id === link.eventId && e.date > s.today && a.date < e.date)))) return s
  const lead = canLead(s)
  // Only those who may edit an event's steps put a task into its flow (Juanxi 2026-11-28; by default the president or VP).
  if (!can(s, "events.editSteps") && a.tasks.some(task => task.link)) return s
  // Only a lead can post a task nobody owns yet; anyone else's task without an owner is their own.
  const raw = a.tasks.map(t => ({ op: "add_node", title: t.title, eventId: t.eventId, ownerId: t.ownerId ?? (lead ? null : s.viewerId), tier: t.tier ?? "light" }))
  const ops = sanitizeOps(raw, commandContext(s)).filter((o): o is Extract<CommandOp, { op: "add_node" }> => o.op === "add_node")
  if (ops.length !== raw.length) return s
  if (ops.some(o => !o.eventId) && (!validDate(a.date) || a.date < s.today)) return s
  let next = s
  const createdIds: string[] = []
  ops.forEach((op, i) => {
    const id = `${a.id}:${i}`
    next = { ...next, ...newObjects(next, op, id, { date: a.date, buffered: a.buffered }) }
    const notes = a.tasks[i].notes?.trim()
    if (notes !== undefined) next = { ...next, nodes: next.nodes.map(n => n.id === id ? { ...n, instructions: notes, why: "" } : n) }
    const link = a.tasks[i].link
    // Linked club task: the event's flow shows it at the end of its owner's branch; its dates stay its own (engine/schedule.ts).
    if (link) next = { ...next, nodes: next.nodes.map(n => n.id === id ? { ...n, eventId: link.eventId, clubTask: true, phase: "prepare", placement: { branchId: link.branchId, order: link.order }, ...(link.teamId ? { teamId: link.teamId } : {}) } : n) }
    next = assignedNotice(next, next.nodes.find(n => n.id === id)!)
    createdIds.push(id)
  })
  const scheduled = applySchedule(next)
  const record: ChangeSet = { id: a.id, sentence: a.sentence, ops, status: "applied", reviews: ops.map(() => "applied"), source: a.source, auto: true, by: s.viewerId, before: { nodes: [], contacts: [] }, createdIds, after: undoMarks(scheduled, createdIds, []) }
  return { ...scheduled, changeSets: [...scheduled.changeSets, record] }
}

/**
 * Undo on the New event form's "created" card (Option A, Juanxi 2026-11-28). Removes every event this change set created,
 * with the event's own tasks, the notices about them and any funding record started for it, and marks the set undone.
 * Allowed for whoever created it, or anyone who may approve changes (`changes.approve`). A club task someone linked to the event stays, unlinked, because it is theirs.
 */
export function undoCreatedEvent(s: DemoState, id: string): DemoState {
  const change = s.changeSets.find(c => c.id === id)
  if (!change || change.undone || (change.by !== s.viewerId && !can(s, "changes.approve"))) return s
  const eventIds = new Set(change.ops.flatMap((op, i) => op.op === "create_event" && change.reviews?.[i] === "applied" ? [`${change.id}:${i}`] : []))
  if (![...eventIds].some(eventId => s.events.some(e => e.id === eventId))) return s
  const removed = new Set(s.nodes.filter(n => n.eventId && eventIds.has(n.eventId) && !n.clubTask).map(n => n.id))
  const nodes = s.nodes.filter(n => !removed.has(n.id)).map(n => {
    let next = n.dependsOn.some(d => removed.has(d)) ? { ...n, dependsOn: n.dependsOn.filter(d => !removed.has(d)) } : n
    if (next.clubTask && next.eventId && eventIds.has(next.eventId)) {
      const { placement: _placement, ...rest } = next
      void _placement
      next = { ...rest, eventId: null }
    }
    return next
  })
  return applySchedule({
    ...s,
    events: s.events.filter(e => !eventIds.has(e.id)),
    nodes,
    notifications: s.notifications.filter(n => !removed.has(n.nodeId)),
    funding: s.funding.filter(f => !eventIds.has(f.eventId)),
    changeSets: s.changeSets.map(c => c.id === change.id ? { ...c, undone: true } : c),
  })
}
