import type { LearningBook } from "./learning/types"
/**
 * Platypus data model (product plan v1.0, §11). v1.0 keeps all of this in the browser;
 * v1.5 moves the same shapes into Supabase. Dates are ISO strings "YYYY-MM-DD".
 * Rule: dates on nodes are computed by the rule engine (WP1), never written by AI.
 */

/** Canonical functions. Every club role maps to one, so playbooks and cross-club data line up. */
export type RoleFunction =
  | "president"
  | "vice_president"
  | "finance"
  | "programs"
  | "marketing"
  | "outreach"
  | "secretary"
  | "membership"
  | "advisor"

export type Channel = "whatsapp" | "sms" | "email"

export interface Goal {
  id: string
  label: string
  target: number
  current: number
  unit: string
}

export interface OrgSettings {
  /** Withdrawn prototype setting: retained for lossless export, ignored by runtime. */
  matchingMode?: "legacy" | "responsibilities"
  /** Club deadline = official deadline minus this many business days (plan §4, mechanism 1). */
  clubBufferBusinessDays: number
  /** Silence protocol days (SEO Ghost Owner Protocol defaults). */
  silenceProtocol: { nudgeDays: number[]; presidentDay: number; reassignDay: number; retroDay: number }
  /**
   * Max reminders per task (quick answer 1). Since the reminder timeline (Settings redesign §7b) the stage switches in
   * `reminderTimeline.stages` decide which reminders go out; this number is kept in step with them. The engine still reads it as the
   * limit on reminders about one waiting request, and it fills the switches once for saved data from before the timeline.
   */
  maxRemindersPerTask: number
  /** "review": AI drafts, a person sends. "auto": v1.5+, email only, internal only. */
  sendMode: "review" | "auto"
  quietHours: { from: string; to: string }
  /** M2b (Juanxi, 2026-10-27): a new task is due this many days from today unless someone picks a date. Default 5. */
  taskDueDays?: number
  /** Who may create and change events (change covers cancel, archive and delete): the president and VP (default), everyone, or the leads plus chosen roles. */
  eventCreators?: "leads" | "everyone" | "chosen"
  /** Before the Settings overhaul: the chosen people. Kept for export and rollback; no longer read (see eventCreatorRoleIds). */
  eventCreatorIds?: string[]
  /** The chosen roles, used when eventCreators is "chosen": whoever holds one of them now. Filled once on load from eventCreatorIds (capabilities.ts). */
  eventCreatorRoleIds?: string[]
  /**
   * How reminders reach officers (P3-H, Juanxi 2026-11-08; chosen in Settings). Nothing in the app ever sends email (sendMode stays "review").
   * New clubs start with "review_then_auto" (S2, 2026-11-22). Old saved data without it stays valid and is never given a choice.
   */
  reminderMode?: ReminderMode | LegacyReminderMode
  /**
   * The reminder timeline (Settings redesign, DECISIONS §7b and §1.3): day offsets around a task's club deadline and which stages are
   * on. The start reminder's offset is `taskDueDays`, and the club deadline is `clubBufferBusinessDays`. Filled once on load for saved
   * data from before the timeline (settingsDefaults.ts, withSettingsDefaults); readers use reminderTimelineOf, which fills it the same way.
   */
  reminderTimeline?: ReminderTimeline
  /**
   * Owner-facing reminder rules. Absent: the rules the stage switches mean. A club still on the pre-2026-12-12 default reads the new
   * default of three emails: task created, latest start day, Due day if unfinished (reminders/timing.ts, reminderRulesOf).
   */
  reminderRules?: ReminderRule[]
  /**
   * The withdrawn planning buffer (Juanxi 2026-12-12): it only drew an "Aim to finish" / "Planning target" date and overlapped the
   * days of work. Kept readable in saved data; nothing reads or saves it. Members add their own extra days instead (Person.daysEarly).
   */
  planningBufferDays?: number
  /** Server-stamped time gate and generation for automatic reminders. */
  automaticReminderActivation?: { generation: number; notBefore: number | null }
  /**
   * Who holds each grantable right (Settings › Permissions; DECISIONS §5, REVIEW §1): the role ids that hold it, or "everyone" for
   * every current officer. A right follows the seat, so it passes to whoever holds the role next. The president's role always holds
   * every right, so it is never listed. A missing right uses the recommended seats (capabilities.ts). Only the president changes this
   * map (DECISIONS §1.1), and that ability is not itself a right in it. Filled once on load from `eventCreators` and the Playbook's
   * `managers` (capabilities.ts, withPermissionMap); those older fields are kept for export and rollback and are no longer read.
   */
  permissions?: PermissionMap
}
/** The rights a president can give to roles in Settings › Permissions. `events.create` also covers changing, cancelling and deleting events. */
export type PermissionRight =
  | "events.create" | "events.editSteps" | "budget.edit" | "funding.advance" | "changes.approve"
  | "club.edit" | "roles.edit" | "invite" | "workflow.edit" | "reminders.edit" | "onboarding.edit"
  | "playbook.manage" | "reports.review"
/** The role ids that hold a right, or "everyone" (every current officer). */
export type PermissionSeats = string[] | "everyone"
export type PermissionMap = Partial<Record<PermissionRight, PermissionSeats>>
/**
 * How reminders go out (DECISIONS §7a, 2026-12-05): Platypus sends them automatically, or the president reviews them and Platypus sends.
 * The walkthrough's Reminders screen offered a third answer, "I review, then I send" (`review_then_self`); it is no longer offered.
 */
export type ReminderMode = "auto_email" | "review_then_auto"
/** The withdrawn "I review, then I send" answer. Saved data and study logs may still hold it; it is read as "review_then_auto". */
export type LegacyReminderMode = "review_then_self"
/** The stages of the reminder timeline, in order (DECISIONS §7b). The recovery plan follows the check-in switch. */
export type ReminderStage = "start" | "nudge" | "club" | "check" | "over"
/**
 * The club's reminder timeline. Offsets are calendar days around a task's club deadline: the nudge goes out `nudgeDays` before it, the
 * private check-in comes `checkDays` after it, and the overdue reminder `overdueDays` after it. A stage that is off is not sent.
 */
export interface ReminderTimeline {
  nudgeDays: number
  checkDays: number
  overdueDays: number
  stages: Record<ReminderStage, boolean>
}

export type ReminderRuleAnchor = "created" | "latest_start" | "before_due" | "due" | "overdue"
export interface ReminderRule { id: string; anchor: ReminderRuleAnchor; days: number }

