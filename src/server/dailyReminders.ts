import "../data/runFlow" // Register the event editor reducer in this server entry too.
import { reducer, type Action } from "../data/store"
import type { DemoState } from "../data/types"
import { automaticReminderEligible, reminderActionEligible } from "../reminders/activation"
import { checkReminderAddress, emailedOn, localMinutes, recordedEmails, sendTimeReached, withEmailOutcome } from "../reminders/dailyEmail"
import type { ReminderNotSentReason } from "../reminders/contracts"
import { planReminderDigests, sendReminderDigests } from "../reminders/digest"
import { isReminderRuntime } from "../reminders/runtime"
import { catchUpToday, dateIn } from "./core"

/**
 * One club's pass of the daily reminder email job (docs/reminders/DAILY_EMAIL.md). Pure apart from the task-link signatures:
 * the Netlify job (netlify/lib/reminderEmail.mts) loads the club and its outbox rows, runs this, and saves the result with a
 * version check. Nothing here sends anything.
 */

/** The outbox row of one reminder intent, as the job reads it back. `email_key` is the recorded email it was made for. */
export interface ReminderOutboxRow { intent_key: string; status: string; last_error: string | null; email_key: string | null }
export interface ReminderIntentPayload { emailKey: string; to: string; subject: string; text: string; sentOn: string }
/** One new outbox intent. "held" is a test club's email that may not go out (no allowlist). */
export interface ReminderIntent { intentKey: string; recipientId: string; status: "pending" | "held"; payload: ReminderIntentPayload }

export interface ReminderClubInput {
  state: DemoState
  timeZone: string
  /** The club is marked is_test. The Preview job (allowlist set) handles only test clubs; production only the others. */
  isTest: boolean
  /** PLATYPUS_MAIL_ALLOWLIST, lower case, when set: only these addresses get an outbox intent; any other is not sent. */
  allowlist?: readonly string[]
  /** The site's address, for task links in automatic emails. */
  origin: string
  now: number
  outbox: ReminderOutboxRow[]
}
export interface ReminderClubResult { state: DemoState; intents: ReminderIntent[] }

/** One intent per club, person and club day: the outbox's primary key makes a second one for the same day impossible. */
export const reminderIntentKey = (day: string, recipientId: string) => `${day}/${recipientId}`

/** What an outbox row's end state means for the club's record; null while it is still waiting or being sent. */
export function outboxResult(row: Pick<ReminderOutboxRow, "status" | "last_error">): { outcome: "sent" | "not_sent"; reason?: ReminderNotSentReason } | null {
  if (row.status === "accepted" || row.status === "delivered") return { outcome: "sent" }
  if (row.status === "held") return { outcome: "not_sent", reason: "test_club" }
  if (row.status !== "failed") return null
  const reason: ReminderNotSentReason = row.last_error === "not_on_test_allowlist" ? "not_on_allowlist"
    : row.last_error === "retry_expired" ? "expired" : "provider_rejected"
  return { outcome: "not_sent", reason }
}

/** Write back every finished outbox result into the club's record (idempotent). */
export function reconcileReminderOutbox(state: DemoState, outbox: readonly ReminderOutboxRow[]): DemoState {
  let next = state
  for (const row of outbox) {
    const result = row.email_key ? outboxResult(row) : null
    if (result) next = withEmailOutcome(next, row.email_key!, result.outcome, result.reason)
  }
  return next
}

/**
 * The club's pass:
 * 1. bring the club's date up to today in its time zone, as every server read does;
 * 2. write back finished sends from the outbox;
 * 3. in "Send automatically" mode, record today's email for each person whose send time has come and who has no email today,
 *    through the same digest builder and record action as the app (actor system:reminders);
 * 4. for every queued email whose person's send time has come: check the roster address and make one outbox intent, or record
 *    why it was not sent. An email approved after its time goes out on this pass; one left from an earlier day never goes out.
 */
export async function reminderClubPass(input: ReminderClubInput): Promise<ReminderClubResult> {
  const minutes = localMinutes(input.timeZone, input.now)
  let state = catchUpToday(input.state, dateIn(input.timeZone, input.now))
  state = reconcileReminderOutbox(state, input.outbox)
  state = await recordAutomatic(state, minutes, input.origin, input.now)

  const intents: ReminderIntent[] = []
  const byKey = new Map(input.outbox.map(row => [row.intent_key, row.email_key]))
  for (const email of recordedEmails(state)) {
    if (email.outcome !== "queued") continue
    const intentKey = reminderIntentKey(email.sentOn, email.recipientId)
    // An intent made for this email owns it now: its result (sent, retried, expired) comes back through the outbox.
    if (byKey.get(intentKey) === email.key) continue
    if (email.sentOn < state.today) { state = withEmailOutcome(state, email.key, "not_sent", "expired"); continue }
    if (email.sentOn > state.today) continue
    const person = state.people.find(p => p.id === email.recipientId)
    if (!sendTimeReached(person, minutes)) continue
    const address = checkReminderAddress(person?.email)
    if (!address.ok) { state = withEmailOutcome(state, email.key, "not_sent", address.reason); continue }
    // An intent for this person and day was made for another email: one email a day.
    if (byKey.has(intentKey)) { state = withEmailOutcome(state, email.key, "not_sent", "one_email_a_day"); continue }
    const held = input.isTest && input.allowlist === undefined
    if (input.allowlist !== undefined && !input.allowlist.includes(address.address)) { state = withEmailOutcome(state, email.key, "not_sent", "not_on_allowlist"); continue }
    byKey.set(intentKey, email.key)
    intents.push({ intentKey, recipientId: email.recipientId, status: held ? "held" : "pending",
      payload: { emailKey: email.key, to: address.address, subject: email.subject, text: email.body, sentOn: email.sentOn } })
    if (held) state = withEmailOutcome(state, email.key, "not_sent", "test_club")
  }
  return { state, intents }
}

/** "Send automatically": record each due person's email as the app's automatic sender did, now only on the server. */
async function recordAutomatic(start: DemoState, minutes: number, origin: string, now: number): Promise<DemoState> {
  const settings = start.org.settings
  if (settings.reminderMode !== "auto_email" || !isReminderRuntime(start.reminderRuntime) || start.reminderRuntime.version !== 2) return start
  if (!automaticReminderEligible(start, now, settings.automaticReminderActivation?.generation)) return start
  const groups = planReminderDigests(start).groups.filter(group => !emailedOn(start, group.recipientId, start.today)
    && sendTimeReached(start.people.find(p => p.id === group.recipientId), minutes))
  if (!groups.length) return start
  let current = start
  const store = {
    getState: () => current,
    tryDispatch: (action: Action) => {
      if (!reminderActionEligible(current, action, now)) return false
      const next = reducer(current, action)
      if (next === current) return false
      current = next
      return true
    },
  }
  await sendReminderDigests(store, groups.map(g => g.id), origin, "automatic")
  return current
}
