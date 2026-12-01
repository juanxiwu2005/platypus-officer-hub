import { expect, test, type Locator, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, noOverflow } from "./helpers"
import { savedDemo } from "./demo-contract"
import { incomingIdOf, nameNext, openRolePage, setLearning } from "./handoffHelpers"

/**
 * HP W2 (docs/feedback-fix/HANDOFF_PLACEMENT_CONTRACT.md §4): the lead's handover card on the Reminders home. The sample club's
 * president, Alex, leads every role's handover and has named nobody yet, so his home lists five "name the next officer" rows.
 * Runs on desktop and phone (Pixel 7); the narrow check sets 320 px.
 */
test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
})

const leadCard = (page: Page) => page.getByTestId("handover-lead-card")
const ROLES = ["President", "Treasurer", "Events lead", "Marketing lead", "Secretary"]

/** Whether an element is clear of the floating Ask button (true when the button is not shown). */
async function clearOfFab(page: Page, el: Locator) {
  const fab = page.locator(".ask-fab")
  if (!(await fab.isVisible())) return true
  const [a, b] = [await el.boundingBox(), await fab.boundingBox()]
  return !a || !b || a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
}

async function openHome(page: Page) {
  await page.goto("/#/")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Reminders")
  await closeRail(page)
  await expect(leadCard(page)).toBeVisible()
}

test("Alex sees his five handover actions on the seed home, and Name… opens the role page", async ({ page }) => {
  await openHome(page)
  const card = leadCard(page)
  await expect(card.getByRole("heading", { level: 2 })).toHaveText("Handover · 5 things for you")
  await expect(card.getByRole("listitem")).toHaveCount(5)
  for (const [i, role] of ROLES.entries()) {
    const row = card.getByRole("listitem").nth(i)
    await expect(row).toContainText(role)
    // A name row has no line: its button says what to do.
    await expect(row).not.toContainText("name the next officer")
    await expect(row.getByRole("link", { name: `Name… the next ${role}` })).toHaveText("Name…")
  }
  await expect(card.getByRole("link", { name: "All handovers" })).toHaveAttribute("href", "#/handoff")
  // The card comes before the reminders, and the next officer's card is not there (Alex takes nothing over).
  const summary = page.getByTestId("rq-summary")
  expect(await card.evaluate((el, s) => !!(el.compareDocumentPosition(s!) & Node.DOCUMENT_POSITION_FOLLOWING), await summary.elementHandle())).toBe(true)
  await expect(page.getByTestId("handover-home-card")).toHaveCount(0)
  // Touch targets on a phone; nothing under the floating Ask button.
  const targets = [...ROLES.map(role => card.getByRole("link", { name: `Name… the next ${role}` })), card.getByRole("link", { name: "All handovers" })]
  for (const t of targets) {
    if (test.info().project.name === "mobile") expect((await t.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    expect(await clearOfFab(page, t)).toBe(true)
  }
  await card.getByRole("link", { name: "Name… the next Treasurer" }).click()
  await expect(page).toHaveURL(/#\/handoff\/r-fin$/)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Treasurer handover")
})

test("after steps 1–3 for Treasurer, We talked on the home card marks the one-on-one", async ({ page }) => {
  await page.goto("/#/")
  await openRolePage(page, "r-fin", "Treasurer")
  await nameNext(page, { name: "Taylor Example" })
  const taylor = await incomingIdOf(page, "r-fin")
  await setLearning(page, taylor)
  await openHome(page)
  const card = leadCard(page)
  await expect(card.getByRole("heading", { level: 2 })).toHaveText("Handover · 5 things for you")
  const row = page.getByTestId("handover-lead-row-r-fin")
  await expect(row).toContainText("You: one-on-one")
  await row.getByRole("button", { name: "We talked: Treasurer" }).click()
  await expect.poll(async () => (await savedDemo(page)).handoffRoles.find(r => r.roleId === "r-fin")?.meeting?.presidentOn ?? null).toBe((await savedDemo(page)).today)
  await expect(row).toHaveCount(0)
  await expect(card.getByRole("heading", { level: 2 })).toHaveText("Handover · 4 things for you")
  // Focus moved on to the next row's action, never to the page body.
  await expect(card.getByRole("link", { name: "Name… the next Events lead" })).toBeFocused()
})

test("the home card has no serious or critical accessibility issues, in light and dark", async ({ page }) => {
  const serious = async () => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations
    .filter(v => v.impact === "serious" || v.impact === "critical").map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).slice(0, 3).join(" ; ")}`)
  await openHome(page)
  expect(await serious()).toEqual([])
  await page.emulateMedia({ colorScheme: "dark" })
  await expect(leadCard(page)).toBeVisible()
  expect(await serious()).toEqual([])
})

test("the home card never scrolls the page sideways, down to 320 px", async ({ page }) => {
  await openHome(page)
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(leadCard(page)).toBeVisible()
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  // Each row's action stays inside the card.
  const box = (await leadCard(page).boundingBox())!
  for (const role of ROLES) {
    const b = (await leadCard(page).getByRole("link", { name: `Name… the next ${role}` }).boundingBox())!
    expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width)
  }
})
