import { expect, test, type Page } from "@playwright/test"
import { closeRail } from "./helpers"
import { firstEmailRecipient, openEmail } from "./reminderHelpers"

// P3-A: after the founder walkthrough's Start workspace, the participant's club keeps the sample scenario: the three sample event
// templates (plus the event they planned), board tasks, an at-risk item to remind about, and an open handoff season.
// No server: the first event is read by the local grammar, and nothing is sent anywhere.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", r => r.fulfill({ status: 404, json: { message: "no server in this test" } }))
})

const cont = (page: Page) => page.getByRole("button", { name: "Continue" }).click()

async function startWorkspace(page: Page) {
  await page.goto("/?walkthrough=1#/welcome/start")
  await expect(page.getByRole("heading", { level: 1, name: "Name your club" })).toBeVisible()
  await page.getByLabel("Club name").fill("Maple Club")
  await page.getByRole("button", { name: "Welcome mixer" }).click()
  await page.getByRole("button", { name: "Plan it" }).click()
  await expect(page.getByRole("region", { name: "First steps and dates" })).toBeVisible()
  await cont(page)                                                           // screen 1 → Team (ob-6)
  await page.getByRole("button", { name: "Start workspace" }).click()
  await expect(page).toHaveURL(/#\/welcome\/founder\/invite$/)
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo") ?? "{}").org?.name)).toBe("Maple Club")
}

test("Start workspace keeps the sample events, tasks, risks and handoff in the new club", async ({ page }) => {
  await startWorkspace(page)

  await page.goto("/#/events")
  await closeRail(page)
  const options = page.getByLabel("Choose an event").locator("option")
  for (const name of ["Welcome Mixer", "Networking Night", "Spring Speaker Night", "Founder Dinner"]) await expect(options.filter({ hasText: name })).toHaveCount(1)

  await page.goto("/#/tasks")
  await closeRail(page)
  await page.getByLabel("Task scope").selectOption("team")
  // S3: the Tasks page is a table of open work; the sample club still has tasks in every status.
  await expect.poll(() => page.getByTestId("my-tasks").getByTestId("task-card").count()).toBeGreaterThanOrEqual(5)
  const statuses = await page.evaluate(() => [...new Set(JSON.parse(localStorage.getItem("platypus.v1.demo")!).nodes.map((n: { status: string }) => n.status))])
  for (const status of ["unclaimed", "accepted", "in_progress", "waiting", "blocked", "done"]) expect(statuses, status).toContain(status)

  await page.goto("/#/")
  await closeRail(page)
  // The home page is the reminder centre (the stars card left home): each owner's tasks are combined into one email, and an owner with an
  // at-risk task has a reminder email to open (traffic-light board: the email's tile opens it in Details). R-S0 W2: "At risk" is
  // plain text after the task title.
  await openEmail(page, await firstEmailRecipient(page))
  const atRisk = page.getByTestId("rq-person").filter({ has: page.getByTestId("rq-person-task").getByTestId("rq-at-risk") })
  await expect(atRisk.first()).toBeVisible()
  await expect(atRisk.first().locator(".dg-person-head")).toBeVisible()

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
