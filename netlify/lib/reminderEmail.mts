import { createHash } from "node:crypto"
import type { ClubRow } from "../../src/server/handler.ts"
import type { DemoState } from "../../src/data/types.ts"
import { isPresidentAs } from "../../src/data/capabilities.ts"
import { forecastFor } from "../../src/engine/forecast.ts"
import { dateIn, DEFAULT_TIME_ZONE } from "../../src/lib/clubDate.ts"
import { operationalEmail, operationalEmailProblem } from "../../src/lib/operationalEmail.ts"
import { buildReminderInput } from "../../src/reminders/facts.ts"
import { emailLimitReason, planReminders } from "../../src/reminders/engine.ts"
import { buildReminderDigestMail } from "../../src/reminders/mail.ts"
import { planTaskPath } from "../../src/reminders/planEntry.ts"
import { PRIVACY_POLICY_VERSION } from "../../src/server/client/consent.ts"
import { DIGEST_TASK_CAP, validReminderDay } from "../../src/reminders/policy.ts"
import { urgentDigestText, urgentItems } from "../../src/reminders/urgency.ts"
import { isReminderRuntime } from "../../src/reminders/runtime.ts"
import { sendEmail, type MailConfig } from "./assignmentEmail.mts"
import { rest, supabaseClubDb, type SupabaseConfig } from "./supabase.mts"

interface Target { person_id: string; address: string }
interface Assignment { recipient_id: string; node_id: string; owner_version: string }
interface Lease {
  club_id: string; intent_key: string; recipient_id: string; day: string
  lease_token: string; attempts: number; envelope_fingerprint: string | null
}
const DAY = 24 * 60 * 60 * 1000
const rpc = <T,>(db: SupabaseConfig, name: string, body: object) => rest<T>(db, `rpc/${name}`, {
  method: "POST", body: JSON.stringify(body), signal: AbortSignal.timeout(4_500),
})

export function reminderWindow(timeZone: string, now: number): "morning" | "evening" | null {
  const hour = (timeZone: string) => new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" })
    .format(new Date(now))
  let time
  try { time = Number(hour(timeZone)) } catch { time = Number(hour(DEFAULT_TIME_ZONE)) }
  return time === 8 ? "morning" : time === 18 ? "evening" : null
}

/**
 * Preview and production share one database (Juanxi 2026-12-12: "On Preview, mail goes only to my allowlisted addresses; in
 * production that limit is removed"). A run with PLATYPUS_MAIL_ALLOWLIST set, even an empty one, is the Preview run and handles
 * only test clubs (clubs.is_test); a run without it is production and handles only real clubs. Every database function takes
 * this scope as p_test and checks clubs.is_test again, so a Preview run never queues, claims, fails or records a real club's
 * reminder and the two environments never share the daily cap.
 */
export const testClubsOnly = (mail: Pick<MailConfig, "allowlist">) => mail.allowlist !== undefined

/** Why a planned reminder email was not sent; recorded on the day's outbox row (last_error) instead of an email. */
export type ReminderSkipReason = "no_address" | "invalid_address" | "reserved_address" | "address_not_verified"
  | "setup_incomplete" | "no_reminder_consent" | "not_on_test_allowlist"

type Recipient = DemoState["people"][number]
/**
 * The address a reminder goes to (Juanxi 2026-12-12: "Send only to a real email address in Settings > People & teams"). In the
 * signed-in build People & teams shows a member's accountEmail, which the server copies from the confirmed sign-in and nobody else
 * can change, so that is the roster address; the older directory email is the fallback for a person without one. The sign-in
 * target must still match it, so mail never goes to an address the member did not verify.
 */
