// @vitest-environment node
import { describe, expect, it, vi } from "vitest"
import { seedDemo } from "../data/seed"
import { reducer } from "../data/store"
import type { DemoState } from "../data/types"
import type { HandoffAction } from "../data/handoff"
import { handleClub, type AuditNote, type ClubDb, type ClubRow, type MemberRow } from "./handler"
import { handoverInviteCopy, type HandoverInviteMail } from "./handoverInvite"
import { handoverInviteMail } from "../../netlify/lib/handoverInviteMail.mts"

// POST /api/club/handover-invite (Juanxi 2026-12-12): Platypus emails a named next officer their join link.
const CLUB = "aaaaaaaa-0000-4000-8000-000000000001"
const INVITE = "12345678-1234-1234-1234-123456789abc"
const NOW = Date.UTC(2026, 9, 31, 18)

const act = (s: DemoState, viewerId: string, action: HandoffAction) => reducer({ ...s, viewerId }, { type: "handoffAction", action })
const named = (email = "taylor@example.test") => act({ ...seedDemo(), handoff: null, handoffRoles: [] }, "alex",
  { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example", email } })
const taylorId = (s: DemoState) => s.handoffRoles.find(h => h.roleId === "r-fin")!.incomingId!

class Db implements Partial<ClubDb> {
  row: ClubRow
  members: (MemberRow & { user_id: string })[] = ["alex", "maya", "sam"].map(p => ({ club_id: CLUB, user_id: `u-${p}`, person_id: p, is_admin: p === "alex" }))
  audits: AuditNote[] = []
  handoverInviteMail?: HandoverInviteMail
  constructor(state: DemoState, isTest = false) {
    this.row = { id: CLUB, name: "Fictional Robotics Guild", invite_code: INVITE, state: { ...state, today: "2026-10-31" }, version: 3, timezone: "America/Phoenix", is_test: isTest }
  }
  async userFromToken(token: string) { return token.startsWith("t-") ? { id: `u-${token.slice(2)}`, email: null } : null }
  async membership(userId: string, clubId: string) { return this.members.find(m => m.user_id === userId && m.club_id === clubId) ?? null }
  async loadClub() { return structuredClone(this.row) }
  async saveClub(_clubId: string, fromVersion: number, state: DemoState, name: string, audit: AuditNote) {
    if (fromVersion !== this.row.version) return false
    this.audits.push(audit)
    this.row = { ...this.row, state: structuredClone(state), name, version: fromVersion + 1 }
    return true
  }
  async seatHolders() { return this.members.map(m => m.person_id) }
}

function mailer(allowlist?: string[]) {
  const sent: { to: string; subject: string; text: string; key: string }[] = []
  const mail: HandoverInviteMail = { origin: "https://platypus.example.test", ...(allowlist ? { allowlist } : {}), send: vi.fn(async message => { sent.push(message); return { ok: true as const } }) }
  return { mail, sent }
}
const send = (db: Db, who: string, roleId = "r-fin") =>
  handleClub({ op: "handover_invite", token: `t-${who}`, body: { clubId: CLUB, roleId }, now: NOW }, db as unknown as ClubDb)
const reason = (reply: { body: unknown }) => (reply.body as { reason?: string }).reason

describe("handover invitation email", () => {
  it("emails the address typed when naming, with the link to their own seat, and records the day once", async () => {
    const s = named(), db = new Db(s), { mail, sent } = mailer()
    db.handoverInviteMail = mail
    const reply = await send(db, "alex")
    expect(reply.status).toBe(200)
    expect(reply.body).toMatchObject({ ok: true, sentTo: "taylor@example.test", sentOn: "2026-10-31", recorded: true })
    expect(sent).toHaveLength(1)
    expect(sent[0].to).toBe("taylor@example.test")
    expect(sent[0].subject).toBe("You're taking over Treasurer in Fictional Robotics Guild")
    expect(sent[0].text).toContain(`https://platypus.example.test/#/join?invite=${INVITE}&person=${encodeURIComponent(taylorId(s))}`)
    expect(sent[0].key).toBe(`platypus/handover-invite/${CLUB}/${taylorId(s)}/2026-10-31`)
    expect(db.row.state.people.find(p => p.id === taylorId(s))?.invitationConfirmedOn).toBe("2026-10-31")
    expect(db.audits).toEqual([{ userId: "u-alex", personId: "alex", actions: ["handoffAction"] }])
    // The same day again sends nothing.
    expect(reason(await send(db, "alex"))).toBe("sent_today")
    expect(sent).toHaveLength(1)
  })

  it("the outgoing officer may send it for their own role; an officer outside the role's line may not", async () => {
    const db = new Db(named()), { mail, sent } = mailer()
    db.handoverInviteMail = mail
    expect(reason(await send(db, "sam"))).toBe("not_allowed")
    expect(sent).toHaveLength(0)
    expect((await send(db, "maya")).status).toBe(200)
    expect(sent).toHaveLength(1)
  })

  it("refuses without an email, once they have joined, when nobody is named, and when email is not set up", async () => {
    const noEmail = new Db(act({ ...seedDemo(), handoff: null, handoffRoles: [] }, "alex", { kind: "setIncoming", roleId: "r-fin", successor: { kind: "new", name: "Taylor Example" } }))
    noEmail.handoverInviteMail = mailer().mail
    expect(reason(await send(noEmail, "alex"))).toBe("no_email")
    const s = named(), joined = new Db(s)
    joined.handoverInviteMail = mailer().mail
    joined.members.push({ club_id: CLUB, user_id: "u-taylor", person_id: taylorId(s), is_admin: false })
    expect(reason(await send(joined, "alex"))).toBe("joined")
    const nobody = new Db(named())
    nobody.handoverInviteMail = mailer().mail
    expect(reason(await send(nobody, "alex", "r-mkt"))).toBe("invalid")
    expect(reason(await send(new Db(named()), "alex"))).toBe("unavailable")
    expect((await send(new Db(named()), "nobody")).status).toBe(403)
  })

  it("a test club sends only while the test address list is set, and only to those addresses", async () => {
    const plain = new Db(named(), true)
    plain.handoverInviteMail = mailer().mail
    expect(reason(await send(plain, "alex"))).toBe("test_club")
    const other = new Db(named(), true)
    other.handoverInviteMail = mailer(["someone@example.test"]).mail
    expect(reason(await send(other, "alex"))).toBe("not_on_allowlist")
    const listed = new Db(named(), true), { mail, sent } = mailer(["taylor@example.test"])
    listed.handoverInviteMail = mail
    expect((await send(listed, "alex")).status).toBe(200)
    expect(sent).toHaveLength(1)
  })

  it("a failed send records nothing, so it can be tried again the same day", async () => {
    const db = new Db(named())
    db.handoverInviteMail = { origin: "https://platypus.example.test", send: async () => ({ ok: false, retry: true }) }
    expect(reason(await send(db, "alex"))).toBe("busy")
    expect(db.audits).toHaveLength(0)
  })

  it("the email copy uses first names and keeps line breaks out of names", () => {
    const copy = handoverInviteCopy({ name: "Taylor\nExample", role: "Treasurer", club: "Fictional Robotics Guild", lead: "Alex Rivera", link: "https://x.test/#/join" })
    expect(copy.subject).toBe("You're taking over Treasurer in Fictional Robotics Guild")
    expect(copy.text.startsWith("Hi Taylor,")).toBe(true)
    expect(copy.text).toContain("Alex named you as the next Treasurer")
  })
})

describe("the Netlify mail settings", () => {
  const env = (over: Record<string, string | undefined> = {}) => (name: string) => ({
    PLATYPUS_HANDOVER_EMAIL: "on", RESEND_API_KEY: "re_test", PLATYPUS_MAIL_FROM: "Platypus <notify@mail.example.test>",
    PLATYPUS_MAIL_ORIGIN: "https://platypus.example.test", ...over,
  } as Record<string, string | undefined>)[name]

  it("needs its own switch, not the assignment email switch", () => {
    expect(handoverInviteMail(env({ PLATYPUS_HANDOVER_EMAIL: undefined, PLATYPUS_ASSIGNMENT_EMAIL: "on" }))).toBeNull()
    expect(handoverInviteMail(env())?.origin).toBe("https://platypus.example.test")
    expect(handoverInviteMail(env({ PLATYPUS_MAIL_ALLOWLIST: "Taylor@Example.test" }))?.allowlist).toEqual(["taylor@example.test"])
  })

  it("sends one plain-text email to Resend with the idempotency key", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ id: "email-1" }), { status: 200 }))
    const mail = handoverInviteMail(env(), fetcher as unknown as typeof fetch)!
    expect(await mail.send({ to: "taylor@example.test", subject: "S", text: "T", key: "k-1" })).toEqual({ ok: true })
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://api.resend.com/emails")
    expect((init.headers as Record<string, string>)["idempotency-key"]).toBe("k-1")
    expect(JSON.parse(init.body as string)).toEqual({ from: "Platypus <notify@mail.example.test>", to: ["taylor@example.test"], subject: "S", text: "T" })
    const refused = handoverInviteMail(env(), (async () => new Response("{}", { status: 422 })) as unknown as typeof fetch)!
    expect(await refused.send({ to: "a@example.test", subject: "S", text: "T", key: "k" })).toEqual({ ok: false, retry: false })
  })
})
