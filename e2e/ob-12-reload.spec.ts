import { expect, test, type Page } from "@playwright/test"
import { onboardingRecord } from "./ob-helpers"
import { chartTitles, passAvailabilityAndReminders } from "./setupHelpers"
import { onboardingCopy as c } from "../src/onboarding/copy"
import { uploadTestConstitution } from "./constitutionFixture"

// P3-D: a reload in the middle of the founder flow (or a phone reloading the tab after switching apps) keeps everything the president typed and
// stays on the same screen; a new attempt (the study link again, Start walkthrough, Replay) starts from a fresh draft. Desktop and Pixel 7.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", r => r.fulfill({ status: 404, json: { message: "no server in this test" } }))   // local grammar and local reading
})

type Draft = { tab: string; club: { name: string; mission: string; goals: { id: string; target: number }[]; roles: { displayName: string }[] }; event: { name: string } | null; date: string; buffer: number; skipped: string[]; doc: { fileName: string } | null; applied: boolean }
/** The saved draft in this browser's database, or null. */
const saved = (page: Page) => page.evaluate(() => new Promise<Draft | null>(resolve => {
  const open = indexedDB.open("platypus.docs", 1)
  open.onupgradeneeded = () => { open.result.createObjectStore("docs", { keyPath: "id" }) }
  open.onsuccess = () => { const get = open.result.transaction("docs", "readonly").objectStore("docs").get("onboarding-draft"); get.onsuccess = () => { open.result.close(); resolve((get.result?.value ?? null) as Draft | null) }; get.onerror = () => resolve(null) }
  open.onerror = () => resolve(null)
}))
/** Reload once the draft on screen has been saved (the save waits a quarter second after the last change). */
const reloadAfterSave = async (page: Page, check: (d: Draft) => boolean) => {
  await expect.poll(async () => { const d = await saved(page); return !!d && check(d) }).toBe(true)
  await page.reload()
}
const cont = (page: Page) => page.getByRole("button", { name: c.next, exact: true }).click()
const h1 = (page: Page, name: string) => expect(page.getByRole("heading", { level: 1, name })).toBeVisible()
const editor = (page: Page) => page.getByRole("complementary", { name: c.founder.team.editing })