/** Which events a workflow step applies to. Names, not functions, so a workflow can be saved with the club. */
export type EventCheck = "funding" | "food" | "externalFood" | "onsiteFood" | "speaker" | "partner" | "travel" | "parking" | "advisor" | "access" | "safety" | "outdoor" | "alcohol" | "drone" | "media" | "prize" | "schoolApproval" | "content" | "rsvp"
/** Confirmed intake facts. Absent means this is a pre-v1.0 workflow record; legacy facts are used as a safe fallback. */
export type EventChecks = Partial<Record<EventCheck, boolean>>
export type StepCond = "campus" | "offcampus" | "speaker" | "externalGuest" | "usgFood" | "usgSpeaker" | "offsite" | "dining" | "onsite" | "tbd" | "food" | EventCheck | "large"

/** Saved graph membership; order only breaks ties between independent steps. */
export interface WorkflowPlacement { branchId: string; order: number }
/** A step's authored category. Event intake predicates remain separate in cond/branch conditions. */
export type WorkflowStepKind = "core" | "situation"
export interface WorkflowBranch {
  id: string
  title: string
  order: number
  side: "before_event" | "after_event"
  /** All selected event requirements must match. An explicit empty list means every event. */
  conditions?: StepCond[]
  /** Legacy single requirement, used only when conditions is absent. */
  condition?: StepCond
  /** Prefer one role/team per branch. TODO: replace role-routing fallback with the future explicit team/role map. */
  defaultRoleId?: string | null
}

/**
 * One step of an event workflow. A step has no dates of its own: an anchor (an ASU rule or a club timing) and links to other
 * steps; the rule engine (schedule.ts) turns those into deadlines. Both the standard workflow and a club's own are lists of these.
 */
export interface StepTemplate {
  stepKind?: WorkflowStepKind
  placement?: WorkflowPlacement
  /** Missing preserves the calibrated defaults; an explicit effort edit opts in. */
  startPolicy?: "window" | "effort"
  key: string
  title: string
  fn: RoleFunction
  /** The specific role that does this step, once the club has chosen one. Otherwise the first role with the right function. */
  ownerRoleId?: string | null
  /** The task follows the staffed team default at creation, instead of a fixed role. */
  teamDefaultOwner?: true
  phase: Phase
  anchor?: Anchor
  estDays: number
  tier: Tier
  dependsOn?: string[]
  ruleIds?: string[]
  cond?: StepCond
  /** A template's own condition id (WorkflowTemplateContent.customConditions). The step is required only when the event answered yes, in addition to `cond`. */
  customCond?: string
  why: string
  source: string
  consulted?: RoleFunction[]
  informed?: RoleFunction[]
  /** Added by the club (not from the standard workflow). */
  custom?: boolean
  /** Calibrated club timing (FB-6). Present: the step is "calibrated" and the rule engine dates it from these offsets. */
  timing?: StepTiming
}

/**
 * Calibrated timing of a step (FB-6, from the owner's event timing table): whole days counted from the event day,
 * positive before the event and negative after it. `startDays` opens the step's window (the latest start, which is
 * the day its reminder goes out); `dueDays` is its club deadline. Never a date: the rule engine turns these into dates.
 */
export interface StepTiming {
  startDays: number
  dueDays: number
  /** Calendar days by default; business days skip weekends and ASU holidays. */
  unit?: "calendar" | "business"
}

/** The club's own event workflow, made in setup from its planning notes and files. New events are built from it. */
export interface EventWorkflow {
  steps: StepTemplate[]
  branches?: WorkflowBranch[]
  phaseOrder?: Phase[]
  updatedOn: string
  /** One line about where it came from, e.g. "Adapted from your planning notes and 1 file". */
  summary?: string
}

/** Authored task identity is its stable key within a template, never its label or position. */
export type EventDayCount = 1 | 2 | 3

export interface WorkflowMilestoneGraph {
  version: 1
  eventDays: { id: string; title: string; offsetDays: number; details: string }[]
  start: { title: string; details: string }
  done: { title: string; details: string }
  /** Ordered shared stations and real shared task IDs; endpoints and day markers are not executable tasks. */
  spine: string[]
  /** `details` is an optional author note for the team assignment (up to 400 characters). `side` and `order` are an
      optional hand-set lane position (Juanxi 2026-12-02): which side of the main line and the top-to-bottom rank. */
  teamBranches: { id: string; teamId: string; fromId: string; toId: string; stepIds: string[]; details?: string; side?: "above" | "below"; order?: number }[]
  taskAnchors: Record<string, { eventDayId: string; offsetDays: number; unit?: "calendar" | "business"; deadlineGroupId?: string }>
  /** Authored deadlines. Existing offsets count from Day 1; a new post-event group counts from the final event day.
      The fixed event days are also deadline positions. ASU task dates stay on their rule anchors. */
  deadlineGroups?: { id: string; offsetDays: number; anchor?: "event-end" }[]
  /** Legacy exact and business-day anchors can appear in nearby groups without changing their dates. */
  preserveDeadlineAnchors?: true
  /** Shared Milestones/Lanes display order. Operational task order is stored separately. */
  taskDisplayOrder?: string[]
  /** `false`: team routes and the main line are display only and never add prerequisites; every dependency is an explicit
      Waits for. Absent: the older behavior, where each route's order also chained its tasks. */
  routeDependencies?: false
  /** `true` (only with `routeDependencies: false`): no Waits for in this content was copied from a team route or the main line.
      Set by every adoption of deadline groups since 2026-12-05, which no longer copies route links, and by the one-time cleanup
      of older adoptions (DECISIONS.md §1.4, src/data/routeDependencyCleanup.ts). Absent on an adopted graph: not cleaned yet. */
  routeLinksCleared?: true
}

/** Event form order and which optional questions appear before More conditions. */
export interface WorkflowQuestionSetting { id: string; common: boolean }

