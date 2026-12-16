import type { Action, TestToolKind } from "../data/store"
import type { DemoState } from "../data/types"

/**
 * The contract between the browser and /api/club/* (server migration step 1, docs/server-migration/PLAN.md).
 * Types only, plus the list of actions the server refuses, so both sides share one definition.
 */

/** One club as the server returns it to one member: the state with viewerId set to that member's person. */
export interface ClubSnapshot {
  clubId: string
  version: number
  /** Server time at the request, used to schedule reminder attempts without depending on the device clock. */
  serverNow?: number
  /** The signed-in account's own seat. */
  personId: string
  /** The account ID verified by the server. Older deployments may omit it. */
  accountId?: string
  /** The club with viewerId set to the person the request ran as: `actingAs` when testing as another member, else personId. */
  state: DemoState
  /** Test-mode member switching: present when the request ran as another member of the club. */
  actingAs?: string
  /** Test-mode member switching is allowed for this account in this club (a test flag on and its seat is the president). */
  testViewAs?: boolean
  /** The test tools (reset, start fresh, move clock) are allowed: PLATYPUS_TEST_TOOLS on, a test club, and the president seat. */
  testTools?: boolean
  /** Already submitted private files can be downloaded. */
  taskFiles?: boolean
  /** New task files can be uploaded and attached. */
  taskFileUploads?: boolean
  /** This club can request delivery of a newly assigned task email. */
  assignmentEmail?: boolean
  /** This deployment can request delivery of a targeted handover invitation. */
  handoverMail?: boolean
  /** This deployment's reminder worker emails this club (PLATYPUS_REMINDER_EMAIL on, for this kind of club). Absent: it does not. */
  reminderEmail?: boolean
}

export interface Membership {
  clubId: string
  name: string
  personId: string
  isAdmin: boolean
}

/** GET /api/club/me */
export interface MeResponse {
  ok: true
  userId: string
  email: string | null
  clubs: Membership[]
}

/** GET /api/club/bootstrap: the verified account and its preferred or first club, if any. */
export interface BootstrapResponse {
  ok: true
  email: string | null
  snapshot: ClubSnapshot | null
}

/**
 * GET /api/club/load?club=<id>&since=<version>[&actAs=<person>]: `unchanged` when the server's version equals `since`.
 * An `actAs` the server does not allow is ignored: the club loads as the account's own seat.
 * With `seat` set to the cached snapshot's personId, a matching version can be checked without loading the snapshot.
 */
export type LoadResponse = { ok: true; snapshot: ClubSnapshot } | { ok: true; unchanged: true; version: number }

/** POST /api/club/actions */
export interface ActionsRequest {
  clubId: string
  /** The verified account's seat in the snapshot that initiated the change. */
  expectedPersonId: string
  actions: Action[]
  /** Test-mode member switching: run the actions as this person of the same club. Refused (400) when not allowed. */
  actAs?: string
  /** Commit exactly this group or none of its actions. Ordinary batches remain independent. */
  atomic?: boolean
  /** A request identifier reused for retries of the same group and payload. */
  mutationId?: string
}

/** `refused` lists the indexes of actions that changed nothing for this person (the app's rules or the server's list refused them). */
export interface ActionsResponse {
  ok: true
  snapshot: ClubSnapshot
  refused: number[]
}

/** POST /api/club/create: the completeSetup action the founder onboarding built. */
export interface CreateRequest {
  action: Extract<Action, { type: "completeSetup" }>
}

/** GET /api/club/seats?invite=<code>: before joining (and before signing in), the club's name and the officer seats nobody holds yet. Nothing else of the club; no token needed. */
export interface SeatsResponse {
  ok: true
  club: string
  seats: { personId: string; name: string; role: string }[]
}

/** POST /api/club/join: the invite link's code and the officer seat it names. */
export interface JoinRequest {
  invite: string
  person: string
}

/**
 * `already_in_other_club`: one club per account (docs/adr/0001-one-club-per-account.md). Creating a club, or joining a club the
 * account is not in, is refused while the account belongs to any club. Joining the same club again stays `already_member`.
 * `seat_email`: the club-wide invite names a seat whose saved email differs from the account's verified sign-in email.
 */
export type ClubErrorReason = "signin" | "not_member" | "invalid" | "seat_taken" | "seat_email" | "already_member" | "already_in_other_club" | "busy" | "history_changed" | "export_changed" | "unavailable" | "not_allowed"

/**
 * POST /api/club/test/reset, /test/fresh and /test/clock (DECISIONS.md §10, REVIEW.md §5): the test tools. `date` (YYYY-MM-DD) is
 * the club date to move forward to, for /test/clock only. The server backs up the club and writes an audit row first.
 */
export interface TestToolRequestBody {
  clubId: string
  date?: string
  /** Return this test view when allowed, while the tool always runs as the actual president. */
  actAs?: string
}

export interface TestToolResponse {
  ok: true
  snapshot: ClubSnapshot
}

export interface ClubError {
  ok: false
  reason: ClubErrorReason
  message: string
}

/**
 * Actions a signed-in member may never send to the server: switching who you are, resetting or importing the club, the simulated
 * clock, creating a club through the action path (use /create), and the older same-browser link action that acts for another person.
 * A reminder email's task link (taskAccessAction) is checked in applyForPerson: it works only for the signed-in person it was sent to.
 */
export const SERVER_REFUSED_ACTIONS: ReadonlySet<Action["type"]> = new Set<Action["type"]>(["setViewer", "setAi", "reset", "replace", "advanceClock", "completeSetup", "officerAction"])

/**
 * Test-mode member switching (docs/server-migration/PLAN.md): the server environment variable that allows a club's president to
 * run load and actions as another member. Off unless set to exactly "on"; meant for Deploy previews only.
 */
export const TEST_VIEW_AS_ENV = "PLATYPUS_TEST_VIEW_AS"

/**
 * The test tools (DECISIONS.md §10 and §11.8): the server environment variable that allows a test club's president to reset the club,
 * start it fresh and move its clock, and to use test-mode member switching. Off unless set to exactly "on"; Deploy previews only,
 * never production. PLATYPUS_TEST_VIEW_AS stays a legacy switch for member switching alone.
 */
export const TEST_TOOLS_ENV = "PLATYPUS_TEST_TOOLS"

/** The test tools, in the order the endpoints are named. */
export const TEST_TOOL_KINDS: readonly TestToolKind[] = ["reset", "fresh", "clock"]

/** The furthest /test/clock moves the club date forward in one request, in days. */
export const MAX_CLOCK_DAYS = 366

/** Most actions sent in one request. */
export const MAX_ACTIONS_PER_REQUEST = 20
/** Largest request body the server reads, in bytes (a whole club can travel in `replace`, which is refused, so ordinary actions are small). */
export const MAX_REQUEST_BYTES = 256_000
