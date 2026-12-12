import type { Reply } from "../handler"
import { CLIENT_EVENTS, FEATURES, MAIL_REF, type ClientEventName, type Device, type PropValue, type UsageDb, type UsageEventRow, type UsageMode } from "./contract"

/**
 * POST /api/usage without the network (docs/usage-tracking/PLAN.md). netlify/functions/usage.mts passes the access token and the
 * parsed body; `db` is Supabase in production and a fake in tests.
 *
 * Identity comes only from the token and the club membership, never from the body. Every event name and prop is checked against
 * CLIENT_EVENTS; anything else is dropped. Nothing typed by a person is accepted: props are short category names and numbers.
 */

export interface UsageRequest { token: string | null; body: unknown; now: number }

export const MAX_EVENTS = 50
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const SESSION = /^[a-z0-9]{8,40}$/
const DAY_MS = 86_400_000
const AHEAD_MS = 5 * 60_000
const STRING_MAX = 60
const VERSION_MAX = 40

/** Number props and the range each is clamped to. A number prop not listed here is dropped. */
const NUMBER_RANGES: Record<string, [number, number]> = { activeMs: [0, 120_000], visibleMs: [0, 120_000], ms: [0, 600_000] }
/** String props with a fixed set of values; any other value drops the prop. */
const STRING_VALUES: Record<string, readonly string[]> = {
  device: ["mobile", "tablet", "desktop"],
  referrer: ["email", "direct", "other"],
}
const CLIENT_ERRORS = ["save_failed", "page_error", "sync_refused"]

/* ───────────── Route templates ───────────── */

/**
 * Static paths of the app's routes (src/App.tsx). A path segment is kept only where it continues one of these; every other
 * segment becomes ":id", so a route never carries a person's, task's or role's id. Keep this list in step with src/App.tsx.
 */
const STATIC_PATHS = [
  "/", "/events", "/tasks", "/team", "/matching", "/funding", "/playbook", "/handoff", "/partners", "/help", "/rules", "/settings",
  "/start", "/setup", "/officer", "/join",
  "/welcome", "/welcome/start", "/welcome/test/president", "/welcome/test/invite",
  "/welcome/founder/name", "/welcome/founder/mission", "/welcome/founder/start", "/welcome/founder/groups",
  "/welcome/founder/team", "/welcome/founder/invite", "/welcome/founder/ready",
  "/welcome/founder/constitution", "/welcome/founder/goals", "/welcome/founder/first-event", "/welcome/founder/reminders", "/welcome/founder/confirm",
  "/welcome/member/invitation", "/welcome/member/reminders", "/welcome/member/done",
  "/welcome/member/you", "/welcome/member/about", "/welcome/member/busy-weeks",
  "/welcome/setup", "/welcome/classic", "/welcome/classic-join",
]
/** Every static path and each of its prefixes ("/welcome/founder" for "/welcome/founder/name"). */
const KNOWN = new Set(STATIC_PATHS.flatMap(path => {
  const parts = path.split("/").filter(Boolean)
  return parts.map((_, i) => `/${parts.slice(0, i + 1).join("/")}`)
}))
const ROUTE_MAX = 100
const SEGMENTS_MAX = 8

/**
 * "/tasks/abc?node=x#y" → "/tasks/:id". Null for anything that is not an app path (it must start with "/") or is too long.
 * The query and hash are dropped; a segment the app's routes do not name becomes ":id" (and so does everything after it).
 */
