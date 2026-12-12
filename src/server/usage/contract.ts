/**
 * Usage tracking for the club pilot (owner decision, 2026-12-12 America/Phoenix; docs/usage-tracking/PLAN.md).
 *
 * Shared contract between the browser tracker (src/server/client/usageTracker.ts), the ingest endpoint (/api/usage), the server's
 * own task events (src/server/usage/taskEvents.ts), the Resend webhook (/api/resend-webhook), the admin endpoint (/api/admin/usage)
 * and the Supabase adapter (netlify/lib/usageStorage.mts, migration 20261212020000_usage_tracking.sql).
 *
 * What is never recorded: typed text of any kind (task notes, Details, comments, Cheers, questions asked to AI, email bodies),
 * keystrokes, screen recordings, IP addresses, precise location, file contents. Rows carry ids and fixed category names only.
 * Task titles are not copied into usage rows; the admin view looks the current title up in the club's own data when it shows one.
 */

/** PLATYPUS_USAGE_TRACKING: off (default) records nothing; test records only test clubs and platform admins; on records every club. */
export type UsageMode = "off" | "test" | "on"
export function usageMode(env: (name: string) => string | undefined = name => process.env[name]): UsageMode {
  const value = (env("PLATYPUS_USAGE_TRACKING") ?? "").trim().toLowerCase()
  return value === "on" || value === "test" ? value : "off"
}

/** Events the browser may send. The ingest endpoint drops any other name and any prop not listed for it. */
export const CLIENT_EVENTS = {
  session_start: ["device", "referrer"],      // device: mobile | tablet | desktop; referrer: email | direct | other
  session_ping: ["activeMs", "visibleMs"],    // sent about every 30 s while the tab is visible, and on pagehide
  page_view: ["from"],                        // route goes in the row's `route` (a template such as /tasks/:id)
  feature: ["name", "action", "kind", "source", "fallback", "ms", "channel"], // see FEATURES
  email_link_opened: ["ref"],                 // the opaque ref in ?m=… on a link from an assignment email
  client_error: ["kind"],                     // save_failed | page_error | sync_refused
} as const
export type ClientEventName = keyof typeof CLIENT_EVENTS

/** Feature names a `feature` event may carry (props.name). */
export const FEATURES = ["ask_ai", "ai_answer", "details_open", "reminder", "export", "calendar", "meeting_finder", "feedback", "help"] as const

/** Events the server writes itself, from accepted club actions (never from the browser). */
export const SERVER_EVENTS = [
  "task_created", "task_assigned", "task_claimed", "task_status", "task_target_changed", "task_done", "task_reopened", "action",
] as const
export type ServerEventName = typeof SERVER_EVENTS[number]
export type UsageEventName = ClientEventName | ServerEventName

export type Device = "mobile" | "tablet" | "desktop"
export type PropValue = string | number | boolean | null

/** One row of public.usage_events as the server inserts it. `is_test` and `is_internal` are filled in by the database. */
export interface UsageEventRow {
  occurred_at: string           // ISO time; browser time clamped to [now - 24 h, now + 5 min] by the ingest endpoint
  user_id: string
  club_id: string | null
  person_id: string | null
  session_id: string | null     // browser session id, /^[a-z0-9]{8,40}$/
  event: UsageEventName
  route: string | null          // route template, never a query string or an id
  task_id: string | null
  template_id: string | null    // workflowSource.templateId
  step_key: string | null       // node.stepKey (or workflowSource.templateStepId)
  from_status: string | null
  to_status: string | null
  props: Record<string, PropValue>  // only whitelisted keys; strings at most 60 chars
  device: Device | null
  app_version: string | null
}

/** Email event types kept in public.email_events. `sent` is written by the mail queue, `landed` by /api/usage, the rest by the webhook. */
export const EMAIL_EVENT_TYPES = ["sent", "delivered", "delivery_delayed", "opened", "clicked", "bounced", "complained", "landed"] as const
export type EmailEventType = typeof EMAIL_EVENT_TYPES[number]

export interface EmailEventRow {
  type: EmailEventType
  ref: string                   // /^[a-f0-9]{16}$/, see mailRef()
  provider_id: string | null    // Resend email id
  club_id: string
  intent_key: string
  recipient_id: string | null   // club person id
  task_id: string | null
  svix_id: string | null        // webhook message id; unique, so a retried webhook is stored once
  link_kind: "task" | "other" | null  // clicked only: the task link or another link; the URL itself, IP and user agent are dropped
  occurred_at: string
}