export interface WorkflowTemplateContent {
  /** Optional, version-scoped multi-day authoring graph. Historical templates remain unchanged. */
  milestoneGraph?: WorkflowMilestoneGraph
  /** Explicit dependencies keep team membership separate from precedence. Older sequential snapshots retain their saved behavior. */
  teamExecution?: "sequential" | "dependencies"
  name: string
  description?: string
  kind: "standard" | "custom"
  steps: StepTemplate[]
  branches?: WorkflowBranch[]
  /** Kept in each version so regrouping the next draft cannot change an existing run. */
  teamMap?: { version: 1; workflowId: string; stepTeams: Record<string, string> }
  /** The template's own yes/no conditions (e.g. "Livestreamed"), versioned with it: at most 12, labels 1 to 60 characters, unique. */
  customConditions?: { id: string; label: string }[]
  /** Missing keeps the question order and placement used by earlier versions. */
  eventQuestionSettings?: WorkflowQuestionSetting[]
}
export interface WorkflowTemplateDraft extends WorkflowTemplateContent { baseVersion: number }
export interface WorkflowTemplateVersion extends WorkflowTemplateContent { version: number; savedOn: string }
export interface WorkflowTemplate {
  id: string
  versions: WorkflowTemplateVersion[]
  draft?: WorkflowTemplateDraft
  updatedOn: string
  archivedOn?: string
  copiedFrom?: { templateId: string; templateVersion: number }
}
export type WorkflowPresetTeam = "leadership" | "operations" | "marketing" | "finance"
/**
 * A team: a group of roles that owns work (DECISIONS §1.2; edited in Settings › People & teams, §4). `tone` is its colour
 * (`wfx-tone-N`, 0–5); absent, the colour follows its position in the list (teamTone). `leadRoleId` is the role that leads it;
 * absent, the team has no lead. Both are optional, so clubs saved before them load unchanged.
 */
export interface WorkflowTeam { id: string; name: string; tone?: number; leadRoleId?: string }
/**
 * The last team deleted in People & teams (deleteTeam), kept so Undo can put it back (§11.17): the team as it was, where it stood,
 * the roles and preset slot it had, where its roles and tasks went, and for each workflow the version saved before its tasks moved
 * (`savedVersion`), the version made with the tasks moved (`movedVersion`), and the unsaved draft's tasks and branches that moved.
 */
export interface TeamDeletion {
  team: WorkflowTeam; index: number; presetKeys: WorkflowPresetTeam[]; roleIds: string[]; rolesTo: string; tasksTo: string; on: string
  templates: { id: string; savedVersion?: number; movedVersion?: number; draftSteps: string[]; draftBranches: string[] }[]
}
export interface WorkflowRun {
  id: string
  templateId: string
  templateVersion: number
  templateName: string
  /** This event's own copy of the workflow and its team names: it starts as the template version and changes only through Plan's Edit flow (runFlow.ts), never the template. Actual work lives only on the generated Nodes. */
  snapshot: WorkflowTemplateVersion & { teams: WorkflowTeam[]; taskDisplayOrder?: string[] }
}

export interface Org {
  /** Archived responsibility workspace identity; not an account or permission. */
  matchingWorkspaceId?: string
  id: string
  name: string
  school: string
  mission: string
  goals: Goal[]
  settings: OrgSettings
  workspace: WorkspaceConfig
  setupCompletedOn: string | null
  inviteCode: string
  /** The club's own event workflow. Absent: the standard workflow is used. */
  eventWorkflow?: EventWorkflow
  /** Additive template library. Missing keeps the legacy standard workflow without a migration/reset. */
  workflowTemplates?: WorkflowTemplate[]
  defaultWorkflowTemplateId?: string
  /** Explicit organization grouping, independent of reporting lines and legacy Role/Person fields. */
  workflowTeams?: WorkflowTeam[]
  workflowRoleTeams?: Record<string, string>
  /** Stable defaults bind semantic work groups to editable organization team names. */
  workflowPresetTeamIds?: Partial<Record<WorkflowPresetTeam, string>>
  /** Undo for the last team deleted (deleteTeam). Absent: nothing to undo. */
  lastTeamDeletion?: TeamDeletion
  /** Task board look (v1.1): renamed statuses, colours, custom tags and card fields. Kept in old saves but no longer applied or editable: the six statuses are fixed (S3, 2026-11-23); tags still show on tasks. */
  board?: BoardSettings
  /** The new-officer onboarding template (Settings → Onboarding, option C matrix). Absent: not set up yet; no schema change. */
  onboardingChecklist?: OnboardingChecklist
  /**
   * The handover's reading list (step 2 and Rules → Study; Settings → Onboarding, 2026-11-30), in order. Absent: the six school
   * documents with their catalog links, exactly as before. 1–12 items; no schema change.
   */
  handoverReadings?: HandoverReading[]
}

/**
 * One reading on the club's handover list. School items keep their reading id ("handbook" …); a club's own link gets
 * "club-<n>", never reused. `url` is https only (at most 500 characters); `title` 1–100; `why` at most 160, one line.
 */
export interface HandoverReading {
  id: string
  title: string
  url: string
  why?: string
  kind: "school" | "club"
}

/** When an onboarding item is due, as a label relative to the start of the term. Never a date: the rule engine converts these later. */
export type ChecklistWhen = "day1" | "day3" | "week1" | "week2" | "month1" | "none"
/** One row of the onboarding matrix. Which roles get it is either "everyone minus hiddenFor" or "only roleIds". */
export interface ChecklistItem {
  id: string
  /** Trimmed, 1-120 characters. */
  title: string
  /** Absent: follow the module. */
  when?: ChecklistWhen
  /** True: every current role gets it, minus hiddenFor; roles added later get it too. */
  everyone: boolean
  /** Used when everyone is false: the roles that get it. */
  roleIds: string[]
  /** Used when everyone is true: the roles that skip it. */
  hiddenFor: string[]
  /** Read-only policy label "ASU-R-NNN"; only the Platypus starter sets it. */
  source?: string
}
/** A user-defined group of items whose "when" is the items' default. ("Who does it" was removed in template v2.) */
export interface ChecklistModule {
  id: string
  /** Trimmed, 1-60 characters. */
  title: string
  when: ChecklistWhen
  items: ChecklistItem[]
}
/** The whole-club onboarding checklist template. `updatedOn` is the demo day it was last saved. */
export interface OnboardingChecklist {
  version: 1
  modules: ChecklistModule[]
  updatedOn: string
}

export interface BoardTag { id: string; label: string; color: string }
export interface BoardSettings {
  labels?: Partial<Record<NodeStatus, string>>
  colors?: Partial<Record<NodeStatus, string>>
  tags?: BoardTag[]
  /** Card fields shown on the board. */
  fields?: ("owner" | "due" | "event" | "tags")[]
}

export interface PlanningFile {
  id: string
  name: string
  type: string
  size: number
  /** Local browser only; small fictional files, never sent to AI. */
  dataUrl: string
  /** Text read from the file in this browser (PDF, Word, text) so the AI can compare it with the standard workflow. Empty for other types. */
  text?: string
}
export interface WorkspaceConfig {
  calendarUrl: string
  messaging: "whatsapp" | "email"
  driveLink: string
  planningNotes: string
  files: PlanningFile[]
}
export interface FreeSlot { day: number; from: string; to: string }

