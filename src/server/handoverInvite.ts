import type { DemoState } from "../data/types"
import { applyForPerson, catchUpToday, dateIn, DEFAULT_TIME_ZONE } from "./core"
import type { AuditNote, ClubDb, ClubRow, Reply } from "./handler"
import { mayManageHandover } from "../lib/handoverSteps"
import { invitableEmail } from "../data/handoff"

/**
 * POST /api/club/handover-invite (Juanxi, 2026-12-12): after a handover lead names a new next officer, Platypus itself emails
 * them the join link for their seat, instead of the lead opening a Gmail draft. The server checks who may send it with the same
 * rule as the name step (mayManageHandover), reads the address from the club's record (the email typed when naming them), sends
 * through Resend, and records the day it went out on the person (the reducer's `invite` handover action).
 *
 * One email per person per club day, so a double press or a retry never sends twice. A test club sends only while the test
 * allow list is set (PLATYPUS_MAIL_ALLOWLIST), and then only to those addresses.
 */
export interface HandoverInviteMail {
  origin: string
  allowlist?: string[]
  subjectPrefix?: string
  /** Sends one plain-text email. `key` is the idempotency key, so a retried request is never sent twice by the provider. */
  send(message: { to: string; subject: string; text: string; key: string }): Promise<{ ok: true } | { ok: false; retry: boolean }>
}

export type HandoverInviteReason = "signin" | "not_member" | "invalid" | "not_allowed" | "no_email" | "joined" | "sent_today" | "test_club" | "not_on_allowlist" | "unavailable" | "busy"
const MESSAGES: Record<HandoverInviteReason, string> = {
  signin: "Sign in again to continue.",
  not_member: "You are not a member of this club.",
  invalid: "This invitation is no longer open. Refresh the page.",
  not_allowed: "Only someone who manages this handover can send the invitation.",
  no_email: "Add their email first: change the next officer and name them again with an email.",
  joined: "They have already joined Platypus.",
  sent_today: "The invitation already went out today. You can send it again tomorrow.",
  test_club: "Test clubs only send email while the test address list is set.",
  not_on_allowlist: "During testing, Platypus only emails the test addresses.",
  unavailable: "Email isn't set up on this site yet. Copy the link and send it yourself.",
  busy: "The email could not be sent just now. Try again in a moment.",
}
const STATUS: Record<HandoverInviteReason, number> = { signin: 401, not_member: 403, invalid: 409, not_allowed: 403, no_email: 409, joined: 409, sent_today: 409, test_club: 409, not_on_allowlist: 409, unavailable: 503, busy: 503 }
const refuse = (reason: HandoverInviteReason): Reply => ({ status: STATUS[reason], body: { ok: false, reason, message: MESSAGES[reason] } })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const clean = (value: string | undefined, max: number) => {
  const text = (value ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim()
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text
}

/** The invitation itself: plain text, first names only, the link to their own seat. */
export function handoverInviteCopy(d: { name: string; role: string; club: string; lead: string; link: string }): { subject: string; text: string } {
  const first = clean(d.name, 60).split(" ")[0] || "there"
  const role = clean(d.role, 80) || "an officer role"
  const club = clean(d.club, 80) || "your club"
  const lead = clean(d.lead, 60).split(" ")[0]
  return {
    subject: `You're taking over ${role} in ${club}`,
    text: [
      `Hi ${first},`,
      `${lead ? `${lead} named you` : "You have been named"} as the next ${role} in ${club}. Welcome to the team!`,
      "Platypus walks you through the handover: a few documents to read, the school's rule cards, and a one-on-one with the president.",
      `Create your account with this email address and start here: ${d.link}`,
      `See you soon,\n${club}`,
    ].join("\n\n"),
  }
}

export interface InviteHelpers {
  /** The handler's compare-and-swap save (retries on the newest club); null when it could not save. */
  save(clubId: string, change: (state: DemoState) => DemoState, audit: AuditNote): Promise<{ row: ClubRow } | "refused" | "revoked" | null>
}

export async function handleHandoverInvite(req: { token: string | null; body?: unknown; now: number }, db: ClubDb, mail: HandoverInviteMail | null, helpers: InviteHelpers): Promise<Reply> {
  const user = req.token ? await db.userFromToken(req.token) : null
  if (!user) return refuse("signin")
  const body = req.body as { clubId?: unknown; roleId?: unknown } | undefined
  const clubId = typeof body?.clubId === "string" ? body.clubId : "", roleId = typeof body?.roleId === "string" ? body.roleId : ""
  if (!UUID.test(clubId) || !roleId || roleId.length > 200) return refuse("invalid")
  const member = await db.membership(user.id, clubId)
  if (!member) return refuse("not_member")
  const row = await db.loadClub(clubId)
  if (!row) return refuse("not_member")
  const state: DemoState = { ...catchUpToday(row.state, dateIn(row.timezone || DEFAULT_TIME_ZONE, req.now)), viewerId: member.person_id }
  const record = state.handoffRoles.find(h => h.roleId === roleId && !h.completed)
  const person = state.people.find(p => p.id === record?.incomingId)
  if (!record || !person || person.incomingFor !== roleId) return refuse("invalid")
  if (!mayManageHandover(state, roleId)) return refuse("not_allowed")
  if ((await db.seatHolders(clubId)).includes(person.id)) return refuse("joined")
  if (!invitableEmail(person.email)) return refuse("no_email")
  if (person.invitationConfirmedOn === state.today) return refuse("sent_today")
  if (!mail) return refuse("unavailable")
  const to = person.email.trim()
  if (row.is_test && !mail.allowlist) return refuse("test_club")
  if (mail.allowlist && !mail.allowlist.includes(to.toLowerCase())) return refuse("not_on_allowlist")
  const lead = state.people.find(p => p.id === member.person_id)?.name ?? ""
  const role = state.roles.find(r => r.id === roleId)?.displayName ?? ""
  const link = `${mail.origin}/#/join?${new URLSearchParams({ invite: row.invite_code, person: person.id })}`
  const copy = handoverInviteCopy({ name: person.name, role, club: row.name, lead, link })
  // One key per person and club day: two presses at once, or a retry, reach the provider as the same email.
  const sent = await mail.send({ to, subject: `${mail.subjectPrefix ? `${mail.subjectPrefix} ` : ""}${copy.subject}`, text: copy.text, key: `platypus/handover-invite/${clubId}/${person.id}/${state.today}` })
  if (!sent.ok) return refuse("busy")
  const saved = await helpers.save(clubId, current => {
    const next = applyForPerson(current, member.person_id, [{ type: "handoffAction", action: { kind: "invite", roleId } }], req.now)
    return next.refused.length ? current : next.state
  }, { userId: user.id, personId: member.person_id, actions: ["handoffAction"] })
  // The email went out either way; the browser reloads the club to show the day it was sent.
  return { status: 200, body: { ok: true, sentTo: to, sentOn: state.today, recorded: !!saved && typeof saved === "object" } }
}
