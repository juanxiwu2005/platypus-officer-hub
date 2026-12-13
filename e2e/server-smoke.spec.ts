import { readFile } from "node:fs/promises"
import { gzipSync } from "node:zlib"
import { expect, test } from "@playwright/test"
import { seedDemo } from "../src/data/seed"
import type { BootstrapResponse } from "../src/server/contract"
import { dateIn, DEFAULT_TIME_ZONE, personalize } from "../src/server/core"
import { handleClub, type ClubDb, type ClubOp, type ClubRow } from "../src/server/handler"

const authOrigin = "https://phase-a-fixture.supabase.co"
const clubId = "7a038ad1-934b-44a7-b5fa-7ac3cc5d4831"
const email = "preview.officer@example.org"
const password = "fictional-password"
const authHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "*",
}

function fixtureSession(now: number, jti: string) {
  const confirmedAt = new Date(now).toISOString()
  const expiry = Math.floor(now / 1_000) + 3_600
  const payload = { exp: expiry, jti, session_id: "1da91d20-2c1b-4cbb-9697-254f132ac482" }
  return {
    access_token: `fixture.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.fixture`,
    refresh_token: "fictional-refresh", token_type: "bearer", expires_in: 3_600, expires_at: expiry,
    user: { id: "fictional-officer", aud: "authenticated", role: "authenticated", email, app_metadata: {}, user_metadata: {}, created_at: confirmedAt, email_confirmed_at: confirmedAt },
  }
}

test.skip(process.env.VITE_PLATYPUS_SERVER !== "on", "Requires the signed-in build")

