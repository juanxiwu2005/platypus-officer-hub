import { addDays, daysBetween } from "../lib/dates"
import { datedReminderRules, latestStartReminder } from "./timing"
import { allowedReminderVia, compareReminders, deliveryEmailKey, DIGEST_TASK_CAP, expectedInputOn, FOLLOWUP_DAYS, importantDelivery, importantReminder, isMilestone, PERSON_WEEKLY_EMAIL_LIMIT } from "./policy"
import { DEFAULT_REMINDER_TIMELINE, stagesFromCap } from "../data/settingsDefaults"
import type { ReminderMailSnapshot } from "./accessContracts"
import type {
  BlockedReminder, ReminderCandidate, ReminderDelivery, ReminderInput, ReminderPerson, ReminderPlan, ReminderStagePlan,
  ReminderReason, ReminderRuntime, ReminderTaskFacts, ReminderTransition, WaitingRequest,
} from "./contracts"

/** A "task created" reminder that has not gone out within this many days of the task reaching its owner is dropped. */
export const CREATED_REMINDER_DAYS = 2

/** Rule-only state: activation records no invented historical messages. */
export function createReminderRuntime(today: string): ReminderRuntime {
  return { version: 1, activatedOn: today, sequence: 0, updates: [], deliveries: [], waitingRequests: [] }
}

const waitingText = (task: ReminderTaskFacts) => task.waitingOn?.trim() ?? ""
const sameOwner = (a: Pick<ReminderTaskFacts, "ownerId" | "ownerVersion">, b: Pick<ReminderTaskFacts, "ownerId" | "ownerVersion">) => a.ownerId === b.ownerId && a.ownerVersion === b.ownerVersion
const sameWaiting = (request: WaitingRequest, task: ReminderTaskFacts) => sameOwner(request, task)
  && request.recipientId === task.waitingOnPersonId && request.waitingOn === waitingText(task)

/** Append explicit status actions in their actual operation order, including actions on the same day. */
export function transitionReminderRuntime(input: ReminderTransition): ReminderRuntime {
  const { runtime, today, actorId } = input
  const before = new Map(input.before.map(task => [task.nodeId, task]))
  const after = new Map(input.after.map(task => [task.nodeId, task]))
  const explicit = new Set(input.updatedNodeIds ?? [])
  const oldLegacy = (runtime as ReminderRuntime & { legacyUnresolvedNodeIds?: string[] }).legacyUnresolvedNodeIds
  // A known new assignment separates future reminders from ambiguous legacy history. Edits and
  // status updates cannot do that; the old deliveries themselves are never assigned to the new owner.
  const legacy = oldLegacy?.filter(nodeId => {
    const old = before.get(nodeId), next = after.get(nodeId)
    return !(old && next?.ownerId && !sameOwner(old, next))
  })
  const legacyChanged = !!oldLegacy && legacy!.length !== oldLegacy.length
  let sequence = runtime.sequence
  let updates = runtime.updates
  for (const task of input.after) {
    const old = before.get(task.nodeId)
    const semanticChange = !!old && (!sameOwner(old, task) || old.status !== task.status
      || old.waitingOnPersonId !== task.waitingOnPersonId || waitingText(old) !== waitingText(task))
    if (!semanticChange && !explicit.has(task.nodeId)) continue
    sequence++
    updates = [...updates, {
      id: `reminder-update:${sequence}`, sequence, nodeId: task.nodeId, ownerId: task.ownerId,
      ownerVersion: task.ownerVersion, actorId, on: today, status: task.status,
      ownerReply: !!task.ownerId && actorId === task.ownerId && explicit.has(task.nodeId),
    }]
  }

  let requestsChanged = false
  let waitingRequests = runtime.waitingRequests.map(request => {
    if (request.closedOn) return request
    const task = after.get(request.nodeId)
    let closeReason: WaitingRequest["closeReason"]
    if (!task) closeReason = "unavailable"
    else if (task.status === "done") closeReason = "completed"
    else if (!sameOwner(request, task)) closeReason = "reassigned"
    else if (task.status !== "waiting") closeReason = "resolved"
    else if (!sameWaiting(request, task)) closeReason = "changed"
    if (!closeReason) return request
    requestsChanged = true
    sequence++
    return { ...request, closedOn: today, closeReason }
  })
  for (const task of input.after) {
    if (task.status !== "waiting" || !task.ownerId) continue
    if (waitingRequests.some(request => request.nodeId === task.nodeId && !request.closedOn && sameWaiting(request, task))) continue
    sequence++
    waitingRequests = [...waitingRequests, {
      id: `waiting-request:${task.nodeId}:${sequence}`, nodeId: task.nodeId, ownerId: task.ownerId,
      ownerVersion: task.ownerVersion, recipientId: task.waitingOnPersonId, waitingOn: waitingText(task),
      createdOn: today, sequence, closedOn: null,
    }]
    requestsChanged = true
  }
  return sequence === runtime.sequence && updates === runtime.updates && !requestsChanged && !legacyChanged
    ? runtime : { ...runtime, sequence, updates, waitingRequests, ...(legacyChanged ? { legacyUnresolvedNodeIds: legacy } : {}) }
}

