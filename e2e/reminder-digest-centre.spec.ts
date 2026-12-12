import { enableUpdatedReminders, openBand, openEmail, showAllLights } from "./reminderHelpers"
import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, noOverflow } from "./helpers"
import type { DemoState } from "../src/data/types"

// Concept F (Juanxi 2026-11-19) on the shipped seed club (Sat Oct 31, "Review, then simulate"), drawn as the traffic-light board
// (Juanxi approved z1 v4, 2026-12-02): one email per person; three lights, all collapsed until pressed; a tile opens its email or
// task in Details. Nothing is sent. enableUpdatedReminders saves the four older reminders, so the plan stays Maya 1, Jordan 3, Priya 1.
const read = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!) as DemoState)
const serious = async (page: Page) => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze())
  .violations.filter(v => v.impact === "serious" || v.impact === "critical").map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).slice(0, 3).join(" ; ")}`)

test.beforeEach(async ({ page, context }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { message: "Offline reminder check" } }))
  await context.route(url => !["localhost", "127.0.0.1"].includes(url.hostname) && url.hostname !== "mail.google.com", route => route.abort())
  await page.goto("/#/")
  await expect(page.getByTestId("reminder-centre")).toBeAttached()
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("platypus.v1.demo")!)
    s.org.settings.reminderMode = "review_then_auto"
    localStorage.setItem("platypus.v1.demo", JSON.stringify(s))
  })
  await page.reload()
  await closeRail(page)
  await enableUpdatedReminders(page)   // S2: already on the current reminder plan; this only checks it (no "Enable updated reminders" card)
  await expect(page.getByTestId("rq-summary")).toBeVisible()
})

test("the seed fits in a short page: three collapsed lights; red holds 3 emails, 2 tasks with no owner and 3 late tasks", async ({ page, isMobile }) => {
  // Tasks three or more days late lead as urgent (Juanxi 2026-12-12); they are still counted among the late tasks' tiles below.
  await expect(page.getByTestId("rq-summary-line")).toHaveText(/^(\d+ urgent tasks? · )?3 simulations to approve · 2 without an owner · \d+ behind schedule$/)
  await expect(page.getByTestId("send-all-digests")).toHaveText("Simulate 3 emails")
  // Day to day only Needs you now shows; the other lights fold behind one line.
  await expect(page.getByTestId("band-amber")).toHaveCount(0)
  await expect(page.getByTestId("tb-more")).toContainText("more in Keep an eye on and Reminder activity")
  await showAllLights(page)
  await expect(page.getByTestId("band-summary-amber")).toHaveText("4 waiting on someone · 2 stuck")
  for (const band of ["red", "amber", "green"]) await expect(page.getByTestId(`band-toggle-${band}`)).toHaveAttribute("aria-expanded", "false")
  await expect(page.getByTestId("rq-tile")).toHaveCount(0)
  for (const gone of ["reminder-mode-chip", "rq-held", "rq-next", "rq-fix", "rq-people", "reminder-plan-status"]) await expect(page.getByTestId(gone)).toHaveCount(0)
  await expect(page.getByTestId("rq-mode")).toHaveText(/^Demo emails: .+\. Change$/)
  // Closed, the whole board fits on one screen.
  if (!isMobile) expect(await page.locator("main").evaluate(m => m.scrollHeight)).toBeLessThan(1000)
  await openBand(page, "red")
  const red = page.getByTestId("band-red")
  expect(await red.locator('[data-testid="rq-tile"][data-kind="mail"]').evaluateAll(list => list.map(t => (t as HTMLElement).dataset.recipient))).toEqual(["maya", "jordan", "priya"])
  await expect(red.locator('[data-testid="rq-tile"][data-kind="no_owner"]')).toHaveCount(2)
  // Two overdue and one that should have started (Juanxi 2026-12-12: the stored personal buffers no longer pull starts earlier).
  await expect(red.locator('[data-testid="rq-tile"][data-kind="overdue"], [data-testid="rq-tile"][data-kind="behind"]')).toHaveCount(3)
  expect((await red.getByRole("heading", { level: 3 }).allTextContents()).filter(h => h !== "Urgent")).toEqual(["Email simulations to approve", "No owner yet", "Behind schedule"])
  await openBand(page, "amber")
  await expect(page.getByTestId("band-amber").getByTestId("rq-tile")).toHaveCount(6)
  // Only one light is open at a time: opening amber folded red.
  await expect(page.getByTestId("band-toggle-red")).toHaveAttribute("aria-expanded", "false")
  await expect(red.getByTestId("rq-tile")).toHaveCount(0)
  // Every tile is a full-size target that fits the screen.
  for (const tile of await page.getByTestId("rq-tile").all()) {
    const box = (await tile.boundingBox())!
    expect(box.height).toBeGreaterThanOrEqual(43.5)
    expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  }
  expect(await serious(page)).toEqual([])
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
})

test("an email tile opens the real email in Details; its Send records it once and it moves to green; Send all records the rest", async ({ page }) => {
  const maya = await openEmail(page, "maya")
  await expect(page.getByTestId("board-detail").getByRole("heading", { level: 2 })).toHaveText("Email to Maya Chen")
  // R-S0: a review mode opens the email as an editable draft; each task link is a token on its own line.
  await expect(maya.getByTestId("rq-draft-body")).toHaveValue(/^\[Open task: [^\]]+\]$/m)
  expect((await maya.getByTestId("rq-draft-body").inputValue()).match(/\[Open task: /g)).toHaveLength(1)
  await expect(maya.getByTestId("rq-draft-to")).toHaveText("maya.chen@example.org")
  await expect(page.getByTestId("digest-panel")).toHaveCount(0)
  expect(await serious(page)).toEqual([])
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  await maya.getByRole("button", { name: "Simulate email for Maya" }).click()
  await expect(maya).toHaveAttribute("data-state", "sent")
  await expect(page.getByTestId("board-detail")).toHaveAttribute("data-item", "sent:maya")
  await expect(page.getByTestId("board-detail").getByText("Simulated reminder recorded for Maya.")).toHaveCount(1)
  expect((await read(page)).reminderRuntime!.digests).toHaveLength(1)
  await expect(page.getByTestId("band-red").locator('[data-testid="rq-tile"][data-recipient="maya"]')).toHaveCount(0)
  const priya = await openEmail(page, "priya")
  await priya.getByRole("button", { name: "Simulate email for Priya" }).click()
  await expect(priya).toHaveAttribute("data-state", "sent")
  const jordan = await openEmail(page, "jordan")
  await expect(jordan.getByTestId("rq-draft-body")).toBeVisible()
  expect((await jordan.getByTestId("rq-draft-body").inputValue()).match(/^\[Open task: [^\]]+\]$/gm)).toHaveLength(3)
  await closeRail(page)
  await page.getByRole("button", { name: "Simulate 1 email" }).click()
  await expect(page.getByTestId("rq-feedback")).toHaveText("Simulated for 1 person. 2 were recorded earlier today.")
  // Send all is gone; focus moved to the red light instead of falling to the page body.
  await expect(page.getByTestId("band-toggle-red")).toBeFocused()
  const saved = await read(page)
  expect(saved.reminderRuntime!.digests).toHaveLength(3)
  expect(saved.reminderRuntime!.deliveries).toHaveLength(5)
  await expect(page.getByTestId("send-all-digests")).toHaveCount(0)
  await expect(page.getByTestId("rq-summary-line")).not.toContainText("email")
  await showAllLights(page)
  await expect(page.getByTestId("band-summary-green")).toHaveText(/^3 recorded today · 0 replied · next check (Mon|Tue|Wed|Thu|Fri|Sat|Sun)?.*\d+$/)
  await openBand(page, "green")
  await expect(page.getByTestId("band-green").locator('[data-testid="rq-tile"][data-kind="sent"]')).toHaveCount(3)
  await expect(page.getByTestId("rq-history")).toHaveText("History")
  await page.getByTestId("open-history").click()
  await expect(page.getByTestId("rq-sent").getByTestId("rq-row")).toHaveCount(3)
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
})

// R-S0 W2: titles are never cut, reasons are one neutral chip, and there is no red risk mark.
test("narrow screens wrap whole titles; reasons are neutral; risk is text; the email subject is sans", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await closeRail(page)
  await openBand(page, "red")
  for (const tile of await page.getByTestId("rq-tile").all()) {
    const box = (await tile.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(320)
    expect(await tile.locator("b").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  }
  const jordan = await openEmail(page, "jordan")
  await expect(jordan.locator("[data-testid=forecast], .risk")).toHaveCount(0)
  await expect(jordan.locator('[data-node="t-room"] .dg-task-title')).toHaveText("Book the spring weekly meeting room · At risk")
  // "At risk" is read after the title and adds no tab stop.
  expect(await jordan.getByTestId("rq-at-risk").evaluateAll(list => list.every(el => !el.closest("button, a, [tabindex]:not([tabindex=\"-1\"])")))).toBe(true)
  const chips = await jordan.getByTestId("rq-reason").evaluateAll(list => [...new Set(list.map(el => getComputedStyle(el).backgroundColor + getComputedStyle(el).color))])
  expect(chips).toHaveLength(1)
  // The email subject is plain sans text; the page title keeps the serif. A review-mode email opens the compose box (R-S0 §4),
  // whose Subject field is sans too; the read-only preview is checked on the recorded email.
  const maya = await openEmail(page, "maya")
  const field = maya.getByRole("textbox", { name: "Subject" })
  await expect(field).toHaveValue("Reconcile September receipts, due Oct 26")
  expect(await field.evaluate(el => getComputedStyle(el).fontFamily)).not.toMatch(/Georgia/)
  await maya.getByRole("button", { name: "Simulate email for Maya" }).click()
  await expect(maya).toHaveAttribute("data-state", "sent")
  const subject = page.getByTestId("board-detail").getByTestId("digest-subject")
  await expect(subject).toHaveText("Reconcile September receipts, due Oct 26")
  expect(await subject.evaluate(el => el.tagName)).toBe("P")
  const family = (sel: string) => page.locator(sel).first().evaluate(el => getComputedStyle(el).fontFamily)
  expect(await family('[data-testid="digest-subject"]')).not.toMatch(/Georgia/)
  expect(await family(".page-head h1")).toMatch(/Georgia/)
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
})

for (const [width, height] of [[390, 844], [320, 640]]) {
  test(`phone ${width}px: the floating Ask button never covers an action`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "phone only: the Ask button is drawn below 1200px, on a touch screen")
    await page.setViewportSize({ width, height })
    const fab = page.locator(".ask-fab")
    await expect(fab).toBeVisible()
    // At the end of the page every button and link of the board sits above the Ask button, whichever light is open.
    const covered = () => page.evaluate(() => {
      const f = document.querySelector(".ask-fab")!.getBoundingClientRect()
      return [...document.querySelectorAll<HTMLElement>("main button, main a[href]")].filter(el => el.getClientRects().length).filter(el => {
        const b = el.getBoundingClientRect()
        return b.right > f.left && b.left < f.right && b.bottom > f.top && b.top < f.bottom
      }).map(el => el.textContent)
    })
    for (const band of ["red", "amber"] as const) {
      await openBand(page, band)
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      expect(await covered()).toEqual([])
    }
  })
}
