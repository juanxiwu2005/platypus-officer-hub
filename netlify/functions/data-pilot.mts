import type { Config } from "@netlify/functions"
import { BadRequest, fail, json, rateLimit, readJSON, TooManyRequests } from "../lib/http.mts"
import { readPilotClubRules } from "../../src/data/pilotClubRules.ts"

const PATH = "/api/data-pilot"
const METHODS = ["GET", "POST", "PATCH"] as const
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const LOCALE = /^[a-z]{2,8}(?:-[a-z0-9]{1,8})*$/i
const NAMED_ZONE = /^[a-z][a-z0-9_+.-]*(?:\/[a-z0-9_+.-]+)*$/i
const MAX_TITLE_LENGTH = 120
const MAX_VERSION = 2_147_483_647

type Row = Record<string, unknown>
const isRow = (value: unknown): value is Row => !!value && typeof value === "object" && !Array.isArray(value)
const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value)
const isLocale = (value: unknown): value is string => typeof value === "string" && value.length <= 35 && LOCALE.test(value)
const isTheme = (value: unknown) => value === "system" || value === "light" || value === "dark"
const isVersion = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_VERSION
const isTitle = (value: unknown): value is string => typeof value === "string" && !!value.trim() && [...value].length <= MAX_TITLE_LENGTH

function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function isTimeZone(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 64 || !NAMED_ZONE.test(value)) return false
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true } catch { return false }
}

function env(name: string): string {
  const global = globalThis as { Netlify?: { env: { get: (key: string) => string | undefined } } }
  return (global.Netlify?.env.get(name) ?? process.env[name] ?? "").trim()
}

function connection() {
  const key = env("SUPABASE_PUBLISHABLE_KEY")
  if (!/^sb_publishable_[\w-]+$/.test(key)) return null
  try {
    const url = new URL(env("SUPABASE_URL"))
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password || url.search || url.hash || url.pathname !== "/") return null
    return { origin: url.origin, key }
  } catch { return null }
}

function bearer(req: Request): string | null {
  const header = req.headers.get("authorization")
  if (!header || header.length > 8192) return null
  const match = /^Bearer ([a-z0-9._~+/=-]+)$/i.exec(header)
  return match ? `Bearer ${match[1]}` : null
}

function preferences(value: unknown) {
  if (!isRow(value)) throw new Error("Invalid preferences")
  const { locale, theme, timeZone, version } = value
  if (!isLocale(locale) || !isTheme(theme) || typeof timeZone !== "string" || timeZone.length > 64 || !NAMED_ZONE.test(timeZone) || !isVersion(version)) throw new Error("Invalid preferences")
  return { locale, theme, timeZone, version }
}

function task(value: unknown) {
  if (!isRow(value)) throw new Error("Invalid task")
  const { id, title, assigneeId, dueOn, status, version } = value
  if (!isUuid(id) || !isTitle(title) || (assigneeId !== null && !isUuid(assigneeId)) || (dueOn !== null && !isDate(dueOn)) || (status !== "todo" && status !== "done") || !isVersion(version) || version === 0) throw new Error("Invalid task")
  return { id, title, assigneeId, dueOn, status, version }
}

function bootstrap(value: unknown) {
  if (!isRow(value) || !Array.isArray(value.clubs)) throw new Error("Invalid club list")
  const clubs = value.clubs.map((club: unknown) => {
    if (!isRow(club) || !isUuid(club.id) || typeof club.name !== "string" || typeof club.schoolName !== "string" || typeof club.canCreateTask !== "boolean") throw new Error("Invalid club")
    return { id: club.id, name: club.name, schoolName: club.schoolName, canCreateTask: club.canCreateTask }
  })
  return { clubs, preferences: preferences(value.preferences) }
}