const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
const canReceive = (person: ReminderPerson | undefined, emailOnly = false): person is ReminderPerson => !!person?.active
  && (!(emailOnly || person.channel === "email") || isEmail(person.email))
const rank: Record<ReminderReason, number> = { created: 0, before_due: 1, start: 2, no_reply: 0, due: 3, overdue: 4, waiting_on: 5, waiting_followup: 5 }
const candidateOrder = (a: ReminderCandidate, b: ReminderCandidate) => a.scheduledOn.localeCompare(b.scheduledOn)
  || a.nodeId.localeCompare(b.nodeId) || a.recipientId.localeCompare(b.recipientId) || a.id.localeCompare(b.id)

function explanation(reason: ReminderReason, today: string, scheduledOn: string, overdueDays: number) {
  if (reason === "created") return "This task was added to your plan."
  if (reason === "before_due" && overdueDays === 0) return "The due date is coming up."
  if (scheduledOn > today) {
    if (reason === "start") return "We will check in about the planned start."
    if (reason === "due") return "We will check for completion when due."
    return "We will follow up if still incomplete."
  }
  if (reason === "start") return "A check-in about the planned start. Can we help?"
  if (overdueDays > 0) return `${overdueDays} day${overdueDays === 1 ? "" : "s"} overdue. Can we help?`
  return "Due today; no completion update yet. Can we help?"
}

function taskCandidate(task: ReminderTaskFacts, reason: "created" | "before_due" | "start" | "due" | "overdue", scheduledOn: string, today: string, ruleId?: string): ReminderCandidate {
  const overdueDays = task.due ? Math.max(0, daysBetween(task.due, today)) : 0
  return {
    id: JSON.stringify(["reminder", task.planKey, reason, ...(ruleId ? [ruleId, scheduledOn] : [])]), nodeId: task.nodeId, ownerId: task.ownerId!,
    ownerVersion: task.ownerVersion, recipientId: task.ownerId!, planKey: task.planKey, reason,
    scheduledOn, due: task.due, overdueDays, ...(ruleId ? { ruleId } : {}), explanation: explanation(reason, today, scheduledOn, overdueDays),
  }
}

/**
 * The stages the engine plans (DECISIONS §7b). Older callers pass only the reminder limit: they get the recommended offsets with the
 * stages that limit meant, the start reminder at the default task length.
 */
export function stagePlan(input: Pick<ReminderInput, "stages" | "maxPerTask">): ReminderStagePlan {
  if (input.stages) return input.stages
  const { start, nudge, club, over } = stagesFromCap(input.maxPerTask)
  return { nudgeDays: DEFAULT_REMINDER_TIMELINE.nudgeDays, overdueDays: DEFAULT_REMINDER_TIMELINE.overdueDays, on: { start, nudge, club, over } }
}

/**
 * Per-task limits: one reminder per task and person per day, one no-reply nudge per assignment, and the reminder limit for a waiting
 * request. Which milestone reminders go out at all is the timeline's stage switches (stagePlan).
 */