test("signs in with one bootstrap, exports private work and confirms settings saves", async ({ page }) => {
  const now = Date.now()
  const state = seedDemo(dateIn(DEFAULT_TIME_ZONE, now), "v2")
  // This fixture signs in to an existing club with completed onboarding. The first pending save belongs to profile editing.
  state.people = state.people.map(person => person.id === state.viewerId
    ? { ...person, setupCompletedOn: state.today, accountEmail: email }
    : person)
  const priorWork = "Prior work known only after explicit export."
  const teammateWork = "A teammate's previous work."
  state.nodes[0] = { ...state.nodes[0], taskWork: { version: 2, revision: 3, files: [], drafts: [], submissions: [
    { id: "earlier-self", details: priorWork, authorId: state.viewerId, savedOn: state.today, ownerVersion: 0, attachmentIds: [] },
    { id: "earlier-teammate", details: teammateWork, authorId: state.people.find(person => person.id !== state.viewerId)!.id, savedOn: state.today, ownerVersion: 0, attachmentIds: [] },
    { id: "latest-self", details: "Current work", authorId: state.viewerId, savedOn: state.today, ownerVersion: 0, attachmentIds: [] },
  ] } }
  const row: ClubRow = { id: clubId, name: state.org.name, invite_code: "8d534f27-d02a-454d-a9ef-7c0418d02421", state, version: 1, timezone: DEFAULT_TIME_ZONE }
  const member = { club_id: clubId, person_id: state.viewerId, is_admin: true }
  const session = fixtureSession(now, "password")
  const { access_token: token, user } = session
  const operations: string[] = []
  let membershipActive = true
  const pendingPassword = Promise.withResolvers<void>()
  const pendingBootstrap = Promise.withResolvers<void>()
  const pendingSave = Promise.withResolvers<void>()
  const db: ClubDb = {
    userFromToken: async value => value === token ? { id: user.id, email: user.email, verifiedEmail: email } : null,
    memberships: async id => id === user.id ? [{ ...member, name: row.name }] : [],
    membership: async (id, club) => membershipActive && id === user.id && club === clubId ? member : null,
    loadClub: async club => club === clubId ? row : null,
    clubByInvite: async () => null,
    saveClub: async (club, from, next, name) => {
      await pendingSave.promise
      if (club !== row.id || from !== row.version) return false
      row.state = next
      row.name = name
      row.version++
      return true
    },
    createClub: async () => ({ outcome: "already_in_other_club" }),
    joinClub: async () => "invalid",
    seatHolders: async () => [],
    saveTestChange: async () => false,
  }

  await page.route("**/api/**", async route => {
    const request = route.request()
    const url = new URL(request.url())
    if (!url.pathname.startsWith("/api/club/")) {
      await route.fulfill({ status: 503, json: { configured: false } })
      return
    }
    const path = url.pathname.slice("/api/club/".length)
    const op = (path === "personal-task-export" ? "personal_task_export" : path) as ClubOp
    operations.push(op)
    const auth = request.headers().authorization
    const body = request.method() === "POST" ? request.postDataJSON() : undefined
    const result = await handleClub({ op, token: auth?.slice("Bearer ".length) ?? null, query: url.searchParams, body, now }, db)
    if (op === "bootstrap") await pendingBootstrap.promise
    await route.fulfill({ status: result.status, json: result.body })
  })
  await page.route(`${authOrigin}/**`, async route => {
    const request = route.request()
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: authHeaders })
      return
    }
    const url = new URL(request.url())
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
      if (request.postDataJSON()?.password !== password) {
        await route.fulfill({ status: 400, headers: authHeaders, json: { error_code: "invalid_credentials", msg: "Invalid login credentials" } })
        return
      }
      await pendingPassword.promise
      await route.fulfill({ status: 200, headers: authHeaders, json: session })
      return
    }
    await route.fulfill({ status: 400, headers: authHeaders, json: { message: "Unexpected fixture request" } })
  })

  const loginAssets = new Set<string>()
  let documentRequests = 0
  page.on("request", request => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documentRequests++ })
  page.on("response", response => {
    const url = new URL(response.url())
    if (url.origin === new URL(page.url()).origin && /^\/assets\/.*\.(js|css)$/.test(url.pathname)) loginAssets.add(response.url())
  })
  await page.goto("/#/")
  const form = page.getByTestId("sign-in-password")
  await expect(form).toBeVisible()
  expect(operations).toEqual([])
  expect(loginAssets.size).toBeGreaterThan(0)
  expect([...loginAssets].some(url => /Workspace|workflow-rules/.test(url))).toBe(false)
  const loginBytes = await Promise.all([...loginAssets].map(async url => gzipSync(await (await page.request.get(url)).body()).length))
  expect(loginBytes.reduce((total, bytes) => total + bytes, 0)).toBeLessThan(150_000)
  const emailField = form.getByLabel("Email", { exact: true })
  const passwordField = form.getByLabel("Password", { exact: true })
  const submit = form.getByRole("button", { name: "Sign in", exact: true })
  await emailField.fill(email)
  await passwordField.fill("incorrect-fictional-password")
  await submit.click()
  await expect(form.getByRole("alert")).toHaveText("Email or password is incorrect.")
  await expect(emailField).toHaveValue(email)
  await expect(submit).toBeEnabled()
  await expect(page.getByTestId("server-account")).toHaveCount(0)
  expect(operations).toEqual([])
  expect(documentRequests).toBe(1)

  // Simulate a password manager filling the field without sending React change events.
  await passwordField.evaluate((field, value) => { (field as HTMLInputElement).value = value }, password)
  const bootstrapRequest = page.waitForRequest(request => new URL(request.url()).pathname === "/api/club/bootstrap")
  const bootstrap = page.waitForResponse(response => new URL(response.url()).pathname === "/api/club/bootstrap")
  try {
    await submit.click()
    await expect(form.getByRole("button", { name: "Signing in…" })).toBeDisabled()
    expect(operations).toEqual([])
  } finally {
    pendingPassword.resolve()
  }
  try {
    expect((await bootstrapRequest).headers().authorization).toBe(`Bearer ${token}`)
    await expect(page.getByTestId("reminder-centre")).toHaveCount(0)
    await expect(page.getByTestId("server-account")).toHaveCount(0)
    expect(documentRequests).toBe(1)
  } finally {
    pendingBootstrap.resolve()
  }
  await expect(page.getByTestId("reminder-centre")).toBeVisible()
  await expect(page.getByTestId("server-account")).toContainText(email)
  expect(documentRequests).toBe(1)
  expect(operations.filter(op => op === "bootstrap" || op === "me")).toEqual(["bootstrap"])
  expect(await (await bootstrap).text()).not.toContain(priorWork)

  await page.goto("/#/settings?tab=me")
  const settings = page.getByTestId("my-settings")
  await expect(settings.getByRole("heading", { name: "Schedule", exact: true })).toBeVisible()
  await expect(settings.getByTestId("calendar-sync")).toHaveCount(0)
  const personalExport = page.waitForEvent("download")
  await settings.getByTestId("export-data").click()
  const archived = await personalExport
  expect(archived.suggestedFilename()).toMatch(/^platypus-personal-/)
  const exported = await readFile(await archived.path(), "utf8")
  expect(exported).toContain(priorWork)
  expect(exported).not.toContain(teammateWork)
  expect(operations.filter(op => op === "personal_task_export")).toHaveLength(2)
  await expect(settings.getByLabel("Sign-in email", { exact: true })).toHaveValue(email)
  const name = settings.getByLabel("Name", { exact: true })
  const write = page.waitForRequest(request => request.url().endsWith("/api/club/actions") && request.postDataJSON()?.actions?.some((action: { type: string }) => action.type === "saveProfile"))
  await name.fill("Preview Fixture")
  const submitted = await write
  expect(submitted.postDataJSON()).toMatchObject({ atomic: true, mutationId: expect.any(String) })
  const saved = settings.getByRole("status").filter({ hasText: /^Saved\b/ })
  await expect(saved).toHaveCount(0)
  pendingSave.resolve()
  await expect(saved).toBeVisible()

  await page.reload()
  await expect(settings).toBeVisible()
  await expect(name).toHaveValue("Preview Fixture")
  await expect(page.getByTestId("server-account")).toContainText(email)
  expect(operations.filter(op => op === "bootstrap" || op === "me")).toEqual(["bootstrap", "bootstrap"])
  membershipActive = false
  await page.evaluate(() => window.dispatchEvent(new Event("focus")))
  await expect(settings).toHaveCount(0)
  await expect(page.getByTestId("server-account")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible()
})

