import { createHash } from "node:crypto"
import { dateIn } from "../../src/lib/clubDate.ts"
import { planTaskPath } from "../../src/reminders/planEntry.ts"
import { reminderAddress } from "./mailRecipient.mts"
import { rest, supabaseClubDb, type SupabaseConfig } from "./supabase.mts"

/**
 * Test-phase limits, each set only by its own Netlify variable and removed by deleting that variable (owner decision,
 * 2026-12-11): `allowlist` sends only to the listed addresses, `dailyCap` stops claiming work after that many accepted emails
 * in the last 24 hours, and `subjectPrefix` marks the subject line.
 */
export interface MailConfig { key: string; from: string; origin: string; allowlist?: string[]; dailyCap?: number; subjectPrefix?: string }
interface Lease { club_id: string; intent_key: string; lease_token: string; attempts: number; envelope_fingerprint: string | null }
export interface Recipient {
  address: string; taskId: string; eventId: string | null
  recipientName?: string; senderName?: string; taskTitle?: string; deadline?: string; eventName?: string; clubName?: string
}
type Delivery = { outcome: "accepted"; id: string } | { outcome: "failed" | "pending"; error: string; retrySeconds?: number }

export function assignmentEmailConfig(env: (name: string) => string | undefined = name => process.env[name]): MailConfig | null {
  return mailConfig("PLATYPUS_ASSIGNMENT_EMAIL", env)
}