function clubData(value: unknown) {
  if (!isRow(value) || !Array.isArray(value.members) || !Array.isArray(value.tasks)) throw new Error("Invalid club data")
  const members = value.members.map((member: unknown) => {
    if (!isRow(member) || !isUuid(member.id) || typeof member.displayName !== "string") throw new Error("Invalid member")
    return { id: member.id, displayName: member.displayName }
  })
  return { members, tasks: value.tasks.map(task) }
}

function clubRules(value: unknown) {
  if (!isRow(value) || typeof value.canEdit !== "boolean" || !isRow(value.rules) || !isVersion(value.rules.version)) throw new Error("Invalid club rules")
  const rules = readPilotClubRules(value.rules)
  if (!rules) throw new Error("Invalid club rules")
  return { canEdit: value.canEdit, rules: { ...rules, version: value.rules.version } }
}

interface Call {
  rpc: string
  args: Row
  decode: (value: unknown) => unknown
  status?: number
  invalidMessage?: string
  conflictMessage?: string
}

async function requestCall(req: Request): Promise<Call> {
  const query = new URL(req.url).searchParams
  const clubIds = query.getAll("clubId")
  const sections = query.getAll("section")
  const clubId = clubIds[0]
  const rulesSection = sections.length === 1 && sections[0] === "rules" && clubIds.length === 1 && (req.method === "GET" || req.method === "PATCH")
  const regularQuery = sections.length === 0 && (clubIds.length === 0 || (clubIds.length === 1 && req.method === "GET"))
  if ([...query.keys()].some(key => key !== "clubId" && key !== "section") || (!regularQuery && !rulesSection)) throw new BadRequest("Choose a valid club request.")
  if (clubIds.length && !isUuid(clubId)) throw new BadRequest("Choose a valid club.")
  if (req.method === "GET") {
    rateLimit(req)
    if (!clubIds.length) return { rpc: "platypus_pilot_bootstrap", args: {}, decode: bootstrap }
    if (rulesSection) return { rpc: "platypus_pilot_get_club_rules", args: { p_club_id: clubId }, decode: clubRules }
    return { rpc: "platypus_pilot_get_club", args: { p_club_id: clubId }, decode: clubData }
  }

  // readJSON applies the existing size and UTF-8 guards and expects a POST request.
  const body = await readJSON(req.method === "PATCH" ? new Request(req, { method: "POST" }) : req, 4_096)
  if (rulesSection) {
    if (Object.keys(body).some(key => key !== "rules" && key !== "expectedVersion")) throw new BadRequest("Send only club rules and the expected version.")
    const rules = readPilotClubRules(body.rules)
    if (!rules || !isVersion(body.expectedVersion)) throw new BadRequest("Check the deadline and reminder values. Follow-up days must increase.")
    const { silenceProtocol } = rules
    return {
      rpc: "platypus_pilot_save_club_rules",
      args: {
        p_club_id: clubId, p_expected_version: body.expectedVersion,
        p_club_buffer_business_days: rules.clubBufferBusinessDays, p_task_due_days: rules.taskDueDays,
        p_max_reminders_per_task: rules.maxRemindersPerTask, p_reminder_mode: rules.reminderMode,
        p_president_day: silenceProtocol.presidentDay, p_reassign_day: silenceProtocol.reassignDay, p_retro_day: silenceProtocol.retroDay,
      },
      decode: clubRules,
      invalidMessage: "Check the deadline and reminder values. Follow-up days must increase.",
      conflictMessage: "Club rules changed. Reload them before saving again.",
    }
  }
  if (req.method === "POST") {
    if (Object.keys(body).some(key => !["clubId", "title", "assigneeId", "dueOn", "requestId"].includes(key))) throw new BadRequest("Send only task fields.")
    const { clubId, assigneeId = null, dueOn = null, requestId } = body
    const title = typeof body.title === "string" ? body.title.trim() : ""
    if (!isUuid(clubId) || !isUuid(requestId)) throw new BadRequest("Choose a valid club and request ID.")
    if (!isTitle(title)) throw new BadRequest(`Enter a task title of 1 to ${MAX_TITLE_LENGTH} characters.`)
    if (assigneeId !== null && !isUuid(assigneeId)) throw new BadRequest("Choose a valid assignee.")
    if (dueOn !== null && !isDate(dueOn)) throw new BadRequest("Enter a valid due date as YYYY-MM-DD.")
    return {
      rpc: "platypus_pilot_create_task",
      args: { p_club_id: clubId, p_title: title, p_assignee_id: assigneeId, p_due_on: dueOn, p_request_id: requestId },
      decode: value => ({ task: task(value) }),
      status: 201,
      invalidMessage: "The task could not be saved. Check the assignee and date, or refresh before trying again.",
    }
  }

  if (Object.keys(body).some(key => !["locale", "theme", "timeZone", "expectedVersion"].includes(key))) throw new BadRequest("Send only preference fields.")
  const { locale, theme, timeZone, expectedVersion } = body
  if (!isLocale(locale)) throw new BadRequest("Enter a language tag such as en or en-US.")
  if (!isTheme(theme)) throw new BadRequest("Choose system, light or dark appearance.")
  if (!isTimeZone(timeZone)) throw new BadRequest("Enter a time zone such as America/Phoenix or UTC.")
  if (!isVersion(expectedVersion)) throw new BadRequest("Reload your preferences before saving.")
  return {
    rpc: "platypus_pilot_save_preferences",
    args: { p_locale: locale, p_theme: theme, p_time_zone: timeZone, p_expected_version: expectedVersion },
    decode: value => ({ preferences: preferences(value) }),
    invalidMessage: "Check the language, appearance and time zone and try again.",
  }
}