export function reminderAddress(person: Recipient | undefined, signIn: string | undefined, day: string, mail: MailConfig):
  { address: string } | { skip: ReminderSkipReason } {
  const roster = person?.accountEmail?.trim() ? person.accountEmail : person?.email
  const problem = operationalEmailProblem(roster)
  if (problem) return { skip: problem === "missing" ? "no_address" : problem === "malformed" ? "invalid_address" : "reserved_address" }
  const address = operationalEmail(roster)!
  if (!signIn || operationalEmail(signIn) !== address) return { skip: "address_not_verified" }
  if (!person?.setupCompletedOn || ("accountSetup" in person && person.accountSetup)) return { skip: "setup_incomplete" }
  const consent = person.reminderEmailConsent
  if (consent?.policyVersion !== PRIVACY_POLICY_VERSION || !validReminderDay(consent.acceptedOn) || consent.acceptedOn > day) {
    return { skip: "no_reminder_consent" }
  }
  if (mail.allowlist && !mail.allowlist.includes(address)) return { skip: "not_on_test_allowlist" }
  return { address }
}

const assignmentKey = (person: string, node: string, version: string | number) => JSON.stringify([person, node, String(version)])
type Planned = ReturnType<typeof planReminders>["ready"]
/**
 * Who gets reminder content today. With `everyone`, each current officer is planned as if their address worked, which tells
 * the job whose email could not be sent; otherwise only recipients with a usable address are planned.
 */
function reminderPlan(club: ClubRow, day: string, targets: Target[], assignments: Assignment[], mail: MailConfig, everyone: boolean) {
  if (!!club.is_test !== testClubsOnly(mail) || club.state.org.settings.reminderMode !== "auto_email") return null
  const state = { ...club.state, today: day }
  if (!isReminderRuntime(state.reminderRuntime)) return null
  const signIns = new Map(targets.map(target => [target.person_id, target.address]))
  const people = new Map(state.people.map(person => [person.id, person]))
  const input = buildReminderInput(state, state.reminderRuntime, true)
  const skipped = new Map<string, ReminderSkipReason>()
  input.people = input.people.map(recipient => {
    const result = reminderAddress(people.get(recipient.id), signIns.get(recipient.id), day, mail)
    if ("skip" in result) skipped.set(recipient.id, result.skip)
    const usable = "address" in result
    // The placeholder only lets the planner include the person; nothing is ever sent to it.
    const email = usable ? result.address : everyone ? "not-sent@reminder.invalid" : ""
    return { ...recipient, active: recipient.active && (usable || everyone), email, channel: "email" }
  })
  // An explicit assignment email accepted before automatic sending took over already served the creation stage.
  const explicit = new Set(assignments.map(item => assignmentKey(item.recipient_id, item.node_id, item.owner_version)))
  const facts = new Map(input.tasks.map(task => [task.nodeId, task]))
  const planned = new Map<string, Planned>()
  for (const candidate of planReminders(input).ready) {
    if ((candidate.reason === "created" || candidate.scheduledOn === facts.get(candidate.nodeId)?.createdOn)
      && explicit.has(assignmentKey(candidate.recipientId, candidate.nodeId, candidate.ownerVersion))) continue
    const list = planned.get(candidate.recipientId) ?? []
    if (!list.length) planned.set(candidate.recipientId, list)
    list.push(candidate)
  }
  const president = input.people.find(person => person.active && isPresidentAs(state, person.id))
  const urgent = president && !emailLimitReason(input, president.id, true) ? urgentItems(state, forecastFor(state)) : []
  return { state, people, input, skipped, facts, planned, president, urgent }
}

/**
 * The officers who would get a reminder email today but cannot, each with the reason (no, malformed or reserved address, an
 * address that is not their verified sign-in, unfinished setup, no reminder consent, or an address outside the Preview
 * allowlist). The job records each as a failed outbox row for the day, so "not sent" has a reason and is never silent.
 */
export function unsentClubReminderMail(club: ClubRow, day: string, targets: Target[], assignments: Assignment[], mail: MailConfig) {
  const plan = reminderPlan(club, day, targets, assignments, mail, true)
  if (!plan) return []
  return plan.input.people.flatMap(recipient => {
    const reason = plan.skipped.get(recipient.id)
    if (!reason || !recipient.active) return []
    if (!plan.planned.get(recipient.id)?.length && !(recipient.id === plan.president?.id && plan.urgent.length)) return []
    return [{ recipientId: recipient.id, window: plan.people.get(recipient.id)!.remindAt, error: reason }]
  })
}

