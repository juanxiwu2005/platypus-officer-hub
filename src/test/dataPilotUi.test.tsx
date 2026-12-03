import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { PilotReminderSettings } from "../components/settings/PilotReminderSettings"

const project = "https://pilot-auth.example.org"
const email = "officer@example.org"
const alpha = "10000000-0000-4000-8000-000000000001"
const beta = "10000000-0000-4000-8000-000000000002"
const member = { id: "10000000-0000-4000-8000-000000000003", displayName: "Alex Example" }
const signedInUser = { id: "10000000-0000-4000-8000-000000000004", email }
const clubs = [{ id: alpha, name: "Astronomy Club", schoolName: "North College", canCreateTask: true }, { id: beta, name: "Robotics Club", schoolName: "South College", canCreateTask: false }]
const startingPreferences = { locale: "en", theme: "system", timeZone: "UTC", version: 0 }
const startingRules = { clubBufferBusinessDays: 3, taskDueDays: 5, maxRemindersPerTask: 3, reminderMode: null, silenceProtocol: { presidentDay: 7, reassignDay: 8, retroDay: 10 }, version: 0 }

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  localStorage.clear()
})

it("shows the pilot configuration error before accepting a password", async () => {
  vi.stubEnv("VITE_SUPABASE_URL", "")
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "")
  const { default: DataPilot } = await import("../pages/DataPilot")
  render(<DataPilot />)
  expect(screen.getByRole("alert").textContent).toContain("VITE_SUPABASE_PUBLISHABLE_KEY")
  expect(screen.queryByLabelText("Password")).toBeNull()
})