export interface Role {
  id: string
  displayName: string
  fn: RoleFunction
  holderId: string | null
  /** Who this role reports to (another role id). Null at the top. */
  reportsToId?: string | null
  duties?: string
  /** Earlier titles and the date each stopped being used (Handoff stage 6); set when a role is renamed. */
  formerNames?: { name: string; until: string }[]
  /** The day of the latest rename: more renames that day (typing, Undo) do not add earlier titles. */
  renamedOn?: string
  /** The president's answers to the three starter questions of a new role (ROLE_START_PROMPTS), in order. */
  startNotes?: string[]
}

/** A role the club closed: gone from every role list, but its name, history and where its work went are kept (Juanxi, D-6a: close, never delete). */
export interface ArchivedRole extends Role {
  archivedOn: string
  /** The role that took over its work. */
  closedInto: string | null
}

export interface Person {
  id: string
  name: string
  roleId: string
  email: string
  channels: Channel[]
  /**
   * When this person's one reminder email of the day goes out: "morning" (8:00) or "evening" (18:00) in the club's time. Set in
   * onboarding and in My preferences › Schedule ("My daily reminder email arrives", Juanxi 2026-12-12); read by the server's daily
   * reminder job (docs/reminders/DAILY_EMAIL.md).
   */
  remindAt: "morning" | "evening"
  /** ISO dates of Mondays of busy weeks (exams, travel). */
  busyWeeks: string[]
  careerGoal: string
  interests: string
  /**
   * The older personal buffer and latest-start reminder delay (plan §9). Kept readable in saved data; since 2026-12-12 no date reads
   * them: `daysEarly` replaced them.
   */
  personalBufferDays: number
  personalBufferEnabled: boolean
  latestStartReminderDelay?: number
  /**
   * My preferences › Schedule (Juanxi 2026-12-12): "Remind me to start this many working days early." The latest start of this
   * person's tasks is the due date minus the days of work minus these working days, in every view; the due date never moves.
   * Private to the person (and to whoever builds reminders). Absent means 0.
   */
  daysEarly?: number
  retainBufferAtHandoff?: boolean
  bufferHistoryFrom?: string
  /**
   * The date this person handed their role over (Handoff → Finish role handoff). From then on they are a former officer:
   * still in the club's records (tasks they did, contributions, interactions), but no longer in officer lists, pickers,
   * validation or what the AI may assign to. `roleId` keeps the role they last held. Absent: a current officer.
   */
  leftOn?: string | null
  /**
   * A new person named as the next holder of this role before the handoff is finished (Handoff stage 3). They exist, can be
   * viewed as, and can read the handbook and the open tasks, but are not an officer yet: no role rights, not in officer lists.
   * Finishing the handoff removes this field. Absent: not waiting for a role.
   */
  incomingFor?: string
  /** Legacy date recorded when the lead clicked the Gmail draft link. It does not establish delivery. */
  invitedOn?: string
  /** Day the lead explicitly reported sending this handover invitation. */
  invitationConfirmedOn?: string
  phone: string
  /** Fictional ASU ID (10 digits starting 9999). Kept in this browser; never sent to AI. */
  asuId?: string
  expectations: string
  /** Date-specific half-hour availability overrides. */
  availabilityOverrides?: Record<string, boolean>
  /**
   * The person's own calendar link (Settings › My preferences › Calendar sync, DECISIONS.md §9c). A secret: only its owner sees it
   * (the server sends each member only their own, server/core.ts personalize); it is never exported, logged or sent to AI.
   * Absent: never set here (an older build may still hold it in this browser, src/lib/calendarLink.ts). "": removed.
   */
  calendarLink?: string
  /** Prior weekly templates stay available to the scheduling engine for dates before a later change. */
  weeklyAvailabilityHistory?: { startsOn: string; freeSlots: FreeSlot[] }[]
  /** The current weekly template, effective from the newest availability-history date onward. */
  freeSlots: FreeSlot[]
  setupCompletedOn: string | null
}

export type EventType = "speaker" | "social" | "workshop" | "meeting" | "fundraiser" | "offcampus"

export interface Event {
  workflowRun?: WorkflowRun
  /** Team lead for this event, by organization team id (Juanxi 2026-11-28, option A). The lead gets the team's tasks and hands them out inside the team. */
  teamLeads?: Record<string, string>
  /** Snapshot for this event; later template edits must never change its graph. */
  workflowBranches?: WorkflowBranch[]
  id: string
  name: string
  date: string
  type: EventType
  headcount: number
  venue: "campus" | "offcampus"
  /** "tbd": there will be food, but how it is provided is decided later (Juanxi, 2026-10-27: the form only asks yes/no). */
  food: "none" | "dining" | "offsite" | "onsite" | "tbd"
  funding: "usg" | "college" | "dues" | "sponsor" | "none"
  speaker: boolean
  /** Situation-based answers from the event intake. They decide which yellow workflow nodes exist. */
  checks?: EventChecks
  /** Answers to the workflow version's custom conditions, by condition id. Absent or false means no. */
  customChecks?: Record<string, boolean>
  goalId: string | null
  playbookId: string
  /** What the organizer wrote about the event in their own words (form "Details"); the event review reads it. */
  details?: string
  /** Order of the six phase groups in the step editor and in the progress dots (display only; no date depends on it). */
  phaseOrder?: Phase[]
  /** Event Budget is the sole user-facing source for line-item funding progress. */
  budgetItems?: BudgetLineItem[]
  /** The club's allocation and pre-submission record for this event's funding source. Requested amounts and progress come from its lines. */
  fundingAllocation?: FundingAllocation
  /**
   * Cancelled on this day (Events design A v2, Juanxi 2026-12-02). The event stays in the list as a record; its open tasks
   * leave reminders and task lists. Absent for an event that goes ahead.
   */
  cancelledOn?: string
  /** Archived: hidden from the event list, every record kept; only a held or cancelled event can be archived. */
  archived?: boolean
  /**
   * The club day this event was created from a workflow (Settings redesign §11.5, Juanxi 2026-12-05). Two rules follow from it:
   * no generated deadline or start falls before this day (engine/schedule.ts), and the standard purchasing chain is made only when
   * the event needs funding (engine/playbooks.ts). Absent on events made earlier: they keep their tasks and dates as they were.
   */
  createdOn?: string
}

/** What Delete removed, kept until the next delete or until Undo, so Undo can put it all back. */
export interface DeletedEventRecord {
  event: Event
  index: number
  nodes: Node[]
  /** Club tasks that were linked to the event, as they were before Delete unlinked them. */
  linkedTasks: Node[]
  notifications: Notice[]
  /** Older funding records retained for compatibility, history and event deletion recovery. */
  funding: Funding[]
  on: string
  by: string
}

