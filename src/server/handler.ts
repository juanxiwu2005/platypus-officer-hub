import type { DemoState } from "../data/types"
import type { ActionsResponse, ClubError, ClubErrorReason, ClubSnapshot, LoadResponse, MeResponse, SeatsResponse } from "./contract"
import { applyForPerson, catchUpToday, claimableSeat, dateIn, DEFAULT_TIME_ZONE, newClub, personalize, validActions } from "./core"

/**
 * /api/club/* without the network (server migration step 1). netlify/functions/club.mts reads the request and passes the
 * parsed body and the access token here; `db` is Supabase in production and an in-memory fake in tests.
 */

export interface ClubRow {
  id: string
  name: string
  invite_code: string
  state: DemoState
  version: number
  /** IANA time zone of the club: its date moves forward by this zone's calendar day. */
  timezone: string
}

export interface MemberRow {
  club_id: string
  person_id: string
  is_admin: boolean
}

/** Who made a change and which kinds of action it held. Action type names only, never their content. */
export interface AuditNote { userId: string; personId: string; actions: string[] }

export interface ClubDb {
  /** The account an access token belongs to, or null when the token is missing, expired or not valid. */
  userFromToken(token: string): Promise<{ id: string; email: string | null } | null>
  memberships(userId: string): Promise<(MemberRow & { name: string })[]>
  membership(userId: string, clubId: string): Promise<MemberRow | null>
  loadClub(clubId: string): Promise<ClubRow | null>
  clubByInvite(invite: string): Promise<ClubRow | null>
  /**
   * Compare and swap: writes only while the stored version is still `fromVersion`, then the version becomes fromVersion + 1.
   * The audit row for the change is stored in the same transaction.
   */
  saveClub(clubId: string, fromVersion: number, state: DemoState, name: string, audit: AuditNote): Promise<boolean>
  createClub(userId: string, name: string, invite: string, personId: string, state: DemoState): Promise<string>
  joinClub(userId: string, invite: string, personId: string): Promise<"joined" | "invalid" | "already_member" | "seat_taken">
  /** The person ids already held by an account in this club. */
  seatHolders(clubId: string): Promise<string[]>
}

export interface Reply { status: number; body: unknown }

export type ClubOp = "me" | "load" | "actions" | "create" | "join" | "seats"

const MESSAGES: Record<ClubErrorReason, string> = {
  signin: "Sign in again to continue.",
  not_member: "You are not a member of this club.",
  invalid: "This request was not valid.",
  seat_taken: "Someone has already joined as this officer. Ask your president for a new invite.",
  already_member: "You are already a member of this club.",
  busy: "The club changed while saving. Try again.",
  unavailable: "The club could not be reached. Try again in a moment.",
}
const STATUS: Record<ClubErrorReason, number> = { signin: 401, not_member: 403, invalid: 400, seat_taken: 409, already_member: 409, busy: 409, unavailable: 503 }

export const fail = (reason: ClubErrorReason): Reply => ({ status: STATUS[reason], body: { ok: false, reason, message: MESSAGES[reason] } satisfies ClubError })
const ok = (body: unknown): Reply => ({ status: 200, body })

/** Saving the club retries this many times on the latest copy when another officer saved in between. */
export const SAVE_ATTEMPTS = 4
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface ClubRequest {
  op: ClubOp
  token: string | null
  /** Parsed JSON body for POST requests. */
  body?: unknown
  /** Query parameters for GET requests. */
  query?: URLSearchParams
  now: number
}