it("isolates club reads and retries the exact task after an uncertain response", async () => {
  vi.stubEnv("VITE_SUPABASE_URL", project)
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_data_pilot_fixture")
  let resolveOldRead: (response: Response) => void = () => { throw new Error("No old read to resolve") }
  const oldRead = new Promise<Response>(resolve => { resolveOldRead = resolve })
  let oldSignal: AbortSignal | null = null
  let seenAlpha = false
  let latestPreferences = startingPreferences
  const attempts: unknown[] = []
  const task = { id: "task", title: "Check the telescope", assigneeId: member.id, dueOn: null, status: "todo", version: 1 }
  const fetchMock = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin)
    const request = new Request(url, options)
    if (url.origin === project) {
      if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
        expect(await request.json()).toEqual({ email, password: "fictional-test-password", gotrue_meta_security: {} })
        return Response.json({ access_token: "pilot-access-token", refresh_token: "pilot-refresh-token", token_type: "bearer", expires_in: 3600, user: signedInUser })
      }
      if (url.pathname === "/auth/v1/logout") {
        expect(url.searchParams.get("scope")).toBe("local")
        return new Response(null, { status: 204 })
      }
    }
    if (url.pathname === "/api/data-pilot") {
      expect(request.headers.get("authorization")).toBe("Bearer pilot-access-token")
      const clubId = url.searchParams.get("clubId")
      if (request.method === "GET" && url.searchParams.get("section") === "rules") {
        return Response.json({ canEdit: clubId === alpha, rules: startingRules })
      }
      if (request.method === "GET" && clubId === alpha) {
        if (!seenAlpha) {
          seenAlpha = true
          oldSignal = request.signal
          return oldRead
        }
        return Response.json({ members: [member], tasks: attempts.length ? [task] : [] })
      }
      if (request.method === "GET" && clubId === beta) {
        return Response.json({ members: [{ id: "beta-member", displayName: "A different club member" }], tasks: [] })
      }
      if (request.method === "GET" && !clubId) return Response.json({ clubs, preferences: latestPreferences })
      if (request.method === "POST") {
        attempts.push(await request.json())
        if (attempts.length === 1) throw new TypeError("The response was lost after saving")
        return Response.json({ task }, { status: 201 })
      }
      if (request.method === "PATCH") {
        const body = await request.json()
        if (latestPreferences.version === 0) {
          expect(body).toEqual({ locale: "en", theme: "dark", timeZone: "UTC", expectedVersion: 0 })
          latestPreferences = { ...startingPreferences, version: 1 }
          return Response.json({ error: "conflict", message: "Changed elsewhere" }, { status: 409 })
        }
        expect(body.expectedVersion).toBe(1)
        latestPreferences = { locale: body.locale, theme: body.theme, timeZone: body.timeZone, version: 2 }
        return Response.json({ preferences: latestPreferences })
      }
    }
    throw new Error(`Unexpected test request ${request.method} ${url.pathname}`)
  })
  vi.stubGlobal("fetch", fetchMock)

  const { default: DataPilot } = await import("../pages/DataPilot")
  render(<DataPilot />)
  fireEvent.change(await screen.findByLabelText("Email"), { target: { value: email } })
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "fictional-test-password" } })
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))

  const clubSelect = await screen.findByLabelText("Club")
  await waitFor(() => expect(oldSignal).toBeTruthy())
  expect(localStorage.getItem("sb-pilot-auth.example.org-platypus-data-pilot-auth-token")).toBeTruthy()
  expect(localStorage.getItem("sb-pilot-auth-auth-token")).toBeNull()
  fireEvent.change(clubSelect, { target: { value: beta } })
  const betaRoster = await screen.findByRole("list", { name: "Club members" })
  expect(within(betaRoster).getByText("A different club member")).toBeTruthy()
  expect(screen.queryByLabelText("Task title")).toBeNull()
  expect(oldSignal).toHaveProperty("aborted", true)
  await act(async () => resolveOldRead(Response.json({ members: [{ id: "stale", displayName: "Stale member from first club" }], tasks: [] })))
  expect(screen.queryByText("Stale member from first club")).toBeNull()

  fireEvent.change(clubSelect, { target: { value: alpha } })
  fireEvent.change(await screen.findByLabelText("Task title"), { target: { value: ` ${task.title} ` } })
  fireEvent.change(screen.getByLabelText("Assignee"), { target: { value: member.id } })
  fireEvent.click(screen.getByRole("button", { name: "Create task" }))
  expect((await screen.findByRole("alert")).textContent).toContain("Retry to check the same task")
  fireEvent.change(clubSelect, { target: { value: beta } })
  await screen.findByText("A different club member")
  fireEvent.change(clubSelect, { target: { value: alpha } })
  await screen.findByText(task.title)
  fireEvent.click(screen.getByRole("button", { name: "Retry task save" }))
  await screen.findByText("Task saved.")
  expect(screen.getAllByText(task.title)).toHaveLength(1)
  expect(attempts).toHaveLength(2)
  expect(attempts[0]).toEqual({ clubId: alpha, title: task.title, assigneeId: member.id, dueOn: null, requestId: expect.any(String) })
  expect(attempts[1]).toEqual(attempts[0])

  fireEvent.change(screen.getByLabelText("Appearance"), { target: { value: "dark" } })
  fireEvent.click(screen.getByRole("button", { name: "Save preferences" }))
  expect((await screen.findByRole("alert")).textContent).toContain("changed in another session")
  fireEvent.click(screen.getByRole("button", { name: "Load latest preferences" }))
  await screen.findByText("Latest preferences loaded.")
  fireEvent.change(screen.getByLabelText("Time zone"), { target: { value: "America/Phoenix" } })
  fireEvent.click(screen.getByRole("button", { name: "Save preferences" }))
  await screen.findByText("Preferences saved.")
  expect(latestPreferences.timeZone).toBe("America/Phoenix")

  fireEvent.click(screen.getByRole("button", { name: "Sign out" }))
  await screen.findByLabelText("Password")
  expect(screen.queryByText(task.title)).toBeNull()
  expect(screen.queryByLabelText("Time zone")).toBeNull()
  expect(localStorage.getItem("sb-pilot-auth.example.org-platypus-data-pilot-auth-token")).toBeNull()
})

it("reloads conflicted club rules and shows the new read-only settings after a role change", async () => {
  const load = vi.fn()
    .mockResolvedValueOnce({ canEdit: true, rules: startingRules })
    .mockResolvedValueOnce({ canEdit: false, rules: { ...startingRules, clubBufferBusinessDays: 8, version: 1 } })
  const save = vi.fn().mockRejectedValueOnce(Object.assign(new Error("Club rules changed."), { status: 409 }))
  render(<PilotReminderSettings load={load} save={save} />)
  fireEvent.change(await screen.findByLabelText("Days early"), { target: { value: "6" } })
  fireEvent.click(screen.getByRole("button", { name: "Save club rules" }))
  expect((await screen.findByRole("alert")).textContent).toBe("Club rules changed.")
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ clubBufferBusinessDays: 6 }), 0, expect.any(AbortSignal))
  expect(save.mock.calls[0][0]).not.toHaveProperty("version")
  expect((screen.getByRole("button", { name: "Save club rules" }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole("button", { name: "Load latest club rules" }))
  expect(await screen.findByText("Managed by the club president or vice president.")).toBeTruthy()
  expect((screen.getByLabelText("Days early") as HTMLInputElement).value).toBe("8")
  expect(screen.queryByRole("button", { name: "Save club rules" })).toBeNull()
})
