import { beginFounderAccountSetup, isAccountSetupAcceptance, syncVerifiedAccountEmail } from "./accountSetup"
import { stampAutomaticActivation } from "../reminders/activation"
import "../data/runFlow" // Register the event editor reducer in this server entry too.
import type { DemoState } from "../data/types"
import { mayManageHandover } from "../lib/handoverSteps"
import { operationalEmail } from "../lib/operationalEmail"
import type { TestToolKind } from "../data/store"
import type { ActionsResponse, BootstrapResponse, ClubError, ClubErrorReason, ClubSnapshot, LoadResponse, MeResponse, SeatsResponse, TestToolResponse } from "./contract"
import { actorFor, applyForPerson, catchUpToday, claimableSeat, dateIn, DEFAULT_TIME_ZONE, mayTestViewAs, mayUseTestTools, moveClubClock, newClub, personalize, rebuildClub, seatEmailMatches, validActions, type Actor, type TestGate } from "./core"
import type { SubmissionHistoryFile, SubmissionHistoryPage } from "../taskDetails/contracts"
import { validAttachment } from "../taskDetails/data"
import { fallbackHistorySource, HISTORY_PAGE_SIZE, historyAuthority, memberReadScope, parseHistoryRead, type HistoryRead, type HistorySource } from "./taskSubmissionHistory"
import { mutationHash, mutationReceipt, withMutationReceipt, withoutMutationReceipts } from "./mutations"
import { allowsStagedTaskFile, requestedTaskFiles, type TaskFilesDb } from "./taskFiles"
import { fallbackTaskExportSource, parseTaskExportRead, type TaskExportRead, type TaskExportSource } from "./personalTaskExport"
import { PERSONAL_TASK_EXPORT_PAGE_SIZE, type PersonalTaskExportPage } from "../taskDetails/personalExportContracts"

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
  /**
   * A test club (migration 20261205000000): the only kind the test tools may change. Read only while PLATYPUS_TEST_TOOLS is on;
   * absent counts as false.
   */
  is_test?: boolean
}

export interface ClubVersion {
  version: number
  timezone: string
  today: string | null
}

export interface MemberRow {
  club_id: string
  person_id: string
  is_admin: boolean
}

/**
 * Who made a change and which kinds of action it held. Action type names only, never their content. `personId` is always the
 * account's own seat; `actingAs` is the member the change ran as during test-mode member switching.
 */
export interface AuditNote { userId: string; personId: string; actions: string[]; actingAs?: string; attachmentIds?: string[] }

export type CreateOutcome = { outcome: "created"; clubId: string } | { outcome: "already_in_other_club" }
export type JoinOutcome = "joined" | "invalid" | "already_member" | "already_in_other_club" | "seat_taken"
/** Who used which test tool, and for the clock the date it moved to. Never any club content. */
export interface TestAuditNote { userId: string; personId: string; tool: TestToolKind; date?: string }

export interface HandoverMailRequest {
  clubId: string
  version: number
  userId: string
  actorId: string
  invite: string
  personId: string
  address: string
  club: string
  person: string
  position: string
  date: string
  isTest: boolean
}
export type HandoverMailOutcome = "accepted" | "retry" | "not_allowed"