export async function handleClub(req: ClubRequest, db: ClubDb): Promise<Reply> {
  // The seat list needs no account: a person opening an invite link picks their seat before they sign up.
  if (req.op === "seats") return openSeats(req, db)
  const user = req.token ? await db.userFromToken(req.token) : null
  if (!user) return fail("signin")
  switch (req.op) {
    case "me": {
      const rows = await db.memberships(user.id)
      return ok({ ok: true, userId: user.id, email: user.email, clubs: rows.map(r => ({ clubId: r.club_id, name: r.name, personId: r.person_id, isAdmin: r.is_admin })) } satisfies MeResponse)
    }
    case "load": {
      const clubId = req.query?.get("club") ?? ""
      if (!UUID.test(clubId)) return fail("invalid")
      const member = await db.membership(user.id, clubId)
      if (!member) return fail("not_member")
      const saved = await saveWith(db, clubId, state => state, req.now, { userId: user.id, personId: member.person_id, actions: [] })
      if (!saved) return fail("busy")
      const since = Number(req.query?.get("since"))
      if (Number.isInteger(since) && since === saved.row.version) return ok({ ok: true, unchanged: true, version: since } satisfies LoadResponse)
      return ok({ ok: true, snapshot: snapshot(saved.row, member.person_id) } satisfies LoadResponse)
    }
    case "actions": {
      const body = req.body as { clubId?: unknown; actions?: unknown } | undefined
      const clubId = typeof body?.clubId === "string" ? body.clubId : ""
      if (!UUID.test(clubId) || !validActions(body?.actions)) return fail("invalid")
      const actions = body.actions
      const member = await db.membership(user.id, clubId)
      if (!member) return fail("not_member")
      let refused: number[] = []
      const saved = await saveWith(db, clubId, state => { const r = applyForPerson(state, member.person_id, actions); refused = r.refused; return r.state }, req.now, { userId: user.id, personId: member.person_id, actions: actions.map(a => a.type) })
      if (!saved) return fail("busy")
      return ok({ ok: true, snapshot: snapshot(saved.row, member.person_id), refused } satisfies ActionsResponse)
    }
    case "create": {
      const club = newClub(req.body as never, dateIn(DEFAULT_TIME_ZONE, req.now))
      if (!club.ok) return fail("invalid")
      const clubId = await db.createClub(user.id, club.name, club.invite, club.personId, club.state)
      return ok({ ok: true, snapshot: { clubId, version: 1, personId: club.personId, state: personalize(club.state, club.personId) } satisfies ClubSnapshot })
    }
    case "join": {
      const body = req.body as { invite?: unknown; person?: unknown } | undefined
      const invite = typeof body?.invite === "string" ? body.invite : "", person = typeof body?.person === "string" ? body.person : ""
      if (!UUID.test(invite) || !person || person.length > 100) return fail("invalid")
      const club = await db.clubByInvite(invite)
      if (!club || !claimableSeat(club.state, person)) return fail("invalid")
      const outcome = await db.joinClub(user.id, invite, person)
      if (outcome !== "joined") return fail(outcome)
      return ok({ ok: true, snapshot: snapshot(club, person) })
    }
  }
}

/**
 * GET /seats: the club's name and its unclaimed officer seats (person id, name, role), for whoever holds the invite code.
 * It reveals only what the invite link already implies and works without a token. The invite code is a random UUID, and
 * club.mts rate-limits every GET as before.
 */
async function openSeats(req: ClubRequest, db: ClubDb): Promise<Reply> {
  const invite = req.query?.get("invite") ?? ""
  if (!UUID.test(invite)) return fail("invalid")
  const club = await db.clubByInvite(invite)
  if (!club) return fail("invalid")
  const held = new Set(await db.seatHolders(club.id))
  const seats = club.state.people.filter(p => !held.has(p.id) && claimableSeat(club.state, p.id))
    .map(p => ({ personId: p.id, name: p.name, role: club.state.roles.find(r => r.id === p.roleId)?.displayName ?? "" }))
  return ok({ ok: true, club: club.name, seats } satisfies SeatsResponse)
}

const snapshot = (row: ClubRow, personId: string): ClubSnapshot => ({ clubId: row.id, version: row.version, personId, state: personalize(row.state, personId) })

/**
 * Load the club, bring its date up to today, apply `change`, and save with compare and swap. When another officer saved first,
 * start again from their copy: actions are intentions ("tick this step"), so they apply to the newest club. Returns null after
 * SAVE_ATTEMPTS lost races. An unchanged club is not written.
 */
async function saveWith(db: ClubDb, clubId: string, change: (state: DemoState) => DemoState, now: number, audit: AuditNote): Promise<{ row: ClubRow } | null> {
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    const row = await db.loadClub(clubId)
    if (!row) return null
    const dated = catchUpToday(row.state, dateIn(row.timezone, now))
    const next = change(dated)
    if (next === row.state || (dated === row.state && sameClub(next, row.state))) return { row }
    if (await db.saveClub(clubId, row.version, next, next.org.name.trim() || row.name, audit)) return { row: { ...row, state: next, name: next.org.name.trim() || row.name, version: row.version + 1 } }
  }
  return null
}

/** applyForPerson copies the record to set viewerId even when every action was refused; that copy is not a change. */
function sameClub(a: DemoState, b: DemoState): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof DemoState>
  for (const key of keys) if (key !== "viewerId" && a[key] !== b[key]) return false
  return true
}
