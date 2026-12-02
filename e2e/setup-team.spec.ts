import { expect, test } from "@playwright/test"
import { finishSetup, openSetup, setupToTeam } from "./setupHelpers"
import { onboardingCopy as c } from "../src/onboarding/copy"
import { closeRail, resetDemo } from "./helpers"

test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: false, provider: null, model: null } }))
  await page.route("**/api/command", r => r.fulfill({ status: 503, json: { message: "Local demo" } }))
})

test("the shared setup creates the workspace only with Start workspace", async ({ page }) => {
  await setupToTeam(page)
  const before = await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))
  await page.getByRole("textbox", { name: "Role 2", exact: true }).fill("VP of Finance")
  await page.getByRole("button", { name: c.back, exact: true }).click()
  await page.getByRole("button", { name: c.next, exact: true }).click()
  expect(await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))).toBe(before)
  await finishSetup(page)
  await page.goto("/#/team")
  await expect(page.getByText("VP of Finance", { exact: true }).first()).toBeVisible()
  await page.reload()
  await expect(page.getByText("VP of Finance", { exact: true }).first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
})

test("first-event API dates are ignored and private profile/files stay out of the request", async ({ page }) => {
  let requestBody: Record<string, unknown> | null = null
  await page.unroute("**/api/command")
  await page.route("**/api/command", r => {
    requestBody = r.request().postDataJSON()
    return r.fulfill({ json: { source: "ai", ops: [{ op: "create_event", name: "Fictional API Dinner", type: "social", headcount: 30, venue: "campus", food: "offsite", funding: "usg", speaker: false, date: "2099-01-01", officialDeadline: "2098-01-01" }] } })
  })
  await openSetup(page)
  await page.getByRole("button", { name: "Spring dinner", exact: true }).click()
  await page.getByRole("button", { name: "Plan it", exact: true }).click()
  await page.locator("summary").filter({ hasText: "Event details" }).click()
  await expect(page.getByLabel("Event name", { exact: true })).toHaveValue("Fictional API Dinner")
  await expect(page.getByLabel("Event date", { exact: true })).not.toHaveValue("2099-01-01")
  expect(requestBody).not.toBeNull()
  expect(JSON.stringify(requestBody)).not.toMatch(/personalBuffer|busyWeeks|dataUrl|files|careerGoal|phone/)
  await page.getByRole("button", { name: "Exit", exact: true }).click()
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).events.length)).toBe(3)
})

test("renaming a role saves itself, can be undone, and follows through team and handoff", async ({ page }) => {
  await page.goto("/#/settings")
  await page.getByRole("button", { name: "People & roles", exact: true }).click()
  const settings = page.getByTestId("people-settings")
  await settings.getByRole("button", { name: "Contact list", exact: true }).click()
  await settings.getByRole("button", { name: "Edit roles", exact: true }).click()
  await settings.getByLabel("Role title", { exact: true }).nth(1).fill("Finance Chair")
  await expect(settings.getByRole("status")).toContainText("Saved")
  await settings.getByRole("button", { name: "Undo" }).click()
  await expect(settings.getByLabel("Role title", { exact: true }).nth(1)).toHaveValue("Treasurer")
  await settings.getByLabel("Role title", { exact: true }).nth(1).fill("VP of Finance")
  await expect(settings.getByRole("status")).toContainText("Saved")
  await page.goto("/#/team")
  await expect(page.getByText("VP of Finance", { exact: true }).first()).toBeVisible()
  await page.goto("/#/handoff")
  await expect(page.getByTestId("role-handbooks")).toContainText("VP of Finance")
  await expect(page.getByTestId("role-handbooks")).not.toContainText("Treasurer")
})

