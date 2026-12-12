import { createHash } from "node:crypto"
import type { DemoState } from "../../data/types"
import { EXPORT_KINDS, EXPORT_ROW_LIMIT, type AdminQuery, type ExportKind, type UsageDb } from "./contract"

/**
 * /api/admin/usage: the platform owner's usage view (docs/usage-tracking/PLAN.md).
 *   GET ?view=me                                         { ok, admin: true, email } for a platform admin
 *   GET ?view=summary&from=&to=&test=1&club=<uuid>       AdminSummary (dates are America/Phoenix days, both inclusive)
 *   GET ?view=export&kind=events|sessions|emails|tasks   CSV download with the same filters
 * Everyone who is not a platform admin gets 403 not_admin and learns nothing else. Exports replace account and member ids with
 * salted pseudonyms; club ids stay so rows can be grouped by club.
 */

export interface AdminClub { id: string; name: string; is_test: boolean }
export type AdminDb = UsageDb & {
  /** The club's current saved state (null when the club is gone). Needed only for the tasks export. */
  loadClubState?(clubId: string): Promise<DemoState | null>
  /** Clubs to include in the tasks export when no club is chosen. */
  clubIds?(includeTest: boolean): Promise<AdminClub[]>
}
export interface AdminRequest { token: string | null; query: URLSearchParams; now: number }
export type AdminReply =
  | { kind: "json"; status: number; body: Record<string, unknown> }
  | { kind: "csv"; status: 200; text: string; headers: Record<string, string> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const DAY = /^\d{4}-\d{2}-\d{2}$/
const DAY_MS = 86_400_000
/** America/Phoenix keeps UTC-7 all year (no daylight saving time), so a Phoenix day starts at 07:00 UTC. */
const PHOENIX_OFFSET_MS = 7 * 3_600_000
export const DEFAULT_RANGE_DAYS = 28
export const MAX_RANGE_DAYS = 400
const PAGE = 5_000

const failed = (status: number, reason: string, message: string): AdminReply => ({ kind: "json", status, body: { ok: false, reason, message } })
const ok = (body: Record<string, unknown>): AdminReply => ({ kind: "json", status: 200, body: { ok: true, ...body } })

/** The America/Phoenix calendar day of an instant. */
export const phoenixDay = (ms: number) => new Date(ms - PHOENIX_OFFSET_MS).toISOString().slice(0, 10)
const dayStart = (day: string) => Date.parse(`${day}T00:00:00.000Z`) + PHOENIX_OFFSET_MS
const validDay = (day: string) => DAY.test(day) && new Date(`${day}T00:00:00.000Z`).toISOString().slice(0, 10) === day

export type RangeResult = { ok: true; fromDay: string; toDay: string; from: string; to: string } | { ok: false; message: string }

/**
 * Read `from` and `to` (YYYY-MM-DD, America/Phoenix, both inclusive). Missing values default to the last 28 days ending today.
 * The ISO range runs from the start of `from` to the start of the day after `to` (end exclusive).
 */
export function parseRange(query: URLSearchParams, now: number): RangeResult {
  const today = phoenixDay(now)
  const rawTo = query.get("to") || today
  if (!validDay(rawTo)) return { ok: false, message: "Use dates like 2026-12-01." }
  const rawFrom = query.get("from") || phoenixDay(dayStart(rawTo) - (DEFAULT_RANGE_DAYS - 1) * DAY_MS)
  if (!validDay(rawFrom)) return { ok: false, message: "Use dates like 2026-12-01." }
  const days = Math.round((dayStart(rawTo) - dayStart(rawFrom)) / DAY_MS) + 1
  if (days < 1) return { ok: false, message: "The start date must be on or before the end date." }
  if (days > MAX_RANGE_DAYS) return { ok: false, message: `Choose at most ${MAX_RANGE_DAYS} days.` }
  return {
    ok: true, fromDay: rawFrom, toDay: rawTo,
    from: new Date(dayStart(rawFrom)).toISOString(), to: new Date(dayStart(rawTo) + DAY_MS).toISOString(),
  }
}

const hash12 = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 12)
/** Stable per salt: the same account always maps to the same pseudonym, and the raw id cannot be read back without the salt. */
export const userPseudonym = (salt: string, userId: string) => `u_${hash12(salt + userId)}`
/** Club person ids are only unique inside a club, so the club id is part of the input. */
export const personPseudonym = (salt: string, clubId: string, personId: string) => `p_${hash12(salt + clubId + personId)}`

type Cell = string | number | boolean | null | undefined | object