export interface ClubDb {
  sendHandoverMail?(request: HandoverMailRequest): Promise<HandoverMailOutcome>
  taskFiles?: TaskFilesDb
  taskFileUploads?: boolean
  assignmentEmail?: boolean
  /**
   * This deployment's daily reminder worker is on (PLATYPUS_REMINDER_EMAIL). `testClubsOnly`: the Preview run, which emails only
   * clubs marked `is_test`; otherwise the production run, which emails only real clubs (netlify/lib/reminderEmail.mts).
   */
  reminderEmail?: { testClubsOnly: boolean }
  /** The account an access token belongs to, or null when the token is missing, expired or not valid. */
  userFromToken(token: string): Promise<{ id: string; email: string | null; verifiedEmail?: string | null } | null>
  memberships(userId: string): Promise<(MemberRow & { name: string })[]>
  membership(userId: string, clubId: string): Promise<MemberRow | null>
  /** The signed-in account's membership and snapshot, joined in a single database query. */
  bootstrapMemberships?(userId: string): Promise<(MemberRow & { club: ClubRow })[]>
  /** An account's membership and the bound club's version and date, read together without pulling its state. */
  memberClubVersion?(userId: string, clubId: string): Promise<(MemberRow & { club: ClubVersion }) | null>
  /** Check the bound seat's onboarding marker without assembling private task data. */
  memberSetupPending?(userId: string, clubId: string): Promise<boolean | null>
  /** A scoped history slice. Undefined means the optional RPC has not been installed yet. */
  taskSubmissionSource?(userId: string, clubId: string, read: HistoryRead): Promise<HistorySource | null | undefined>
  personalTaskExportSource?(userId: string, clubId: string, read: TaskExportRead): Promise<TaskExportSource | null | undefined>
  loadClub(clubId: string): Promise<ClubRow | null>
  clubByInvite(invite: string): Promise<ClubRow | null>
  /**
   * The seat a targeted handover invitation names. `joinInvite` and `address` come only from the fallback for a database without
   * migration 20261213015000 (handover_invite_seat missing): join_club is then called with the club's own invite (`joinInvite`),
   * and the handler first requires the account's confirmed address to equal the nominee's saved `address`.
   */
  handoverInviteSeat?(invite: string, userId?: string): Promise<{ clubId: string; club: string; personId: string; name: string; role: string; joinInvite?: string; address?: string } | null>
  /**
   * Compare and swap: writes only while the stored version is still `fromVersion`, then the version becomes fromVersion + 1.
   * The audit row for the change is stored in the same transaction.
   */
  saveClub(clubId: string, fromVersion: number, state: DemoState, name: string, audit: AuditNote): Promise<boolean>
  /**
   * Create the club and make the account its admin member, unless the account already belongs to a club (one club per account,
   * docs/adr/0001-one-club-per-account.md). The database enforces this too, with a unique index on club_members.user_id.
   */
  createClub(userId: string, name: string, invite: string, personId: string, state: DemoState): Promise<CreateOutcome>
  /** Same club again: already_member. Any other club while the account belongs to one: already_in_other_club. */
  joinClub(userId: string, invite: string, personId: string): Promise<JoinOutcome>
  /** The person ids already held by an account in this club. */
  seatHolders(clubId: string): Promise<string[]>
  /**
   * A test tool's change (DECISIONS.md §10): compare and swap as saveClub, but only for a test club, and in the same transaction
   * the stored club (at `fromVersion`) is copied to a backup and the audit row names the tool. False when somebody saved first.
   */
  saveTestChange(clubId: string, fromVersion: number, state: DemoState, name: string, audit: TestAuditNote): Promise<boolean>
}

export interface Reply { status: number; body: unknown }

export type ClubOp = "me" | "bootstrap" | "load" | "task_submissions" | "personal_task_export" | "actions" | "create" | "join" | "seats" | "handover_invite" | "test_reset" | "test_fresh" | "test_clock"

const MESSAGES: Record<ClubErrorReason, string> = {
  signin: "Sign in again to continue.",
  not_member: "You are not a member of this club.",
  invalid: "This request was not valid.",
  seat_taken: "Someone has already joined as this officer. Ask your president to contact the Platypus team.",
  seat_email: "This seat is saved for a different email. Sign in with the email your president added for you, or ask your president to update it.",
  already_member: "You are already a member of this club.",
  already_in_other_club: "This account already belongs to a club. For now, an account can be in only one club.",
  busy: "The club changed while saving. Try again.",
  history_changed: "This task or your access changed. Reopen its history.",
  export_changed: "Your club data or access changed. Start the export again.",
  unavailable: "The club could not be reached. Try again in a moment.",
  not_allowed: "Test tools are not switched on for this club.",
}
const STATUS: Record<ClubErrorReason, number> = { signin: 401, not_member: 403, invalid: 400, seat_taken: 409, seat_email: 403, already_member: 409, already_in_other_club: 409, busy: 409, history_changed: 409, export_changed: 409, unavailable: 503, not_allowed: 403 }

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
  /** Test-mode member switching is switched on for this server (legacy PLATYPUS_TEST_VIEW_AS=on). Off when absent. */
  testViewAs?: boolean
  /** The test tools are switched on for this server (PLATYPUS_TEST_TOOLS=on): they also allow member switching, in test clubs. */
  testTools?: boolean
}

