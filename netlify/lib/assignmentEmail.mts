import { createHash } from "node:crypto"
import { planTaskPath } from "../../src/reminders/planEntry.ts"
import { rest, type SupabaseConfig } from "./supabase.mts"

interface MailConfig { key: string; from: string; origin: string }
interface Lease { club_id: string; intent_key: string; lease_token: string; attempts: number; envelope_fingerprint: string | null }
interface Recipient { address: string; taskId: string; eventId: string | null }
type Delivery = { outcome: "accepted"; id: string } | { outcome: "failed" | "pending"; error: string; retrySeconds?: number }

export function assignmentEmailConfig(env: (name: string) => string | undefined = name => process.env[name]): MailConfig | null {
  if (env("PLATYPUS_ASSIGNMENT_EMAIL") !== "on") return null
  const key = env("RESEND_API_KEY")?.trim()
  const from = env("PLATYPUS_MAIL_FROM")?.trim()
  if (!key || !from || from.length > 254 || /[\r\n]/.test(from)) return null
  try {
    const url = new URL(env("PLATYPUS_MAIL_ORIGIN") ?? "")
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null
    return { key, from, origin: url.origin }
  } catch { return null }
}

export async function runAssignmentQueue(db: SupabaseConfig, mail: MailConfig, send: typeof fetch = fetch) {
  const rpc = <T,>(name: string, body: object) => rest<T>(db, `rpc/${name}`, {
    method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(4_500),
  })
  const leases = await rpc<Lease[]>("claim_assignment_mail", { p_limit: 4 })
  return Promise.allSettled(leases.map(async lease => {
    const id = { p_club: lease.club_id, p_intent: lease.intent_key, p_lease: lease.lease_token }
    const recipient = await rpc<Recipient | null>("assignment_mail_recipient", id)
    let delivery: Delivery
    if (!recipient) delivery = { outcome: "failed", error: "recipient_unavailable" }
    else {
      const href = `${mail.origin}/#${planTaskPath(recipient.eventId, recipient.taskId)}`
      const envelope = JSON.stringify({
        from: mail.from, to: [recipient.address], subject: "You have a new task in Platypus",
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
