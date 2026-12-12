import { createHmac, timingSafeEqual } from "node:crypto"
import { MAIL_REF, type EmailEventRow, type EmailEventType, type SentEmail, type UsageDb, type UsageMode } from "./contract.ts"

/**
 * Resend webhook (POST /api/resend-webhook): delivery, open, click, bounce and complaint events for assignment emails, matched
 * to the `sent` row the mail queue stored (usage tracking, docs/usage-tracking/PLAN.md). Server-only (node:crypto).
 *
 * Resend signs every webhook with Svix: the signed content is `${svix-id}.${svix-timestamp}.${raw body}`, the key is the
 * base64 part of the endpoint secret after "whsec_", the signature is base64 HMAC-SHA256, and `svix-signature` holds
 * space-separated "v1,<signature>" entries of which any may match. Timestamps more than five minutes away are refused.
 * Nothing in the payload is stored beyond ids, the event type and its time: click URLs, IP addresses and user agents are dropped.
 */

export const SVIX_TOLERANCE_SECONDS = 5 * 60

type HeaderSource = Headers | Record<string, string | null | undefined>

function header(headers: HeaderSource, name: string): string | null {
  if (headers instanceof Headers) return headers.get(name)
  const key = Object.keys(headers).find(candidate => candidate.toLowerCase() === name)
  const value = key === undefined ? undefined : headers[key]
  return typeof value === "string" ? value : null
}

export function verifySvix(secret: string, headers: HeaderSource, rawBody: string, nowMs: number): boolean {
  const id = header(headers, "svix-id")?.trim()
  const timestamp = header(headers, "svix-timestamp")?.trim()
  const signatures = header(headers, "svix-signature")
  if (!id || id.length > 200 || !timestamp || !/^[0-9]{1,12}$/.test(timestamp) || !signatures || signatures.length > 4_000) return false
  if (Math.abs(Math.floor(nowMs / 1000) - Number(timestamp)) > SVIX_TOLERANCE_SECONDS) return false
  const encodedKey = secret.trim().replace(/^whsec_/, "")
  if (!encodedKey || !/^[A-Za-z0-9+/]+={0,2}$/.test(encodedKey)) return false
  const key = Buffer.from(encodedKey, "base64")
  if (key.length === 0) return false
  const expected = Buffer.from(createHmac("sha256", key).update(`${id}.${timestamp}.${rawBody}`).digest("base64"))
  let matched = false
  for (const entry of signatures.split(" ")) {
    const comma = entry.indexOf(",")
    if (comma < 0 || entry.slice(0, comma) !== "v1") continue
    const given = Buffer.from(entry.slice(comma + 1))
    // Compare every entry in constant time; lengths differ only for malformed entries, which carry no secret.
    if (given.length === expected.length && timingSafeEqual(given, expected)) matched = true
  }
  return matched
}

const EVENT_TYPES: Record<string, Exclude<EmailEventType, "sent" | "landed">> = {
  "email.delivered": "delivered",
  "email.delivery_delayed": "delivery_delayed",
  "email.opened": "opened",
  "email.clicked": "clicked",
  "email.bounced": "bounced",
  "email.complained": "complained",
}

type Reply = { status: number; body: Record<string, unknown> }
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value)

/** Resend sends tags as a { name: value } object; older payloads and the send API use [{ name, value }]. Accept both. */
function tagValue(tags: unknown, name: string): string | null {
  if (Array.isArray(tags)) {
    const tag = tags.find(entry => isObject(entry) && entry.name === name)
    return isObject(tag) && typeof tag.value === "string" ? tag.value : null
  }
  if (isObject(tags) && typeof tags[name] === "string") return tags[name] as string
  return null
}

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/
/** The first candidate that is a valid ISO time, else the time the webhook arrived. */
function eventTime(candidates: unknown[], now: number): string {
  for (const value of candidates) {
    if (typeof value !== "string" || !ISO_TIME.test(value)) continue
    const time = Date.parse(value)
    if (Number.isFinite(time)) return new Date(time).toISOString()
  }
  return new Date(now).toISOString()
}

function linkKind(link: unknown, origin: string | null): "task" | "other" {
  if (!origin || typeof link !== "string") return "other"
  try { return new URL(link).origin === origin ? "task" : "other" } catch { return "other" }
}

export async function handleResendWebhook(
  request: { headers: HeaderSource; rawBody: string; now: number },
  db: UsageDb, mode: UsageMode, secret: string | null, origin: string | null,
): Promise<Reply> {
  if (!secret) return { status: 503, body: { ok: false, error: "not_configured" } }
  if (!verifySvix(secret, request.headers, request.rawBody, request.now)) return { status: 401, body: { ok: false, error: "invalid_signature" } }
  let payload: unknown
  try { payload = JSON.parse(request.rawBody) } catch { return { status: 400, body: { ok: false, error: "invalid_payload" } } }
  if (!isObject(payload)) return { status: 400, body: { ok: false, error: "invalid_payload" } }
  const type = typeof payload.type === "string" ? EVENT_TYPES[payload.type] : undefined
  if (!type) return { status: 200, body: { ok: true, ignored: true } }
  if (mode === "off") return { status: 200, body: { ok: true, recorded: false } }
  const data = isObject(payload.data) ? payload.data : {}
  const emailId = typeof data.email_id === "string" && data.email_id && data.email_id.length <= 100 ? data.email_id : null
  const tagRef = tagValue(data.tags, "ref")
  const ref = tagRef && MAIL_REF.test(tagRef) ? tagRef : null
  try {
    let sent: SentEmail | null = emailId ? await db.sentEmailByProvider(emailId) : null
    if (!sent && ref) sent = await db.sentEmailByRef(ref)
    if (!sent) return { status: 200, body: { ok: true, matched: false } }
    const click = type === "clicked" && isObject(data.click) ? data.click : null
    const row: EmailEventRow = {
      type, ref: sent.ref, provider_id: emailId ?? sent.provider_id, club_id: sent.club_id, intent_key: sent.intent_key,
      recipient_id: sent.recipient_id, task_id: sent.task_id, svix_id: header(request.headers, "svix-id")?.trim() ?? null,
      link_kind: type === "clicked" ? linkKind(click?.link, origin) : null,
      occurred_at: eventTime(type === "clicked" ? [click?.timestamp, payload.created_at] : [payload.created_at], request.now),
    }
    const outcome = await db.insertEmailEvent(row, mode)
    return { status: 200, body: { ok: true, matched: true, ...(outcome === "duplicate" ? { duplicate: true } : outcome === "skipped" ? { recorded: false } : {}) } }
  } catch {
    return { status: 500, body: { ok: false, error: "server_error" } }
  }
}