const gateFor = (req: ClubRequest, row: Pick<ClubRow, "is_test"> | null): TestGate =>
  ({ viewAs: req.testViewAs === true, tools: req.testTools === true, isTest: row?.is_test === true })

export async function handleClub(req: ClubRequest, db: ClubDb): Promise<Reply> {
  // The seat list needs no account: a person opening an invite link picks their seat before they sign up.
  if (req.op === "seats") return openSeats(req, db)
  const user = req.token ? await db.userFromToken(req.token) : null
  if (!user) return fail("signin")
  const note = (personId: string, actions: string[], actor: Actor): AuditNote =>
    ({ userId: user.id, personId, actions, ...(actor.ok && actor.actingAs ? { actingAs: actor.actingAs } : {}) })
  switch (req.op) {
    case "me": {
      const rows = await db.memberships(user.id)
      return ok({ ok: true, userId: user.id, email: user.email, clubs: rows.map(r => ({ clubId: r.club_id, name: r.name, personId: r.person_id, isAdmin: r.is_admin })) } satisfies MeResponse)
    }
    case "bootstrap": {
      const preferred = req.query?.get("club")
      const memberships = db.bootstrapMemberships ? await db.bootstrapMemberships(user.id)
        : (await db.memberships(user.id)).map(member => ({ ...member, club: undefined }))
      const member = memberships.find(row => row.club_id === preferred) ?? memberships[0]
      if (!member) return ok({ ok: true, email: user.email, snapshot: null } satisfies BootstrapResponse)
      const loaded = await loadForMember(req, db, user.id, member, actor => note(member.person_id, [], actor), { initial: member.club, verifiedEmail: user.verifiedEmail })
      if (!loaded) return fail("busy")
      if (loaded === "refused") return fail("not_member")
      return ok({ ok: true, email: user.email, snapshot: snapshot(loaded.row, user.id, member.person_id, gateFor(req, loaded.row), loaded.actor, req.now, db) } satisfies BootstrapResponse)
    }
    case "load": {
      const clubId = req.query?.get("club") ?? ""
      if (!UUID.test(clubId)) return fail("invalid")
      const actAs = req.query?.get("actAs") ?? undefined
      const since = Number(req.query?.get("since"))
      const seat = req.query?.get("seat")
      const canCheckVersion = Number.isSafeInteger(since) && since > 0 && !actAs && !req.testViewAs && !req.testTools
      let member: MemberRow | null
      if (canCheckVersion && seat && db.memberClubVersion) {
        const current = await db.memberClubVersion(user.id, clubId)
        if (current?.person_id === seat && current.club.version === since && current.club.today !== null
          && current.club.today >= dateIn(current.club.timezone, req.now)) {
          return ok({ ok: true, unchanged: true, version: since } satisfies LoadResponse)
        }
        member = current
      } else {
        member = await db.membership(user.id, clubId)
      }
      if (!member) return fail("not_member")
      const loaded = await loadForMember(req, db, user.id, member, actor => note(member.person_id, [], actor), { actAs, verifiedEmail: user.verifiedEmail })
      if (!loaded) return fail("busy")
      if (loaded === "refused") return fail("not_member")
      if (canCheckVersion && since === loaded.row.version && (!seat || seat === member.person_id)) {
        return ok({ ok: true, unchanged: true, version: since } satisfies LoadResponse)
      }
      return ok({ ok: true, snapshot: snapshot(loaded.row, user.id, member.person_id, gateFor(req, loaded.row), loaded.actor, req.now, db) } satisfies LoadResponse)
    }
    case "task_submissions":
      return readTaskSubmissions(req, db, user.id)
    case "personal_task_export":
      return readPersonalTaskExport(req, db, user.id)
    case "actions": {
      const body = req.body as { clubId?: unknown; expectedPersonId?: unknown; actions?: unknown; actAs?: unknown; atomic?: unknown; mutationId?: unknown } | undefined
      const clubId = typeof body?.clubId === "string" ? body.clubId : ""
      if (!UUID.test(clubId) || !validActions(body?.actions)) return fail("invalid")
      const actions = body.actions
      const wantsEmail = actions.some(action => action.type === "sendTaskEmail" && action.delivery !== undefined)
      if (body.atomic !== undefined && typeof body.atomic !== "boolean") return fail("invalid")
      const atomic = body.atomic === true
      const mutationId = body.mutationId
      if (mutationId !== undefined && (typeof mutationId !== "string" || !UUID.test(mutationId))) return fail("invalid")
      const member = await db.membership(user.id, clubId)
      if (!member || body.expectedPersonId !== member.person_id) return fail("not_member")
      const fileIds = db.taskFiles && db.taskFileUploads && !body.actAs ? requestedTaskFiles(actions) : []
      const readyFiles = fileIds.length && db.taskFiles ? await db.taskFiles.load(clubId, fileIds) : []
      const byId = new Map(readyFiles.map(file => [file.id, file]))
      let refused: number[] = []
      let attachmentIds: string[] = []
      let missingSeat = false
      const seen: { actor: Actor } = { actor: { ok: false } }
      const saved = await saveWith(db, clubId, (state, row) => {
        attachmentIds = []
        missingSeat = !state.people.some(person => person.id === member.person_id)
        if (missingSeat) return null
        // Test-mode member switching: an actAs the server does not allow refuses the whole request rather than running as the seat.
        seen.actor = actorFor(state, member.person_id, body.actAs, gateFor(req, row))
        if (!seen.actor.ok) return null
        const newConsent = actions.some(action => isAccountSetupAcceptance(action) || (action.type === "setReminderEmailConsent" && action.allowed))
        if (seen.actor.actingAs && (newConsent || actions.some(action => action.type === "setReminderEmailConsent" || action.type === "setReminderInboxMark"))) return null
        const verifiedEmail = user.verifiedEmail?.trim()
        if (newConsent && (!verifiedEmail || verifiedEmail !== state.people.find(person => person.id === member.person_id)?.accountEmail)) return null
        const hash = mutationId ? mutationHash(atomic, seen.actor.personId, actions) : null
        if (mutationId) {
          const receipt = mutationReceipt(state, mutationId, user.id, req.now)
          if (receipt) {
            if (receipt.hash !== hash) return null
            refused = receipt.refused
            return state
          }
        }
        if (wantsEmail && (!db.assignmentEmail || row.is_test || seen.actor.actingAs)) return null
        const r = applyForPerson(state, seen.actor.personId, actions, req.now, (node, file) => {
          const staged = byId.get(file.id)
          return !!staged && allowsStagedTaskFile(staged, node, file, user.id, member.person_id, req.now)
        })
        refused = atomic && r.refused.length ? actions.map((_, i) => i) : r.refused
        const next = refused.length === actions.length ? state : r.state
        if (next !== state) attachmentIds = [...new Set(r.attachedIds)]
        return mutationId && hash && next !== state
          ? withMutationReceipt(next, { id: mutationId, userId: user.id, hash, refused, at: req.now }, state)
          : next
      }, req.now, () => ({
        ...note(member.person_id, actions.filter((_, i) => !refused.includes(i)).map(a => a.type), seen.actor),
        ...(attachmentIds.length ? { attachmentIds } : {}),
      }), {
        stillAuthorized: async () => (await db.membership(user.id, clubId))?.person_id === member.person_id,
        capSize: true,
      })
      if (saved === "revoked") return fail("not_member")
      if (saved === "refused") return fail(missingSeat ? "not_member" : "invalid")
      if (!saved) return fail("busy")
      return ok({ ok: true, snapshot: snapshot(saved.row, user.id, member.person_id, gateFor(req, saved.row), seen.actor, req.now, db), refused } satisfies ActionsResponse)
    }
    case "create": {
      const club = newClub(req.body as never, dateIn(DEFAULT_TIME_ZONE, req.now))
      if (!club.ok) return fail("invalid")
      // One club per account: checked here first, and again by create_club in the same transaction as the insert.
      if ((await db.memberships(user.id)).length) return fail("already_in_other_club")
      const setup = user.verifiedEmail ? beginFounderAccountSetup(club.state, club.personId) : club.state
      const state = stampAutomaticActivation(null, syncVerifiedAccountEmail(setup, club.personId, user.verifiedEmail), req.now)
      const created = await db.createClub(user.id, club.name, club.invite, club.personId, state)
      if (created.outcome !== "created") return fail(created.outcome)
      // A new club is never a test club: the owner marks one in the database.
      return ok({ ok: true, snapshot: snapshot({ id: created.clubId, version: 1, state }, user.id, club.personId, gateFor(req, null), { ok: true, personId: club.personId }, req.now, db) })
    }
    case "handover_invite": {
      const body = req.body as { clubId?: unknown; roleId?: unknown; personId?: unknown } | undefined
      if (!db.sendHandoverMail) return fail("unavailable")
      const { clubId, roleId, personId } = body ?? {}
      if (typeof clubId !== "string" || !UUID.test(clubId) || typeof roleId !== "string" || !roleId || roleId.length > 100 ||
          typeof personId !== "string" || !personId || personId.length > 100) return fail("invalid")
      const member = await db.membership(user.id, clubId)
      if (!member) return fail("not_member")
      const row = await db.loadClub(clubId)
      if (!row || !mayManageHandover({ ...row.state, viewerId: member.person_id, memberSnapshot: true }, roleId)) return fail("not_member")
      const record = row.state.handoffRoles.find(entry => entry.roleId === roleId && !entry.completed && entry.incomingId === personId)
      const candidate = row.state.people.find(person => person.id === personId && person.incomingFor === roleId && !person.leftOn)
      const address = operationalEmail(candidate?.email)
      if (!record?.inviteCode || !UUID.test(record.inviteCode) || !candidate || !address || candidate.setupCompletedOn) return fail("invalid")
      const outcome = await db.sendHandoverMail({
        clubId, version: row.version, userId: user.id, actorId: member.person_id, invite: record.inviteCode, personId, address,
        club: row.name, person: candidate.name, position: row.state.roles.find(role => role.id === roleId)?.displayName ?? "officer",
        date: dateIn(row.timezone || DEFAULT_TIME_ZONE, req.now), isTest: row.is_test === true,
      })
      return ok({ ok: true, outcome })
    }
    case "join": {
      const body = req.body as { invite?: unknown; person?: unknown } | undefined
      const invite = typeof body?.invite === "string" ? body.invite : "", person = typeof body?.person === "string" ? body.person : ""
      if (!UUID.test(invite) || !person || person.length > 100) return fail("invalid")
      const club = await db.clubByInvite(invite)
      const targeted = club ? null : await db.handoverInviteSeat?.(invite, user.id)
      const clubId = club?.id ?? targeted?.clubId
      if (!clubId || (club ? !claimableSeat(club.state, person) : targeted?.personId !== person)) return fail("invalid")
      // Fallback for the hosted join_club without migration 20261213015000: the same confirmed-address check that migration does
      // under the club lock, done here before the claim (the earlier join_club also compares the account's address).
      if (targeted?.address !== undefined && user.verifiedEmail?.trim().toLowerCase() !== targeted.address) return fail("invalid")
      // One club per account: a member of this club keeps already_member (from join_club); any other club is refused here first,
      // and again by join_club in the same transaction as the insert.
      const clubs = await db.memberships(user.id)
      if (clubs.length && !clubs.some(m => m.club_id === clubId)) return fail("already_in_other_club")
      // Owner decision O-1 (2026-12-15): through the club-wide link, a seat the president saved with a real email is claimed only by
      // the account whose verified sign-in email matches it. Seats saved without one stay first-come (docs/server-migration/PLAN.md).
      // A member of this club still gets already_member from join_club.
      if (club && !clubs.length && !seatEmailMatches(club.state, person, user.verifiedEmail)) return fail("seat_email")
      const outcome = await db.joinClub(user.id, targeted?.joinInvite ?? invite, person)
      if (outcome !== "joined") return fail(outcome)
      // Re-read after the claim so a snapshot taken before a transfer never exposes the old officer view.
      const joined = db.bootstrapMemberships ? (await db.bootstrapMemberships(user.id)).find(row => row.club_id === clubId) : undefined
      const current = db.bootstrapMemberships ? joined?.club : await db.loadClub(clubId)
      const member = db.bootstrapMemberships ? joined : await db.membership(user.id, clubId)
      if (!current || member?.person_id !== person || !current.state.people.some(entry => entry.id === person)) return fail("not_member")
      const loaded = await loadForMember(req, db, user.id, member, actor => note(person, [], actor),
        { initial: current, verifiedEmail: user.verifiedEmail })
      if (!loaded) return fail("busy")
      if (loaded === "refused") return fail("not_member")
      return ok({ ok: true, snapshot: snapshot(loaded.row, user.id, person, gateFor(req, loaded.row), loaded.actor, req.now, db) })
    }
    case "test_reset": case "test_fresh": case "test_clock":
      return testTool(req, db, user.id)
  }
}