function taskLimitReason(input: ReminderInput, candidate: ReminderCandidate): BlockedReminder["reason"] | null {
  const { deliveries } = input.runtime
  if (deliveries.some(delivery => delivery.nodeId === candidate.nodeId && delivery.recipientId === candidate.recipientId && delivery.sentOn === input.today)) return "already_sent_today"
  const scoped = deliveries.filter(d => d.nodeId === candidate.nodeId && sameOwner(d, candidate) && d.recipientId === candidate.recipientId)
  if (candidate.reason === "no_reply") return scoped.some(d => d.reason === "no_reply") ? "task_limit" : null
  if (isMilestone(candidate.reason)) return null
  // A waiting request keeps its own budget: the reminder limit, at most three (maxRemindersPerTask follows the stage switches).
  const rawLimit = Number.isFinite(input.maxPerTask) ? Math.floor(input.maxPerTask!) : 3
  return scoped.filter(d => !isMilestone(d.reason) && d.reason !== "no_reply").length >= Math.max(1, Math.min(3, rawLimit)) ? "task_limit" : null
}

/**
 * Per-person limits count EMAILS, not tasks: a recorded digest (shared digestId) is one email, a delivery without
 * digestId is its own email, and an email is important when any task in it is. Today's ready tasks for this person are
 * evaluated as one more email, important when any of them is: at most 6 emails a week (2 kept for important ones)
 * and 2 a day (the second kept for an important one).
 */
function emailLimitReason(input: ReminderInput, recipientId: string, important: boolean): BlockedReminder["reason"] | null {
  const weekStart = addDays(input.today, -6)
  const emails = new Map<string, { important: boolean; today: boolean }>()
  for (const delivery of input.runtime.deliveries) {
    if (delivery.recipientId !== recipientId || delivery.sentOn < weekStart || delivery.sentOn > input.today) continue
    const key = deliveryEmailKey(delivery), prior = emails.get(key)
    emails.set(key, { important: !!prior?.important || importantDelivery(delivery), today: !!prior?.today || delivery.sentOn === input.today })
  }
  const week = [...emails.values()]
  if (week.length >= PERSON_WEEKLY_EMAIL_LIMIT) return "weekly_limit"
  if (!important && week.filter(email => !email.important).length >= 4) return "weekly_reserved"
  const day = week.filter(email => email.today)
  if (day.length >= 2) return "daily_limit"
  if (!important && day.some(email => !email.important)) return "daily_reserved"
  return null
}