export function planClubReminderMail(club: ClubRow, day: string, targets: Target[], assignments: Assignment[], mail: MailConfig) {
  const plan = reminderPlan(club, day, targets, assignments, mail, false)
  if (!plan) return []
  const { state, people, input, facts, planned, president, urgent } = plan
  return input.people.flatMap(recipient => {
    const candidates = planned.get(recipient.id) ?? []
    const concerns = recipient.id === president?.id ? urgent.slice(0, DIGEST_TASK_CAP) : []
    if (!candidates.length && !concerns.length) return []
    const items = candidates.map(candidate => {
      const task = facts.get(candidate.nodeId)!
      return { candidate, facts: task, taskUrl: `${mail.origin}/#${planTaskPath(task.eventId, task.nodeId)}` }
    })
    const personal = items.length ? buildReminderDigestMail({ today: day, recipient, items, signedInLinks: true }) : null
    if (personal && !personal.checked) return []
    const priority = concerns.length ? urgentDigestText(state, concerns) : null
    const omitted = concerns.length ? urgent.length - concerns.length : 0
    const urgentSection = priority
      ? `Urgent club tasks\n\n${priority.body}${omitted ? `\n${omitted} more urgent tasks are in Reminders.` : ""}\nOpen Reminders: ${mail.origin}/#/`
      : null
    const body = [urgentSection, personal?.body].filter(Boolean).join("\n\n")
    const subject = `${mail.subjectPrefix ? `${mail.subjectPrefix} ` : ""}${priority?.subject ?? personal!.subject}`
    const envelope = JSON.stringify({ from: mail.from, to: [recipient.email], subject, text: body })
    const urgentNodeIds = concerns.map(item => item.nodeId)
    const digest = { subject, body, text: `${subject}\n\n${body}`, checked: true, source: "rules", version: 1,
      channel: "email", intendedEmail: null, recipientName: recipient.name, recipientId: recipient.id,
      nodeIds: personal?.nodeIds ?? [], taskUrls: personal?.taskUrls ?? [], wordCount: body.trim().split(/\s+/).length,
      ...(urgentNodeIds.length ? { urgentNodeIds } : {}),
      preparedOn: day, groupId: JSON.stringify(["digest", recipient.id, day, ...candidates.map(candidate => candidate.id), ...urgentNodeIds]) }
    const deliveries = items.map(({ candidate, facts }) => ({
      candidateId: candidate.id, nodeId: candidate.nodeId, ownerId: candidate.ownerId, ownerVersion: candidate.ownerVersion,
      recipientId: candidate.recipientId, recipientName: recipient.name, planKey: candidate.planKey,
      scheduledOn: candidate.scheduledOn, reason: candidate.reason, due: candidate.due, taskTitle: facts.title, eventName: facts.eventName,
      ...(candidate.ruleId ? { ruleId: candidate.ruleId } : {}),
      ...(candidate.consumesLatestStart ? { consumesLatestStart: true } : {}),
    }))
    return [{ recipientId: recipient.id, address: recipient.email, window: people.get(recipient.id)!.remindAt, envelope, digest, deliveries }]
  })
}

async function planForClub(db: SupabaseConfig, club: ClubRow, day: string, mail: MailConfig, now: number) {
  const [targets, assignments] = await Promise.all([
    rpc<Target[]>(db, "reminder_mail_targets", { p_club: club.id }),
    rpc<Assignment[]>(db, "reminder_mail_prior_assignments", { p_club: club.id, p_from: new Date(now - 2 * DAY).toISOString() }),
  ])
  return { plans: planClubReminderMail(club, day, targets, assignments, mail), unsent: unsentClubReminderMail(club, day, targets, assignments, mail) }
}

/** How many more emails the daily cap allows in this run, counting only this run's clubs (at most the usual batch of four). */
async function reminderMailCapacity(db: SupabaseConfig, mail: MailConfig, now: number, test: boolean): Promise<number> {
  if (mail.dailyCap === undefined) return 4
  if (mail.dailyCap === 0) return 0
  const sent = await rpc<number>(db, "reminder_mail_sent_count", {
    p_since: new Date(now - DAY).toISOString(), p_limit: mail.dailyCap, p_test: test,
  })
  return Math.max(0, Math.min(4, mail.dailyCap - (Number(sent) || 0)))
}

