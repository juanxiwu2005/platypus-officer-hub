import { createHash } from "node:crypto"
import type { DemoState } from "../../src/data/types.ts"
import { reconcileReminderOutbox, reminderClubPass, type ReminderIntent, type ReminderIntentPayload, type ReminderOutboxRow } from "../../src/server/dailyReminders.ts"
import { assignmentEmailConfig, sendEmail } from "./assignmentEmail.mts"
import { rest, type SupabaseConfig } from "./supabase.mts"

/**
 * The daily reminder email job (owner decision, 2026-12-12; docs/reminders/DAILY_EMAIL.md). The scheduled function
 * netlify/functions/reminder-email.mts runs it every 15 minutes:
 *   1. each club: write back finished sends, record "Send automatically" emails that are due, and make one outbox intent per
 *      person and club day for each queued email whose send time has come (one version-checked write with its intents);
 *   2. send the claimed intents through Resend, with the outbox's lease, envelope fingerprint and idempotency key;
 *   3. each club that had a send: write the results back into its reminder record.
 * Off unless PLATYPUS_REMINDER_EMAIL=on. The Resend key, sender, site address, allowlist, daily cap and subject prefix are the
 * assignment email's variables (assignmentEmail.mts).
 *
 * Preview and production share one database, so each run handles one kind of club only (Juanxi 2026-12-12: "While testing on
 * Preview, mail goes only to my allowlisted addresses; in production that limit is removed"). With PLATYPUS_MAIL_ALLOWLIST set
 * (Preview), the job reads, claims, records and counts only test clubs (clubs.is_test) and mails only listed addresses. Without
 * it (production), it touches only clubs that are not test clubs. The database functions check the same scope again.
 */

export type ReminderMailConfig = NonNullable<ReturnType<typeof assignmentEmailConfig>>
type Delivery = Awaited<ReturnType<typeof sendEmail>>

/** The reminder job's own switch; every other setting and test limit is shared with the assignment email. */
export function reminderEmailConfig(env: (name: string) => string | undefined = name => process.env[name]): ReminderMailConfig | null {
  if (env("PLATYPUS_REMINDER_EMAIL") !== "on") return null
  return assignmentEmailConfig(name => name === "PLATYPUS_ASSIGNMENT_EMAIL" ? "on" : env(name))
}

/** True when this run is the Preview test run: an allowlist is set (even an empty one), so only test clubs are handled. */
export const testClubsOnly = (mail: Pick<ReminderMailConfig, "allowlist">) => mail.allowlist !== undefined

export interface ReminderClubRow { id: string; name: string; state: DemoState; version: number; timezone: string; is_test?: boolean }
export interface ReminderLease { club_id: string; intent_key: string; lease_token: string; attempts: number; envelope_fingerprint: string | null; payload: ReminderIntentPayload | null }

/**
 * Everything the job reads and writes. Supabase in production (supabaseReminderDb), an in-memory fake in tests. `testClubs` is
 * the run's scope (testClubsOnly): every write, claim and count is limited to clubs whose is_test equals it.
 */
export interface ReminderMailDb {
  clubIds(testClubs: boolean): Promise<{ id: string; is_test: boolean }[]>
  loadClub(clubId: string): Promise<ReminderClubRow | null>
  outbox(clubId: string, since: number): Promise<ReminderOutboxRow[]>
  /** Compare and swap with the club's version; `state` null keeps the club and only adds the intents. False when somebody saved first. */
  save(clubId: string, fromVersion: number, state: DemoState | null, name: string, intents: ReminderIntent[], testClubs: boolean): Promise<boolean>
  /** Emails of either kind the provider accepted since `since` for clubs in this scope, at most `limit` counted. */
  acceptedSince(since: number, limit: number, testClubs: boolean): Promise<number>
  claim(limit: number, testClubs: boolean): Promise<ReminderLease[]>
  prepare(lease: ReminderLease, fingerprint: string): Promise<boolean>
  finish(lease: ReminderLease, delivery: Delivery, retrySeconds: number | null): Promise<boolean>
}