export type BudgetCategory = "general" | "food" | "speaker" | "travel"
export type BudgetSource = "usg" | "college" | "organization" | "sponsor" | "none"
export type BudgetItemStatus = "not_started" | "food_exception_permit" | "quote_gather" | "budget_request" | "budget_approval" | "purchase_request" | "purchase_approval" | "order_placed" | "invoice" | "attendance_submit" | "paid_reimbursed" | "finance_record"
export interface BudgetLineItem { id: string; item: string; quantity: number; pricePerUnit: number; source: BudgetSource; status: BudgetItemStatus; category: BudgetCategory }

export type NodeStatus = "unclaimed" | "accepted" | "in_progress" | "waiting" | "blocked" | "done"
export type Tier = "light" | "medium" | "heavy"

/** Where a step sits in the SEO workflow (OA101 plan, OA102 prepare, OA201 money, then run and close). */
export type Phase = "plan" | "prepare" | "money" | "marketing" | "run" | "close"

/**
 * How the rule engine dates a node (WP1).
 * - rule: an ASU deadline `days` before the event (official deadline). Calendar-day results that land on a
 *   closed day move to the business day before.
 * - target: a club timing from the SEO playbook; positive = before the event, negative = after.
 * - fixed: a standalone task with explicit dates (not tied to an event).
 * Nodes with no anchor get their dates from the steps that depend on them.
 */
export type Anchor =
  | { kind: "rule"; ruleId: string; days: number; unit: "calendar" | "business" }
  | { kind: "target"; days: number; unit: "calendar" | "business"; label: string }
  | { kind: "fixed"; official: string | null; club: string }
  | { kind: "followup"; from: string; days: number; label: string }

/** A node is one step in an event flow, or a standalone task ("executable", plan §6). */
export interface Node {
  workflowSource?: { runId: string; templateId: string; templateVersion: number; templateStepId: string }
  teamId?: string
  stepKind?: WorkflowStepKind
  placement?: WorkflowPlacement
  startPolicy?: "window" | "effort"
  /** Creation scope, retained for graph editing; existing event tasks are never filtered on read. */
  cond?: StepCond
  /** Actual task overrides and work only; workflow templates remain independent. */
  externalLinks?: import("../taskDetails/contracts").TaskExternalLink[]
  taskWork?: import("../taskDetails/contracts").TaskWork
  /** Number of older authorized submissions available on demand in the server view. */
  priorSubmissionCount?: number
  targetDates?: import("../taskDetails/targetDates").TaskTargetLog
  /** Optional human-authored instructions; reminder facts never invent missing details. */
  instructions?: string
  completionCriteria?: string
  /** Archived responsibility metadata: preserve without interpreting or applying it. */
  matching?: unknown
  id: string
  title: string
  eventId: string | null
  /** Playbook step this node came from, e.g. "budgetRequest". Null for standalone tasks. */
  stepKey: string | null
  phase: Phase | null
  /** The canonical function that owns this step (swimlane when nobody owns it yet). */
  fn: RoleFunction
  /** R = one owner. A = approver. C = consulted. I = informed (role ids). */
  ownerId: string | null
  approverRoleId: string | null
  consultedRoleIds: string[]
  informedRoleIds: string[]
  dependsOn: string[]
  tier: Tier
  /** Working days of effort, used for the latest start date. */
  estDays: number
  anchor: Anchor | null
  /** A club deadline set by a person. Moves later steps if needed; never moves the official deadline. */
  clubDeadlineOverride: string | null
  /** The three deadlines below are written only by the rule engine (src/engine). */
  officialDeadline: string | null
  clubDeadline: string | null
  latestStart: string | null
  ruleIds: string[]
  /** unclaimed = sent but not yet accepted with “I've got it” (ownerId may be a proposed owner). */
  status: NodeStatus
  acceptedOn: string | null
  waitingOn: string | null
  /** The teammate a waiting task needs; unlike waitingOn text, this drives their To do and Update notice. */
  waitingOnPersonId?: string | null
  draftLink: string | null
  why: string
  /** Where the step comes from, e.g. "OA101 step 20" or "SEO T-14 checklist". */
  source: string
  lastUpdate: string | null
  createdOn?: string
  assignedOn?: string
  completedOn?: string
  recoveryFrom?: string
  ownerVersion?: number
  /** Board order inside a status column (v1.1). Lower comes first. */
  rank?: number
  /** Custom board tag ids (v1.1). */
  tags?: string[]
  /** Calibrated timing copied from the workflow step (FB-6). Absent on hand-made tasks and on steps built before FB-6. */
  timing?: StepTiming
  /**
   * A club task (made on the Tasks page) that its maker linked to an event (Juanxi, 2026-11-28). It keeps its own due date and
   * stays in Club tasks, and also sits at the end of its owner's branch in that event's flow. Absent on event workflow steps
   * and on unlinked club tasks (eventId null); see src/data/clubTasks.ts.
   */
  clubTask?: boolean
}

/** A "new task" email the maker chose to send when they gave someone a task (Juanxi, 2026-11-28). Demo: nothing leaves the app. Not a reminder. */
export interface TaskEmail { id: string; nodeId: string; toId: string; fromId: string; sentOn: string; deliveryRequested?: true; ownerVersion?: number }
export interface TaskEmailDelivery { ownerId: string; ownerVersion: number }

export interface Nudge {
  message?: import("../reminders/accessContracts").ReminderMailSnapshot
  id: string
  nodeId: string
  channel: Channel
  text: string
  sentBy: string
  sentOn: string
  response: NodeStatus | null
  /** FB-8: who sent it in the demo. "president" = a lead opened the draft and sent it; "platypus" = a lead approved and Platypus would send it (demo: nothing is sent). Absent on reminders recorded before FB-8. */
  via?: NudgeVia
}
export type NudgeVia = "president" | "platypus"

export interface Contribution {
  personId: string
  nodeId: string
  points: number
  onTime: boolean
  completedOn?: string
}

export interface ExtensionRequest {
  id: string
  nodeId: string
  ownerId: string
  requestedOn: string
  requestedBy?: string
  requestedDate: string
  previousDeadline: string | null
  draftLink: string
  reason: string
  status: "pending" | "approved" | "rejected" | "cancelled"
  reviewedBy?: string
  reviewedOn?: string
}
export interface Notice {
  id: string
  recipientId: string
  nodeId: string
  kind: "ready" | "delay" | "approval" | "info" | "help" | "protocol" | "claim" | "cheer"
  text: string
  createdOn: string
  read: boolean
  /** Cheers (R1): the cheer this notice announces. Its `nodeId` is the cheer's task, or "" when the cheer names no task. */
  cheerId?: string
}
export interface SilenceCase {
  id: string
  nodeId: string
  ownerId: string
  startedOn: string
  closedOn: string | null
  temporaryOwnerId?: string
}
export interface ProtocolEntry {
  id: string
  caseId: string
  nodeId: string
  day: number
  scheduledOn: string
  recipientIds: string[]
  kind: "reminder" | "private_check" | "suggest_owner" | "recovery"
  text: string
  suggestedOwnerId?: string
  retroNodeId?: string
}
export interface OfficerGrant {
  id: string
  nodeId: string
  ownerId: string
  ownerVersion: number
  issuedOn: string
  expiresOn: string
  signature: string
  usedOn: string | null
}