test("Settings → Try officer setup opens the member walkthrough (ob-6), which saves the officer's choices and leaves private buffers alone", async ({ page }) => {
  const started = Date.now()
  await page.goto("/#/settings")
  await page.getByRole("button", { name: "People & roles", exact: true }).click()
  const settings = page.getByTestId("people-settings")
  await settings.getByText("Invite officers", { exact: true }).click()
  await settings.getByRole("link", { name: "Try officer setup", exact: true }).click()
  await expect(page).toHaveURL(/#\/welcome\/member\/invitation\?invite=/)
  await expect(page.getByRole("navigation", { name: "Sections" })).toHaveCount(0)
  await expect(page.getByTestId("member-strip")).toContainText("Previewing as Maya Chen")
  const was = await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).people.find((p: { id: string }) => p.id === "maya"))
  await page.getByRole("button", { name: c.next, exact: true }).click()
  await page.getByRole("radio", { name: "Email" }).check()
  await page.getByRole("radio", { name: "Morning" }).check()
  await page.getByRole("button", { name: c.next, exact: true }).click()
  await page.getByTestId("week-strip").getByRole("button").nth(3).click()
  await page.getByRole("button", { name: c.next, exact: true }).click()
  await expect(page.getByRole("heading", { name: c.member.done.title, exact: true })).toBeVisible()
  expect(Date.now() - started).toBeLessThan(120000)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).people.find((p: { id: string }) => p.id === "maya").setupCompletedOn)).not.toBeNull()
  const maya = await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).people.find((p: { id: string }) => p.id === "maya"))
  expect(maya).toMatchObject({ channels: ["email"], remindAt: "morning" })
  expect(maya.busyWeeks.length).toBeGreaterThan(0)
  expect({ days: maya.personalBufferDays, on: maya.personalBufferEnabled, slots: maya.freeSlots }).toEqual({ days: was.personalBufferDays, on: was.personalBufferEnabled, slots: was.freeSlots })
  await page.getByRole("button", { name: c.member.done.cta, exact: true }).click()
  await expect(page).toHaveURL(/#\/tasks$/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
})

test("meeting time suggests three fixed times and opens an Arizona calendar draft with the attendees as guests", async ({ page }) => {
  await page.goto("/#/team")
  const finder = page.getByTestId("meeting-finder")
  await expect(finder.getByRole("heading", { name: "Meeting time", exact: true })).toBeVisible()
  const sugg = finder.getByTestId("mt-suggestions").getByRole("button")
  await expect(sugg).toHaveCount(3)
  const before = await sugg.allTextContents()
  for (const t of before) expect(t).toMatch(/^[A-Z][a-z]{2} [A-Z][a-z]{2} \d{1,2} · \d/)
  await sugg.nth(1).click()
  await expect(sugg.nth(1)).toHaveAttribute("aria-pressed", "true")
  expect(await sugg.allTextContents()).toEqual(before)
  await expect(finder.getByTestId("mt-date")).toHaveText(before[1].split(" · ")[0])
  const params = new URL((await finder.getByRole("link", { name: "Draft invite", exact: true }).getAttribute("href"))!).searchParams
  expect(params.get("ctz")).toBe("America/Phoenix"); expect(params.get("text")).toBe("Officer check-in")
  // Every attendee but you is on the draft's guest list.
  const guests = params.get("add")!.split(",")
  expect(guests).toHaveLength(4); expect(guests.every(g => g.includes("@"))).toBe(true); expect(guests.some(g => g.startsWith("sam."))).toBe(true)
  await finder.getByRole("button", { name: "Remove Sam", exact: true }).click()
  await expect(finder.getByTestId("mt-row-sam")).toHaveCount(0)
  const after = new URL((await finder.getByRole("link", { name: "Draft invite", exact: true }).getAttribute("href"))!).searchParams.get("add")!.split(",")
  expect(after).toHaveLength(3); expect(after.some(g => g.startsWith("sam."))).toBe(false)
  await expect(page.getByTestId("your-cheers")).toBeVisible()   // Cheers R1: Your cheers replaces the Contributions board
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
})