export function routeTemplate(path: string): string | null {
  if (typeof path !== "string" || !path.startsWith("/")) return null
  const bare = path.split(/[?#]/, 1)[0]
  const parts = bare.split("/").filter(Boolean)
  if (parts.length > SEGMENTS_MAX) return null
  const out: string[] = []
  let known = true
  for (const part of parts) {
    const candidate = `/${[...out, part].join("/")}`
    known = known && KNOWN.has(candidate)
    out.push(known ? part : ":id")
  }
  const route = `/${out.join("/")}`
  return route.length > ROUTE_MAX ? null : route
}

/* ───────────── Cleaning one event ───────────── */

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null
// Control characters are never part of a category name.
const cleanString = (value: string) => value.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, STRING_MAX)
const isClientEvent = (name: unknown): name is ClientEventName => typeof name === "string" && Object.hasOwn(CLIENT_EVENTS, name)

/** The whitelisted props of one event, cleaned. Null when the event itself is not acceptable (a feature name that is not listed). */
export function cleanProps(event: ClientEventName, raw: unknown): Record<string, PropValue> | null {
  const input = record(raw) ?? {}
  const allowed: readonly string[] = CLIENT_EVENTS[event]
  const out: Record<string, PropValue> = {}
  for (const key of allowed) {
    if (!Object.hasOwn(input, key)) continue
    const value = input[key]
    if (typeof value === "number") {
      const range = NUMBER_RANGES[key]
      if (!range || !Number.isFinite(value)) continue
      out[key] = Math.round(Math.min(range[1], Math.max(range[0], value)))
    } else if (typeof value === "string") {
      const text = cleanString(value)
      if (!text) continue
      if (STRING_VALUES[key] && !STRING_VALUES[key].includes(text)) continue
      out[key] = text
    } else if (typeof value === "boolean" || value === null) {
      out[key] = value
    }
  }
  if (event === "feature" && !(typeof out.name === "string" && (FEATURES as readonly string[]).includes(out.name))) return null
  if (event === "email_link_opened" && !(typeof out.ref === "string" && MAIL_REF.test(out.ref))) return null
  if (event === "client_error" && out.kind !== undefined && !CLIENT_ERRORS.includes(String(out.kind))) delete out.kind
  if (event === "page_view" && out.from !== undefined) {
    const from = typeof out.from === "string" ? routeTemplate(out.from) : null
    if (from) out.from = from
    else delete out.from
  }
  return out
}

const clampTime = (at: unknown, now: number) => {
  const ms = typeof at === "number" && Number.isFinite(at) ? at : now
  return new Date(Math.min(now + AHEAD_MS, Math.max(now - DAY_MS, ms))).toISOString()
}

const TASK_ID = /^[\w-]{1,100}$/

/* ───────────── The endpoint ───────────── */

const failed = (status: number, reason: string, message: string): Reply => ({ status, body: { ok: false, reason, message } })
const recording = (on: boolean): Reply => ({ status: 200, body: { ok: true, recording: on } })

export async function handleUsage(req: UsageRequest, db: UsageDb, mode: UsageMode): Promise<Reply> {
  if (mode === "off") return recording(false)
  const user = req.token ? await db.userFromToken(req.token) : null
  if (!user) return failed(401, "signin", "Sign in again to continue.")
  const body = record(req.body)
  const clubId = body?.clubId
  const sessionId = body?.sessionId
  const events = body?.events
  if (typeof clubId !== "string" || !UUID.test(clubId) || typeof sessionId !== "string" || !SESSION.test(sessionId)
    || !Array.isArray(events) || events.length > MAX_EVENTS) return failed(400, "invalid", "This request was not valid.")
  const appVersion = typeof body?.appVersion === "string" ? cleanString(body.appVersion).slice(0, VERSION_MAX) || null : null
  const member = await db.membership(user.id, clubId)
  if (!member) return failed(403, "not_member", "You are not a member of this club.")

  const cleaned: { event: ClientEventName; at: string; route: string | null; taskId: string | null; props: Record<string, PropValue> }[] = []
  for (const raw of events) {
    const entry = record(raw)
    if (!entry || !isClientEvent(entry.event)) continue
    const props = cleanProps(entry.event, entry.props)
    if (!props) continue
    cleaned.push({
      event: entry.event, at: clampTime(entry.at, req.now), props,
      route: typeof entry.route === "string" ? routeTemplate(entry.route) : null,
      taskId: typeof entry.taskId === "string" && TASK_ID.test(entry.taskId) ? entry.taskId : null,
    })
  }
  // The device is read only from this batch's session_start and applies to every event in the batch.
  const start = cleaned.find(e => e.event === "session_start" && typeof e.props.device === "string")
  const device = (start?.props.device ?? null) as Device | null

  const rows: UsageEventRow[] = cleaned.map(e => ({
    occurred_at: e.at, user_id: user.id, club_id: clubId, person_id: member.person_id, session_id: sessionId, event: e.event,
    route: e.route, task_id: e.taskId, template_id: null, step_key: null, from_status: null, to_status: null,
    props: e.props, device, app_version: appVersion,
  }))
  if (rows.length) await db.insertEvents(rows, mode)

  // An assignment email's link was followed: match it to the sent email of this same club, and store a "landed" email event.
  const landings = new Set<string>()
  for (const e of cleaned) {
    if (e.event !== "email_link_opened" || typeof e.props.ref !== "string" || landings.has(e.props.ref)) continue
    landings.add(e.props.ref)
    const sent = await db.sentEmailByRef(e.props.ref)
    if (!sent || sent.club_id !== clubId) continue
    await db.insertEmailEvent({
      type: "landed", ref: sent.ref, provider_id: sent.provider_id, club_id: sent.club_id, intent_key: sent.intent_key,
      recipient_id: sent.recipient_id, task_id: sent.task_id, svix_id: null, link_kind: null, occurred_at: e.at,
    }, mode)
  }
  return recording(true)
}
