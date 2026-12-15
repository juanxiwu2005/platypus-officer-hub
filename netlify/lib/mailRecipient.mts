import type { DemoState } from "../../src/data/types.ts"
import { operationalEmail, operationalEmailProblem } from "../../src/lib/operationalEmail.ts"
import { validReminderDay } from "../../src/reminders/policy.ts"
import { PRIVACY_POLICY_VERSION } from "../../src/server/client/consent.ts"
import type { MailConfig } from "./assignmentEmail.mts"

/**
 * Why a task email (a daily reminder or an assignment email) was not sent; recorded on the outbox row (last_error) instead of
 * an email.
 */
export type ReminderSkipReason = "no_address" | "invalid_address" | "reserved_address" | "address_not_verified"
  | "setup_incomplete" | "no_reminder_consent" | "not_on_test_allowlist"

type Recipient = DemoState["people"][number]
/**
 * The address a task email goes to (Juanxi 2026-12-12: "Send only to a real email address in Settings > People & teams"). In the
 * signed-in build People & teams shows a member's accountEmail, which the server copies from the confirmed sign-in and nobody else
 * can change, so that is the roster address; the older directory email is the fallback for a person without one. The sign-in
 * target must still match it, so mail never goes to an address the member did not verify. Daily reminders and assignment
 * emails both use this check, so finishing setup and the member's email consent (and its withdrawal) cover both kinds of mail.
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
