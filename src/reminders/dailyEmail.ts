import type { DemoState, Person } from "../data/types"
import type { ReminderDelivery, ReminderNotSentReason, ReminderOutcome, ReminderRuntime } from "./contracts"
import { isReminderRuntime } from "./runtime"

/**
 * The daily reminder email (owner decision, 2026-12-12; docs/reminders/DAILY_EMAIL.md). Pure rules shared by the app and the
 * server's reminder job: when a person's email goes out, which roster addresses are real, which recorded emails still wait to
 * be sent, and how a result is written back. No network, no clock of its own.
 */

/** When a person's one daily reminder email goes out: Person.remindAt, which onboarding and My preferences › Schedule set. */
export type ReminderTime = Person["remindAt"]
/** Club-local send times, in minutes after midnight: 8:00 for morning and 18:00 for evening. */
export const REMINDER_SEND_MINUTES: Record<ReminderTime, number> = { morning: 8 * 60, evening: 18 * 60 }
/** Anything but "evening" (a missing person, or an older or damaged record) is the morning. */
export const reminderTimeOf = (person: Partial<Pick<Person, "remindAt">> | null | undefined): ReminderTime => person?.remindAt === "evening" ? "evening" : "morning"
export const reminderTimeLabel = (time: ReminderTime) => time === "evening" ? "6:00 PM" : "8:00 AM"

/** Minutes after local midnight in an IANA time zone, falling back to Arizona (no daylight saving time) if the zone is unknown. */
export function localMinutes(timeZone: string, now: number): number {
  const read = (zone: string) => {
    const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now))
    const part = (type: string) => Number(parts.find(p => p.type === type)?.value ?? 0)
    return (part("hour") % 24) * 60 + part("minute")
  }
  try { return read(timeZone) } catch { return read("America/Phoenix") }
}

/** Whether this person's send time has come on the club's day. */
export const sendTimeReached = (person: Partial<Pick<Person, "remindAt">> | undefined, minutes: number) => minutes >= REMINDER_SEND_MINUTES[reminderTimeOf(person)]

/** Domains that never receive mail (RFC 2606 and RFC 6761): example.com, example.org, example.net and the reserved top-level names. */
const RESERVED_SECOND = ["example.com", "example.org", "example.net"]
const RESERVED_TOP = ["example", "test", "invalid", "localhost"]
const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/
const LOCAL = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}$/i

export type AddressCheck = { ok: true; address: string } | { ok: false; reason: Extract<ReminderNotSentReason, "no_address" | "test_address"> }

/**
 * The real-address rule: send only to a syntactically valid roster address whose domain is not reserved for testing.
 * A missing or malformed address is "no_address"; example.com, example.org, example.net, *.example, *.test, *.invalid,
 * *.localhost, localhost and their subdomains are "test_address".
 */
export function checkReminderAddress(value: string | null | undefined): AddressCheck {
  const address = (value ?? "").trim().toLowerCase()
  const at = address.lastIndexOf("@")
  if (!address || at < 1 || at === address.length - 1) return { ok: false, reason: "no_address" }
  const local = address.slice(0, at), domain = address.slice(at + 1).replace(/\.$/, "")
  const labels = domain.split(".")
  const top = labels.at(-1) ?? ""
  if (RESERVED_TOP.includes(top) || RESERVED_SECOND.some(d => domain === d || domain.endsWith(`.${d}`))) return { ok: false, reason: "test_address" }
  if (address.length > 254 || !LOCAL.test(local) || local.startsWith(".") || local.endsWith(".") || local.includes("..")
    || labels.length < 2 || !labels.every(label => LABEL.test(label)) || !/^[a-z]{2,63}$/.test(top)) return { ok: false, reason: "no_address" }
  return { ok: true, address }
}

/** One recorded email: a person digest, or an older single reminder with its own message. Manual sends are never listed. */
export interface RecordedEmail {
  /** The digest id, or the delivery id of a single reminder. */
  key: string
  recipientId: string
  sentOn: string
  subject: string
  body: string
  outcome: ReminderOutcome
  notSentReason?: ReminderNotSentReason
}

const v2 = (state: DemoState): ReminderRuntime | null => isReminderRuntime(state.reminderRuntime) && state.reminderRuntime.version === 2 ? state.reminderRuntime : null
const keyOf = (d: Pick<ReminderDelivery, "id" | "digestId">) => d.digestId ?? d.id

