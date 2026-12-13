import type { Channel, DemoState, NodeStatus, ReminderMode, ReminderRule } from "../data/types"

/** Versioned, rule-only reminder runtime. No wall clock, AI calls or external sends. */
export interface ReminderPerson { id: string; name: string; email: string; active: boolean; lead: boolean; channel: Channel }
export interface TaskActionLink { label: string; url: string; explanation: string }
export interface ReminderTaskFacts {
  nodeId: string
  eventId: string | null
  eventName: string | null
  eventDate: string | null
  title: string
  requirement: string
  completionCriteria?: string | null
  importance: string
  ownerId: string | null
  ownerVersion: number
  status: NodeStatus
  due: string | null
  startOn: string | null
  createdOn?: string | null
  startDelay?: number
  waitingOn: string | null
  waitingOnPersonId: string | null
  actionLink: TaskActionLink | null
  source: string
  /** Ownership/date fingerprint rejects stale drafts. Delivered milestones are matched separately across date edits. */
  planKey: string
  /**
   * The owner was already sent the real "new task" assignment email for this same assignment (state.taskEmails with
   * deliveryRequested and the same owner version), so the reminder timeline's "task created" email is not sent again.
   */
  announcedByEmail?: true
}
export type ReminderOutcome = "recorded_by_sender" | "simulated" | "queued" | "sent" | "not_sent"
/**
 * Why the server did not send an email (docs/reminders/DAILY_EMAIL.md): no roster address, a test-only address, a test club with
 * no allowlist, an address off the test allowlist, a second email for the same person and day, an email that was not sent on its
 * own day, or the email service refused it.
 */
export type ReminderNotSentReason = "no_address" | "test_address" | "test_club" | "not_on_allowlist" | "one_email_a_day" | "expired" | "provider_rejected"
export type ReminderReason = "created" | "before_due" | "start" | "due" | "overdue" | "waiting_on" | "no_reply" | "waiting_followup"
export interface ReminderUpdate {
  waitingRequestId?: string
  waitingResponse?: "acknowledged" | "provided"
  id: string
  sequence: number
  nodeId: string
  ownerId: string | null
  ownerVersion: number
  actorId: string
  on: string
  status: NodeStatus
  /** Only the actual owner's explicit task action is an owner reply. */
  ownerReply: boolean
}
export interface WaitingRequest {
  id: string
  nodeId: string
  ownerId: string
  ownerVersion: number
  recipientId: string | null
  waitingOn: string
  createdOn: string
  sequence: number
  closedOn: string | null
  closeReason?: "resolved" | "changed" | "reassigned" | "completed" | "unavailable"
  response?: "acknowledged" | "provided"
  respondedOn?: string
  responseBy?: string
  expectedOn?: string
}
export interface ReminderDelivery {
  message?: import("./accessContracts").ReminderMailSnapshot
  id: string
  candidateId: string
  nodeId: string
  recipientId: string
  ownerId: string
  ownerVersion: number
  planKey: string
  reason: ReminderReason
  scheduledOn: string
  sentOn: string
  sequence: number
  via: "manual" | "platypus" | "automatic"
  ruleId?: string
  consumesLatestStart?: true
  /** immutable historical snapshots; never filled from the next owner */
  recipientName: string
  taskTitle: string
  eventName: string | null
  due: string | null
  waitingRequestId?: string
  /**
   * What happened to the email (owner decision, 2026-12-12: real sending through the server). A lead's own send is
   * "recorded_by_sender". Platypus's emails start "queued" and the server's reminder job sets "sent" or "not_sent" (with
   * `notSentReason`). "simulated" is kept only so records saved before real sending still load; nothing writes it now.
   */
  outcome: ReminderOutcome
  /** Why a queued email did not go out. Only with outcome "not_sent". */
  notSentReason?: ReminderNotSentReason
  /** Set when this task went out inside a person digest (one email for several tasks). */
  digestId?: string
}
export interface ReminderRuntime {
  version: 1 | 2
  /** Earlier deliveries are preserved on upgrade; all later deliveries require a complete mail snapshot. */
  mailRequiredAfter?: number
  activatedOn: string
  sequence: number
  updates: ReminderUpdate[]
  deliveries: ReminderDelivery[]
  waitingRequests: WaitingRequest[]
  /** Old sends without recipient/assignment snapshots need review; never guess their ownership. */
  legacyUnresolvedNodeIds?: string[]
  /** Person digests actually recorded (additive, optional: older v2 ledgers have none). */
  digests?: import("./digestContracts").ReminderDigestSnapshot[]
}
/**
 * The club's reminder timeline as the engine reads it (DECISIONS §7b): the start reminder `startDays` before a task's club deadline
 * (the task length), the no-reply nudge `nudgeDays` before it, the due-day reminder on it, the overdue reminder `overdueDays` after it.
 * A stage that is off is not planned. Without `startDays` the start reminder keeps the task's planned start (older callers).
 * The private check-in and the recovery plan are the follow-up protocol's (engine/followup.ts).
 */
export interface ReminderStagePlan {
  rules?: ReminderRule[]
  startDays?: number
  nudgeDays: number
  overdueDays: number
  on: { start: boolean; nudge: boolean; club: boolean; over: boolean }
}
export interface ReminderInput {
  today: string
  mode: ReminderMode | null
  /** The older "Reminders per task" limit. Read only when `stages` is absent, to choose the stages it meant (settingsDefaults.ts stagesFromCap). */
  maxPerTask?: number
  /** The club's timeline. Absent: the recommended offsets, with the stages `maxPerTask` meant. */
  stages?: ReminderStagePlan
  people: ReminderPerson[]
  tasks: ReminderTaskFacts[]
  runtime: ReminderRuntime
}
export interface ReminderCandidate {
  id: string
  nodeId: string
  ownerId: string
  ownerVersion: number
  recipientId: string
  planKey: string
  reason: ReminderReason
  scheduledOn: string
  due: string | null
  overdueDays: number
  ruleId?: string
  consumesLatestStart?: true
  /** A rule-written sentence; start date stays internal, due is the prominent date. */
  explanation: string
  waitingRequestId?: string
}
export interface BlockedReminder { nodeId: string; reason: "no_owner" | "unavailable_recipient" | "unresolved_waiting" | "task_limit" | "weekly_limit" | "weekly_reserved" | "daily_limit" | "daily_reserved" | "already_sent_today" | "paused" | "legacy_history"; recipientId?: string }
export interface ReminderPlan { ready: ReminderCandidate[]; upcoming: ReminderCandidate[]; blocked: BlockedReminder[] }
export interface ReminderTransition {
  today: string
  actorId: string
  before: ReminderTaskFacts[]
  after: ReminderTaskFacts[]
  runtime: ReminderRuntime
  /** Explicit claim/reply/board actions, including a same-day same-status answer. */
  updatedNodeIds?: string[]
}

export type ReminderEnabledState = DemoState & { reminderRuntime: ReminderRuntime }