const SAVE_ATTEMPTS = 4
const BATCH = 4
const DAY = 24 * 60 * 60 * 1000

export interface ReminderRunReport { clubs: number; queued: number; sent: number; failed: number; errors: number }

/** `now` is the job's clock for the club's day and time; `budgetMs` of real time bounds the run (scheduled functions stop at 30 seconds). */
export async function runReminderEmail(db: ReminderMailDb, mail: ReminderMailConfig, send: typeof fetch = fetch, now = Date.now(), budgetMs = 20_000): Promise<ReminderRunReport> {
  const deadline = Date.now() + budgetMs
  const report: ReminderRunReport = { clubs: 0, queued: 0, sent: 0, failed: 0, errors: 0 }
  const test = testClubsOnly(mail)
  const clubs = (await db.clubIds(test)).filter(club => club.is_test === test)
  for (const club of clubs) {
    if (Date.now() > deadline) break
    try {
      const queued = await passClub(db, club.id, test, mail, now)
      if (queued !== null) { report.clubs++; report.queued += queued }
    } catch { report.errors++ }
  }
  const touched = new Set<string>()
  for (let round = 0; round < 5 && Date.now() <= deadline; round++) {
    const limit = await capacity(db, mail, now)
    if (limit === 0) break
    const leases = await db.claim(limit, test)
    if (!leases.length) break
    const results = await Promise.allSettled(leases.map(lease => sendLease(db, mail, lease, send)))
    for (const [index, result] of results.entries()) {
      touched.add(leases[index]!.club_id)
      if (result.status === "rejected") report.errors++
      else if (result.value === "accepted") report.sent++
      else if (result.value === "failed") report.failed++
    }
  }
  for (const clubId of touched) {
    try { await writeBack(db, clubId, test, now) } catch { report.errors++ }
  }
  return report
}

/** One club's version-checked pass; returns how many intents it added, or null when the club could not be read or saved. */
async function passClub(db: ReminderMailDb, clubId: string, test: boolean, mail: ReminderMailConfig, now: number): Promise<number | null> {
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    const row = await db.loadClub(clubId)
    // A club marked or unmarked as a test club since the list was read belongs to the other environment's job.
    if (!row || (row.is_test === true) !== test) return null
    const outbox = await db.outbox(clubId, now - 3 * DAY)
    const result = await reminderClubPass({ state: row.state, timeZone: row.timezone, isTest: test,
      ...(mail.allowlist !== undefined ? { allowlist: mail.allowlist } : {}), origin: mail.origin, now, outbox })
    const changed = result.state !== row.state
    if (!changed && !result.intents.length) return 0
    if (await db.save(clubId, row.version, changed ? result.state : null, result.state.org.name.trim() || row.name, result.intents, test)) return result.intents.length
  }
  return null
}

/** Write the results of this run's sends back into the club's record. */
async function writeBack(db: ReminderMailDb, clubId: string, test: boolean, now: number): Promise<void> {
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    const row = await db.loadClub(clubId)
    if (!row || (row.is_test === true) !== test) return
    const next = reconcileReminderOutbox(row.state, await db.outbox(clubId, now - 3 * DAY))
    if (next === row.state || await db.save(clubId, row.version, next, next.org.name.trim() || row.name, [], test)) return
  }
}

/** How many more emails the daily cap allows in this round (at most a batch of four). Both kinds count toward one cap. */
async function capacity(db: ReminderMailDb, mail: ReminderMailConfig, now: number): Promise<number> {
  if (mail.dailyCap === undefined) return BATCH
  if (mail.dailyCap === 0) return 0
  return Math.max(0, Math.min(BATCH, mail.dailyCap - await db.acceptedSince(now - DAY, mail.dailyCap, testClubsOnly(mail))))
}