/** Platypus's recorded emails (not the ones a lead reported sending), oldest first, with their current outcome. */
export function recordedEmails(state: DemoState): RecordedEmail[] {
  const runtime = v2(state)
  if (!runtime) return []
  const digests = new Map((runtime.digests ?? []).map(d => [d.id, d]))
  const out = new Map<string, RecordedEmail>()
  for (const d of runtime.deliveries) {
    if (d.via === "manual" || out.has(keyOf(d))) continue
    const digest = d.digestId ? digests.get(d.digestId) : undefined
    const text = digest ?? d.message
    if (!text) continue
    out.set(keyOf(d), { key: keyOf(d), recipientId: d.recipientId, sentOn: d.sentOn, subject: text.subject, body: text.body, outcome: d.outcome,
      ...(d.notSentReason ? { notSentReason: d.notSentReason } : {}) })
  }
  return [...out.values()]
}

/** The outcome of one recorded email (a digest id or a delivery id), or null when there is no such email. */
export function emailOutcome(state: DemoState, key: string): Pick<RecordedEmail, "outcome" | "notSentReason"> | null {
  const runtime = isReminderRuntime(state.reminderRuntime) ? state.reminderRuntime : null
  const d = runtime?.deliveries.find(x => keyOf(x) === key)
  return d ? { outcome: d.outcome, ...(d.notSentReason ? { notSentReason: d.notSentReason } : {}) } : null
}

/** Whether this person already has any reminder email recorded on `day` (one email per person per club day). */
export const emailedOn = (state: DemoState, recipientId: string, day: string) =>
  !!v2(state)?.deliveries.some(d => d.recipientId === recipientId && d.sentOn === day)

/**
 * Write the server's result for one queued email: every delivery of it moves from "queued" to "sent" or "not_sent" (with the
 * reason). Anything else is left as it is, so applying the same result twice changes nothing. Returns the same state when
 * nothing changed.
 */
export function withEmailOutcome(state: DemoState, key: string, outcome: "sent" | "not_sent", reason?: ReminderNotSentReason): DemoState {
  const runtime = v2(state)
  if (!runtime || !runtime.deliveries.some(d => keyOf(d) === key && d.via !== "manual" && d.outcome === "queued")) return state
  const deliveries = runtime.deliveries.map(d => keyOf(d) !== key || d.via === "manual" || d.outcome !== "queued" ? d
    : { ...d, outcome, ...(outcome === "not_sent" ? { notSentReason: reason ?? "provider_rejected" } : {}) })
  const next = { ...runtime, deliveries }
  return isReminderRuntime(next) ? { ...state, reminderRuntime: next } : state
}

const REASON_TEXT: Record<ReminderNotSentReason, string> = {
  no_address: "no email address in People and Teams",
  test_address: "a test address in People and Teams",
  test_club: "a test club with no allowlist",
  not_on_allowlist: "not on the test allowlist",
  one_email_a_day: "this person already had an email that day",
  expired: "it could not go out that day",
  provider_rejected: "the email service refused it",
}
export const notSentReasonText = (reason: ReminderNotSentReason | undefined) => reason ? REASON_TEXT[reason] : "the email did not go out"

/**
 * A short label for a recorded reminder. `server` is the signed-in build, which really sends; the local demo build cannot send,
 * so a queued email there says it was not emailed.
 */
export function outcomeLabel(via: ReminderDelivery["via"] | "legacy" | undefined, outcome: ReminderOutcome | undefined, server: boolean): string {
  if (via === "manual") return "Reported sent"
  if (outcome === "sent") return "Sent"
  if (outcome === "not_sent") return "Not sent"
  if (outcome === "queued") return server ? "Queued" : "Not emailed (demo)"
  if (outcome === "simulated") return "Not emailed (earlier record)"
  return "Recorded"
}

/** The label with its reason, for history lines and details. */
export function outcomeSentence(via: ReminderDelivery["via"] | "legacy" | undefined, outcome: ReminderOutcome | undefined, reason: ReminderNotSentReason | undefined, server: boolean): string {
  const label = outcomeLabel(via, outcome, server)
  return outcome === "not_sent" && via !== "manual" ? `${label}: ${notSentReasonText(reason)}` : label
}