test("explains a rejected sign-in after token refresh and keeps a bookmarked workspace private", async ({ page }) => {
  const now = Date.now()
  const initial = fixtureSession(now, "password"), refreshed = fixtureSession(now, "refresh")
  const grants: string[] = []
  const bootstrapTokens: (string | undefined)[] = []

  await page.route(`${authOrigin}/**`, async route => {
    const request = route.request()
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: authHeaders })
      return
    }
    const url = new URL(request.url())
    const grant = url.searchParams.get("grant_type")
    if (url.pathname !== "/auth/v1/token" || (grant !== "password" && grant !== "refresh_token")) {
      await route.fulfill({ status: 400, headers: authHeaders, json: { message: "Unexpected fixture request" } })
      return
    }
    grants.push(grant)
    await route.fulfill({ status: 200, headers: authHeaders, json: grant === "password" ? initial : refreshed })
  })
  await page.route("**/api/**", async route => {
    const request = route.request()
    if (new URL(request.url()).pathname !== "/api/club/bootstrap") {
      await route.fulfill({ status: 503, json: { configured: false } })
      return
    }
    bootstrapTokens.push(request.headers().authorization)
    await route.fulfill({ status: 401, json: { ok: false, reason: "signin", message: "Sign in again to continue." } })
  })

  await page.goto("/#/settings?tab=me")
  const form = page.getByTestId("sign-in-password")
  await expect(form).toBeVisible()
  expect(bootstrapTokens).toEqual([])
  await expect(page.getByTestId("my-settings")).toHaveCount(0)
  await form.getByLabel("Email", { exact: true }).fill(email)
  await form.getByLabel("Password", { exact: true }).fill(password)
  const submit = form.getByRole("button", { name: "Sign in", exact: true })
  await submit.click()

  await expect(form.getByRole("alert")).toHaveText("Your sign-in has ended.")
  await expect(submit).toBeEnabled()
  await expect(page.getByTestId("my-settings")).toHaveCount(0)
  await expect(page.getByTestId("server-account")).toHaveCount(0)
  expect(grants).toEqual(["password", "refresh_token"])
  expect(bootstrapTokens).toEqual([`Bearer ${initial.access_token}`, `Bearer ${refreshed.access_token}`])
})