/** Derives candidates, never derives an already-sent fact. All historical sends live in runtime.deliveries. */
export function planReminders(input: ReminderInput): ReminderPlan {
  const ready: ReminderCandidate[] = [], upcoming: ReminderCandidate[] = [], blocked: BlockedReminder[] = [], pending: ReminderCandidate[] = []
  const people = new Map(input.people.map(person => [person.id, person]))
  const delivered = new Set(input.runtime.deliveries.map(delivery => delivery.candidateId))
  // Dates reject stale drafts, but never erase a milestone that was actually delivered in this assignment.
  const sent = (candidate: ReminderCandidate) => delivered.has(candidate.id) || (isMilestone(candidate.reason) || candidate.reason === "no_reply")
    && input.runtime.deliveries.some(d => d.nodeId === candidate.nodeId && sameOwner(d, candidate) && d.recipientId === candidate.recipientId
      && (candidate.reason === "start" && d.consumesLatestStart
        || candidate.ruleId === "before-due" && d.reason === "no_reply"
        || d.reason === candidate.reason && (!candidate.ruleId || d.ruleId === candidate.ruleId
          || !d.ruleId && candidate.ruleId === "overdue")))
  const stages = stagePlan(input)
  // Additive migration marker: no recipient or assignment is inferred from ambiguous old history.
  const legacy = new Set((input.runtime as ReminderRuntime & { legacyUnresolvedNodeIds?: string[] }).legacyUnresolvedNodeIds ?? [])
  for (const task of input.tasks) {
    if (task.status === "done") continue
    if (legacy.has(task.nodeId)) { blocked.push({ nodeId: task.nodeId, reason: "legacy_history" as BlockedReminder["reason"] }); continue }
    if (!task.ownerId) { blocked.push({ nodeId: task.nodeId, reason: "no_owner" }); continue }
    if (!people.get(task.ownerId)?.active) { blocked.push({ nodeId: task.nodeId, recipientId: task.ownerId, reason: "unavailable_recipient" }); continue }
    if (task.status === "blocked") { blocked.push({ nodeId: task.nodeId, recipientId: task.ownerId, reason: "paused" }); continue }

    let candidates: ReminderCandidate[]
    if (task.status === "waiting") {
      const request = input.runtime.waitingRequests.find(value => value.nodeId === task.nodeId && !value.closedOn && sameWaiting(value, task))
      if (request?.response === "provided") continue
      if (!request?.recipientId || request.recipientId === task.ownerId) { blocked.push({ nodeId: task.nodeId, reason: "unresolved_waiting" }); continue }
      if (!canReceive(people.get(request.recipientId), true)) { blocked.push({ nodeId: task.nodeId, recipientId: request.recipientId, reason: "unavailable_recipient" }); continue }
      const ownerName = people.get(task.ownerId)!.name
      const first = input.runtime.deliveries.find(d => d.waitingRequestId === request.id && d.reason === "waiting_on")
      const promised = request.response === "acknowledged"
      const followup = promised || !!first
      const scheduledOn = promised ? expectedInputOn(request) : first ? addDays(first.sentOn, FOLLOWUP_DAYS) : request.createdOn
      candidates = [{
        id: JSON.stringify(followup ? ["reminder", "waiting_followup", request.id, promised ? "promised" : "unanswered"] : ["reminder", "waiting_on", request.id]),
        nodeId: task.nodeId, ownerId: task.ownerId, ownerVersion: task.ownerVersion, recipientId: request.recipientId,
        planKey: task.planKey, reason: followup ? "waiting_followup" : "waiting_on", scheduledOn,
        due: task.due, overdueDays: task.due ? Math.max(0, daysBetween(task.due, input.today)) : 0,
        explanation: promised ? `The planned input date is ${scheduledOn}; ${ownerName} is still waiting for your input.`
          : followup ? `${ownerName} has not received a reply to the request for help.` : `${ownerName} is waiting on your help with “${task.title}”. Thank you.`,
        waitingRequestId: request.id,
      }]
    } else {
      if (!canReceive(people.get(task.ownerId), input.mode === "auto_email" || input.mode === "review_then_auto")) { blocked.push({ nodeId: task.nodeId, recipientId: task.ownerId, reason: "unavailable_recipient" }); continue }
      // The older startDelay is ignored (Juanxi 2026-12-12): the owner's extra days are already in the latest start.
      const dates = { created: task.createdOn ?? null, latestStart: task.startOn, due: task.due }
      const hasStartReply = (start: string | null) => !!start && input.runtime.updates.some(update => update.nodeId === task.nodeId
        && sameOwner(update, task) && update.ownerReply && update.on >= start && update.on <= input.today)
      if (stages.rules) {
        const includesLatestStart = stages.rules.some(rule => rule.anchor === "latest_start")
        const delayedStart = latestStartReminder(dates)
        candidates = datedReminderRules(stages.rules, dates).flatMap(({ rule, day }) => {
          const reason = rule.anchor === "latest_start" ? "start" : rule.anchor
          // "Task created" is news only while it is fresh: a task that reached its owner long ago (or before this reminder was on)
          // is not announced as new.
          if (reason === "created" && daysBetween(day, input.today) > CREATED_REMINDER_DAYS) return []
          // The owner already had the real assignment email for this assignment: one "new task" email is enough.
          if (reason === "created" && task.announcedByEmail) return []
          if (reason === "start" && (task.status === "in_progress" || hasStartReply(task.startOn) || task.due && input.today > task.due)) return []
          const candidate = taskCandidate(task, reason, day, input.today, reason === "before_due" || reason === "overdue" ? rule.id : undefined)
          return [reason === "due" && includesLatestStart && delayedStart === day ? { ...candidate, consumesLatestStart: true } : candidate]
        })
      } else {
        candidates = []
        // The reminder timeline (DECISIONS §7b): for an event step, the start reminder goes out the task length before the club deadline,
        // or at the step's planned start when its window is longer. A task made by hand has no club deadline (§11.12) and keeps its start.
        const timelineStart = task.eventId && task.due && stages.startDays !== undefined ? addDays(task.due, -stages.startDays) : null
        const startOn = timelineStart && task.startOn ? (task.startOn < timelineStart ? task.startOn : timelineStart) : timelineStart ?? task.startOn
        if (stages.on.start && startOn && task.status !== "in_progress" && !hasStartReply(startOn)) candidates.push(taskCandidate(task, "start", startOn, input.today))
        if (task.due) {
          if (stages.on.club) candidates.push(taskCandidate(task, "due", task.due, input.today))
          // Overdue was fixed at three days after the club deadline; it is a setting now, with three as the recommended value.
          if (stages.on.over) candidates.push(taskCandidate(task, "overdue", addDays(task.due, stages.overdueDays), input.today))
        }
      }
    }

    // Collapse matching dates (due outranks start), then select the latest reached stage even if it was already sent.
    // Looking for an unsent stage first would incorrectly backfill an older start after sending the due reminder.
    const byDate = new Map<string, ReminderCandidate>()
    for (const candidate of candidates) {
      const prior = byDate.get(candidate.scheduledOn)
      if (!prior || rank[candidate.reason] > rank[prior.reason]) byDate.set(candidate.scheduledOn, candidate)
    }
    const ordered = [...byDate.values()].sort(candidateOrder)
    const latest = ordered.filter(candidate => candidate.scheduledOn <= input.today).at(-1)
    // The nudge (DECISIONS §7b): only when an earlier reminder in this assignment has no reply, `nudgeDays` before the club deadline and
    // at least a day after that reminder. It belongs before the deadline: from the deadline on, the due-day and overdue reminders follow.
    let followup: ReminderCandidate | undefined
    if (task.status !== "waiting" && !stages.rules && stages.on.nudge && task.due) {
      const last = input.runtime.deliveries.filter(d => d.nodeId === task.nodeId && sameOwner(d, task)
        && d.recipientId === task.ownerId && !d.waitingRequestId && d.sentOn <= input.today).sort((a, b) => b.sequence - a.sequence)[0]
      const replied = last && input.runtime.updates.some(u => u.nodeId === task.nodeId && sameOwner(u, task)
        && u.ownerReply && u.sequence > last.sequence && u.on <= input.today)
      const nudgeOn = last ? [addDays(task.due, -stages.nudgeDays), addDays(last.sentOn, 1)].sort().at(-1)! : ""
      if (last && last.planKey === task.planKey && !replied && nudgeOn < task.due) {
        followup = { ...taskCandidate(task, "start", nudgeOn, input.today), reason: "no_reply",
          id: JSON.stringify(["reminder", task.planKey, "no_reply"]), explanation: "No reply is recorded since the last reminder. Could you share an update?" }
        if (sent(followup)) followup = undefined
      }
    }
    upcoming.push(...ordered.filter(candidate => candidate.scheduledOn > input.today && !sent(candidate)))
    if (followup && followup.scheduledOn > input.today && !ordered.some(c => c.scheduledOn === followup!.scheduledOn && !sent(c))) upcoming.push(followup)
    // A reached, unsent milestone wins over silence follow-up; never backfill an older stage.
    const selected = latest && !sent(latest) ? latest : followup && followup.scheduledOn <= input.today ? followup : undefined
    if (!selected) continue
    const held = taskLimitReason(input, selected)
    if (held) blocked.push({ nodeId: selected.nodeId, recipientId: selected.recipientId, reason: held })
    else pending.push(selected)
  }
  // One email per person today: the person's tasks pass or wait together, so the ready list is exactly what can be recorded.
  const byRecipient = new Map<string, ReminderCandidate[]>()
  for (const candidate of pending.sort(compareReminders(input.today))) {
    const list = byRecipient.get(candidate.recipientId) ?? []
    if (!list.length) byRecipient.set(candidate.recipientId, list)
    list.push(candidate)
  }
  const nextEmail = (candidate: ReminderCandidate): ReminderCandidate => ({ ...candidate, scheduledOn: addDays(input.today, 1), explanation: "We will include this in the next reminder email." })
  for (const [recipientId, list] of byRecipient) {
    // Tasks left over after today's digest reached the cap wait for tomorrow's email; they never become a second email today.
    const todays = new Map<string, number>()
    for (const d of input.runtime.deliveries) if (d.digestId && d.recipientId === recipientId && d.sentOn === input.today) todays.set(d.digestId, (todays.get(d.digestId) ?? 0) + 1)
    if ([...todays.values()].some(count => count >= DIGEST_TASK_CAP)) { upcoming.push(...list.map(nextEmail)); continue }
    const email = list.slice(0, DIGEST_TASK_CAP), overflow = list.slice(DIGEST_TASK_CAP)
    const held = emailLimitReason(input, recipientId, email.some(candidate => importantReminder(candidate, input.today)))
    if (held) { blocked.push(...list.map(candidate => ({ nodeId: candidate.nodeId, recipientId, reason: held }))); continue }
    ready.push(...email)
    // Beyond the cap, tasks are not dropped: they wait for this person's next email (tomorrow at the earliest).
    upcoming.push(...overflow.map(nextEmail))
  }
  return { ready: ready.sort(compareReminders(input.today)), upcoming: upcoming.sort(candidateOrder), blocked }
}

