import { expect, test } from "@playwright/test"
import { finishSetup, pickRole, setupToTeam } from "./setupHelpers"
import { onboardingCopy as c } from "../src/onboarding/copy"
import { availabilityCopy } from "../src/onboarding/availability/copy"
import { closeRail, resetDemo } from "./helpers"

test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: false, provider: null, model: null } }))
  await page.route("**/api/command", r => r.fulfill({ status: 503, json: { message: "Local demo" } }))
})

test("the shared setup creates the workspace only with Continue on Who does what (ob-7)", async ({ page }) => {
  await setupToTeam(page)
  const before = await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))
  const ed = await pickRole(page, "Treasurer")
  await ed.getByLabel(c.founder.team.role, { exact: true }).fill("VP of Finance")
  await ed.getByLabel(c.founder.team.officer, { exact: true }).fill("Dana Cole")   // the Team page lists named officers
  await page.getByRole("button", { name: c.back, exact: true }).click()
  await page.getByRole("button", { name: c.next, exact: true }).click()
  expect(await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))).toBe(before)
  await finishSetup(page)
  await page.goto("/#/team")
  await expect(page.locator("main").getByText("VP of Finance", { exact: true }).first()).toBeVisible()
  await page.reload()
  await expect(page.locator("main").getByText("VP of Finance", { exact: true }).first()).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
})

// The first event's API-date test moved out with the first event (ob-7: it is part of the phase 2 tour, not setup); the date rules themselves
// are covered by the unit tests of the planner (src/test/onboardingFirstEvent.test.ts).
test("renaming a role saves itself, can be undone, and follows through team and handoff", async ({ page }) => {
  await page.goto("/#/settings")
  await page.getByRole("button", { name: "People & teams", exact: true }).click()
  const settings = page.getByTestId("people-settings")
  await settings.getByTestId("officer-directory").getByRole("button", { name: "Treasurer", exact: true }).click()
  const title = page.getByTestId("roles-inspector").getByLabel("Title", { exact: true })
  await title.fill("Finance Chair")
  await expect(settings.locator(".save-line")).toContainText("Saved")
  await closeRail(page)
  await settings.getByRole("button", { name: "Undo" }).click()
  await settings.getByTestId("officer-directory").getByRole("button", { name: "Treasurer", exact: true }).click()
  await expect(title).toHaveValue("Treasurer")
  await title.fill("VP of Finance")
  await expect(settings.locator(".save-line")).toContainText("Saved")
  await page.goto("/#/team")
  await expect(page.locator("main").getByText("VP of Finance", { exact: true }).first()).toBeVisible()
  await page.goto("/#/handoff")
  await expect(page.getByTestId("role-handbooks")).toContainText("VP of Finance")
  await expect(page.getByTestId("role-handbooks")).not.toContainText("Treasurer")
})

test("Settings → Open officer preview opens the member walkthrough (ob-6), which saves the officer's choices and leaves private buffers alone", async ({ page }) => {
  const started = Date.now()
  await page.goto("/#/settings")
  await page.getByRole("button", { name: "People & teams", exact: true }).click()
  const settings = page.getByTestId("people-settings")
  await settings.getByText("Officer setup preview", { exact: true }).click()
  await settings.getByRole("link", { name: "Open officer preview", exact: true }).click()
  await expect(page).toHaveURL(/#\/welcome\/member\/invitation\?invite=/)
  await expect(page.getByRole("navigation", { name: "Sections" })).toHaveCount(0)
  await expect(page.getByTestId("member-strip")).toContainText("Previewing as Maya Chen")
  const was = await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).people.find((p: { id: string }) => p.id === "maya"))
  await page.getByTestId("agree-policy").check(); await page.getByTestId("agree-emails").check()   // consent on the Invitation (2026-12-12)
  await page.getByRole("button", { name: c.next, exact: true }).click()
  await page.getByRole("radio", { name: "Morning" }).check()
  await page.getByRole("button", { name: c.next, exact: true }).click()
  // Availability is required (2026-12-12); Maya's usual times from the sample club are already marked, so Continue goes on.
  await expect(page.getByRole("heading", { name: availabilityCopy.title, exact: true })).toBeVisible()
  await page.getByRole("button", { name: c.next, exact: true }).click()
  // DECISIONS §9b / §11.4: no Busy weeks screen; Done follows Availability.
  await expect(page.getByRole("heading", { name: c.member.done.title, exact: true })).toBeVisible()
  expect(Date.now() - started).toBeLessThan(120000)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).people.find((p: { id: string }) => p.id === "maya").setupCompletedOn)).not.toBeNull()
  const maya = await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).people.find((p: { id: string }) => p.id === "maya"))
  expect(maya).toMatchObject({ channels: ["email"], remindAt: "morning" })
  expect(maya.busyWeeks).toEqual(was.busyWeeks)   // kept as stored, no longer asked for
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

