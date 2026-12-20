import { getStore } from "@netlify/blobs"
import {
  buildBusinessMetrics, METRICS_WEEKS, type BusinessMetricsReply, type DemoUsage, type MetricAccount, type MetricAudit, type MetricClub,
  type MetricEmail, type MetricMember, type MetricSchool,
} from "../../src/admin/metrics.ts"
import { notInstalled, supabasePilotReportsDb } from "./pilotReports.mts"
import { rest, serverHeaders, type SupabaseConfig } from "./supabase.mts"

/**
 * GET /api/admin-metrics (netlify/functions/admin-metrics.mts): the Business view of the operator page (/#/admin).
 *
 * Authorization is the same operator check as Reported answers: a verified account listed in pilot_admins. Everyone else gets 403
 * and nothing else is read. The server reads with the server role and returns aggregates only (src/admin/metrics.ts): no member
 * name, email, phone, calendar, task title or note leaves this function. Read-only: it changes no row and no setting.
 */

/** Rows per page and pages per table: past this the reply is marked truncated (the numbers are a floor). */
export const PAGE_ROWS = 1_000
export const MAX_PAGES = 20
export const DEMO_DAYS = 30

export interface AdminMetricsDb {
  userFromToken(token: string): Promise<{ id: string; verifiedEmail: string | null } | null>
  isPilotAdmin(userId: string): Promise<boolean>
  clubs(): Promise<{ rows: MetricClub[]; truncated: boolean }>
  members(): Promise<{ rows: MetricMember[]; truncated: boolean }>
  audit(since: string): Promise<{ rows: MetricAudit[]; truncated: boolean }>
  emails(since: string): Promise<{ rows: MetricEmail[]; truncated: boolean }>
  schools(): Promise<MetricSchool[]>
  /** Null when Supabase Auth's admin API cannot be read. */
  accounts(): Promise<{ rows: MetricAccount[]; truncated: boolean } | null>
  pilot(): Promise<{ clubs: number; consents: number } | null>
}

export interface DemoReader { usage(days: string[]): Promise<DemoUsage | null> }

export interface AdminMetricsReply { status: number; body: BusinessMetricsReply | { message: string } }

export async function handleAdminMetrics(token: string, db: AdminMetricsDb, demo: DemoReader, now = Date.now()): Promise<AdminMetricsReply> {
  const user = await db.userFromToken(token)
  if (!user) return { status: 401, body: { message: "Sign in to continue." } }
  let admin: boolean
  try {
    admin = await db.isPilotAdmin(user.id)
  } catch (error) {
    if (notInstalled(error)) return { status: 200, body: { state: "not_set_up" } }
    throw error
  }
  if (!admin || !user.verifiedEmail) return { status: 403, body: { message: "The business view is unavailable for this account." } }

  const since = new Date(now - (METRICS_WEEKS * 7 + 7) * 86_400_000).toISOString()
  const days = Array.from({ length: DEMO_DAYS }, (_, i) => new Date(now - (DEMO_DAYS - 1 - i) * 86_400_000).toISOString().slice(0, 10))
  const [clubs, members, audit, emails, schools, accounts, pilot, demoUsage] = await Promise.all([
    db.clubs(), db.members(), db.audit(since), db.emails(since), db.schools(),
    db.accounts().catch(() => null), db.pilot().catch(() => null), demo.usage(days).catch(() => null),
  ])
  const metrics = buildBusinessMetrics({
    clubs: clubs.rows, members: members.rows, audit: audit.rows, emails: emails.rows, schools,
    accounts: accounts?.rows ?? null, pilot, demo: demoUsage,
    truncated: [clubs, members, audit, emails].some(read => read.truncated) || Boolean(accounts?.truncated),
  }, now)
  return { status: 200, body: { state: "ready", metrics } }
}

