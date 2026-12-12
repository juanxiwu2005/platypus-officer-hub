import { createHash } from "node:crypto"
import { planTaskPath } from "../../src/reminders/planEntry.ts"
import { rest, type SupabaseConfig } from "./supabase.mts"

/**
 * Test-phase limits, each set only by its own Netlify variable and removed by deleting that variable (owner decision,
 * 2026-12-11): `allowlist` sends only to the listed addresses, `dailyCap` stops claiming work after that many accepted emails
 * in the last 24 hours, and `subjectPrefix` marks the subject line.
 */
interface MailConfig { key: string; from: string; origin: string; allowlist?: string[]; dailyCap?: number; subjectPrefix?: string }
interface Lease { club_id: string; intent_key: string; lease_token: string; attempts: number; envelope_fingerprint: string | null }
interface Recipient { address: string; taskId: string; eventId: string | null }
type Delivery = { outcome: "accepted"; id: string } | { outcome: "failed" | "pending"; error: string; retrySeconds?: number }

export function assignmentEmailConfig(env: (name: string) => string | undefined = name => process.env[name]): MailConfig | null {
  if (env("PLATYPUS_ASSIGNMENT_EMAIL") !== "on") return null
  const key = env("RESEND_API_KEY")?.trim()
  const from = env("PLATYPUS_MAIL_FROM")?.trim()
  if (!key || !from || from.length > 254 || /[\r\n]/.test(from)) return null
  let origin: string
  try {
    const url = new URL(env("PLATYPUS_MAIL_ORIGIN") ?? "")
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null
    origin = url.origin
  } catch { return null }
  const config: MailConfig = { key, from, origin }
  // A test limit that is set but unreadable pauses the worker instead of sending without it.
  const allowlist = env("PLATYPUS_MAIL_ALLOWLIST")
  if (allowlist !== undefined) {
    config.allowlist = allowlist.split(/[\s,;]+/).map(address => address.trim().toLowerCase()).filter(Boolean)
    if (config.allowlist.some(address => !/^[^@\s]+@[^@\s]+$/.test(address))) return null
  }
  const cap = env("PLATYPUS_MAIL_DAILY_CAP")?.trim()
  if (cap !== undefined) {
    if (!/^[0-9]{1,5}$/.test(cap)) return null
    config.dailyCap = Number(cap)
  }
  const prefix = env("PLATYPUS_MAIL_SUBJECT_PREFIX")?.trim()
  if (prefix !== undefined && prefix !== "") {
    if (prefix.length > 40 || /[\r\n]/.test(prefix)) return null
    config.subjectPrefix = prefix
  }
  return config
}

/** How many more emails the daily cap allows in this run (at most the usual batch of four). */
async function capacity(db: SupabaseConfig, mail: MailConfig, now: number): Promise<number> {
  if (mail.dailyCap === undefined) return 4
  if (mail.dailyCap === 0) return 0
  const since = encodeURIComponent(new Date(now - 24 * 60 * 60 * 1000).toISOString())
  const sent = await rest<unknown[]>(db,
    `notification_outbox?select=intent_key&kind=eq.task_assigned&status=in.(accepted,delivered)&finished_at=gte.${since}&limit=${mail.dailyCap}`,
    { signal: AbortSignal.timeout(4_500) })
  return Math.max(0, Math.min(4, mail.dailyCap - sent.length))
}

export async function runAssignmentQueue(db: SupabaseConfig, mail: MailConfig, send: typeof fetch = fetch, now = Date.now()) {
  const limit = await capacity(db, mail, now)
  if (limit === 0) return []
  const rpc = <T,>(name: string, body: object) => rest<T>(db, `rpc/${name}`, {
    method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(4_500),
  })
  const leases = await rpc<Lease[]>("claim_assignment_mail", { p_limit: limit })
  return Promise.allSettled(leases.map(async lease => {
    const id = { p_club: lease.club_id, p_intent: lease.intent_key, p_lease: lease.lease_token }
    const recipient = await rpc<Recipient | null>("assignment_mail_recipient", id)
    let delivery: Delivery
    if (!recipient) delivery = { outcome: "failed", error: "recipient_unavailable" }
    else if (mail.allowlist && !mail.allowlist.includes(recipient.address.trim().toLowerCase())) {
      delivery = { outcome: "failed", error: "not_on_test_allowlist" }
    } else {
      const href = `${mail.origin}/#${planTaskPath(recipient.eventId, recipient.taskId)}`
      const envelope = JSON.stringify({
        from: mail.from, to: [recipient.address], subject: `${mail.subjectPrefix ? `${mail.subjectPrefix} ` : ""}You have a new task in Platypus`,
        text: `A teammate assigned you a new task in Platypus. Sign in to review the assignment.\n\n${href}`,
      })
      const fingerprint = createHash("sha256").update(envelope).digest("hex")
      if (lease.envelope_fingerprint && lease.envelope_fingerprint !== fingerprint) {
        delivery = { outcome: "failed", error: "envelope_changed" }
      } else {
        const prepared = await rpc<boolean>("prepare_assignment_mail", { ...id, p_fingerprint: fingerprint })
        if (!prepared) return false
        delivery = await sendEmail(mail.key, `platypus/assignment/${lease.club_id}/${lease.intent_key}`, envelope, send)
      }
    }
    return rpc<boolean>("finish_assignment_mail", {
      ...id, p_outcome: delivery.outcome, p_provider_id: delivery.outcome === "accepted" ? delivery.id : null,
      p_error: delivery.outcome === "accepted" ? null : delivery.error,
      p_retry_seconds: delivery.outcome === "pending" ? Math.max(delivery.retrySeconds ?? 0, 30 * 2 ** lease.attempts) : null,
    })
  }))
}

async function sendEmail(key: string, idempotency: string, envelope: string, send: typeof fetch): Promise<Delivery> {
  try {
    const response = await send("https://api.resend.com/emails", {
      method: "POST", body: envelope, signal: AbortSignal.timeout(5_000),
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json", "idempotency-key": idempotency },
    })
    const result = await response.json().catch(() => null) as { id?: unknown; name?: unknown } | null
    if (response.ok && typeof result?.id === "string" && result.id) return { outcome: "accepted", id: result.id }
    const retryAfter = Number(response.headers.get("retry-after"))
    if (response.ok || response.status === 429 || response.status >= 500 || result?.name === "concurrent_idempotent_requests") {
      return { outcome: "pending", error: "provider_retry", ...(retryAfter > 0 && Number.isFinite(retryAfter) ? { retrySeconds: Math.ceil(retryAfter) } : {}) }
    }
    return { outcome: "failed", error: "provider_rejected" }
  } catch { return { outcome: "pending", error: "provider_unreachable" } }
}