const TOOL_OF: Record<"test_reset" | "test_fresh" | "test_clock", TestToolKind> = { test_reset: "reset", test_fresh: "fresh", test_clock: "clock" }

/**
 * POST /test/reset, /test/fresh, /test/clock (DECISIONS.md §10, REVIEW.md §5). Allowed only with PLATYPUS_TEST_TOOLS on, in a club
 * marked `is_test`, for the account whose seat is the club's president; anything else is `not_allowed`. The change runs as that
 * seat on the club brought up to today, and saveTestChange backs the stored club up and writes the audit row with it.
 */
async function testTool(req: ClubRequest, db: ClubDb, userId: string): Promise<Reply> {
  if (req.testTools !== true) return fail("not_allowed")
  const tool = TOOL_OF[req.op as keyof typeof TOOL_OF]
  const body = req.body as { clubId?: unknown; date?: unknown; actAs?: unknown } | undefined
  const clubId = typeof body?.clubId === "string" ? body.clubId : ""
  if (!UUID.test(clubId)) return fail("invalid")
  const member = await db.membership(userId, clubId)
  if (!member) return fail("not_member")
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    const row = await db.loadClub(clubId)
    if (!row) return fail("busy")
    const gate = gateFor(req, row)
    if (!mayUseTestTools(row.state, member.person_id, gate)) return fail("not_allowed")
    const dated = catchUpToday(row.state, dateIn(row.timezone, req.now))
    const changed = tool === "clock" ? moveClubClock(dated, body?.date) : rebuildClub(dated, member.person_id, tool === "reset")
    if (!changed) return fail("invalid")
    const next = tool === "clock" ? changed : stampAutomaticActivation(dated, changed, req.now, true)
    const name = next.org.name.trim() || row.name
    const audit: TestAuditNote = { userId, personId: member.person_id, tool, ...(tool === "clock" ? { date: next.today } : {}) }
    if (await db.saveTestChange(clubId, row.version, next, name, audit)) {
      const saved: ClubRow = { ...row, state: next, name, version: row.version + 1 }
      const actor = actorFor(next, member.person_id, body?.actAs, gate)
      return ok({ ok: true, snapshot: snapshot(saved, userId, member.person_id, gate, actor.ok ? actor : { ok: true, personId: member.person_id }, req.now, db) } satisfies TestToolResponse)
    }
    if ((await db.membership(userId, clubId))?.person_id !== member.person_id) return fail("not_member")
  }
  return fail("busy")
}