/** Where a contact sits in the relationship (CRM board columns). */
export type RelationStage = "cold" | "warm" | "active" | "dormant"
/** "all" = every member; "leads" = president, vice president and the owning role only. */
export type ContactVisibility = "all" | "leads"
export type PreferredChannel = "" | "email" | "phone" | "text" | "instagram" | "linkedin" | "in_person"
export type InteractionKind = "email" | "call" | "meeting" | "event" | "other"

/** A company, campus office, club or agency. One organization can have many contacts. */
export interface Organization {
  id: string
  name: string
  type: string
  website: string
  email: string
  phone: string
  address: string
  tags: string[]
  notes: string
  createdBy: string | null
}

/** A person the club works with. Owned by a role, so it stays with the role at handoff. */
export interface Contact {
  id: string
  name: string
  title: string
  organizationId: string | null
  /** Type: Vendor, Guest speaker, Sponsor, Partner club, Campus office... */
  relation: string
  email: string
  phone: string
  /** LinkedIn or Instagram handle or link. */
  social: string
  preferredChannel: PreferredChannel
  tags: string[]
  stage: RelationStage
  /** How the club met them. */
  source: string
  /** The member who introduced them, if any. */
  introducedById: string | null
  visibility: ContactVisibility
  lastContact: string | null
  cadenceDays: number
  ownerRoleId: string
  eventIds: string[]
  createdBy: string | null
}

/** One entry in the shared timeline: who talked to whom, what happened, what comes next. */
export interface Interaction {
  id: string
  contactId: string | null
  organizationId: string | null
  date: string
  kind: InteractionKind
  byId: string
  summary: string
  outcome: string
  nextStep: string
  nextDue: string | null
  nextDone: boolean
  eventId: string | null
}

export type FundingStage =
  | "budget_request"
  | "budget_approved"
  | "purchase_request"
  | "purchase_approved"
  | "ordered_or_reimbursed"
  | "attendance_submitted"

export interface FundingAllocation {
  source: Event["funding"]
  /** Money allocated by the funder. The requested amount is calculated from the budget line items. */
  amount: number
  spendBy: string | null
  spent?: number
  application?: import("../lib/preflight").ApplicationPackage
}

/** Historical funding from before allocations lived on their event. Read for compatibility. */
export interface Funding extends Omit<FundingAllocation, "spent"> {
  eventId: string
  stage: FundingStage
  spent?: number | null
}

export interface Rule {
  id: string
  category: "venue" | "food" | "money" | "marketing" | "compliance" | "transition"
  text: string
  /** v1.1: at most 12 words for the Rules list; the full text shows on hover. */
  short?: string
  /** v1.1: the timing chip, e.g. "14 days". */
  timing?: string
  limit: string
  sources: { label: string; url: string }[]
  checkedOn: string
  note?: string
}

/** incoming = named as the next holder, not in the role yet; active = holds the role now; former = held it before. */
export type TermStatus = "incoming" | "active" | "former"
/**
 * One person's time in one role (Handoff stage 3). `Role.holderId` is still the quick answer to "who holds it now";
 * the terms keep the history that answer loses, and `normalizeTerms` (src/data/roleTerms.ts) keeps both in step after every action.
 * `from` is null for a term that began before records were kept.
 */
export interface RoleTerm {
  id: string
  roleId: string
  personId: string
  status: TermStatus
  from: string | null
  to: string | null
  /** The handoff season that started or ended this term, when there was one. */
  handoffId: string | null
}

export interface HandoffSeason {
  id: string
  from: string
  to: string
  roleIds: string[]
  /** Started for one role ("Hand over this role"), not for the whole club: roles added or missing later do not join it. Pressing "Start handoff season" makes it a full season. */
  partial?: boolean
}

/** An AI-proposed change. Applied only after a person approves it (plan §8). */
export interface ChangeSet {
  /** Human-selected templates survive the trip from New event to its approval card. */
  workflowChoices?: Record<number, { templateId: string; templateVersion: number }>
  /**
   * New event form (review option B, Juanxi 2026-11-28): the date, team leads and event length (DECISIONS §11.14) the person chose,
   * kept until they press Create event. A draft saved before the event length was asked has none: the workflow's own length applies.
   */
  formInputs?: Record<number, { date: string; teamLeads?: Record<string, string>; eventDays?: EventDayCount }>
  id: string
  sentence: string
  ops: { op: string; [key: string]: unknown }[]
  status: "pending" | "applied" | "rejected"
  reviews?: ("pending" | "applied" | "rejected")[]
  source?: string
  /** v1.2: small changes the assistant applied straight away. `before` holds the records it touched, for Undo. */
  auto?: boolean
  by?: string
  before?: { nodes: Node[]; contacts: Contact[] }
  notes?: string[]
  undone?: boolean
  /** Tasks this change created; Undo removes them. */
  createdIds?: string[]
}

