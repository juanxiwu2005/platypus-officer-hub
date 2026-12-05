import { reducer, type Action } from "../data/store"
import { seedDemo } from "../data/seed"
import { isOfficer, isPresident } from "../data/permissions"
import { withPermissionMap } from "../data/capabilities"
import type { DemoState } from "../data/types"
import { withStandardTemplateName } from "../data/workflowTemplates"
import { daysBetween } from "../lib/dates"
import { MAX_ACTIONS_PER_REQUEST, SERVER_REFUSED_ACTIONS, type CreateRequest } from "./contract"

/**
 * The server's club rules (server migration step 1, docs/server-migration/PLAN.md). Pure functions: no network, no storage.
 * The server runs the app's own reducer as the signed-in person, so a change the app refuses for that person is refused here too.
 */

/** The time zone a club has until it names its own (Arizona keeps no daylight saving time). */
export const DEFAULT_TIME_ZONE = "America/Phoenix"

/** The calendar date at `now` in an IANA time zone, as YYYY-MM-DD. An unknown zone name falls back to the default zone. */
export function dateIn(timeZone: string, now: number): string {
  const format = (zone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(now))
  try { return format(timeZone) } catch { return format(DEFAULT_TIME_ZONE) }
}

/** Today's date in Arizona, as YYYY-MM-DD. */
export const arizonaToday = (now: number): string => dateIn(DEFAULT_TIME_ZONE, now)

/**
 * Move the club's date forward to `today`, running each day's follow-ups as the app's clock does. The clock may only be moved by
 * a club lead, so the server runs it as the first person the app lets do it. A club without a lead just takes the new date.
 */
export function catchUpToday(state: DemoState, today: string): DemoState {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(today) || state.today >= today) return state
  let next = state
  let days = daysBetween(next.today, today)
  while (days > 0) {
    const step = Math.min(30, days)
    const moved = asLead(next, step)
    if (!moved) return { ...next, today }
    next = moved
    days -= step
  }
  return { ...next, viewerId: state.viewerId }
}

function asLead(state: DemoState, days: number): DemoState | null {
  for (const person of state.people) {
    const viewed = { ...state, viewerId: person.id }
    const moved = reducer(viewed, { type: "advanceClock", days })
    if (moved !== viewed) return moved
  }
  return null
}

/** What the server does to an action before running it: the invite code on saveProfile acts for another person, so it is dropped. */
export function serverAction(action: Action): Action {
  if (action.type === "saveProfile" && action.invite !== undefined) {
    const { invite: _invite, ...own } = action
    void _invite
    return own
  }
  return action
}

export const isAction = (value: unknown): value is Action => typeof value === "object" && value !== null && typeof (value as { type?: unknown }).type === "string"

/**
 * Run `actions` on the club as `personId`. Each action the server's list refuses, or the app's rules leave unchanged, is skipped
 * and its index reported in `refused`. A club stored before the permissions map is migrated first (withPermissionMap), so the
 * rights it runs with are exactly the ones it had. The stored viewerId is not meaningful on the server; the result keeps the person's id.
 */
export function applyForPerson(state: DemoState, personId: string, actions: readonly Action[]): { state: DemoState; refused: number[] } {
  // A club saved before the permissions map gets it first, from its older fields, as the browser does on load (capabilities.ts).
  // Stored data from an older build: the browser's load path runs the same migrations (store.tsx normalizeLoadedDemo).
  let current: DemoState = { ...withPermissionMap(withStandardTemplateName(state)), viewerId: personId }
  const refused: number[] = []
  actions.forEach((raw, index) => {
    if (!isAction(raw) || SERVER_REFUSED_ACTIONS.has(raw.type)) { refused.push(index); return }
    let next: DemoState
    try { next = reducer(current, serverAction(raw)) } catch { refused.push(index); return }
    if (next === current) { refused.push(index); return }
    // A reducer path that changes who is viewing would act for someone else next time.
    current = { ...next, viewerId: personId }
  })
  // Nothing applied: the stored club is not rewritten just for the migration (its older fields still give the same rights).
  return { state: refused.length === actions.length ? { ...state, viewerId: personId } : current, refused }
}

/**
 * Test-mode member switching (docs/server-migration/PLAN.md): whether this seat may run requests as another member. Only with the
 * server flag on, and only for the seat that holds the club's president role in the club's current record.
 */
export const mayTestViewAs = (state: DemoState, ownPersonId: string, flag: boolean): boolean => flag && isPresident(state, ownPersonId)

export type Actor = { ok: true; personId: string; actingAs?: string } | { ok: false }

/**
 * The person a request runs as. No `actAs`, or the account's own seat: the seat. Otherwise the named person, only when
 * mayTestViewAs allows it and the person is in this club's record; anything else is `{ ok: false }`.
 */
export function actorFor(state: DemoState, ownPersonId: string, actAs: unknown, flag: boolean): Actor {
  if (actAs === undefined || actAs === null || actAs === "" || actAs === ownPersonId) return { ok: true, personId: ownPersonId }
  if (typeof actAs !== "string" || actAs.length > 100 || !mayTestViewAs(state, ownPersonId, flag)) return { ok: false }
  if (!state.people.some(p => p.id === actAs)) return { ok: false }
  return { ok: true, personId: actAs, actingAs: actAs }
}

/** Check the actions list a browser sent: an array of 1 to MAX_ACTIONS_PER_REQUEST objects with a type. */
export function validActions(value: unknown): value is Action[] {
  return Array.isArray(value) && value.length >= 1 && value.length <= MAX_ACTIONS_PER_REQUEST && value.every(isAction)
}

/** The club as one member sees it: the same record with viewerId set to their person. */
export const personalize = (state: DemoState, personId: string): DemoState => ({ ...state, viewerId: personId })

/** Whether `personId` is a seat an invite may claim: a current officer in the club's record. */
export function claimableSeat(state: DemoState, personId: string): boolean {
  const person = state.people.find(p => p.id === personId)
  return Boolean(person && isOfficer(person))
}

export type NewClub = { ok: true; state: DemoState; personId: string; name: string; invite: string } | { ok: false }

/**
 * Build a brand-new club from the founder onboarding's completeSetup action, on a fresh starting record dated today.
 * Nothing from the browser's own saved club is used (Juanxi, 2026-12-03: every account starts fresh).
 */
export function newClub(request: CreateRequest | undefined, today: string): NewClub {
  const action = request?.action
  if (!isAction(action) || action.type !== "completeSetup") return { ok: false }
  const start = seedDemo(today, "v2")
  let state: DemoState
  // A real club starts with its own data only: no fictional sample scenario.
  try { state = reducer(start, { ...action, sample: false }) } catch { return { ok: false } }
  if (state === start || !state.org.setupCompletedOn) return { ok: false }
  const name = state.org.name.trim()
  if (!name || !/^[a-f0-9-]{36}$/i.test(state.org.inviteCode ?? "")) return { ok: false }
  return { ok: true, state, personId: state.viewerId, name, invite: state.org.inviteCode }
}
