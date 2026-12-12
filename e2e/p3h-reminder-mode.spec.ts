import { expect, test, type Page } from "@playwright/test"
import { readFileSync } from "node:fs"
import { onboardingCopy as c } from "../src/onboarding/copy"
import { toRows } from "../scripts/export-to-csv.mjs"
import { onboardingRecord } from "./ob-helpers"
import { closeRail } from "./helpers"
import { REMINDER_MODE_COPY } from "../src/data/reminderMode"
import { remindersCopy } from "../src/onboarding/reminders/copy"
import { chooseReminders, finishSetup, markAvailability, setupToTeam } from "./setupHelpers"

// S2 (Juanxi 2026-11-22), flow version ob-5: the founder walkthrough's sending-mode screen (P3-H, ob-4) is removed, and the export has no answer
// for the attempt (reminderModeChoice null). Since ob-7 (Juanxi, 2026-12-02) new clubs from setup start with reminders sent automatically
// (auto_email). Since 2026-12-12 (Juanxi) a required Reminders step after Availability asks how many reminders each task gets, the
// president's own time and the reminder-email consent, never the sending mode; its address (an old link) opens it. Nothing leaves the browser.
// Runs on desktop and Pixel 7.
type Saved = { org: { name: string; setupCompletedOn?: string | null; settings: { reminderMode?: string; sendMode: string } } }
const demo = async (page: Page) => JSON.parse((await page.evaluate(() => localStorage.getItem("platypus.v1.demo"))) ?? "null") as Saved
const h1 = (page: Page, name: string) => expect(page.getByRole("heading", { level: 1, name })).toBeVisible()
const chain = (page: Page) => page.getByRole("list", { name: c.progress })

const requests = new WeakMap<Page, string[]>()
test.beforeEach(async ({ page, context }) => {
  const seen: string[] = []; requests.set(page, seen)
  page.on("request", q => seen.push(q.url()))
  await page.route("**/api/**", q => q.fulfill({ status: 404, json: { message: "no server in this test" } }))
  await context.route(url => url.hostname !== "localhost" && url.hostname !== "127.0.0.1", q => q.abort())
})
test.afterEach(async ({ page }) => {
  // Nothing is sent: no outside address, and only the existing AI interface (unused here) could be asked.
  const seen = requests.get(page)!.map(u => new URL(u))
  expect(seen.filter(u => u.hostname !== "localhost" && u.hostname !== "127.0.0.1").map(String), "nothing leaves the browser").toEqual([])
  expect(seen.filter(u => u.pathname.startsWith("/api/") && u.pathname !== "/api/command" && u.pathname !== "/api/health").map(u => u.pathname)).toEqual([])
})

/** The study link, then Name → Mission → Start → Work groups → Who does what (ob-7). */
const toTeam = async (page: Page, club = "Fictional Heron Club") => { await setupToTeam(page, club, "/#/start"); await h1(page, c.founder.team.title) }

test("the walkthrough never asks the sending mode: three stages, none for Reminders, and the new club sends automatically", async ({ page }) => {
  await toTeam(page)
  await expect(chain(page).getByRole("listitem")).toHaveCount(3)
  await expect(chain(page).getByRole("listitem").filter({ hasText: "Reminders" })).toHaveCount(0)
  await expect(chain(page).locator("[aria-current=step]")).toHaveText(/Team/)
  await expect(page.getByTestId("confirm-reminders")).toHaveCount(0)
  await expect(page.getByRole("radio")).toHaveCount(0)
  await page.getByRole("button", { name: c.next, exact: true }).click()
  await markAvailability(page)                                                       // required since 2026-12-12
  // The Reminders step (2026-12-12) is part of the Team stage and offers no sending-mode choice.
  await expect(chain(page).locator("[aria-current=step]")).toHaveText(/Team/)
  for (const mode of Object.values(REMINDER_MODE_COPY.options)) await expect(page.getByText(mode.title, { exact: true })).toHaveCount(0)
  await chooseReminders(page)
  await h1(page, c.founder.invite.title)
  await expect.poll(async () => (await demo(page))?.org.name).toBe("Fictional Heron Club")
  expect((await demo(page)).org.settings.reminderMode).toBe("auto_email")         // Juanxi, 2026-12-02
  expect((await demo(page)).org.settings.sendMode).toBe("review")                  // the demo itself still sends nothing
  const steps = (await onboardingRecord(page)).attempts.at(-1)!.steps.map(s => s.step)
  expect(steps).toContain("founder.reminders")
})

test("the Reminders step holds Continue until the consent is ticked, saves the chosen count, and survives a reload", async ({ page }) => {
  await toTeam(page)
  await page.getByRole("button", { name: c.next, exact: true }).click()            // creates the club
  await markAvailability(page)
  await page.reload()
  await h1(page, remindersCopy.title)
  await page.getByRole("button", { name: c.next, exact: true }).click()
  await expect(page.getByTestId("reminders-required")).toHaveText(remindersCopy.required)
  await expect(page).toHaveURL(/#\/welcome\/founder\/reminders$/)
  await page.getByRole("button", { name: `1 ${remindersCopy.counts[0]}` }).click()
  await page.getByRole("radio", { name: c.member.reminders.evening }).check()
  await page.getByTestId("agree-emails").check()
  await page.getByRole("button", { name: c.next, exact: true }).click()
  await h1(page, c.founder.invite.title)
  const saved = await demo(page) as Saved & { org: { settings: { reminderRules?: unknown } }; viewerId: string; people: { id: string; remindAt: string; reminderEmailConsent?: { at: string; policyVersion: string } }[] }
  expect(saved.org.settings.reminderRules).toEqual([{ id: "created", anchor: "created", days: 0 }])
  const me = saved.people.find(p => p.id === saved.viewerId)!
  expect(me.remindAt).toBe("evening")
  expect(me.reminderEmailConsent?.policyVersion).toBeTruthy()
})

test("the Reminders address with no walkthrough open opens the step, there is no Coming soon page, and opening it creates nothing", async ({ page }) => {
  await page.goto("/#/welcome/founder/reminders")
  await expect(page).toHaveURL(/#\/welcome\/founder\/reminders$/)
  await h1(page, remindersCopy.title)
  await expect(page.getByText("Coming soon")).toHaveCount(0)
  expect((await demo(page))?.org.setupCompletedOn ?? null, "nothing is created by opening it").toBeNull()
})

test("the export says ob-7, has no sending-mode answer, no first-event answer, and the setup row names none", async ({ page }) => {
  await toTeam(page)
  await finishSetup(page)
  await closeRail(page)
  await page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Settings" }).click()
  await page.getByRole("button", { name: "My preferences", exact: true }).click()
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByTestId("export-data").click()])
  const file = JSON.parse(readFileSync((await download.path())!, "utf8"))

  expect(file.onboardingFlowVersion).toBe("ob-7")
  expect(file.onboarding.attempts.at(-1).flowVersion).toBe("ob-7")
  // The club's stored choice (absent, or the default once completeSetup sets one) was never the president's answer.
  expect(file.session).toMatchObject({ setupChoice: "start-workspace", firstEventChoice: null, reminderModeChoice: null })   // ob-7 asks neither
  // The Reminders step (2026-12-12) is a recorded step, but it asks how many reminders, never the sending mode.
  expect((file.onboarding.attempts.at(-1).steps as { step: string }[]).map(s => s.step)).toContain("founder.reminders")
  const rows = toRows(file) as { type: string; description: string }[]
  expect(rows.find(x => x.type === "onboarding.setup")?.description).toBe("Setup finished: Start workspace")
})