/** One CSV cell: RFC 4180 quoting, with spreadsheet formula injection neutralized by a leading apostrophe. */
export function csvCell(value: Cell): string {
  if (value === null || value === undefined) return ""
  let text = typeof value === "object" ? JSON.stringify(value) : String(value)
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/** CSV text with a header row; columns in first-seen order across the rows. Lines end with CRLF (RFC 4180). */
export function toCsv(rows: Record<string, Cell>[], columns?: string[]): string {
  const cols = columns ?? [...new Set(rows.flatMap(r => Object.keys(r)))]
  if (!cols.length) return ""
  return [cols.map(csvCell).join(","), ...rows.map(r => cols.map(c => csvCell(r[c])).join(","))].join("\r\n") + "\r\n"
}

const PERSON_KEYS = ["person_id", "recipient_id"]
/** Replace account and member ids with pseudonyms; drop any email address column. club_id is kept. */
export function pseudonymizeRow(row: Record<string, Cell>, salt: string): Record<string, Cell> {
  const out: Record<string, Cell> = {}
  const club = typeof row.club_id === "string" ? row.club_id : ""
  for (const [key, value] of Object.entries(row)) {
    if (/email/i.test(key) && !/^email_/.test(key)) continue
    if (key === "user_id" && typeof value === "string" && value) out[key] = userPseudonym(salt, value)
    else if (PERSON_KEYS.includes(key) && typeof value === "string" && value) out[key] = personPseudonym(salt, club, value)
    else out[key] = value
  }
  return out
}

export const TASK_COLUMNS = ["club_id", "task_id", "title", "status", "template_id", "step_key", "owner", "created_on", "assigned_on", "completed_on", "club_deadline"]

/**
 * One row per task node of a club's current state. Titles are the club's own task names: the platform owner, who runs the
 * service, is allowed to see them (owner decision, docs/usage-tracking/PLAN.md); owners are still pseudonymized.
 */
export function taskRows(clubId: string, state: DemoState, salt: string): Record<string, Cell>[] {
  return (state.nodes ?? []).map(n => ({
    club_id: clubId,
    task_id: n.id,
    title: n.title,
    status: n.status,
    template_id: n.workflowSource?.templateId ?? null,
    step_key: n.stepKey ?? n.workflowSource?.templateStepId ?? null,
    owner: n.ownerId ? personPseudonym(salt, clubId, n.ownerId) : null,
    created_on: n.createdOn ?? null,
    assigned_on: n.assignedOn ?? null,
    completed_on: n.completedOn ?? null,
    // clubDeadline is the rule engine's effective date (it already applies a person's override).
    club_deadline: n.clubDeadline ?? n.clubDeadlineOverride ?? null,
  }))
}

async function exportRows(kind: ExportKind, q: AdminQuery, db: AdminDb, salt: string): Promise<{ rows: Record<string, Cell>[]; truncated: boolean; columns?: string[] }> {
  const rows: Record<string, Cell>[] = []
  if (kind === "tasks") {
    if (!db.loadClubState) return { rows, truncated: false, columns: TASK_COLUMNS }
    const ids = q.clubId ? [q.clubId] : (await db.clubIds?.(q.includeTest) ?? []).map(c => c.id)
    for (const id of ids) {
      const state = await db.loadClubState(id)
      if (!state) continue
      rows.push(...taskRows(id, state, salt))
      if (rows.length > EXPORT_ROW_LIMIT) return { rows: rows.slice(0, EXPORT_ROW_LIMIT), truncated: true, columns: TASK_COLUMNS }
    }
    return { rows, truncated: false, columns: TASK_COLUMNS }
  }
  let after: string | null = null
  for (;;) {
    const page = await db.exportRows(kind, q, after, Math.min(PAGE, EXPORT_ROW_LIMIT - rows.length))
    rows.push(...page.rows.map(r => pseudonymizeRow(r, salt)))
    if (!page.next || !page.rows.length) return { rows, truncated: false }
    if (rows.length >= EXPORT_ROW_LIMIT) return { rows: rows.slice(0, EXPORT_ROW_LIMIT), truncated: true }
    after = page.next
  }
}

export async function handleAdminUsage(req: AdminRequest, db: AdminDb, opts: { salt: string }): Promise<AdminReply> {
  const user = req.token ? await db.userFromToken(req.token) : null
  if (!user) return failed(401, "signin", "Sign in first.")
  if (!await db.isPlatformAdmin(user.id)) return failed(403, "not_admin", "This page is only for the Platypus admin.")

  const view = req.query.get("view") ?? "summary"
  if (view === "me") return ok({ admin: true, email: user.email })
  if (view !== "summary" && view !== "export") return failed(400, "invalid", "Unknown view.")

  const range = parseRange(req.query, req.now)
  if (!range.ok) return failed(400, "invalid", range.message)
  const club = req.query.get("club") || null
  if (club && !UUID.test(club)) return failed(400, "invalid", "Choose a club.")
  const q: AdminQuery = { from: range.from, to: range.to, includeTest: req.query.get("test") === "1", clubId: club }

  if (view === "summary") return ok({ summary: await db.adminSummary(q) })

  const kind = req.query.get("kind") as ExportKind | null
  if (!kind || !(EXPORT_KINDS as readonly string[]).includes(kind)) return failed(400, "invalid", "Choose events, sessions, emails or tasks.")
  const result = await exportRows(kind, q, db, opts.salt)
  const filename = `platypus-usage-${kind}-${range.fromDay}_${range.toDay}.csv`
  return {
    kind: "csv", status: 200, text: toCsv(result.rows, result.columns),
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
      ...(result.truncated ? { "x-truncated": "1" } : {}),
    },
  }
}
