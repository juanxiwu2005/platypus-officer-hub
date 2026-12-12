import { expect, type Page } from "@playwright/test"
import { onboardingCopy as c } from "../src/onboarding/copy"
import { remindersCopy } from "../src/onboarding/reminders/copy"

// ob-7 (2026-12-02): name → mission → start → work groups → who does what (Continue creates the club) → availability and reminders
// (required, 2026-12-12) → invite → ready.
export const continueSetup = (page: Page) => page.getByRole("button", { name: c.next, exact: true }).click()
export const h1 = (page: Page, name: string) => expect(page.getByRole("heading", { level: 1, name })).toBeVisible()
/** Every public setup entrance uses Start's founder screens. Stops on screen 1 with the name typed. */
export async function openSetup(page: Page, name = "Fictional Launch Club", path = "/#/setup") {
  await page.goto(path)
  await page.getByLabel(c.founder.name.field, { exact: true }).fill(name)
}
/** Name → Mission: Continue, then the first mission idea (or `mission` typed). */
export async function setupToStart(page: Page, name?: string, path?: string, mission?: string) {
  await openSetup(page, name, path)
  await continueSetup(page)
  await expect(page).toHaveURL(/#\/welcome\/founder\/mission$/)
  if (mission) await page.getByLabel(c.founder.mission.field, { exact: true }).fill(mission)
  else await page.getByRole("button", { name: c.founder.mission.presets[0] }).click()
  await continueSetup(page)
  await expect(page).toHaveURL(/#\/welcome\/founder\/start$/)
}
/** Start → Who does what with the standard officers (Standard officers moves on by itself), through Work groups. */
export async function setupToTeam(page: Page, name?: string, path?: string) {
  await setupToStart(page, name, path)
  await page.getByRole("button", { name: new RegExp(c.founder.start.standard) }).click()
  await expect(page).toHaveURL(/#\/welcome\/founder\/groups$/)
  await continueSetup(page)
  await expect(page).toHaveURL(/#\/welcome\/founder\/team$/)
}
/** Availability (required since 2026-12-12): mark Weekday evenings, then Continue to Reminders. */
export async function markAvailability(page: Page) {
  await expect(page).toHaveURL(/#\/welcome\/founder\/availability$/)
  await page.getByRole("button", { name: "Weekday evenings", exact: true }).click()
  await continueSetup(page)
  await expect(page).toHaveURL(/#\/welcome\/founder\/reminders$/)
}
/** Reminders (required since 2026-12-12): keep 3 reminders and Morning, tick the reminder-email consent, then Continue to Invite. */
export async function chooseReminders(page: Page) {
  await expect(page).toHaveURL(/#\/welcome\/founder\/reminders$/)
  await expect(page.getByRole("heading", { level: 1, name: remindersCopy.title })).toBeVisible()
  await page.getByTestId("agree-emails").check()
  await continueSetup(page)
  await expect(page).toHaveURL(/#\/welcome\/founder\/invite$/)
}
/** Availability, then Reminders: the two required steps between Who does what and Invite. */
export async function passAvailabilityAndReminders(page: Page) {
  await markAvailability(page)
  await chooseReminders(page)
}
/** Continue on Who does what creates the club, then Availability → Reminders → Invite → Ready → Go to Reminders. */
export async function finishSetup(page: Page) {
  await continueSetup(page)
  await passAvailabilityAndReminders(page)
  await continueSetup(page)
  await expect(page).toHaveURL(/#\/welcome\/founder\/ready$/)
  await page.getByRole("button", { name: c.founder.ready.today, exact: true }).click()
  await expect(page.locator("main h1")).toHaveText("Reminders")
}
/** Start: choose "Import your constitution", which opens the reading (on Team up to ob-6). */
export async function openConstitution(page: Page) {
  const open = page.getByRole("button", { name: new RegExp(c.founder.start.constitution) })
  if (await open.getAttribute("aria-pressed") !== "true") await open.click()
  await expect(page.getByTestId("constitution-import")).toBeVisible()
}
/** Who does what: press a role's card on the organization chart; its fields open in the editor. */
export async function pickRole(page: Page, title: string) {
  await page.locator(".ob7-card", { has: page.locator("b", { hasText: new RegExp(`^${title}$`) }) }).first().click()
  await expect(page.getByRole("complementary", { name: c.founder.team.editing }).getByRole("heading", { level: 2 })).toHaveText(title)
  return page.getByRole("complementary", { name: c.founder.team.editing })
}
/** Who does what with the standard officers: type a name into each empty seat ("Use sample names" was removed 2026-12-12). */
export async function nameStandardOfficers(page: Page, names = ["Jordan Lee", "Sam Patel", "Riley Chen", "Morgan Diaz", "Taylor Kim"]) {
  const titles = ["Vice president", "Treasurer", "Events lead", "Marketing lead", "Secretary"]
  for (const [i, title] of titles.entries()) {
    const editor = await pickRole(page, title)
    await editor.getByLabel(c.founder.team.officer, { exact: true }).fill(names[i])
  }
}
/** The role titles on the chart, in the order of the role list. */
export const chartTitles = (page: Page) => page.locator(".ob7-card b").allTextContents()

export const savedSetupDraft = (page: Page) => page.evaluate(() => new Promise<{ club: { name: string; mission: string } } | null>(resolve => {
  const req = indexedDB.open("platypus.docs", 1)
  req.onsuccess = () => {
    const db = req.result, read = db.transaction("docs").objectStore("docs").get("onboarding-draft")
    read.onsuccess = () => { db.close(); resolve(read.result?.value ?? null) }
  }
}))
