import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const projectUrl = "https://connection-test.example.org"
const publishableKey = "sb_publishable_test_fixture"
const email = "officer@example.org"
const user = { id: "8e9fc363-1aa6-4668-a294-f5fd93751d21", email }
const originalEvent = { id: "original", title: "Practice fair", created_at: "2026-12-02T12:00:00Z" }
const savedEvent = { id: "saved", title: "Practice workshop", created_at: "2026-12-02T13:00:00Z" }

beforeEach(() => {
  vi.resetModules()
  window.localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it("shows how to configure the build when Supabase settings are missing", async () => {
  vi.stubEnv("VITE_SUPABASE_URL", "")
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "")
  const { default: SupabaseTest } = await import("../pages/SupabaseTest")
  render(<SupabaseTest />)
  expect(screen.getByRole("alert").textContent).toContain("VITE_SUPABASE_PUBLISHABLE_KEY")
  expect(screen.queryByLabelText("Password")).toBeNull()
})

it("uses the Supabase session for reads and saves, then clears the events on local sign-out", async () => {
  vi.stubEnv("VITE_SUPABASE_URL", projectUrl)
  vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", publishableKey)
  const requests: { pathname: string; method: string; authorization: string | null }[] = []
  const fetchMock = vi.fn(async (input: RequestInfo | URL, options?: RequestInit) => {
    const request = new Request(input, options)
    const url = new URL(request.url)
    expect(url.origin).toBe(projectUrl)
    expect(request.headers.get("apikey")).toBe(publishableKey)
    requests.push({ pathname: url.pathname, method: request.method, authorization: request.headers.get("authorization") })
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
      const credentials = await request.json() as { email: string; password: string }
      expect(credentials.email).toBe(email)
      if (credentials.password === "wrong-test-password") {
        return Response.json({ msg: "Invalid login credentials" }, { status: 400 })
      }
      expect(credentials.password).toBe("correct-test-password")
      return Response.json({ access_token: "test-access-token", refresh_token: "test-refresh-token", token_type: "bearer", expires_in: 3600, user })
    }
    if (url.pathname === "/rest/v1/connection_test_events" && request.method === "GET") {
      expect(url.searchParams.get("limit")).toBe("25")
      expect(url.searchParams.get("order")).toBe("created_at.desc")
      return Response.json([originalEvent])
    }
    if (url.pathname === "/rest/v1/connection_test_events" && request.method === "POST") {
      expect(await request.json()).toEqual({ title: savedEvent.title })
      return Response.json(savedEvent, { status: 201 })
    }
    if (url.pathname === "/auth/v1/logout") {
      expect(url.searchParams.get("scope")).toBe("local")
      return new Response(null, { status: 204 })
    }
    throw new Error(`Unexpected test request ${request.method} ${url.pathname}`)
  })
  vi.stubGlobal("fetch", fetchMock)
  const { default: SupabaseTest } = await import("../pages/SupabaseTest")
  render(<SupabaseTest />)

  fireEvent.change(await screen.findByLabelText("Email"), { target: { value: email } })
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrong-test-password" } })
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
  expect((await screen.findByRole("alert")).textContent).toContain("Invalid login credentials")
  expect(requests.map(request => request.pathname)).toEqual(["/auth/v1/token"])

  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "correct-test-password" } })
  fireEvent.click(screen.getByRole("button", { name: "Sign in" }))
  await screen.findByText(originalEvent.title)
  fireEvent.change(screen.getByLabelText("Event title"), { target: { value: ` ${savedEvent.title} ` } })
  fireEvent.click(screen.getByRole("button", { name: "Save test event" }))
  await screen.findByText("Test event saved.")
  expect(within(screen.getByRole("list", { name: "Recent test events" })).getAllByRole("listitem").map(item => item.textContent)).toEqual([savedEvent.title, originalEvent.title])

  fireEvent.click(screen.getByRole("button", { name: "Sign out" }))
  await screen.findByLabelText("Password")
  expect(screen.queryByText(savedEvent.title)).toBeNull()
  expect(requests.filter(request => request.pathname.startsWith("/rest/")).map(request => [request.method, request.authorization])).toEqual([
    ["GET", "Bearer test-access-token"],
    ["POST", "Bearer test-access-token"],
  ])
  expect(requests.at(-1)?.pathname).toBe("/auth/v1/logout")
})