async function paged<T>(c: SupabaseConfig, path: string): Promise<{ rows: T[]; truncated: boolean }> {
  const rows: T[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const batch = await rest<T[]>(c, `${path}&limit=${PAGE_ROWS}&offset=${page * PAGE_ROWS}`)
    rows.push(...batch)
    if (batch.length < PAGE_ROWS) return { rows, truncated: false }
  }
  return { rows, truncated: true }
}

export function supabaseAdminMetricsDb(c: SupabaseConfig): AdminMetricsDb {
  const operator = supabasePilotReportsDb(c)
  return {
    userFromToken: token => operator.userFromToken(token),
    isPilotAdmin: userId => operator.isPilotAdmin(userId),
    clubs: () => paged<MetricClub>(c, "clubs?select=id,name,is_test,created_at,school_id,storage_mode,"
      + "setup:state->org->setupCompletedOn,people:state->people,events:state->events,nodes:state->nodes,cheers:state->cheers,"
      + "nudges:state->nudges,handoff_roles:state->handoffRoles,playbook_answers:state->playbook->answers,feedback:state->feedback"
      + "&order=created_at.asc,id.asc"),
    members: () => paged<MetricMember>(c, "club_members?select=club_id,joined_at&order=club_id.asc,person_id.asc"),
    audit: since => paged<MetricAudit>(c, `audit_events?select=club_id,actor_user_id,kind,created_at&created_at=gte.${encodeURIComponent(since)}&order=created_at.asc,id.asc`),
    emails: since => paged<MetricEmail>(c, `notification_outbox?select=club_id,kind,status,created_at&created_at=gte.${encodeURIComponent(since)}&order=created_at.asc,intent_key.asc`),
    schools: () => rest<MetricSchool[]>(c, "schools?select=id,name&limit=1000"),
    async accounts() {
      const rows: MetricAccount[] = []
      for (let page = 1; page <= MAX_PAGES; page++) {
        const res = await fetch(`${c.url}/auth/v1/admin/users?page=${page}&per_page=${PAGE_ROWS}`,
          { headers: serverHeaders(c), signal: AbortSignal.timeout(6_000) })
        if (!res.ok) return null
        const body = await res.json() as { users?: unknown }
        const users = Array.isArray(body.users) ? body.users as Record<string, unknown>[] : []
        // Only the three dates are kept; the email and every other field are dropped here.
        for (const u of users) rows.push({
          created_at: typeof u.created_at === "string" ? u.created_at : "",
          email_confirmed_at: typeof u.email_confirmed_at === "string" ? u.email_confirmed_at : null,
          last_sign_in_at: typeof u.last_sign_in_at === "string" ? u.last_sign_in_at : null,
        })
        if (users.length < PAGE_ROWS) return { rows, truncated: false }
      }
      return { rows, truncated: true }
    },
    async pilot() {
      const [clubs, consents] = await Promise.all([
        rest<unknown[]>(c, "pilot_clubs?select=club_id&limit=1000"),
        rest<unknown[]>(c, "pilot_member_consents?select=club_id&limit=10000"),
      ])
      return { clubs: clubs.length, consents: consents.length }
    },
  }
}

function within<T>(work: Promise<T>): Promise<T> {
  return Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 4_000))])
}

/** Demo AI counts from the Netlify Blobs store that netlify/lib/demoAccess.mts writes ("demo-ai-limits"). Read-only. */
export function blobDemoReader(): DemoReader {
  return {
    async usage(days) {
      const store = getStore({ name: "demo-ai-limits", consistency: "strong" })
      const counts = await within(Promise.all(days.map(d => store.get(`site/${d}`, { type: "json" }) as Promise<unknown>)))
      let visitors: number | null = null
      try {
        const listed = await within(store.list({ prefix: "visitor/" }))
        visitors = listed.blobs.length
      } catch { visitors = null }
      return {
        days: days.map((d, i) => ({ day: d, answers: typeof counts[i] === "number" && Number.isFinite(counts[i]) ? counts[i] as number : 0 })),
        visitors,
      }
    },
  }
}