test("my availability: view-only until Edit, drag every week, Only this week in purple, Undo and keyboard", async ({ page }) => {
  await page.goto("/#/team")
  const finder = page.getByTestId("meeting-finder")
  await finder.getByRole("button", { name: "My availability", exact: true }).click()
  const mine = finder.getByTestId("my-grid")
  await expect(mine.getByRole("gridcell")).toHaveCount(196)
  const cell = (label: string) => mine.getByRole("gridcell", { name: label, exact: true })
  const alex = () => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).people.find((p: { id: string }) => p.id === "alex"))
  // Before Edit the grid only shows: every cell is marked disabled and Edit's controls are hidden.
  await expect(mine).toHaveAttribute("aria-readonly", "true")
  await expect(cell("Sat Oct 31 8:00 am · not available")).toHaveAttribute("aria-disabled", "true")
  await expect(finder.getByRole("button", { name: "Weekday evenings", exact: true })).toHaveCount(0)
  await finder.getByRole("button", { name: "Edit", exact: true }).click()
  await expect(cell("Sat Oct 31 8:00 am · not available")).toHaveAttribute("aria-disabled", "false")
  await expect(finder.getByRole("button", { name: "Every week", exact: true })).toHaveAttribute("aria-pressed", "true")
  // Drag across two half hours of today (Saturday): both become every-week time.
  await cell("Sat Oct 31 8:30 am · not available").scrollIntoViewIfNeeded()
  const a = await cell("Sat Oct 31 8:00 am · not available").boundingBox(), b = await cell("Sat Oct 31 8:30 am · not available").boundingBox()
  await page.mouse.move(a!.x + 3, a!.y + 3); await page.mouse.down(); await page.mouse.move(b!.x + 3, b!.y + 3); await page.mouse.up()
  await expect(cell("Sat Oct 31 8:00 am · available every week")).toHaveCount(1); await expect(cell("Sat Oct 31 8:30 am · available every week")).toHaveCount(1)
  expect((await alex()).freeSlots).toContainEqual({ day: 6, from: "08:00", to: "09:00" })
  await finder.getByRole("button", { name: "↶ Undo", exact: true }).click()
  await expect(cell("Sat Oct 31 8:00 am · not available")).toHaveCount(1)
  // Only this week: a dashed purple frame names the week, and the change is a dated exception.
  await finder.getByRole("button", { name: "Only this week", exact: true }).click()
  await expect(finder.getByText(/Changes apply to .* only/)).toBeVisible()
  await cell("Sat Oct 31 8:00 am · not available").click()
  await expect(cell("Sat Oct 31 8:00 am · available only this week")).toHaveClass(/once/)
  expect((await alex()).availabilityOverrides["2026-10-31:0"]).toBe(true)
  // Keyboard: arrow keys move, Enter toggles.
  await cell("Sat Oct 31 8:00 am · available only this week").focus(); await page.keyboard.press("ArrowDown"); await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter")
  await expect(cell("Sat Oct 31 9:00 am · available only this week")).toHaveCount(1)
  // Done, then Edit again starts on Every week.
  await finder.getByRole("button", { name: "Done", exact: true }).click()
  await expect(finder.getByRole("button", { name: "Weekday evenings", exact: true })).toHaveCount(0)
  await finder.getByRole("button", { name: "Edit", exact: true }).click()
  await expect(finder.getByRole("button", { name: "Every week", exact: true })).toHaveAttribute("aria-pressed", "true")
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
})

test("invalid defaults and expired invitations cannot change the local demo", async ({ page }) => {
  await page.goto("/#/settings?tab=reminders")
  const rules = page.getByTestId("reminder-settings")
  // Day 9 comes after the temporary owner day (8). The former "4" was refused only by the old pre-runtime nudge check, which
  // validateDefaults(d, state) skips once the reminder runtime is on (Settings overhaul ⑥B checks with the state, as the store does).
  await rules.getByLabel("Private check day", { exact: true }).fill("9")
  await expect(rules.getByRole("status")).toContainText("must increase")
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).org.settings.silenceProtocol.presidentDay)).toBe(7)
  // The invitation now lives in People & roles; the steps below follow that tab's own test updates.
  const settings = page.getByTestId("club-settings")
  await page.getByRole("button", { name: "People & roles", exact: true }).click()
  await settings.getByText("Invite officers", { exact: true }).click()
  const href = await settings.getByRole("link", { name: "Try officer setup", exact: true }).getAttribute("href")
  await resetDemo(page)
  const resetState = await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))
  await page.goto(href!)
  await expect(page.getByTestId("invalid-invite")).toBeVisible()
  await expect(page.getByRole("heading", { name: c.invalidInvite, exact: true })).toBeVisible()
  await expect(page.getByRole("button", { name: c.next, exact: true })).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))).toBe(resetState)
})