function deliveryFor(input: ReminderInput, candidate: ReminderCandidate, via: ReminderDelivery["via"], sequence: number, digestId?: string): ReminderDelivery {
  const task = input.tasks.find(value => value.nodeId === candidate.nodeId)!
  const recipient = input.people.find(person => person.id === candidate.recipientId)!
  return {
    id: `reminder-delivery:${sequence}`, candidateId: candidate.id, nodeId: candidate.nodeId, recipientId: candidate.recipientId,
    ownerId: candidate.ownerId, ownerVersion: candidate.ownerVersion, planKey: candidate.planKey, reason: candidate.reason,
    scheduledOn: candidate.scheduledOn, sentOn: input.today, sequence, via, recipientName: recipient.name,
    taskTitle: task.title, eventName: task.eventName, due: task.due,
    ...(candidate.ruleId ? { ruleId: candidate.ruleId } : {}),
    ...(candidate.consumesLatestStart ? { consumesLatestStart: true } : {}),
    ...(candidate.waitingRequestId ? { waitingRequestId: candidate.waitingRequestId } : {}),
    // Platypus's emails wait for the server's reminder job, which sends them at the person's chosen time (DAILY_EMAIL.md).
    outcome: via === "manual" ? "recorded_by_sender" : "queued",
    ...(digestId ? { digestId } : {}),
  }
}