export function mailConfig(flag: string, env: (name: string) => string | undefined = name => process.env[name]): MailConfig | null {
  if (env(flag) !== "on") return null
  const key = env("RESEND_API_KEY")?.trim()
  const from = env("PLATYPUS_MAIL_FROM")?.trim()
  if (!key || !from || from.length > 254 || /[\r\n]/.test(from)) return null
  let origin: string
  try {
    const url = new URL(env("PLATYPUS_MAIL_ORIGIN") ?? "")
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null
    origin = url.origin
    // Production links must open production: a Preview origin saved for every context fails closed instead of sending
    // production members to the Preview build, which shares the database.
    const site = env("URL")?.trim()
    if (env("CONTEXT") === "production" && site && origin !== new URL(site).origin) return null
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
export async function mailCapacity(db: SupabaseConfig, mail: MailConfig, now: number): Promise<number> {
  if (mail.dailyCap === undefined) return 4
  if (mail.dailyCap === 0) return 0
  const since = encodeURIComponent(new Date(now - 24 * 60 * 60 * 1000).toISOString())
  const sent = await rest<unknown[]>(db,
    `notification_outbox?select=intent_key&status=in.(accepted,delivered)&finished_at=gte.${since}&limit=${mail.dailyCap}`,
    { signal: AbortSignal.timeout(4_500) })
  return Math.max(0, Math.min(4, mail.dailyCap - sent.length))
}

export async function runAssignmentQueue(db: SupabaseConfig, mail: MailConfig, send: typeof fetch = fetch, now = Date.now()) {
  const limit = await mailCapacity(db, mail, now)
  if (limit === 0) return []
  const rpc = <T,>(name: string, body: object) => rest<T>(db, `rpc/${name}`, {
    method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(4_500),
  })
  const leases = await rpc<Lease[]>("claim_assignment_mail", { p_limit: limit })
  const useDailyReminders = mailConfig("PLATYPUS_REMINDER_EMAIL") !== null
  const clubs = supabaseClubDb(db, { assembledStorage: true, testTools: true })
  return Promise.allSettled(leases.map(async lease => {
    const id = { p_club: lease.club_id, p_intent: lease.intent_key, p_lease: lease.lease_token }
    const dailyReminders = useDailyReminders && await rpc<boolean>("uses_daily_reminder_mail", { p_club: lease.club_id })
    const recipient = dailyReminders ? null : await rpc<Recipient | null>("assignment_mail_recipient", id)
    // The task owner's own setup and email consent decide, exactly as for daily reminders, so withdrawing consent in My
    // preferences also stops assignment emails.
    const club = recipient ? await clubs.loadClub(lease.club_id) : null
    const ownerId = club?.state.nodes.find(node => node.id === recipient?.taskId)?.ownerId
    const owner = ownerId ? club?.state.people.find(person => person.id === ownerId) : undefined
    const checked = recipient && club && owner ? reminderAddress(owner, recipient.address, dateIn(club.timezone, now), mail) : null
    let delivery: Delivery
    if (dailyReminders) delivery = { outcome: "failed", error: "managed_by_daily_reminders" }
    else if (!recipient || !checked) delivery = { outcome: "failed", error: "recipient_unavailable" }
    else if ("skip" in checked) delivery = { outcome: "failed", error: checked.skip }
    else {
      const href = `${mail.origin}/#${planTaskPath(recipient.eventId, recipient.taskId)}`
      const copy = assignmentEmailCopy(recipient, href, assignmentEmailVariant(lease.club_id, lease.intent_key))
      const envelope = JSON.stringify({
        from: mail.from, to: [checked.address], subject: `${mail.subjectPrefix ? `${mail.subjectPrefix} ` : ""}${copy.subject}`,
        text: copy.text,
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

export async function sendEmail(key: string, idempotency: string, envelope: string, send: typeof fetch): Promise<Delivery> {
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

/**
 * Warm, rotating assignment copy (owner decision, 2026-12-11 America/Phoenix): presidents asked for emails that read like the
 * club encouraging a member and finishing the work together. Each email uses one of four versions, chosen from its club and
 * intent so a retry keeps the same envelope. Every detail is optional and falls back to generic wording.
 */
export const ASSIGNMENT_EMAIL_VARIANTS = 4

export function assignmentEmailVariant(clubId: string, intentKey: string): number {
  return createHash("sha256").update(`${clubId}/${intentKey}`).digest()[0] % ASSIGNMENT_EMAIL_VARIANTS
}

const clean = (value: string | undefined, max: number) => {
  const text = (value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()
  return text ? (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text) : null
}
const firstName = (value: string | undefined) => clean(value, 60)?.split(" ")[0] ?? null
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const dueLabel = (value: string | undefined) => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value ?? "")
  const month = match ? Number(match[2]) : 0, day = match ? Number(match[3]) : 0
  return match && month >= 1 && month <= 12 && day >= 1 && day <= 31 ? `${MONTHS[month - 1]} ${day}` : null
}

export function assignmentEmailCopy(recipient: Recipient, href: string, variant: number): { subject: string; text: string } {
  const first = firstName(recipient.recipientName), sender = firstName(recipient.senderName)
  const task = clean(recipient.taskTitle, 80), event = clean(recipient.eventName, 80), due = dueLabel(recipient.deadline)
  const club = clean(recipient.clubName, 80)
  const hi = `Hi ${first ?? "there"},`, signOff = club ?? "Your officer team"
  const quoted = task ? `"${task}"` : "a new task", forEvent = event ? ` for ${event}` : ""
  const lines = (subject: string, ...body: (string | null)[]) =>
    ({ subject, text: body.filter((line): line is string => line !== null).join("\n\n") })
  switch (((variant % ASSIGNMENT_EMAIL_VARIANTS) + ASSIGNMENT_EMAIL_VARIANTS) % ASSIGNMENT_EMAIL_VARIANTS) {
    case 0: return lines(
      `${sender ? `${sender} picked you` : "You've been picked"} for ${event ?? "a new task"}`,
      hi,
      `${sender ?? "Your team"} just asked you to take on ${quoted}${forEvent}.${due ? ` It's due ${due}.` : ""}`,
      `Pieces like this are how ${club ?? "our club"} pulls off great events, and we're really glad you're on it.`,
      `Open your task: ${href}`,
      `Go team,\n${signOff}`)
    case 1: return lines(
      event ? `A new piece of ${event} is yours` : "A new task is yours",
      hi,
      `Good news: you've got a new task${forEvent}.`,
      task ? `${task}${due ? `, due ${due}` : ""}.` : due ? `It's due ${due}.` : null,
      "If anything is unclear, leave a note on the task and the team will jump in.",
      `See the details: ${href}`,
      `Thanks for building this with us,\n${signOff}`)
    case 2: return lines(
      task ? `Let's get "${task}" done together` : "Let's get this done together",
      `Hey ${first ?? "there"},`,
      `${event ? `${club ?? "The club"} is getting ${event} ready, and ${sender ?? "the team"}` : sender ?? "The team"} asked you to take on ${quoted}${due ? ` (due ${due})` : ""}.`,
      "You're not doing it alone. The officer team can see progress in Platypus and help along the way.",
      `Start here: ${href}`,
      `See you there,\n${signOff}`)
    default: return lines(
      event ? `Your next step for ${event}` : "Your next step in Platypus",
      hi,
      `Here's your next step${forEvent}: ${task ?? "a new task"}.`,
      due ? `It's due ${due}${sender ? `, and ${sender} is the one to ask if you have questions` : ""}.`
        : sender ? `${sender} is the one to ask if you have questions.` : null,
      "Small steps like this add up to great events. Thank you for being part of it.",
      `Open in Platypus: ${href}`,
      `Cheers,\n${signOff}`)
  }
}
