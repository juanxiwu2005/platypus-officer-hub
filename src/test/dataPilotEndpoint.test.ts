import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import handler from "../../netlify/functions/data-pilot.mts"
import { resetRateLimit } from "../../netlify/lib/http.mts"

const origin = "https://pilot.example.org"
const key = "sb_publishable_fixture"
const bearer = "Bearer fixture.session.token"
const clubId = "00000000-0000-4000-8000-000000000001"
const memberId = "00000000-0000-4000-8000-000000000002"
const taskId = "00000000-0000-4000-8000-000000000003"
const requestId = "00000000-0000-4000-8000-000000000004"
const task = { id: taskId, title: "Plan the welcome meeting", assigneeId: memberId, dueOn: "2028-02-29", status: "todo", version: 1 }
const preferences = { locale: "en", timeZone: "UTC", theme: "system", version: 0 }
const rules = { clubBufferBusinessDays: 6, taskDueDays: 5, maxRemindersPerTask: 3, reminderMode: null, silenceProtocol: { presidentDay: 7, reassignDay: 8, retroDay: 10 } }
const rulesQuery = `?clubId=${clubId}&section=rules`
const taskBody = { clubId, title: task.title, assigneeId: memberId, dueOn: task.dueOn, requestId }
const fetchRpc = vi.fn<typeof fetch>()

interface Input { method?: string; query?: string; body?: string; authorization?: string | null }
function request({ method = "GET", query = "", body, authorization = bearer }: Input = {}): Request {
  const headers = new Headers({ apikey: "browser-supplied-key" })
  if (authorization !== null) headers.set("authorization", authorization)
  return new Request(`https://app.example.org/api/data-pilot${query}`, { method, headers, body })
}

const jsonBody = (body: Record<string, unknown>, method: "POST" | "PATCH" = "POST") => request({ method, body: JSON.stringify(body) })
const upstream = (data: unknown, status = 200) => fetchRpc.mockResolvedValueOnce(new Response(JSON.stringify(data), { status }))

function forwarded(rpc: string, body: Record<string, unknown>) {
  expect(fetchRpc).toHaveBeenCalledExactlyOnceWith(`${origin}/rest/v1/rpc/${rpc}`, expect.objectContaining({
    method: "POST",
    headers: { authorization: bearer, apikey: key, "content-type": "application/json", accept: "application/json" },
    redirect: "error",
  }))
  expect(JSON.parse(fetchRpc.mock.calls[0][1]!.body as string)).toEqual(body)
}