/** The sent row an email event is matched to. */
export interface SentEmail { ref: string; provider_id: string | null; club_id: string; intent_key: string; recipient_id: string | null; task_id: string | null }

export interface AdminQuery { from: string; to: string; includeTest: boolean; clubId: string | null }

/** What admin_usage_summary returns (times in America/Phoenix). Null where there is too little data. */
export interface AdminSummary {
  range: { from: string; to: string }
  totals: {
    clubs: number; activeUsers: number; sessions: number; activeMinutes: number; medianSessionActiveMinutes: number | null
    tasksDone: number; tasksDoneWithDeadline: number; tasksDoneOnTime: number
  }
  weekly: { week: string; activeUsers: number; sessions: number; activeMinutes: number; tasksDone: number }[]
  clubs: { clubId: string; name: string; isTest: boolean; members: number; activeUsers: number; sessions: number; activeMinutes: number
    tasksDone: number; tasksDoneOnTime: number; tasksDoneWithDeadline: number; lastSeen: string | null }[]
  pages: { route: string; views: number; users: number }[]
  features: { name: string; uses: number; users: number }[]
  actions: { type: string; count: number; users: number }[]
  taskFlow: {
    assignToClaimHoursMedian: number | null; claimToDoneHoursMedian: number | null; gapBetweenActionsMinutesMedian: number | null
    steps: { templateId: string | null; stepKey: string | null; done: number; medianHoursToDone: number | null }[]
  }
  email: { sent: number; delivered: number; opened: number; clicked: number; landed: number; actedWithin48h: number; bounced: number; complained: number }
  retention: { cohortUsers: number; day1: number; day7: number; day14: number }
  hours: { dow: number; hour: number; events: number }[]
  devices: { device: string; users: number }[]
  onboarding: { clubsCreated: number; membersJoined: number; joinedAndClaimed: number; joinedAndDone: number }
}

/** Export kinds for /api/admin/usage?view=export&kind=… (CSV). */
export const EXPORT_KINDS = ["events", "sessions", "emails", "tasks"] as const
export type ExportKind = typeof EXPORT_KINDS[number]
export const EXPORT_ROW_LIMIT = 25_000

/** Storage for every usage endpoint (netlify/lib/usageStorage.mts implements it with Supabase REST and RPCs). */
export interface UsageDb {
  userFromToken(token: string): Promise<{ id: string; email: string | null } | null>
  membership(userId: string, clubId: string): Promise<{ person_id: string } | null>
  isPlatformAdmin(userId: string): Promise<boolean>
  /** rpc record_usage_events(p_rows, p_mode): drops rows the mode does not allow, fills is_test and is_internal. Returns rows kept. */
  insertEvents(rows: UsageEventRow[], mode: UsageMode): Promise<number>
  /** rpc record_email_event(p_row, p_mode). "duplicate" when svix_id was already stored, "skipped" when the mode does not allow it. */
  insertEmailEvent(row: EmailEventRow, mode: UsageMode): Promise<"ok" | "duplicate" | "skipped">
  sentEmailByProvider(providerId: string): Promise<SentEmail | null>
  sentEmailByRef(ref: string): Promise<SentEmail | null>
  /** rpc admin_usage_summary(p_from, p_to, p_include_test, p_club). */
  adminSummary(q: AdminQuery): Promise<AdminSummary>
  /** rpc admin_usage_export(p_kind, p_from, p_to, p_include_test, p_club, p_after, p_limit): rows ordered by id (or key) after p_after. */
  exportRows(kind: Exclude<ExportKind, "tasks">, q: AdminQuery, after: string | null, limit: number): Promise<{ rows: Record<string, PropValue>[]; next: string | null }>
  /** rpc purge_usage_before(p_before): deletes usage_events and email_events older than p_before. Returns rows deleted. */
  purgeBefore(beforeIso: string): Promise<number>
}

/** Opaque per-email ref used in the link (?m=…) and in Resend tags: first 16 hex chars of sha256(`${clubId}/${intentKey}`). */
export const MAIL_REF = /^[a-f0-9]{16}$/
