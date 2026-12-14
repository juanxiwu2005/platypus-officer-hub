import { continueSetup, nameStandardOfficers, setupToTeam } from "./setupHelpers"
import { expect, test, type Page } from "@playwright/test"
import { closeRail } from "./helpers"
import { openBand, openEmail, showAllLights } from "./reminderHelpers"

// P3-A: after the founder walkthrough creates the club (Continue on Who does what since ob-7; Start workspace before), the participant's club keeps the sample scenario: the three sample event
// templates (plus the event they planned), board tasks, an at-risk item to remind about, and an open handoff season.
// No server: the first event is read by the local grammar, and nothing is sent anywhere.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", r => r.fulfill({ status: 404, json: { message: "no server in this test" } }))
})


async function startWorkspace(page: Page) {
  await setupToTeam(page, "Maple Club", "/?walkthrough=1#/welcome/start")   // ob-7: name, mission, start, work groups
  // Standard officers start with empty seats (ob-7): naming them gives the sample tasks officers.
  await nameStandardOfficers(page)
  await continueSetup(page)                                                  // Who does what creates the club
  await expect(page).toHaveURL(/#\/welcome\/founder\/invite$/)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo") ?? "{}").org?.name)).toBe("Maple Club")
}

test("Setup keeps the sample events, tasks, risks and handoff in the new club", async ({ page }) => {
  await page.clock.install()
  await startWorkspace(page)

  await page.goto("/#/events")
  await closeRail(page)
  const options = page.getByLabel("Choose an event").locator("option")
  // ob-7: setup plans no first event any more, so only the three sample events are there.
  for (const name of ["Networking Night", "Spring Speaker Night", "Founder Dinner"]) await expect(options.filter({ hasText: name })).toHaveCount(1)
  await expect(options.filter({ hasText: "Welcome Mixer" })).toHaveCount(0)

  await page.goto("/#/tasks")
  await closeRail(page)
  await page.getByLabel("Task scope").selectOption("team")
  // S3: the Tasks page is a table of open work; the sample club still has tasks in every status.
  await expect.poll(() => page.getByTestId("my-tasks").getByTestId("task-card").count()).toBeGreaterThanOrEqual(5)
  const statuses = await page.evaluate(() => [...new Set(JSON.parse(localStorage.getItem("platypus.v1.demo")!).nodes.map((n: { status: string }) => n.status))])
  for (const status of ["unclaimed", "accepted", "in_progress", "waiting", "blocked", "done"]) expect(statuses, status).toContain(status)

  await page.goto("/#/")
  await closeRail(page)
  // Officers named in setup keep a blank email until they join with their sign-in email (Juanxi, 2026-12-12; src/data/newClub.ts), so
  // nobody can be emailed yet: their tasks wait under "Needs you now" as fixes ("No valid email") instead of going out.
  await expect(page.getByTestId("band-toggle-red")).toContainText(/[1-9]\d* to fix/)
  // Once everyone has an email (as when each officer has joined), the sample's reminders can go out.
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("platypus.v1.demo")!)
    for (const p of s.people) if (!p.email) p.email = `${(p.name || p.id).toLowerCase().replace(/[^a-z0-9]+/g, ".")}@example.org`
    localStorage.setItem("platypus.v1.demo", JSON.stringify(s))
  })
  await page.reload()
  await closeRail(page)
  // The home page is the reminder centre (the stars card left home): each owner's tasks are combined into one email, and an owner with an
  // at-risk task has a reminder email to open (traffic-light board: the email's tile opens it in Details). R-S0 W2: "At risk" is
  // plain text after the task title.
  // ob-7: the new club sends automatically (Juanxi, 2026-12-02): the sample's at-risk work is behind schedule under "Needs you now", and its
  // owners' emails were already sent (under "Platypus is on it"); one of them opens in Details.
  await expect(page.getByTestId("band-toggle-red")).toContainText(/[1-9]\d* behind schedule/)
  await page.clock.fastForward(31_000)
  await showAllLights(page)
  await expect(page.getByTestId("band-toggle-green")).toContainText(/[1-9]\d* recorded today/)
  await openBand(page, "green")
  const sent = await page.getByTestId("band-green").locator('[data-testid="rq-tile"][data-recipient]').first().getAttribute("data-recipient")
  await openEmail(page, sent!)
  await expect(page.getByTestId("rq-person").first().locator(".dg-person-head")).toBeVisible()
  await closeRail(page)                                                     // on a phone the email covers the page: close it before leaving

  await page.goto("/#/handoff")
  await closeRail(page)
  await expect(page.getByTestId("role-handbooks")).toBeVisible()            // the sample roles are already in a handoff
  // The five-step board (2026-11-29): one row per role; the sample's six-step data shows as the five steps, with no handbook draft.
  const rows = page.getByTestId("role-handbooks").locator("li.hand-row")
  await expect.poll(() => rows.count()).toBeGreaterThan(0)
  await rows.first().locator("a.hand-role").click()
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/ handover$/)
  await expect(page.getByTestId("handover-role").locator("li.hand-step")).toHaveCount(5)
  await expect(page.getByRole("button", { name: "Draft role handbook" })).toHaveCount(0)
})
