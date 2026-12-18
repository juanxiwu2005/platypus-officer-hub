import type { DemoState } from "../../src/data/types.ts"
import { isOfficer } from "../../src/data/capabilities.ts"
import type { ClubDb } from "../../src/server/handler.ts"
import { memberView } from "../../src/server/memberView.ts"
import { supabaseClubDb, supabaseConfig } from "./supabase.mts"
import { AccessDenied, TooManyRequests } from "./http.mts"
import { demoLimit, demoVisitor, type CountStore } from "./demoAccess.mts"

/**
 * Who may use an AI endpoint, and with which club data (AI harness phase 1, 2026-12-12).
 *
 * Browser demo (VITE_PLATYPUS_SERVER is not "on"): nothing changes. The demo's fictional club travels from the browser as before.
 *
 * Server mode (VITE_PLATYPUS_SERVER=on, or PLATYPUS_AI_SIGNIN=on): every AI call needs a signed-in account (the same Supabase
 * access token /api/club uses). Endpoints that read club data also need the account's club membership, and they read the club
 * from the database themselves, through memberView, so the model sees exactly what that member may see on the pages. Club data
 * the browser sends is ignored.
 *
 * Public demo (/demo/, 2026-12-18): a request with the demo's visitor header and no sign-in gets demo mode in every build, after the
 * demo's own limits (netlify/lib/demoAccess.mts). Its club is fictional and travels from the browser, as in the browser demo.
 *
 * Club data reaches ASU AIR only for a test club (clubs.is_test) or when PLATYPUS_AI_CLUB_DATA=on. Real member data stays off AIR
 * until Juanxi has Research Computing's answer on which data level AIR may process (docs/AI_SETUP.md).
 */

export const AI_SIGNIN_ENV = "PLATYPUS_AI_SIGNIN"
export const AI_CLUB_DATA_ENV = "PLATYPUS_AI_CLUB_DATA"

/** Per-account limit, in this function instance's memory like the per-address one (netlify/lib/http.mts): not a hard quota. */
export const ACCOUNT_LIMITS = { perMinute: 12, perHour: 120 }

export { AccessDenied as AiAccessError }

export type AiAccess =
  | { mode: "demo" }
  | { mode: "account"; userId: string }
  | { mode: "member-public"; userId: string }
  | { mode: "member"; userId: string; clubId: string; personId: string; isTest: boolean; state: DemoState }

type Env = (name: string) => string | undefined
const processEnv: Env = name => process.env[name]

/** Server mode for AI: the same build flag the browser uses, readable by functions at run time, or the explicit AI switch. */
export const aiServerMode = (env: Env = processEnv): boolean => env("VITE_PLATYPUS_SERVER") === "on" || env(AI_SIGNIN_ENV) === "on"

export const bearer = (req: Request): string | null => {
  const auth = req.headers.get("authorization") ?? ""
  return /^Bearer [\w.-]{20,4096}$/.test(auth) ? auth.slice(7) : null
}

const accountHits = new Map<string, number[]>()
export const resetAccountLimit = () => accountHits.clear()
/** Count one AI call against the account; throws TooManyRequests past the limit. `now` is injectable for tests. */
export function accountLimit(userId: string, now = Date.now()) {
  const hour = now - 3_600_000
  const mine = (accountHits.get(userId) ?? []).filter(t => t > hour)
  const lastMinute = mine.filter(t => t > now - 60_000)
  if (lastMinute.length >= ACCOUNT_LIMITS.perMinute) throw new TooManyRequests(Math.max(1, Math.ceil((lastMinute[0] + 60_000 - now) / 1000)))
  if (mine.length >= ACCOUNT_LIMITS.perHour) throw new TooManyRequests(Math.max(1, Math.ceil((mine[0] + 3_600_000 - now) / 1000)))
  mine.push(now)
  accountHits.set(userId, mine)
  if (accountHits.size > 5000) for (const [k, v] of accountHits) if (!v.some(t => t > hour)) accountHits.delete(k)
}

export interface AiAccessDeps { env?: Env; db?: ClubDb | null; now?: number; demoStore?: CountStore }

const dbFor = (deps: AiAccessDeps): ClubDb | null => {
  if (deps.db !== undefined) return deps.db
  const config = supabaseConfig(deps.env)
  // is_test is read only with testTools on (netlify/lib/supabase.mts); the migration that adds it is on the hosted project.
  return config ? supabaseClubDb(config, { testTools: true }) : null
}

/**
 * Check the caller. `need`: "account" for endpoints that send no club data (rule questions, a constitution the president
 * uploads during setup, possibly before a club exists); "club" for endpoints that read the club; "club-if-member" for the
 * founder's first-event draft, which may run before the account has a club. "chat" requires a club member and may return
 * "member-public" to answer from public sources while approval for private club data is pending.
 */
export async function aiAccess(req: Request, need: "account" | "club" | "club-if-member" | "chat", deps: AiAccessDeps = {}): Promise<AiAccess> {
  const env = deps.env ?? processEnv
  const token = bearer(req)
  const visitor = token ? null : demoVisitor(req)
  if (visitor) {
    await demoLimit(req, visitor, { env, now: deps.now, store: deps.demoStore })
    return { mode: "demo" }
  }
  if (!aiServerMode(env)) return { mode: "demo" }
  if (!token) throw new AccessDenied(401, "signin", "Sign in to use AI.")
  const db = dbFor(deps)
  if (!db) throw new AccessDenied(503, "unavailable", "AI is not available right now.")
  const user = await db.userFromToken(token)
  if (!user) throw new AccessDenied(401, "signin", "Sign in again to use AI.")
  accountLimit(user.id, deps.now)
  if (need === "account") return { mode: "account", userId: user.id }
  const member = (await db.memberships(user.id))[0]
  if (!member && need === "club-if-member") return { mode: "account", userId: user.id }
  if (!member) throw new AccessDenied(403, "not_member", "Join a club to use AI with club data.")
  const row = await db.loadClub(member.club_id)
  if (!row) throw new AccessDenied(403, "not_member", "Join a club to use AI with club data.")
  const person = row.state.people.find(entry => entry.id === member.person_id)
  if (!person || person.accountSetup || (user.verifiedEmail && !person.setupCompletedOn) || !isOfficer(person)) {
    if (need === "chat") return { mode: "member-public", userId: user.id }
    throw new AccessDenied(403, "not_member", "Only current officers can use AI with private club data.")
  }
  const isTest = row.is_test === true
  if (!isTest && env(AI_CLUB_DATA_ENV) !== "on") {
    if (need === "chat") return { mode: "member-public", userId: user.id }
    throw new AccessDenied(403, "club_data_off", "AI with club data is off for this club until its data is approved for ASU AIR.")
  }
  return { mode: "member", userId: user.id, clubId: row.id, personId: member.person_id, isTest, state: memberView(row.state, member.person_id) }
}
