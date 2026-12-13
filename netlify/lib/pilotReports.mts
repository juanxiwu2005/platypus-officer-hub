import { clubAnswerReports, sortAnswerReports, type AnswerReport, type AnswerReportsReply, type ReportSourceClub } from "../../src/pilot/reports.ts"
import { alias } from "./pilotAnalytics.mts"
import { eq, rest, SupabaseError, supabaseClubDb, type SupabaseConfig } from "./supabase.mts"

/**
 * GET /api/pilot-reports (netlify/functions/pilot-reports.mts): the "Reported answers" view of the operator page.
 *
 * Authorization is the pilot analytics operator check: a verified account listed in pilot_admins. The view does NOT depend on
 * PLATYPUS_PILOT_ANALYTICS, the switch for collecting usage samples; it works whenever the server has Supabase and the pilot
 * analytics migration (*_pilot_usage_analytics.sql, which creates pilot_admins) is applied. PLATYPUS_PILOT_PSEUDONYM_KEY
 * (32+ characters), when set, turns reporters into keyed club-scoped codes; without it the reporter is left out.
 */

/** At most this many clubs are read per request. */
export const REPORT_CLUB_LIMIT = 1_000

export interface PilotReportsDb {
  userFromToken(token: string): Promise<{ id: string; verifiedEmail: string | null } | null>
  /** Throws SupabaseError PGRST205 (or 42P01) when pilot_admins does not exist. */
  isPilotAdmin(userId: string): Promise<boolean>
  reportClubs(limit: number): Promise<ReportSourceClub[]>
}

export interface PilotReportsReply { status: number; body: AnswerReportsReply | { message: string } }

/** The table, function or column is missing: the pilot migration (or an earlier one it needs) was not applied. */
export const notInstalled = (error: unknown) =>
  error instanceof SupabaseError && ["PGRST205", "PGRST202", "42P01", "42703"].includes(error.code ?? "")

export async function handlePilotReports(token: string, db: PilotReportsDb, secret: string | null): Promise<PilotReportsReply> {
  const user = await db.userFromToken(token)
  if (!user) return { status: 401, body: { message: "Sign in to continue." } }
  let admin: boolean
  try {
    admin = await db.isPilotAdmin(user.id)
  } catch (error) {
    if (notInstalled(error)) return { status: 200, body: { state: "not_set_up" } }
    throw error
  }
  // Same rule as pilot_report: the operator's account must be listed and have a confirmed email.
  if (!admin || !user.verifiedEmail) return { status: 403, body: { message: "Reported answers are unavailable for this account." } }
  let clubs: ReportSourceClub[]
  try {
    clubs = await db.reportClubs(REPORT_CLUB_LIMIT)
  } catch (error) {
    if (notInstalled(error)) return { status: 200, body: { state: "not_set_up" } }
    throw error
  }
  const key = secret && secret.length >= 32 ? secret : null
  const reports: AnswerReport[] = []
  clubs.forEach((club, index) => {
    const clubCode = key ? alias(key, "club", club.id) : `club-${index + 1}`
    reports.push(...clubAnswerReports(club, clubCode, person => key ? alias(key, "reporter", club.id, person) : null))
  })
  const sorted = sortAnswerReports(reports)
  return { status: 200, body: { state: "ready", reports: sorted.reports, truncated: sorted.truncated || clubs.length >= REPORT_CLUB_LIMIT } }
}

export function supabasePilotReportsDb(c: SupabaseConfig): PilotReportsDb {
  const clubs = supabaseClubDb(c)
  return {
    async userFromToken(token) {
      const user = await clubs.userFromToken(token)
      return user ? { id: user.id, verifiedEmail: user.verifiedEmail ?? null } : null
    },
    async isPilotAdmin(userId) {
      const rows = await rest<{ user_id: string }[]>(c, `pilot_admins?select=user_id&user_id=${eq(userId)}`)
      return rows.length > 0
    },
    reportClubs: limit => rest<ReportSourceClub[]>(c, "clubs?select=id,name,is_test,feedback:state->feedback,"
      + "playbook_reports:state->playbook->reports,playbook_answers:state->playbook->answers,playbook_questions:state->playbook->questions"
      + `&order=created_at.asc&limit=${limit}`),
  }
}