/** Verify the bound seat and compute the authorized view while loading or advancing the club date. */
async function loadForMember(req: ClubRequest, db: ClubDb, userId: string, member: MemberRow, audit: (actor: Actor) => AuditNote,
  { initial, actAs, verifiedEmail }: { initial?: ClubRow; actAs?: string; verifiedEmail?: string | null }): Promise<{ row: ClubRow; actor: Actor } | "refused" | null> {
  const own: Actor = { ok: true, personId: member.person_id }
  let seen: Actor = own
  const result = await saveWith(db, member.club_id, (state, row) => {
    if (!row.state.people.some(person => person.id === member.person_id)) return null
    const actor = actorFor(state, member.person_id, actAs, gateFor(req, row))
    // An unavailable test viewer falls back to the account's real seat on a read.
    seen = actor.ok ? actor : own
    return syncVerifiedAccountEmail(state, member.person_id, verifiedEmail)
  }, req.now, () => audit(seen), {
    initial, stillAuthorized: async () => (await db.membership(userId, member.club_id))?.person_id === member.person_id,
  })
  if (!result || typeof result === "string") return result === "revoked" ? "refused" : result
  return { row: result.row, actor: seen }
}

/** Every page and file read rechecks membership, the actor and the task revision. */
async function taskReadMember(db: ClubDb, userId: string, clubId: string): Promise<{ member: MemberRow; row: ClubRow } | null> {
  const member = await db.membership(userId, clubId)
  const row = member && await db.loadClub(clubId)
  if (!member || !row || row.state.people.some(person => person.id === member.person_id && person.accountSetup === "member")) return null
  return { member, row }
}