/** The caller owns business authorization. This function rechecks readiness, mode and all delivery limits. One delivery without digestId is one email. */
export function confirmReminderDelivery(input: ReminderInput, candidateId: string, via: ReminderDelivery["via"]): ReminderRuntime {
  if (!allowedReminderVia(input.mode).includes(via)) return input.runtime
  const candidate = planReminders(input).ready.find(value => value.id === candidateId)
  if (!candidate) return input.runtime
  const sequence = input.runtime.sequence + 1
  return { ...input.runtime, sequence, deliveries: [...input.runtime.deliveries, deliveryFor(input, candidate, via, sequence)] }
}

/**
 * Record one person digest: `candidateIds` must be exactly that person's ready candidates today, in plan order.
 * All deliveries share the digest id `reminder-digest:<sequence>`; anything else records nothing (null).
 * `messages` (one per candidate, same order) are attached unchanged; the caller validates them.
 */
export function confirmReminderDigest(input: ReminderInput, candidateIds: string[], via: ReminderDelivery["via"], messages?: ReminderMailSnapshot[]): { runtime: ReminderRuntime; digestId: string; deliveries: ReminderDelivery[] } | null {
  if (!allowedReminderVia(input.mode).includes(via) || !Array.isArray(candidateIds) || !candidateIds.length) return null
  if (messages && messages.length !== candidateIds.length) return null
  const ready = planReminders(input).ready
  const first = ready.find(candidate => candidate.id === candidateIds[0])
  if (!first) return null
  const group = ready.filter(candidate => candidate.recipientId === first.recipientId)
  if (group.length !== candidateIds.length || group.some((candidate, index) => candidate.id !== candidateIds[index])) return null
  const digestSequence = input.runtime.sequence + 1, digestId = `reminder-digest:${digestSequence}`
  const deliveries = group.map((candidate, index) => ({
    ...deliveryFor(input, candidate, via, digestSequence + 1 + index, digestId),
    ...(messages ? { message: messages[index] } : {}),
  }))
  return { digestId, deliveries, runtime: { ...input.runtime, sequence: digestSequence + group.length, deliveries: [...input.runtime.deliveries, ...deliveries] } }
}

/** Automatic demo deliveries are durable and individually rechecked, including aggregate batch limits. */
export function runAutomaticReminders(input: ReminderInput): ReminderRuntime {
  if (input.mode !== "auto_email") return input.runtime
  let runtime = input.runtime
  for (const candidate of planReminders(input).ready) {
    runtime = confirmReminderDelivery({ ...input, runtime }, candidate.id, "automatic")
  }
  return runtime
}