test("reloads the same Platypus session after preview access is restored", async ({ page }) => {
  const now = Date.now()
  const session = fixtureSession(now, "password")
  const bearer = `Bearer ${session.access_token}`
  const state = seedDemo(dateIn(DEFAULT_TIME_ZONE, now), "v2")
  state.people = state.people.map(person => person.id === state.viewerId
    ? { ...person, setupCompletedOn: state.today, accountEmail: email }
    : person)
  const bootstrap: BootstrapResponse = { ok: true, email, snapshot: {
    accountId: session.user.id, clubId, personId: state.viewerId, version: 1, serverNow: now,
    state: personalize(state, state.viewerId, state.viewerId, true),
  } }
  let previewAccess = false
  let documentRequests = 0
  const authRequests: string[] = []
  const bootstrapTokens: (string | undefined)[] = []
  page.on("request", request => { if (request.resourceType() === "document") documentRequests++ })
  await page.route(`${authOrigin}/**`, async route => {
    const request = route.request()
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: authHeaders })
      return
    }
    const url = new URL(request.url())
    authRequests.push(url.pathname + url.search)
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
      await route.fulfill({ status: 200, headers: authHeaders, json: session })
      return
    }
    await route.fulfill({ status: 400, headers: authHeaders, json: { message: "Unexpected fixture request" } })
  })
  await page.route("**/api/**", async route => {
    const request = route.request()
    const path = new URL(request.url()).pathname
    const authorization = request.headers().authorization
    if (path === "/api/club/bootstrap") {
      bootstrapTokens.push(authorization)
      if (!previewAccess) {
        await route.fulfill({ status: 401, contentType: "text/html", body: "<!doctype html><title>Preview protection</title><h1>Sign in to continue</h1>" })
        return
      }
      if (authorization === bearer) {
        await route.fulfill({ json: bootstrap })
        return
      }
      await route.fulfill({ status: 401, json: { ok: false, reason: "signin", message: "Sign in again to continue." } })
      return
    }
    if (path === "/api/club/load" && previewAccess && authorization === bearer) {
      await route.fulfill({ json: { ok: true, unchanged: true, version: 1 } })
      return
    }
    await route.fulfill({ status: 503, json: { configured: false } })
  })

  await page.goto("/#/settings?tab=me")
  const form = page.getByTestId("sign-in-password")
  await expect(form).toBeVisible()
  expect(bootstrapTokens).toEqual([])
  await form.getByLabel("Email", { exact: true }).fill(email)
  await form.getByLabel("Password", { exact: true }).fill(password)
  await form.getByRole("button", { name: "Sign in", exact: true }).click()

  await expect(page.getByRole("alert")).toContainText(/Netlify.*sign in.*preview/i)
  await expect(page.getByRole("button", { name: "Try again", exact: true })).toBeVisible()
  const reload = page.getByRole("button", { name: "Reload preview", exact: true })
  await expect(reload).toBeVisible()
  await expect(form).toHaveCount(0)
  await expect(page.getByTestId("my-settings")).toHaveCount(0)
  await expect(page.getByTestId("server-account")).toHaveCount(0)
  expect(bootstrapTokens).toEqual([bearer])
  expect(authRequests).toEqual(["/auth/v1/token?grant_type=password"])
  expect(documentRequests).toBe(1)

  previewAccess = true
  await reload.click()
  await expect(page.getByTestId("my-settings")).toBeVisible()
  await expect(page.getByTestId("server-account")).toContainText(email)
  await expect(page).toHaveURL(/#\/settings\?tab=me$/)
  expect(documentRequests).toBe(2)
  expect(bootstrapTokens).toEqual([bearer, bearer])
  expect(authRequests).toEqual(["/auth/v1/token?grant_type=password"])
})

test("opens the signed-in start screen when another tab refreshes the same session first", async ({ page }) => {
  const now = Date.now()
  const initial = fixtureSession(now, "password")
  const earlierRefresh = fixtureSession(now, "earlier-refresh")
  const otherTab = { ...fixtureSession(now, "other-tab"), refresh_token: "fictional-refresh-other-tab" }
  const pendingRefresh = Promise.withResolvers<void>()
  const bootstrapTokens: (string | undefined)[] = []
  await page.route(`${authOrigin}/**`, async route => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: authHeaders })
      return
    }
    const grant = new URL(route.request().url()).searchParams.get("grant_type")
    if (grant === "refresh_token") await pendingRefresh.promise
    await route.fulfill({ status: 200, headers: authHeaders, json: grant === "password" ? initial : earlierRefresh })
  })
  await page.route("**/api/club/bootstrap", async route => {
    const authorization = route.request().headers().authorization
    bootstrapTokens.push(authorization)
    if (authorization === `Bearer ${otherTab.access_token}`) {
      await route.fulfill({ json: { ok: true, email, snapshot: null } })
      return
    }
    await route.fulfill({ status: 401, json: { ok: false, reason: "signin", message: "Sign in again to continue." } })
  })

  await page.goto("/")
  const form = page.getByTestId("sign-in-password")
  await form.getByLabel("Email", { exact: true }).fill(email)
  await form.getByLabel("Password", { exact: true }).fill(password)
  try {
    const started = page.waitForRequest(request => new URL(request.url()).searchParams.get("grant_type") === "refresh_token")
    await form.getByRole("button", { name: "Sign in", exact: true }).click()
    await started
    await page.evaluate(session => localStorage.setItem("platypus.server.auth", JSON.stringify(session)), otherTab)
  } finally {
    pendingRefresh.resolve()
  }
  await expect(page.getByRole("heading", { name: "Get started", exact: true })).toBeVisible()
  expect(bootstrapTokens).toEqual([`Bearer ${initial.access_token}`, `Bearer ${otherTab.access_token}`])
})