/** Study link → Mission, with the name typed (ob-7). */
const named = async (page: Page, name = "Sun Devil Robotics Club") => {
  await page.goto("/#/start")
  await page.getByLabel(c.founder.name.field).fill(name)
  await cont(page)
  await expect(page).toHaveURL(/#\/welcome\/founder\/mission$/)
}

test("Name starts empty with an example; Continue waits for a name", async ({ page }) => {
  await page.goto("/#/start")
  const name = page.getByLabel(c.founder.name.field)
  await expect(name).toHaveValue("")
  await expect(name).toHaveAttribute("placeholder", c.founder.name.example)
  await expect(page.getByRole("button", { name: c.next, exact: true })).toBeDisabled()
  await name.fill("   ")
  await expect(page.getByRole("button", { name: c.next, exact: true })).toBeDisabled()
  await name.fill("Sun Devil Robotics Club")
  await expect(page.getByRole("button", { name: c.next, exact: true })).toBeEnabled()
})

test("a reload on Mission keeps the name and the mission, on the same screen", async ({ page }) => {
  await named(page)
  await page.getByRole("textbox", { name: c.founder.mission.field }).fill("Build robots that make people smile.")
  await reloadAfterSave(page, d => d.club.name === "Sun Devil Robotics Club" && d.club.mission === "Build robots that make people smile.")
  await expect(page).toHaveURL(/#\/welcome\/founder\/mission$/)
  await h1(page, "In one sentence, what does Sun Devil Robotics Club do?")
  await expect(page.getByRole("textbox", { name: c.founder.mission.field })).toHaveValue("Build robots that make people smile.")
  await expect(page.getByRole("button", { name: c.next, exact: true })).toBeEnabled()
  const rec = await onboardingRecord(page)
  expect(rec.attempts).toHaveLength(1)                                     // still one attempt, still open
  expect(rec.attempts[0].outcome).toBeUndefined()
})

test("a reload on Who does what keeps the constitution and its reading, the edited roles and people; Continue then finishes, and a reload stays on Invite", async ({ page }) => {
  await named(page)
  await page.getByRole("button", { name: c.founder.mission.presets[0] }).click()
  await cont(page)
  await page.getByRole("button", { name: new RegExp(c.founder.start.constitution) }).click()
  await uploadTestConstitution(page)
  await expect(page.getByTestId("reading-note")).toBeVisible()
  await cont(page); await cont(page)                                       // Start, Work groups
  await h1(page, c.founder.team.title)
  const roles = (await chartTitles(page)).length
  await page.locator(".ob7-card").nth(1).click()
  await editor(page).getByLabel(c.founder.team.role, { exact: true }).fill("Executive Vice President of Internal Affairs")
  await editor(page).getByLabel(c.founder.team.officer, { exact: true }).fill("Dana Cole")
  await reloadAfterSave(page, d => d.club.roles.some(r => r.displayName === "Executive Vice President of Internal Affairs") && !!d.doc && d.applied)
  await expect(page).toHaveURL(/#\/welcome\/founder\/team$/)
  await h1(page, c.founder.team.title)
  expect(await chartTitles(page)).toContain("Executive Vice President of Internal Affairs")
  expect(await chartTitles(page)).toHaveLength(roles)
  await expect(page.locator(".ob7-card", { hasText: "Dana Cole" })).toHaveCount(1)
  // Back to Start: the chosen document and its finished reading are still there, and not read again.
  await page.getByRole("button", { name: c.back, exact: true }).click()
  await page.getByRole("button", { name: c.back, exact: true }).click()
  await expect(page.getByTestId("constitution-chip")).toBeVisible()
  await expect(page.getByTestId("reading-note")).toBeVisible()
  await cont(page); await cont(page)
  await expect(page.locator(".ob7-card", { hasText: "Dana Cole" })).toHaveCount(1)          // the edits survived Back too
  await cont(page)                                                         // creates the club
  await passAvailabilityAndReminders(page)                                 // required since 2026-12-12; ends on Invite
  await expect.poll(async () => JSON.parse((await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))) ?? "{}")?.org?.name).toBe("Sun Devil Robotics Club")
  await expect.poll(() => saved(page)).toBeNull()                         // finishing deletes the saved draft
  await page.reload()
  await h1(page, c.founder.invite.title)                                   // a reload after finishing stays on Invite
})

test("after a finished attempt, the study link starts a fresh draft", async ({ page }) => {
  await named(page, "First Club")
  await page.getByRole("button", { name: c.founder.mission.presets[0] }).click()
  await cont(page)
  await page.getByRole("button", { name: new RegExp(c.founder.start.standard) }).click()
  await expect(page).toHaveURL(/#\/welcome\/founder\/groups$/)
  await cont(page); await cont(page)                                       // Work groups, Who does what (creates the club)
  await passAvailabilityAndReminders(page)                                 // required since 2026-12-12
  await cont(page)                                                         // Invite
  await page.getByRole("button", { name: c.founder.ready.today }).click()
  await expect(page.locator("main h1")).toHaveText("Reminders")

  await page.goto("/#/start")
  await expect(page.getByLabel(c.founder.name.field)).toHaveValue("")
  const rec = await onboardingRecord(page)
  expect(rec.attempts.map(a => a.outcome ?? "open")).toEqual(["completed", "open"])
})
test("opening the study link again mid-attempt starts fresh and closes the earlier attempt as exited (with no exit step)", async ({ page }) => {
  await page.goto("/#/start")
  await page.getByLabel(c.founder.name.field).fill("Half Club")
  await expect.poll(async () => (await saved(page))?.club.name).toBe("Half Club")
  await page.goto("/#/start")
  await expect(page).toHaveURL(/#\/welcome\/founder\/name$/)
  await expect(page.getByLabel(c.founder.name.field)).toHaveValue("")
  await page.reload()                                                      // the old draft never comes back, even after a reload
  await expect(page.getByLabel(c.founder.name.field)).toHaveValue("")
  const rec = await onboardingRecord(page)
  expect(rec.attempts).toHaveLength(2)
  expect(rec.attempts[0].outcome).toBe("exited")
  expect(rec.attempts[0].steps.some(s => s.event === "exit")).toBe(false)
  expect(rec.attempts[1].outcome).toBeUndefined()
})

test("Exit ends the attempt and deletes the saved draft: the next start is fresh", async ({ page }) => {
  await page.goto("/#/start")
  await page.getByLabel(c.founder.name.field).fill("Gone Club")
  await expect.poll(async () => (await saved(page))?.club.name).toBe("Gone Club")
  await page.getByRole("button", { name: c.exit }).click()
  await expect(page.locator("main h1")).toHaveText("Reminders")
  await expect.poll(() => saved(page)).toBeNull()
  await page.goBack()                                                      // even the browser's Back does not bring it back
  await expect(page.getByLabel(c.founder.name.field)).toHaveValue("")
})

test("Who does what on a phone-sized screen: nothing wider than the screen, and a long role title is shown in full in the editor", async ({ page }) => {
  for (const size of [{ width: 412, height: 915 }, { width: 390, height: 844 }]) {   // Pixel 7, iPhone 13
    await page.setViewportSize(size)
    await page.goto("/#/welcome/founder/team")
    await h1(page, c.founder.team.title)
    await page.locator(".ob7-card").nth(1).click()
    await editor(page).getByLabel(c.founder.team.role, { exact: true }).fill("Executive Vice President of Internal Affairs and Outreach")
    const wide = await page.evaluate(() => [...document.querySelectorAll(".ob7-team *")].filter(el => el.getBoundingClientRect().right > window.innerWidth + 0.5 && !el.closest(".ob7-chart")).map(el => el.className))
    expect(wide).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    const title = editor(page).getByRole("heading", { level: 2 })
    await expect(title).toHaveText("Executive Vice President of Internal Affairs and Outreach")
    expect(await title.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true)          // not cut: it wraps
  }
})

test("the organization chart opens with the top role in view when it is wider than the screen", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 })
  await page.goto("/#/welcome/founder/team")
  await h1(page, c.founder.team.title)
  for (let i = 0; i < 4; i++) await page.getByRole("button", { name: c.founder.team.add, exact: true }).click()
  await reloadAfterSave(page, d => d.club.roles.length === 9)               // the chart's first view, with the wide team
  await h1(page, c.founder.team.title)
  const scroller = page.locator(".ob7-chart")
  expect(await scroller.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
  const pres = page.locator(".ob7-card", { has: page.locator("b", { hasText: /^President$/ }) })
  const [p, s] = [(await pres.boundingBox())!, (await scroller.boundingBox())!]
  expect(p.x).toBeGreaterThanOrEqual(s.x - 1)
  expect(p.x + p.width).toBeLessThanOrEqual(s.x + s.width + 1)
  expect(Math.abs(p.x + p.width / 2 - (s.x + s.width / 2))).toBeLessThanOrEqual(24)              // centred
})