async function readTaskSubmissions(req: ClubRequest, db: ClubDb, userId: string): Promise<Reply> {
  const clubId = req.query?.get("club") ?? ""
  const read = parseHistoryRead(req.query)
  if (!UUID.test(clubId) || !read) return fail("invalid")
  if (db.memberSetupPending && await db.memberSetupPending(userId, clubId) !== false) return fail("not_member")
  let source = await db.taskSubmissionSource?.(userId, clubId, read)
  if (source === undefined) {
    const context = await taskReadMember(db, userId, clubId)
    if (!context) return fail("not_member")
    const { member, row } = context
    if ((await db.membership(userId, clubId))?.person_id !== member.person_id) return fail("not_member")
    source = fallbackHistorySource(row, member, read)
  }
  if (!source || !source.authority.people.some(person => person.id === source.ownerId)) return fail("not_member")
  const gate = gateFor(req, source)
  const actor = actorFor(source.authority, source.ownerId, read.actor, gate)
  if (!actor.ok) return fail("history_changed")
  const scope = memberReadScope(clubId, userId, source.authority, source.ownerId, actor.personId, mayTestViewAs(source.authority, source.ownerId, gate))
  if (scope !== read.scope || source.revision !== read.revision || !source.anchorFound) return fail("history_changed")
  if (read.file) return source.file && validAttachment(source.file)
    ? ok({ ok: true, file: source.file } satisfies SubmissionHistoryFile) : fail("invalid")
  const entries = source.entries.slice(0, HISTORY_PAGE_SIZE)
  const next = source.entries.length > HISTORY_PAGE_SIZE ? entries.at(-1)?.id ?? null : null
  return ok({ ok: true, entries, next } satisfies SubmissionHistoryPage)
}

