import { expect, test, type Page } from "@playwright/test"
import { WELCOME_ON, onboardingRecord } from "./ob-helpers"
import { onboardingCopy as c } from "../src/onboarding/copy"

// Phase 3 study link. Runs on desktop and phone (Pixel 7). The skippable first event (ob-3 to ob-6) left setup in ob-7 (2026-12-02):
// it moves to the phase 2 tour, so its tests went with it.
// The study link is https://platypus-officer-hub.netlify.app/#/start: no flag needed, one recorded attempt, straight to the founder name screen.
type Saved = { today: string; org: { name: string; setupCompletedOn: string | null }; events: { id: string; name: string }[] }
const demo = async (page: Page) => JSON.parse((await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))) ?? "null") as Saved
const nameScreen = (page: Page) => expect(page.getByRole("heading", { level: 1, name: c.founder.name.title })).toBeVisible()
const cont = (page: Page) => page.getByRole("button", { name: c.next, exact: true }).click()
const noSideScroll = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
const chainDot = (page: Page, label: string) => page.getByRole("list", { name: c.progress }).getByRole("listitem").filter({ hasText: label })

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", r => r.fulfill({ status: 404, json: { message: "no server in this test" } }))   // the local grammar plans the event
})

for (const url of ["/#/start", "/?walkthrough=1#/start", "/#/start?walkthrough=1"]) test(`the study link ${url} opens the founder name screen as one recorded attempt`, async ({ page }) => {
  await page.goto(url)
  await nameScreen(page)
  await expect(page).toHaveURL(/#\/welcome\/founder\/name$/)
  await expect(page.getByRole("link", { name: "Tasks" })).toHaveCount(0)              // the focus shell, not the app
  await noSideScroll(page)
  const rec = await onboardingRecord(page)
  expect(rec.attempts).toHaveLength(1)
  expect(rec.attempts[0]).toMatchObject({ entry: "start", replay: 0, flowVersion: "ob-7" })
  expect(rec.attempts[0].steps.map(s => `${s.step}:${s.event}`)).toEqual(["founder.name:enter"])
})

test("a reload on the name screen stays in setup and does not start a second attempt", async ({ page }) => {
  await page.goto("/#/start")
  await nameScreen(page)
  await page.reload()
  await nameScreen(page)
  await expect(page).toHaveURL(/#\/welcome\/founder\/name$/)
  await page.reload()
  await nameScreen(page)
  const rec = await onboardingRecord(page)
  expect(rec.attempts).toHaveLength(1)
  expect(rec.attempts[0].outcome).toBeUndefined()                                       // still open, not exited
  await page.getByLabel(c.founder.name.field).fill("Maple Club")
  await cont(page)
  await expect(page).toHaveURL(/#\/welcome\/founder\/mission$/)
  expect((await onboardingRecord(page)).attempts[0].steps.map(s => `${s.step}:${s.event}`)).toEqual(["founder.name:enter", "founder.name:leave", "founder.mission:enter"])
})

test("the study link works in a browser that already has saved demo data and a finished welcome", async ({ page }) => {
  await page.goto(WELCOME_ON)
  await page.getByRole("button", { name: c.explore }).click()
  await expect(page.locator("main h1")).toHaveText("Reminders")
  await expect.poll(async () => (await demo(page))?.org?.name ?? "").not.toBe("")
  await page.goto("/#/start")
  await nameScreen(page)
  const rec = await onboardingRecord(page)
  expect(rec.attempts.map(a => `${a.entry}:${a.outcome ?? "open"}`)).toEqual(["explore:explored", "start:open"])
})

test("the plain root address with no flag still opens Today and records nothing; /welcome/start still works", async ({ page }) => {
  await page.goto("/")
  await expect(page.locator("main h1")).toHaveText("Reminders")
  expect(await onboardingRecord(page)).toEqual({ attempts: [] })
  await page.goto("/#/welcome/start")
  await nameScreen(page)
  expect((await onboardingRecord(page)).attempts).toHaveLength(1)
})

test("the progress chain has three stages, Club, Team and Invite, and none of them can be skipped", async ({ page }) => {
  await page.goto("/#/start")
  await nameScreen(page)
  await expect(page.getByRole("list", { name: c.progress }).getByRole("listitem")).toHaveCount(3)
  for (const label of ["Club", "Team", "Preview"]) await expect(chainDot(page, label)).not.toContainText(/optional|skipped/)
  await expect(page.getByRole("button", { name: c.skip })).toHaveCount(0)
})

test("on a phone, Continue is a full-size target and nothing scrolls sideways", async ({ page, isMobile }) => {
  test.skip(!isMobile, "finger sizes")
  await page.goto("/#/start")
  await page.getByLabel(c.founder.name.field).fill("Maple Club")
  expect((await page.getByRole("button", { name: c.next, exact: true }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await noSideScroll(page)
})
