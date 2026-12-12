import {
  EMAIL_EVENT_TYPES, MAIL_REF,
  type AdminQuery, type AdminSummary, type EmailEventRow, type PropValue, type SentEmail, type UsageDb, type UsageEventRow, type UsageMode,
} from "../../src/server/usage/contract.ts"
import { eq, rest, supabaseClubDb, SupabaseError, type SupabaseConfig } from "./supabase.mts"

/**
 * Supabase storage for usage tracking (supabase/migrations/20261212020000_usage_tracking.sql): /api/usage, the server's task
 * events, the Resend webhook, /api/admin/usage and the daily retention job. Every write goes through a database function, which
 * applies PLATYPUS_USAGE_TRACKING again and marks test clubs and platform admins. Errors keep Supabase's code, so a caller can
 * tell PGRST202 or PGRST205 (the migration is not applied yet) from an outage.
 */

/** The database function stores at most this many rows a call; larger batches are sent in parts. */
export const USAGE_BATCH = 100
/** The database function returns at most this many export rows a page. */
export const EXPORT_PAGE_MAX = 5_000

const sentColumns = "ref,provider_id,club_id,intent_key,recipient_id,task_id"
const rpc = <T,>(c: SupabaseConfig, name: string, body: object) => rest<T>(c, `rpc/${name}`, { method: "POST", body: JSON.stringify(body) })

/** Retention in days from PLATYPUS_USAGE_KEEP_DAYS: 395 by default; values under 30, or not whole numbers, fall back to it. */
export const USAGE_KEEP_DAYS_DEFAULT = 395
export function usageKeepDays(env: (name: string) => string | undefined = name => process.env[name]): number {
  const raw = (env("PLATYPUS_USAGE_KEEP_DAYS") ?? "").trim()
  const days = /^\d{1,5}$/.test(raw) ? Number(raw) : NaN
  return Number.isInteger(days) && days >= 30 ? days : USAGE_KEEP_DAYS_DEFAULT
}

/** True for the codes PostgREST returns when a function (PGRST202) or table (PGRST205) is missing from its schema cache. */
export const usageNotSetUp = (error: unknown) => error instanceof SupabaseError && (error.code === "PGRST202" || error.code === "PGRST205")

function sentEmail(row: SentEmail | undefined): SentEmail | null {
  return row && typeof row.ref === "string" && typeof row.club_id === "string" ? row : null
}

export function supabaseUsageDb(c: SupabaseConfig): UsageDb {
  const club = supabaseClubDb(c)
  return {
    userFromToken: token => club.userFromToken(token),
    async membership(userId, clubId) {
      const member = await club.membership(userId, clubId)
      return member ? { person_id: member.person_id } : null
    },
    async isPlatformAdmin(userId) {
      const rows = await rest<{ user_id: string }[]>(c, `platform_admins?select=user_id&user_id=${eq(userId)}&limit=1`)
      return Array.isArray(rows) && rows.length > 0
    },
    async insertEvents(rows: UsageEventRow[], mode: UsageMode) {
      if (mode === "off" || rows.length === 0) return 0
      let kept = 0
      for (let i = 0; i < rows.length; i += USAGE_BATCH) {
        const count = await rpc<number | null>(c, "record_usage_events", { p_rows: rows.slice(i, i + USAGE_BATCH), p_mode: mode })
        kept += typeof count === "number" ? count : 0
      }
      return kept
    },
    async insertEmailEvent(row: EmailEventRow, mode: UsageMode) {
      if (mode === "off" || !(EMAIL_EVENT_TYPES as readonly string[]).includes(row.type) || !MAIL_REF.test(row.ref)) return "skipped"
      const outcome = await rpc<string | null>(c, "record_email_event", { p_row: row, p_mode: mode })
      if (outcome === "ok" || outcome === "duplicate" || outcome === "skipped") return outcome
      throw new SupabaseError("record_email_event returned no outcome")
    },
    async sentEmailByProvider(providerId) {
      if (!providerId || providerId.length > 200) return null
      const rows = await rest<SentEmail[]>(c, `email_events?select=${sentColumns}&type=eq.sent&provider_id=${eq(providerId)}&order=id.asc&limit=1`)
      return sentEmail(rows[0])
    },
    async sentEmailByRef(ref) {
      if (!MAIL_REF.test(ref)) return null
      const rows = await rest<SentEmail[]>(c, `email_events?select=${sentColumns}&type=eq.sent&ref=${eq(ref)}&limit=1`)
      return sentEmail(rows[0])
    },
    async adminSummary(q: AdminQuery) {
      const summary = await rpc<AdminSummary | null>(c, "admin_usage_summary", {
        p_from: q.from, p_to: q.to, p_include_test: q.includeTest, p_club: q.clubId,
      })
      if (!summary || typeof summary !== "object" || !summary.totals) throw new SupabaseError("admin_usage_summary returned no summary")
      return summary
    },
    async exportRows(kind, q: AdminQuery, after, limit) {
      const page = await rpc<{ rows?: Record<string, PropValue>[] | null; next?: string | null } | null>(c, "admin_usage_export", {
        p_kind: kind, p_from: q.from, p_to: q.to, p_include_test: q.includeTest, p_club: q.clubId, p_after: after,
        p_limit: Math.max(1, Math.min(EXPORT_PAGE_MAX, Math.floor(limit) || 1)),
      })
      return { rows: Array.isArray(page?.rows) ? page.rows : [], next: typeof page?.next === "string" ? page.next : null }
    },
    async purgeBefore(beforeIso) {
      const deleted = await rpc<number | string | null>(c, "purge_usage_before", { p_before: beforeIso })
      return Number(deleted ?? 0) || 0
    },
  }
}