/** Only an account's own seat can export its work, from a single currently authorized club version. */
async function readPersonalTaskExport(req: ClubRequest, db: ClubDb, userId: string): Promise<Reply> {
  const clubId = req.query?.get("club") ?? ""
  const read = parseTaskExportRead(req.query)
  if (!UUID.test(clubId) || !read) return fail("invalid")
  if (db.memberSetupPending && await db.memberSetupPending(userId, clubId) !== false) return fail("not_member")
  let source = await db.personalTaskExportSource?.(userId, clubId, read)
  if (source === undefined) {
    const context = await taskReadMember(db, userId, clubId)
    if (!context) return fail("not_member")
    const { member, row } = context
    if ((await db.membership(userId, clubId))?.person_id !== member.person_id) return fail("not_member")
    source = fallbackTaskExportSource(row, member, read)
  }
  if (!source || !source.authority.people.some(person => person.id === source.ownerId)) return fail("not_member")
  const testViewAs = mayTestViewAs(source.authority, source.ownerId, gateFor(req, source))
  const scope = memberReadScope(clubId, userId, source.authority, source.ownerId, source.ownerId, testViewAs)
  if (scope !== read.scope || source.revision !== read.revision) return fail("export_changed")
  if (source.readable === false) return fail("unavailable")
  if (read.verify) return ok({ ok: true })
  if (read.file) return source.file?.dataUrl && validAttachment(source.file)
    ? ok({ ok: true, file: source.file } satisfies SubmissionHistoryFile) : fail("invalid")
  const entries = source.entries.slice(0, PERSONAL_TASK_EXPORT_PAGE_SIZE)
  const next = source.entries.length > PERSONAL_TASK_EXPORT_PAGE_SIZE ? entries.at(-1)?.cursor ?? null : null
  return ok({ ok: true, entries, next } satisfies PersonalTaskExportPage)
}