export interface DemoState {
  /** Marks a server read model with authoritative stored dates and scoped personal inputs. */
  memberSnapshot?: true
  /** Authorization stamp for on-demand member reads. It excludes ordinary data writes. */
  memberReadScope?: string
  /** Server snapshot only: the people the lead may recognize this week. */
  weeklyRecognition?: string[]
  taskAccessGrants?: import("../reminders/accessContracts").TaskAccessGrant[]
  /** Each person's read, archived and snoozed tiles on the Reminders board, by person id (src/reminders/marks.ts). */
  reminderMarks?: Record<string, import("../reminders/marks").ReminderMarks>
  /** Versioned rule reminders; legacy saves require an explicit upgrade to complete-mail delivery. */
  reminderRuntime?: import("../reminders/contracts").ReminderRuntime
  /** Archived prototype snapshots: retained verbatim for export and future explicit recovery. */
  matching?: unknown
  matchingContext?: unknown
  schemaVersion: number
  /** The date the demo treats as "today" (simulated clock, WP3). */
  today: string
  viewerId: string
  aiEnabled: boolean
  org: Org
  roles: Role[]
  people: Person[]
  events: Event[]
  nodes: Node[]
  nudges: Nudge[]
  contributions: Contribution[]
  contacts: Contact[]
  organizations: Organization[]
  interactions: Interaction[]
  /** Older funding records retained for compatibility, history and event deletion recovery. */
  funding: Funding[]
  handoff: HandoffSeason | null
  handoffRoles: RoleHandoff[]
  /** Earlier rounds of role handoffs, kept when a role is handed over again or a new season starts (never erased). Optional: absent in older saves. */
  handoffHistory?: (RoleHandoff & { season: string | null })[]
  /** Private follow-up checklists, one for each completed club handover round. */
  presidentHandoffReviews?: import("./presidentHandoff").PresidentHandoffReview[]
  /** The club's Playbook: question-first experience library (Playbook phase 1, 2026-11-25). Optional: absent in older saves, read as empty. */
  playbook?: Playbook
  /** Who held which role, and when (Handoff stage 3). Maintained by normalizeTerms. */
  roleTerms: RoleTerm[]
  /** Roles the club closed (Handoff stage 6). */
  archivedRoles: ArchivedRole[]
  feedback: OutputReport[]
  changeSets: ChangeSet[]
  extensionRequests: ExtensionRequest[]
  notifications: Notice[]
  /** The event Delete removed most recently, for Undo (optional: absent until something is deleted). */
  deletedEvent?: DeletedEventRecord
  /** New-task emails (optional: older saves have none). Kept apart from reminders so they never count toward reminder limits. */
  taskEmails?: TaskEmail[]
  silenceCases: SilenceCase[]
  protocolLog: ProtocolEntry[]
  officerGrants: OfficerGrant[]
  /** Random local workspace signing key and private task-draft namespace. */
  demoLinkKey: string
  /**
   * Activity record (R0, 2026-11-26; docs/feedback-fix/CHEERS_R0_CONTRACT.md): one event per meaningful action, IDs and small facts only,
   * kept for a future growth record or handoff view. Nothing reads it in the interface, and it is never sent to AI.
   * Optional: absent in older saves, which are backfilled once from existing records (src/data/activityBackfill.ts).
   */
  activity?: ActivityEvent[]
  /** Cheers (R1, 2026-11-26; docs/feedback-fix/CHEERS_R1_CONTRACT.md): voluntary peer recognition. Optional: absent in older saves, read as empty. */
  cheers?: CheerBook
  /**
   * Handoff learning path (option B, 2026-11-28; src/data/learning/): the required readings and rule cards each person has marked,
   * by person id. Optional: absent in older saves, read as empty. Ids only, never text, and never sent to the AI.
   */
  learning?: LearningBook
  /** Server snapshot only: counts visible to people taking part in an active handover. */
  handoverLearningSummary?: Record<string, { read: number; readings: number; cards: number; required: number }>
}

/**
 * Cheers (R1; R1.1 amendments of 2026-11-26, docs/feedback-fix/CHEERS_R1_CONTRACT.md §8). A cheer is visible to its sender, its
 * recipients and the officers they chose to let know (`ccIds`) only; its note never enters AI context or the research log.
 */
/** Whole points per recipient. New cheers give at least 100 (src/data/cheerRules.ts); older saves keep 10, 25, 50 or 100. */
export type CheerPoints = number
/** The trophy on the card. `thanks`, `star` and `teamwork` are the R1 card values and stay valid in older saves. */
export type CheerCard = "trophy" | "star" | "thanks" | "teamwork" | "rocket" | "idea" | "party" | "heart"
export interface Cheer {
  /** `ch-<n>`, assigned by the reducer. */
  id: string
  fromId: string
  /** 1–5 recipients; each costs the sender `points` from their weekly allowance. */
  toIds: string[]
  /** "Let others know too": up to 5 current officers, not the sender or a recipient, who get a notice with the note. Never charged or credited. */
  ccIds?: string[]
  points: CheerPoints
  /** Required, 10–280 characters after trimming: why the work was good. */
  note: string
  /** The task the cheer is for, if any (set from the thank prompt on a finished task). */
  nodeId?: string
  card: CheerCard
  /** The demo date it was sent. */
  on: string
  /** The recipients were told by email (every cheer since R1.1; the demo records it and sends nothing). R1 saves: the sender opened a draft. */
  email?: boolean
  /** Recipients who have seen the received card (shown once). */
  seenBy: string[]
  /** Set when an R1 sender withdrew it; a withdrawn cheer counts for nobody and is hidden. New withdrawals are refused since R1.1. */
  withdrawnOn?: string
}
export interface CheerBook {
  cheers: Cheer[]
  /** President/VP weekly line: person ID → the Monday of the week they dismissed it or acted on it. */
  weeklyLineDismissed?: Record<string, string>
}

/** The kinds the activity record knows. Unknown kinds in an imported file are kept as data. */
export type ActivityKind =
  | "task.created" | "task.removed" | "task.assigned" | "task.claimed" | "task.status" | "task.waiting_on" | "task.target_changed"
  | "task.submitted" | "task.done" | "task.reopened" | "reminder.recorded" | "event.created"
  | "playbook.answer_added" | "playbook.voted" | "handoff.step"
  | "cheer.sent" | "cheer.withdrawn" | "progress.milestone"
/** A fact is an ID, an enum, a number, a boolean or a demo date: never free text a person wrote. */
export type ActivityFact = string | number | boolean | null
export interface ActivityEvent {
  /** `act:<seq>` for live events, `act:bf:<kind>:<subject>` for backfilled ones. */
  id: string
  /** 1, 2, 3 … in the order events were recorded; never reused. */
  seq: number
  /** The demo date (`DemoState.today`) the event happened on: never the real clock. */
  on: string
  /** Who did it: a person ID, `system:reminders` or `system:clock`, or null when not known (backfill). */
  actorId: string | null
  kind: ActivityKind | string
  /** The people the event is about (the owner, the person waited on, the recipient). */
  personIds: string[]
  nodeId?: string
  eventId?: string
  facts?: Record<string, ActivityFact>
  source: "live" | "backfill"
}


export interface HandbookSource { id:string; kind:"task"|"interview"|"deadline"|"step"|"contact"|"lesson"; text:string; nodeId?:string }
export interface HandbookEntry { sourceId:string; text:string }
/**
 * The one-on-one with the president in the five-step handover (Juanxi 2026-11-29, docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md):
 * an optional planned day the two choose themselves, then each person's own "we talked" mark (the president first). No notes, no agenda.
 */