const problem = (status: number, error: string, message: string) => json({ error, message }, status)
function signIn() {
  const response = problem(401, "sign_in_required", "Sign in to open the data pilot.")
  response.headers.set("www-authenticate", "Bearer")
  return response
}

async function upstreamFailure(response: Response, { invalidMessage, conflictMessage }: Call): Promise<Response> {
  if (response.status === 401) return signIn()
  if (response.status === 403) return problem(403, "forbidden", "You don't have access to this action in the data pilot.")
  const body: unknown = await response.json().catch(() => null)
  const code = isRow(body) ? body.code : undefined
  if (code === "42501") return problem(403, "forbidden", "You don't have access to this action in the data pilot.")
  if (code === "40001") return problem(409, "conflict", conflictMessage ?? "Your preferences changed. Reload them before saving again.")
  if (code === "22023" && invalidMessage) return problem(400, "bad_request", invalidMessage)
  return problem(502, "database_unavailable", "The data pilot could not reach the database. Try again in a moment.")
}

export default async function handler(req: Request): Promise<Response> {
  if (env("DATA_PILOT_ENABLED") !== "true") return problem(404, "not_found", "The data pilot is unavailable.")
  if (!METHODS.some(method => method === req.method)) {
    const response = problem(405, "method_not_allowed", "Use GET, POST or PATCH.")
    response.headers.set("allow", METHODS.join(", "))
    return response
  }
  const authorization = bearer(req)
  if (!authorization) return signIn()
  const database = connection()
  if (!database) return problem(503, "database_unavailable", "The data pilot is temporarily unavailable.")

  try {
    const call = await requestCall(req)
    // PostgREST verifies the supplied session. Its JWT identifies the actor for every RPC.
    const response = await fetch(`${database.origin}/rest/v1/rpc/${call.rpc}`, {
      method: "POST",
      headers: { authorization, apikey: database.key, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(call.args),
      redirect: "error",
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(10_000)]),
    })
    if (!response.ok) return await upstreamFailure(response, call)
    return json(call.decode(await response.json()), call.status ?? 200)
  } catch (error) {
    if (error instanceof BadRequest || error instanceof TooManyRequests) return fail(error)
    return problem(502, "database_unavailable", "The data pilot could not complete that request. Try again in a moment.")
  }
}

export const config: Config = { path: PATH, method: [...METHODS] }