/** The club for one member. With an actor acting as someone else, the state is that person's view and `actingAs` names them. */
function snapshot(row: Pick<ClubRow, "id" | "version" | "state" | "is_test">, accountId: string, personId: string, gate: TestGate, actor: Actor, serverNow: number, db: ClubDb): ClubSnapshot {
  const actingAs = actor.ok ? actor.actingAs : undefined
  const viewerId = actingAs ?? personId
  const testViewAs = mayTestViewAs(row.state, personId, gate)
  const view = personalize(withoutMutationReceipts(row.state), viewerId, personId, true)
  return {
    clubId: row.id, version: row.version, serverNow, personId, accountId,
    state: { ...view, memberReadScope: memberReadScope(row.id, accountId, historyAuthority(row.state), personId, viewerId, testViewAs) },
    ...(actingAs ? { actingAs } : {}),
    ...(testViewAs ? { testViewAs: true } : {}),
    ...(mayUseTestTools(row.state, personId, gate) ? { testTools: true } : {}),
    ...(db.taskFiles ? { taskFiles: true, taskFileUploads: db.taskFileUploads === true } : {}),
    ...(db.assignmentEmail && !row.is_test && !actingAs ? { assignmentEmail: true } : {}),
    ...(db.sendHandoverMail && !actingAs ? { handoverMail: true } : {}),
    ...(db.reminderEmail && db.reminderEmail.testClubsOnly === (row.is_test === true) && !actingAs ? { reminderEmail: true } : {}),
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
  if (!club) {
    const targeted = await db.handoverInviteSeat?.(invite)
    if (!targeted) return fail("invalid")
    const { personId, name, role } = targeted
    return ok({ ok: true, club: targeted.club, seats: [{ personId, name, role }] } satisfies SeatsResponse)
  }
  const held = new Set(await db.seatHolders(club.id))
  const seats = club.state.people.filter(p => !held.has(p.id) && claimableSeat(club.state, p.id))
    .map(p => ({ personId: p.id, name: p.name, role: club.state.roles.find(r => r.id === p.roleId)?.displayName ?? "" }))
  return ok({ ok: true, club: club.name, seats } satisfies SeatsResponse)
}

/**
 * Load the club, bring its date up to today, apply `change`, and save with compare and swap. When another officer saved first,
 * start again from their copy: actions are intentions ("tick this step"), so they apply to the newest club. Returns null after
 * SAVE_ATTEMPTS lost races, and "refused" (nothing written) when `change` returns null or, with `capSize` (member edits only;
 * loads keep working), when the change would grow the club past MAX_CLUB_JSON. An unchanged club is not written.
 * `audit` is read after `change`, so it can name who the change ran as. On write retry, check that the original seat is
 * still held before trying again. The database enforces the same rule inside the transaction.
 */
async function saveWith(db: ClubDb, clubId: string, change: (state: DemoState, row: ClubRow) => DemoState | null,
  now: number, audit: () => AuditNote,
  { initial, stillAuthorized, capSize }: { initial?: ClubRow; stillAuthorized?: () => Promise<boolean>; capSize?: boolean } = {},
): Promise<{ row: ClubRow } | "refused" | "revoked" | null> {
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt++) {
    if (attempt > 0 && stillAuthorized && !await stillAuthorized()) return "revoked"
    const row = attempt === 0 && initial ? initial : await db.loadClub(clubId)
    if (!row) return null
    const dated = catchUpToday(row.state, dateIn(row.timezone, now))
    const next = change(dated, row)
    if (next === null) return "refused"
    if (next === row.state || (dated === row.state && sameClub(next, row.state))) return { row }
    if (capSize && tooLarge(next, row.state)) return "refused"
    if (await db.saveClub(clubId, row.version, next, next.org.name.trim() || row.name, audit())) return { row: { ...row, state: next, name: next.org.name.trim() || row.name, version: row.version + 1 } }
  }
  return stillAuthorized && !await stillAuthorized() ? "revoked" : null
}

/**
 * The largest club document a change may grow to, in JSON characters. A club past it could no longer be loaded within the
 * functions' limits, so a change that grows it further is refused; a change that keeps or shrinks its size still saves, so a club
 * already over the cap can be cleaned up.
 */
export const MAX_CLUB_JSON = 2_500_000

function tooLarge(next: DemoState, current: DemoState): boolean {
  const size = JSON.stringify(next).length
  return size > MAX_CLUB_JSON && size > JSON.stringify(current).length
}

/** applyForPerson copies the record to set viewerId even when every action was refused; that copy is not a change. */
function sameClub(a: DemoState, b: DemoState): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof DemoState>
  for (const key of keys) if (key !== "viewerId" && a[key] !== b[key]) return false
  return true
}