test("task dates remain visible while another officer's buffer explanation stays private", async ({ page }) => {
  await page.goto("/#/events")
  await page.getByTestId("view-flow").click()
  await page.getByTestId("flow-node-purchaseRequest").click()
  const panel = page.getByTestId("task-detail")
  // FB-4: the one visible date is Due. FB-6 moved the dates; they are not asserted here. The universal Task Details
  // (docs/feedback-fix/TASK_DETAILS_UNIVERSAL_HANDOFF.md) dropped "Why this date", so the panel shows no planning dates or buffers at all.
  await expect(panel.getByTestId("task-due").locator("strong")).toHaveText(/^\w{3} \d+/)
  await expect(panel).not.toContainText(/Maya's personal buffer|Personal planning start|Start by|[Ee]xtra day/)   // "extra days" is the buffer's name since S7
  // S3 removed the Events List view, whose per-step reminder note was the only place a personal buffer was named.
})

// Audit §5.1 ("the contribution board drills down from its hover card") was removed with Cheers R1 (2026-11-26): the board is not
// rendered until it returns for the president. src/test/teamContributions.test.tsx now clicks a hover-card button on the board and
// checks the side panel opens with that task; e2e/cheers.spec.ts checks a Team hover card stays open when the pointer moves into it.

for (const width of [375, 390, 768]) {
  test(`Settings controls and organization chart remain operable at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 844 })
    await page.goto("/#/settings")
    const activate = async (target: import("@playwright/test").Locator) => info.project.name === "mobile" ? target.tap() : target.click()
    const nav = page.getByRole("navigation", { name: "Settings sections" })
    for (const name of ["People & roles", "Workflow", "My preferences", "Permissions", "Club", "People & roles"]) {
      const button = nav.getByRole("button", { name, exact: true })
      await activate(button)
      await expect(button).toHaveAttribute("aria-current", "page")
    }
    const settings = page.getByTestId("people-settings")
    await activate(settings.getByRole("button", { name: "Contact list", exact: true }))
    await activate(settings.getByRole("button", { name: "Edit roles", exact: true }))
    await settings.getByLabel("Role title", { exact: true }).nth(1).fill("Finance Chair")
    await expect(settings.getByRole("status")).toContainText("Saved")
    expect(await page.evaluate(() => innerWidth)).toBe(width)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await activate(settings.getByRole("button", { name: "Undo", exact: true }))
    await expect(settings.getByLabel("Role title", { exact: true }).nth(1)).toHaveValue("Treasurer")
    // The wide chart remains scrollable and readable; it is never an overlay over the invitation.
    await activate(settings.getByRole("button", { name: "Chart", exact: true }))
    const chart = settings.getByRole("group", { name: "Organization chart, scrolls sideways", exact: true })
    await chart.focus()
    await page.keyboard.press("End")
    await page.keyboard.press("ArrowRight")
    await expect(settings.getByTestId("org-chart")).toContainText("Secretary")
    if (width < 700) await expect.poll(() => chart.evaluate(e => e.scrollLeft)).toBeGreaterThan(0)
    await activate(settings.getByText("Invite officers", { exact: true }))
    await expect(settings.getByRole("link", { name: "Try officer setup", exact: true })).toBeVisible()
    await page.screenshot({ path: `output/playwright/wp04-settings-${width}-${info.project.name}.png`, fullPage: true })
    await activate(settings.getByRole("link", { name: "Try officer setup", exact: true }))
    await expect(page.getByTestId("role-card")).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  })
}

test("Settings and officer setup keep drafts and report browser storage failure without claiming success", async ({ page }) => {
  await page.goto("/#/settings")
  const before = await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))
  // Fail the real persistence boundary after the app has loaded a valid workspace.
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    Object.defineProperty(window, "restoreDemoStorage", { value: () => { Storage.prototype.setItem = original } })
    Storage.prototype.setItem = function(key, value) {
      if (key === "platypus.v1.demo") throw new DOMException("Simulated full browser storage", "QuotaExceededError")
      original.call(this, key, value)
    }
  })
  const settings = page.getByTestId("club-settings")
  await settings.getByLabel("Club name", { exact: true }).fill("Fictional unsaved club")
  await expect(settings.getByRole("status")).toContainText("Saving failed")
  await expect(settings.getByRole("status")).not.toContainText("Saved")
  await expect(page.getByTestId("storage-banner")).toContainText("could not be saved")
  expect(await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))).toBe(before)
  await expect(settings.getByLabel("Club name", { exact: true })).toHaveValue("Fictional unsaved club")
  await page.getByRole("button", { name: "People & roles", exact: true }).click()
  await settings.getByText("Invite officers", { exact: true }).click()
  await settings.getByRole("link", { name: "Try officer setup", exact: true }).click()
  // The member walkthrough keeps its choices in this tab and saves only on Done, which says when the browser refuses the save.
  await page.getByRole("button", { name: c.next, exact: true }).click()
  await page.getByRole("radio", { name: "Email" }).check()
  await page.getByRole("button", { name: c.next, exact: true }).click()
  await page.getByRole("button", { name: c.next, exact: true }).click()
  await expect(page.getByTestId("save-refused")).toContainText(c.member.done.storageFailed)
  expect(await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))).toBe(before)
  expect(await page.evaluate(() => sessionStorage.getItem("platypus.v1.onboarding.member"))).not.toBeNull()   // kept for Try again
  await page.evaluate(() => (window as Window & { restoreDemoStorage: () => void }).restoreDemoStorage())
  await page.getByTestId("save-refused").getByRole("button", { name: c.member.done.retry }).click()
  await expect(page.getByTestId("save-refused")).toHaveCount(0)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).people.find((p: { id: string }) => p.id === "maya").channels)).toEqual(["email"])
})

test("a tampered invitation cannot reveal the setup form or change saved state", async ({ page }) => {
  await page.goto("/#/settings")
  const before = await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))
  await page.goto("/#/join?invite=tampered&person=maya")
  await expect(page.getByTestId("invalid-invite")).toBeVisible()
  await expect(page.getByRole("button", { name: c.next, exact: true })).toHaveCount(0)
  await expect(page.getByLabel("Email")).toHaveCount(0)
  expect(await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))).toBe(before)
})

test("meeting availability supports a real tap to add and remove a dated exception", async ({ page }, info) => {
  await page.goto("/#/team")
  const finder = page.getByTestId("meeting-finder")
  await finder.getByRole("button", { name: "My availability", exact: true }).click()
  await finder.getByRole("button", { name: "Edit", exact: true }).click()
  await finder.getByRole("button", { name: "Only this week", exact: true }).click()
  const grid = page.getByTestId("my-grid")
  const cell = grid.getByRole("gridcell", { name: "Sat Oct 31 8:00 am · not available", exact: true })
  if (info.project.name === "mobile") await cell.tap(); else await cell.click()
  const selected = grid.getByRole("gridcell", { name: "Sat Oct 31 8:00 am · available only this week", exact: true })
  await expect(selected).toHaveAttribute("aria-selected", "true")
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).people.find((p: { id: string }) => p.id === "alex").availabilityOverrides["2026-10-31:0"])).toBe(true)
  if (info.project.name === "mobile") await selected.tap(); else await selected.click()
  await expect(cell).toHaveAttribute("aria-selected", "false")
})