test("a next-day overdue reminder saves and an expired invitation cannot change the local demo", async ({ page }) => {
  await page.goto("/#/settings?tab=reminders")
  const overdueMarker = page.getByTestId("reminder-timeline").getByRole("button", { name: /After the due date/ })
  const details = page.getByTestId("reminder-rule-details")
  const offset = details.getByRole("combobox", { name: /offset/ })
  await overdueMarker.click()
  await offset.selectOption("1")
  await details.getByRole("button", { name: "Save reminder", exact: true }).click()
  await expect.poll(async () => await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).org.settings.reminderRules?.find((rule: { anchor: string }) => rule.anchor === "overdue")?.days)).toBe(1)
  await page.reload()
  await overdueMarker.click()
  await expect(offset).toHaveValue("1")
  await closeRail(page)
  // The invitation lives in People & teams.
  await page.getByRole("button", { name: "People & teams", exact: true }).click()
  const people = page.getByTestId("people-settings")
  await people.getByText("Officer setup preview", { exact: true }).click()
  const href = await people.getByRole("link", { name: "Open officer preview", exact: true }).getAttribute("href")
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
    for (const name of ["People & teams", "Event workflows", "My preferences", "Permissions", "Club profile", "People & teams"]) {
      const button = nav.getByRole("button", { name, exact: true })
      await activate(button)
      await expect(button).toHaveAttribute("aria-current", "page")
    }
    const settings = page.getByTestId("people-settings")
    await activate(settings.getByTestId("officer-directory").getByRole("button", { name: "Treasurer", exact: true }))
    const title = page.getByTestId("roles-inspector").getByLabel("Title", { exact: true })
    await title.fill("Finance Chair")
    await expect(settings.locator(".save-line")).toContainText("Saved")
    expect(await page.evaluate(() => innerWidth)).toBe(width)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await closeRail(page)
    await activate(settings.getByRole("button", { name: "Undo", exact: true }))
    await activate(settings.getByTestId("officer-directory").getByRole("button", { name: "Treasurer", exact: true }))
    await expect(title).toHaveValue("Treasurer")
    // The wide chart remains scrollable and readable; it is never an overlay over the invitation.
    await closeRail(page)
    const chart = settings.getByRole("group", { name: "Organization chart, scrolls sideways", exact: true })
    await chart.focus()
    await page.keyboard.press("End")
    await page.keyboard.press("ArrowRight")
    await expect(settings.getByTestId("org-chart")).toContainText("Secretary")
    if (width < 700) await expect.poll(() => chart.evaluate(e => e.scrollLeft)).toBeGreaterThan(0)
    await activate(settings.getByText("Officer setup preview", { exact: true }))
    await expect(settings.getByRole("link", { name: "Open officer preview", exact: true })).toBeVisible()
    await page.screenshot({ path: `output/playwright/wp04-settings-${width}-${info.project.name}.png`, fullPage: true })
    await activate(settings.getByRole("link", { name: "Open officer preview", exact: true }))
    await expect(page.getByTestId("invite-line")).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1)
  })
}

test("Settings and officer setup keep drafts and report browser storage failure without claiming success", async ({ page }) => {
  await page.goto("/#/settings?tab=club")
  const settings = page.getByTestId("club-settings")
  await expect(settings).toBeVisible()
  const before = await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))
  // Fail the real persistence boundary after the app has loaded a valid workspace.
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    let blocked = true
    Object.defineProperty(window, "blockDemoStorage", { value: (next: boolean) => { blocked = next } })
    Storage.prototype.setItem = function(key, value) {
      if (blocked && key === "platypus.v1.demo") throw new DOMException("Simulated full browser storage", "QuotaExceededError")
      original.call(this, key, value)
    }
  })
  const blockWrites = (blocked: boolean) => page.evaluate(next => (window as Window & { blockDemoStorage: (blocked: boolean) => void }).blockDemoStorage(next), blocked)
  await settings.getByLabel("Club name", { exact: true }).fill("Fictional unsaved club")
  await expect(settings.locator(".save-line")).toContainText("Saving failed")
  await expect(settings.locator(".save-line")).not.toContainText("Saved")
  await expect(page.getByTestId("storage-banner")).toContainText("could not be saved")
  expect(await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))).toBe(before)
  await expect(settings.getByLabel("Club name", { exact: true })).toHaveValue("Fictional unsaved club")
  const peopleTab = page.getByRole("button", { name: "People & teams", exact: true })
  await peopleTab.click()
  await expect(settings.getByLabel("Club name", { exact: true })).toHaveValue("Fictional unsaved club")
  await blockWrites(false)
  await page.getByTestId("storage-banner").getByRole("button", { name: "Retry browser saving" }).click()
  await expect(page.getByTestId("storage-banner")).toHaveCount(0)
  const savedClub = await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))
  expect(JSON.parse(savedClub!).org.name).toBe("Fictional unsaved club")
  await peopleTab.click()
  await page.getByTestId("people-settings").getByText("Officer setup preview", { exact: true }).click()
  await page.getByTestId("people-settings").getByRole("link", { name: "Open officer preview", exact: true }).click()
  await blockWrites(true)
  // The member walkthrough keeps its choices in this tab and saves only on Done, which says when the browser refuses the save.
  await page.getByTestId("agree-policy").check(); await page.getByTestId("agree-emails").check()
  await page.getByRole("button", { name: c.next, exact: true }).click()
  await page.getByRole("button", { name: c.next, exact: true }).click()   // Reminders (Busy weeks removed, DECISIONS §9b)
  await page.getByRole("button", { name: c.next, exact: true }).click()   // Availability: Maya's sample times are already marked (2026-12-12)
  await expect(page.getByTestId("save-refused")).toContainText(c.member.done.storageFailed)
  expect(await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))).toBe(savedClub)
  expect(await page.evaluate(() => sessionStorage.getItem("platypus.v1.onboarding.member"))).not.toBeNull()   // kept for Try again
  await blockWrites(false)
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