/** The schedule catches up at the recipient's next chosen window. Send retries reuse the day and key, not a new batch. */
export async function runDailyReminderEmails(db: SupabaseConfig, mail: MailConfig, now = Date.now(), send: typeof fetch = fetch) {
  const clubs = supabaseClubDb(db, { assembledStorage: true, testTools: true })
  const test = testClubsOnly(mail)
  const starters = await rest<{ id: string; timezone: string }[]>(db,
    `clubs?select=id,timezone&state->org->settings->>reminderMode=eq.auto_email&is_test=eq.${test}&order=id.asc&limit=50`,
    { signal: AbortSignal.timeout(4_500) })
  let hadError = false
  for (const seed of starters) {
    const window = reminderWindow(seed.timezone, now)
    if (!window) continue
    try {
      const club = await clubs.loadClub(seed.id)
      if (!club || !!club.is_test !== test || reminderWindow(club.timezone, now) !== window) continue
      const day = dateIn(club.timezone, now)
      const { plans, unsent } = await planForClub(db, club, day, mail, now)
      for (const plan of plans) {
        if (plan.window !== window) continue
        await rpc<boolean>(db, "enqueue_reminder_mail", {
          p_club: club.id, p_version: club.version, p_person: plan.recipientId, p_day: day, p_test: test, p_error: null,
        })
      }
      // A person who would get an email but has no usable address gets the day's row as "failed" with the reason.
      for (const skip of unsent) {
        if (skip.window !== window) continue
        await rpc<boolean>(db, "enqueue_reminder_mail", {
          p_club: club.id, p_version: club.version, p_person: skip.recipientId, p_day: day, p_test: test, p_error: skip.error,
        })
      }
    } catch { hadError = true }
  }

  const limit = await reminderMailCapacity(db, mail, now, test)
  const jobs = limit ? await rpc<Lease[]>(db, "claim_reminder_mail", { p_limit: limit, p_test: test }) : []
  const sent = await Promise.allSettled(jobs.map(async job => {
    const args = { p_club: job.club_id, p_intent: job.intent_key, p_lease: job.lease_token }
    const finish = (outcome: "pending" | "accepted" | "failed", provider: string | null, error: string | null,
      retrySeconds: number | null, digest: object | null, deliveries: object[] | null) =>
      rpc<boolean>(db, "finish_reminder_mail", {
        ...args, p_outcome: outcome, p_provider_id: provider, p_error: error, p_retry_seconds: retrySeconds,
        p_digest: digest, p_deliveries: deliveries, p_test: test,
      })
    const club = await clubs.loadClub(job.club_id)
    if (!club || !!club.is_test !== test) return finish("failed", null, "wrong_environment", null, null, null)
    if (dateIn(club.timezone, now) !== job.day) return finish("failed", null, "past_send_day", null, null, null)
    const { plans, unsent } = await planForClub(db, club, job.day, mail, now)
    const plan = plans.find(item => item.recipientId === job.recipient_id)
    if (!plan) return finish("failed", null, unsent.find(item => item.recipientId === job.recipient_id)?.error ?? "recipient_or_tasks_unavailable", null, null, null)
    const fingerprint = createHash("sha256").update(plan.envelope).digest("hex")
    if (job.envelope_fingerprint && job.envelope_fingerprint !== fingerprint) return finish("failed", null, "envelope_changed", null, null, null)
    const ready = await rpc<boolean>(db, "prepare_reminder_mail", {
      ...args, p_version: club.version, p_address: plan.address, p_fingerprint: fingerprint, p_test: test,
    })
    if (!ready) return false
    const key = createHash("sha256").update(job.intent_key).digest("hex")
    const result = await sendEmail(mail.key, `platypus/reminder/${job.club_id}/${key}`, plan.envelope, send)
    if (result.outcome === "accepted") return finish("accepted", result.id, null, null, plan.digest, plan.deliveries)
    const retry = result.outcome === "pending" ? Math.max(result.retrySeconds ?? 0, 30 * 2 ** job.attempts) : null
    return finish(result.outcome, null, result.error, retry, null, null)
  }))
  return hadError || sent.some(result => result.status === "rejected" || !result.value)
}