beforeEach(() => {
  resetRateLimit()
  vi.stubEnv("DATA_PILOT_ENABLED", "true")
  vi.stubEnv("SUPABASE_URL", origin)
  vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", key)
  vi.stubGlobal("fetch", fetchRpc)
  fetchRpc.mockReset()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

describe("data pilot API", () => {
  it("is off by default and performs no RPC", async () => {
    vi.stubEnv("DATA_PILOT_ENABLED", undefined)
    const reply = await handler(request())
    expect(reply.status).toBe(404)
    expect(reply.headers.get("cache-control")).toBe("no-store")
    expect(fetchRpc).not.toHaveBeenCalled()
  })

  it.each([null, "Basic credentials", "Bearer first, Bearer second"])("requires a single bearer session (%s)", async authorization => {
    const reply = await handler(request({ authorization }))
    expect(reply.status).toBe(401)
    expect(fetchRpc).not.toHaveBeenCalled()
  })

  it.each(["", "sb_secret_fixture", "legacy-service-role-fixture"])("refuses missing or unsafe database keys (%s)", async configuredKey => {
    vi.stubEnv("SUPABASE_PUBLISHABLE_KEY", configuredKey)
    expect((await handler(request())).status).toBe(503)
    expect(fetchRpc).not.toHaveBeenCalled()
  })

  it("forwards the session with the configured publishable key and keeps bootstrap fields only", async () => {
    const club = { id: clubId, name: "Fictional Art Club", schoolName: "Example University", canCreateTask: true }
    upstream({ clubs: [{ ...club, internalRole: "private" }], preferences, unneeded: "value" })
    const reply = await handler(request())
    expect(reply.status).toBe(200)
    expect(reply.headers.get("cache-control")).toBe("no-store")
    expect(await reply.json()).toEqual({ clubs: [club], preferences })
    forwarded("platypus_pilot_bootstrap", {})
  })

  it("loads only the selected club through its narrow RPC", async () => {
    const member = { id: memberId, displayName: "Sample Officer" }
    upstream({ members: [{ ...member, privateField: "value" }], tasks: [task] })
    const reply = await handler(request({ query: `?clubId=${clubId}` }))
    expect(await reply.json()).toEqual({ members: [member], tasks: [task] })
    forwarded("platypus_pilot_get_club", { p_club_id: clubId })
  })

  it("reads club rules through their own scoped RPC and keeps public fields only", async () => {
    upstream({ canEdit: false, rules: { ...rules, version: 1, internal: "private" } })
    const reply = await handler(request({ query: rulesQuery }))
    expect(await reply.json()).toEqual({ canEdit: false, rules: { ...rules, version: 1 } })
    forwarded("platypus_pilot_get_club_rules", { p_club_id: clubId })
  })

  it("writes only supported rules with the selected club and loaded version", async () => {
    upstream({ canEdit: true, rules: { ...rules, version: 1 } })
    const reply = await handler(request({ method: "PATCH", query: rulesQuery, body: JSON.stringify({ rules, expectedVersion: 0 }) }))
    expect(reply.status).toBe(200)
    forwarded("platypus_pilot_save_club_rules", {
      p_club_id: clubId, p_expected_version: 0, p_club_buffer_business_days: 6, p_task_due_days: 5,
      p_max_reminders_per_task: 3, p_reminder_mode: null, p_president_day: 7, p_reassign_day: 8, p_retro_day: 10,
    })
  })

  it("rejects invalid follow-up order and distinguishes a stale club rule save", async () => {
    const invalid = { ...rules, silenceProtocol: { presidentDay: 9, reassignDay: 8, retroDay: 10 } }
    const rejected = await handler(request({ method: "PATCH", query: rulesQuery, body: JSON.stringify({ rules: invalid, expectedVersion: 0 }) }))
    expect(rejected.status).toBe(400)
    expect(fetchRpc).not.toHaveBeenCalled()
    upstream({ code: "40001" }, 400)
    const stale = await handler(request({ method: "PATCH", query: rulesQuery, body: JSON.stringify({ rules, expectedVersion: 0 }) }))
    expect(stale.status).toBe(409)
    expect(await stale.json()).toMatchObject({ message: "Club rules changed. Reload them before saving again." })
  })

  it("creates only the validated task fields and forwards the idempotency key unchanged", async () => {
    upstream(task)
    const reply = await handler(jsonBody({ ...taskBody, title: `  ${task.title}  ` }))
    expect(reply.status).toBe(201)
    expect(await reply.json()).toEqual({ task })
    forwarded("platypus_pilot_create_task", { p_club_id: clubId, p_title: task.title, p_assignee_id: memberId, p_due_on: task.dueOn, p_request_id: requestId })
  })

  it("uses the database's code point limit for multilingual task titles", async () => {
    const title = "🌦".repeat(120)
    upstream({ ...task, title })
    const reply = await handler(jsonBody({ ...taskBody, title }))
    expect(reply.status).toBe(201)
    expect(await reply.json()).toEqual({ task: { ...task, title } })
  })

  it("sends null for omitted optional task fields", async () => {
    upstream({ ...task, assigneeId: null, dueOn: null })
    expect((await handler(jsonBody({ clubId, title: task.title, requestId }))).status).toBe(201)
    forwarded("platypus_pilot_create_task", { p_club_id: clubId, p_title: task.title, p_assignee_id: null, p_due_on: null, p_request_id: requestId })
  })

  it.each([
    ["impossible date", { dueOn: "2027-02-29" }],
    ["year zero", { dueOn: "0000-01-01" }],
    ["blank title", { title: " " }],
    ["long title", { title: "a".repeat(121) }],
    ["invalid assignee", { assigneeId: "other" }],
    ["caller-supplied role", { role: "president" }],
    ["missing idempotency key", { requestId: undefined }],
  ])("rejects invalid task data (%s) before contacting the database", async (_reason, patch) => {
    expect((await handler(jsonBody({ ...taskBody, ...patch }))).status).toBe(400)
    expect(fetchRpc).not.toHaveBeenCalled()
  })

  it("saves preferences based on the displayed version", async () => {
    const saved = { locale: "zh-Hans", timeZone: "America/Phoenix", theme: "light", version: 1 }
    upstream(saved)
    const reply = await handler(jsonBody({ locale: saved.locale, timeZone: saved.timeZone, theme: saved.theme, expectedVersion: 0 }, "PATCH"))
    expect(reply.status).toBe(200)
    expect(await reply.json()).toEqual({ preferences: saved })
    forwarded("platypus_pilot_save_preferences", { p_locale: saved.locale, p_time_zone: saved.timeZone, p_theme: saved.theme, p_expected_version: 0 })
  })

  it.each([
    { locale: "en_US" }, { timeZone: "Somewhere/MadeUp" }, { theme: "blue" }, { expectedVersion: -1 }, { expectedVersion: 2_147_483_648 },
  ])("rejects invalid preferences %#", async patch => {
    const { locale, timeZone, theme, version } = preferences
    expect((await handler(jsonBody({ locale, timeZone, theme, expectedVersion: version, ...patch }, "PATCH"))).status).toBe(400)
    expect(fetchRpc).not.toHaveBeenCalled()
  })

  it("rejects oversized PATCH bodies through the common JSON limit", async () => {
    expect((await handler(jsonBody({ locale: "a".repeat(4_096) }, "PATCH"))).status).toBe(400)
    expect(fetchRpc).not.toHaveBeenCalled()
  })

  it.each(["?clubId=bad", `?clubId=${clubId}&clubId=${clubId}`, `?clubId=${clubId}&userId=${memberId}`])("rejects invalid read scope (%s)", async query => {
    expect((await handler(request({ query }))).status).toBe(400)
    expect(fetchRpc).not.toHaveBeenCalled()
  })

  it.each([[401, "PGRST301"], [403, "42501"], [409, "40001"]])("maps database refusal to %d without exposing provider details", async (expected, code) => {
    upstream({ code, message: "private upstream diagnostic", details: "private value" }, expected === 409 ? 400 : expected)
    const { locale, theme, timeZone, version } = preferences
    const reply = await handler(jsonBody({ locale, theme, timeZone, expectedVersion: version }, "PATCH"))
    expect(reply.status).toBe(expected)
    expect(reply.headers.get("cache-control")).toBe("no-store")
    expect(await reply.text()).not.toContain("private")
  })

  it("returns a safe validation message for an assignee the database rejects", async () => {
    upstream({ code: "22023", message: "private upstream diagnostic" }, 400)
    const reply = await handler(jsonBody(taskBody))
    expect(reply.status).toBe(400)
    expect(await reply.json()).toMatchObject({ error: "bad_request", message: expect.stringContaining("assignee") })
  })

  it("rejects an unexpected successful database response with a safe error", async () => {
    upstream({ clubs: [{ internal: "private upstream diagnostic" }], preferences })
    const reply = await handler(request())
    expect(reply.status).toBe(502)
    expect(await reply.text()).not.toContain("private")
  })
})