async function sendLease(db: ReminderMailDb, mail: ReminderMailConfig, lease: ReminderLease, send: typeof fetch): Promise<"accepted" | "failed" | "pending" | "lost"> {
  const payload = lease.payload
  let delivery: Delivery
  if (!payload || typeof payload.to !== "string" || typeof payload.subject !== "string" || typeof payload.text !== "string") {
    delivery = { outcome: "failed", error: "payload_invalid" }
  } else if (mail.allowlist && !mail.allowlist.includes(payload.to.trim().toLowerCase())) {
    delivery = { outcome: "failed", error: "not_on_test_allowlist" }
  } else {
    const subject = `${mail.subjectPrefix ? `${mail.subjectPrefix} ` : ""}${payload.subject}`.replace(/[\r\n]+/g, " ")
    const envelope = JSON.stringify({ from: mail.from, to: [payload.to], subject, text: payload.text })
    const fingerprint = createHash("sha256").update(envelope).digest("hex")
    if (lease.envelope_fingerprint && lease.envelope_fingerprint !== fingerprint) delivery = { outcome: "failed", error: "envelope_changed" }
    else {
      if (!await db.prepare(lease, fingerprint)) return "lost"
      delivery = await sendEmail(mail.key, `platypus/reminder/${lease.club_id}/${lease.intent_key}`, envelope, send)
    }
  }
  const retry = delivery.outcome === "pending" ? Math.max(delivery.retrySeconds ?? 0, 30 * 2 ** lease.attempts) : null
  return await db.finish(lease, delivery, retry) ? delivery.outcome : "lost"
}

/** The Supabase side, through migration 20261212020000_reminder_email_delivery.sql. */
export function supabaseReminderDb(c: SupabaseConfig): ReminderMailDb {
  const timeout = () => AbortSignal.timeout(4_500)
  const rpc = <T,>(name: string, body: object) => rest<T>(c, `rpc/${name}`, { method: "POST", body: JSON.stringify(body), signal: timeout() })
  const id = (lease: ReminderLease) => ({ p_club: lease.club_id, p_intent: lease.intent_key, p_lease: lease.lease_token })
  const iso = (ms: number) => encodeURIComponent(new Date(ms).toISOString())
  return {
    async clubIds(testClubs) {
      const rows = await rest<{ id: string; is_test: boolean | null }[]>(c, `clubs?select=id,is_test&is_test=is.${testClubs}&order=id.asc&limit=1000`, { signal: timeout() })
      return rows.map(row => ({ id: row.id, is_test: row.is_test === true }))
    },
    loadClub: clubId => rpc<ReminderClubRow | null>("club_workspace_by_id", { p_club: clubId }),
    outbox: (clubId, since) => rest<ReminderOutboxRow[]>(c,
      `notification_outbox?select=intent_key,status,last_error,email_key:payload->>emailKey&club_id=eq.${encodeURIComponent(clubId)}&kind=eq.reminder_digest&created_at=gte.${iso(since)}&limit=500`,
      { signal: timeout() }),
    async save(clubId, fromVersion, state, name, intents, testClubs) {
      const version = await rpc<number | null>("save_reminder_mail", { p_club: clubId, p_from: fromVersion, p_state: state, p_name: name.slice(0, 200), p_intents: intents, p_test: testClubs })
      return typeof version === "number"
    },
    async acceptedSince(since, limit, testClubs) {
      const count = await rpc<number | null>("reminder_mail_sent_count", { p_since: new Date(since).toISOString(), p_limit: limit, p_test: testClubs })
      // An unreadable count is read as the cap reached, so the job never sends past it.
      return typeof count === "number" ? count : limit
    },
    claim: (limit, testClubs) => rpc<ReminderLease[]>("claim_reminder_mail", { p_limit: limit, p_test: testClubs }),
    prepare: (lease, fingerprint) => rpc<boolean>("prepare_reminder_mail", { ...id(lease), p_fingerprint: fingerprint }),
    finish: (lease, delivery, retrySeconds) => rpc<boolean>("finish_reminder_mail", {
      ...id(lease), p_outcome: delivery.outcome, p_provider_id: delivery.outcome === "accepted" ? delivery.id : null,
      p_error: delivery.outcome === "accepted" ? null : delivery.error, p_retry_seconds: retrySeconds,
    }),
  }
}