export interface HandoverMeeting { on?:string|null; presidentOn?:string|null; incomingOn?:string|null }
/**
 * One club item of a handover's checklist (option A, docs/feedback-fix/HANDOVER_CHECKLIST_CONTRACT.md): a copy of a Settings →
 * Onboarding template item the role gets, taken when the next officer is named, so later template edits never change a handover
 * in progress. `when` stays a relative label (never a date). Ticked when `doneOn` is set; `doneBy` is the person who ticked it.
 */
export interface HandoverChecklistItem { id:string; title:string; module:string; when:ChecklistWhen; doneOn?:string; doneBy?:string }
export interface RoleHandoff { roleId:string; outgoingId:string|null; interview:string[]; entries:HandbookEntry[]; sources:HandbookSource[]; startDate?:string; fingerprint:string; source:string; model:string|null; confirmed:boolean; approved:boolean; checks:string[]; completed:boolean; reviewed:boolean; incomingId:string|null; completedOn?:string|null; questions?:HandoffQuestion[]; reading?:Record<string,"got"|"unclear">; readBack?:ReadBack|null; shadowNodeId?:string|null; reviews?:HandoffReview[]; meeting?:HandoverMeeting; checklist?:HandoverChecklistItem[] }
/** A question for the outgoing officer (Handoff stage 5). "gap" questions come from holes in the role's records; "unclear" ones from the new officer's reading. Answers become interview lines. */
export interface HandoffQuestion { id:string; text:string; kind:"gap"|"unclear"; status:"open"|"answered"|"skipped"; answer:string }
/** The new officer's own words on three fixed questions, and which answers the handbook does not seem to cover. Nothing here is a score. */
export interface ReadBack { answers:string[]; flags:{flagged:boolean;resolved:boolean}[] }
/** The new officer's check-in at day 7 or day 30: three 1–5 answers and what the handbook lacked. Seen by the president and the new officer only. */
export interface HandoffReview { day:7|30; on:string; clarity:number; confidence:number; welcome:number; missing:string; accepted:boolean }
export interface OutputReport { id:string; outputId:string; text:string; reportedBy:string; on:string; resolved:boolean }

/**
 * One line of the interaction log (A7b): what a person did, in the order they did it.
 * This is the only place in the app that uses the real clock (`at`); every date shown in the interface
 * still comes from `DemoState.today`, the fixed demo clock.
 */
export interface LogEntry {
  /** 1, 2, 3 … never reused within a study session (it starts again at 1 when a new session begins); gaps at the start mean the oldest entries were dropped at the 2,000-entry cap. */
  seq: number
  /** Real time the action was dispatched, milliseconds since 1970 (Date.now()). */
  at: number
  /** Id of the person the app was set to "View as" when the action ran. */
  actor: string
  /** The action type, e.g. "updateNode", "moveTask". */
  type: string
  /** The action's arguments, shortened (long text cut, secrets and bulky objects left out). */
  payload: unknown
  /** The fields' values before the action, only for actions that change something that already existed. */
  before?: unknown
  /** false = the app ignored the action (not allowed, invalid, or nothing to change). */
  applied: boolean
  /** The study session it was written in (src/lib/studySession.ts); missing when no session had begun in this browser. */
  session?: string
}

/**
 * Playbook (phase 1, 2026-11-25; docs/feedback-fix/PLAYBOOK_P1_CONTRACT.md). A question-first experience library.
 * One question = one card. Each card shows at most one primary answer per kind: "rule" (read-only, from the school pack),
 * "club" (club practice, written by the president or VP) and "experience" (any current officer); other answers of the same kind collapse.
 */
export type PlaybookCategory = "funding" | "venues" | "food" | "promotion" | "people" | "timeline" | "tools"
export interface PlaybookQuestion {
  id: string
  /** The reader-facing question, 1–100 characters (MAX_QUESTION_TEXT). */
  text: string
  /** One of the seven universal categories, or the id of a club category (`cat:…`). */
  category: PlaybookCategory | string
  /** "all" or the role IDs this question is for. Kept for later use: since 2026-11-26 every viewer sees every question (no role filter). */
  roleIds: string[] | "all"
  /** Policy record IDs (internal; the interface shows source names). */
  policyIds: string[]
  /** Checklist item IDs the question belongs to (phase 2 shows "related questions" there). */
  checklistItemIds: string[]
  origin: "seed" | "handoff" | "club" | "asked" | "records" | "community"
  /** Set when merged into another question; old links follow it. */
  mergedInto?: string
  /** The ASU community question (src/data/community.ts) the writer picked as the same question when adding this one. */
  communityId?: string
  createdOn: string
  createdBy: string | null
}
export interface PlaybookAnswer {
  id: string
  questionId: string
  kind: "rule" | "club" | "experience"
  /** 1–400 characters. Rule answers come only from the school pack and are never edited by a club. */
  text: string
  authorId: string | null
  /** For rule answers: the policy record ID it quotes (shown as the source name). */
  policyId?: string
  on: string
  verifiedOn?: string
  /** Hiding was removed on 2026-11-26 (delete instead); an old save's "hidden" answers are dropped when read (src/data/playbook.ts). */
  status: "active" | "stale"
  votes: { up: string[]; down: string[] }
  /**
   * The community library (src/data/community.ts): "pending" when the President submitted it and an admin has not reviewed it yet,
   * "shared" once approved. Absent or "none": the club's own.
   */
  share?: "none" | "pending" | "shared"
}
export interface PlaybookAsked { id: string; questionText: string; askedBy: string; askedOn: string; status: "open" | "answered"; questionId?: string }
export interface Playbook {
  questions: PlaybookQuestion[]
  answers: PlaybookAnswer[]
  /** Club-added categories (the seven universal ones are in code). */
  categories?: { id: string; label: string }[]
  /** Questions a person sent to "ask a person" (phase 3). Never read from the research log. */
  asked?: PlaybookAsked[]
  /** Per person: question IDs they have opened (only shown to that person). */
  reads?: Record<string, string[]>
  /** Who may change answers (Settings › Playbook, Juanxi 2026-12-02). Absent: the president and VP manage, and authors edit their own tips. */
  settings?: PlaybookSettings
  /** "This is wrong" reports on answers, one per officer and answer. School rule reports are recorded locally. */
  reports?: PlaybookReport[]
}
/** Settings › Playbook. Only the president changes them. */
export interface PlaybookSettings {
  /** Who manages club rules: adds, edits and deletes them, deletes any tip and gets the reports. */
  managers: "president" | "lead" | "officers"
  /** May an officer edit their own tips? */
  ownTips: boolean
}
export type PlaybookReportReason = "outdated" | "untrue" | "missing" | "other"
export interface PlaybookReport { id: string; answerId: string; reason: PlaybookReportReason; note?: string; by: string; on: string; reviewedOn?: string; removedKind?: PlaybookAnswer["kind"] }
