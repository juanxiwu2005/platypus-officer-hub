import { expect, test } from "@playwright/test"
import { closeRail } from "./helpers"
import { savedDemo } from "./demo-contract"

// Settings redesign §7b (docs/settings-redesign/DECISIONS.md; prototype prototypes/reminders/index.html): the reminder timeline is the
// editor. Fixed fictional example dates (ASU deadline Fri Jan 29 2027), never the wall clock. Fictional seed club only.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline reminder timeline check" } }))
})

test("the timeline shows the worked example, moves by keyboard and number, keeps one state, and resets", async ({ page }) => {
  await page.goto("/#/settings?tab=reminders")
  await closeRail(page)
  const rules = page.getByTestId("reminder-settings")
  const dates = { start: "Jan 21", nudge: "Jan 23", club: "Jan 26", check: "Jan 28", over: "Jan 29", recovery: "Jan 31" }
  for (const [k, day] of Object.entries(dates)) await expect(rules.getByTestId(`timeline-date-${k}`)).toContainText(day)
  await expect(rules.getByTestId("reminder-timeline-reset-line")).toHaveText("Recommended settings")
  // Arrow keys move a focused handle one day; the number below follows.
  const start = rules.getByRole("slider", { name: "Start reminder" })
  await start.focus()
  await page.keyboard.press("ArrowLeft")
  await expect(start).toHaveAttribute("aria-valuetext", /Jan 20/)
  await expect(rules.getByTestId("reminder-stage-days-start")).toHaveValue("6")
  // The number moves the handle.
  await rules.getByTestId("reminder-stage-days-over").fill("5")
  await expect(rules.getByTestId("timeline-date-over")).toContainText("Jan 31")
  await expect(rules.getByTestId("timeline-date-recovery")).toContainText("Feb 2")
  // Handles cannot cross: Check-in stops the day before Overdue.
  const check = rules.getByRole("slider", { name: "Check-in" })
  await check.focus()
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight")
  await expect(rules.getByTestId("reminder-stage-days-check")).toHaveValue("4")
  // A stage switch turns a stage off in both views.
  await rules.getByTestId("reminder-stage-switch-nudge").uncheck()
  await expect(rules.getByTestId("timeline-stage-nudge")).toHaveAttribute("aria-pressed", "false")
  await expect.poll(async () => (await savedDemo(page)).org.settings.reminderTimeline).toMatchObject({ nudgeDays: 3, checkDays: 4, overdueDays: 5, stages: { nudge: false } })
  expect((await savedDemo(page)).org.settings.taskDueDays).toBe(6)
  await expect(rules.getByTestId("reminder-timeline-reset-line")).toContainText("4 changes from recommended")
  await rules.getByTestId("reminder-timeline-reset").click()
  await expect(rules.getByTestId("reminder-timeline-reset-line")).toHaveText("Recommended settings")
  await expect.poll(async () => (await savedDemo(page)).org.settings.reminderTimeline?.overdueDays).toBe(3)
  // No controls for the stored but unwired send time and quiet hours (REVIEW §2).
  await expect(rules.getByText(/quiet hours|send time/i)).toHaveCount(0)
})

test("the timeline fits a 400 px wide screen with 32 px handles", async ({ page }) => {
  await page.setViewportSize({ width: 400, height: 800 })
  await page.goto("/#/settings?tab=reminders")
  await closeRail(page)
  const rules = page.getByTestId("reminder-settings")
  await expect(rules.getByTestId("reminder-timeline")).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  for (const k of ["start", "nudge", "club", "check", "over"]) {
    const box = await rules.getByTestId(`timeline-handle-${k}`).boundingBox()
    expect(box!.width).toBeGreaterThanOrEqual(32)
    expect(box!.height).toBeGreaterThanOrEqual(32)
  }
})
