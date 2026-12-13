import { createHash } from "node:crypto"
import type { HandoverMailOutcome, HandoverMailRequest } from "../../src/server/handler.ts"
import { mailCapacity, sendEmail, type MailConfig } from "./assignmentEmail.mts"
import { eq, rest, SupabaseError, type SupabaseConfig } from "./supabase.mts"

/** PostgREST's "no such function" (PGRST202) or Postgres's undefined_function (42883). */
const missingFunction = (err: unknown) => err instanceof SupabaseError && (err.code === "PGRST202" || err.code === "42883")

export async function sendHandoverInvitation(db: SupabaseConfig, mail: MailConfig, request: HandoverMailRequest,
  send: typeof fetch = fetch, now = Date.now()): Promise<HandoverMailOutcome> {
  if ((request.isTest || mail.allowlist) && !mail.allowlist?.includes(request.address)) return "not_allowed"
  if (await mailCapacity(db, mail, now) <= 0) return "retry"
  const hash = (value: string) => createHash("sha256").update(value).digest("hex")
  const intent = hash(`${request.date}/${request.address}`)
  const link = `${mail.origin}/#/join?${new URLSearchParams({ invite: request.invite, person: request.personId })}`
  const clean = (text: string) => text.replace(/[\r\n]+/g, " ").trim()
  const subject = `${mail.subjectPrefix ? `${mail.subjectPrefix} ` : ""}Join ${clean(request.club)} on Platypus`
  const envelope = JSON.stringify({
    from: mail.from, to: [request.address], subject,
    text: `Hi ${clean(request.person)},\n\n${clean(request.club)} invited you to take over as ${clean(request.position)}. Sign in with this email address to join the club and open your handover.\n\n${link}`,
  })
  const rpc = <T,>(name: string, value: object) => rest<T>(db, `rpc/${name}`, {
    method: "POST", body: JSON.stringify(value), signal: AbortSignal.timeout(4_500),
  })
  const idempotency = `platypus/handover/${request.clubId}/${intent}`
  let lease: string | null
  try {
    lease = await rpc<string | null>("reserve_handover_invite_mail", {
      p_club: request.clubId, p_version: request.version, p_user: request.userId, p_actor: request.actorId,
      p_invite: request.invite, p_recipient: request.personId, p_intent: intent, p_fingerprint: hash(envelope),
    })
  } catch (err) {
    if (!missingFunction(err)) throw err
    // The hosted database does not have migration 20261213015000_targeted_handover_invites yet (docs/handoff/handover.md), so
    // there is no outbox row to reserve: such a send would not count toward the daily cap and would leave no delivery record.
    // Send it only in Preview test mode, to an address on PLATYPUS_MAIL_ALLOWLIST; everywhere else answer "not_allowed" so the
    // page offers its draft/copy option instead. The handler has already checked who may send and to which saved address; here
    // we also refuse a person whose seat is already taken. The provider's idempotency key keeps a retried press to one email per
    // address and club day.
    if (!mail.allowlist?.includes(request.address)) return "not_allowed"
    const seated = await rest<unknown[]>(db, `club_members?select=person_id&club_id=${eq(request.clubId)}&person_id=${eq(request.personId)}`)
    if (seated.length) return "not_allowed"
    const result = await sendEmail(mail.key, idempotency, envelope, send)
    return result.outcome === "accepted" ? "accepted" : result.outcome === "pending" ? "retry" : "not_allowed"
  }
  if (!lease) return "retry"
  const result = await sendEmail(mail.key, idempotency, envelope, send)
  const saved = await rpc<boolean>("finish_handover_invite_mail", {
    p_club: request.clubId, p_intent: intent, p_lease: lease, p_status: result.outcome,
    p_provider_id: result.outcome === "accepted" ? result.id : null,
    p_error: result.outcome !== "accepted" ? result.error : null,
    p_retry: result.outcome === "pending" ? result.retrySeconds ?? null : null,
  })
  if (!saved || result.outcome === "pending") return "retry"
  return result.outcome === "accepted" ? "accepted" : "not_allowed"
}
