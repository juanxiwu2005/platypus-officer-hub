import { expect, test } from "@playwright/test"
import { closeRail, viewAs } from "./helpers"
import { incomingIdOf, nameNext, openRolePage } from "./handoffHelpers"

/**
 * The lead's handover card on the Reminders home is hidden (HOME_LEAD_CARD = false, Juanxi 2026-12-01): a club often hands over one
 * role mid-semester, so the home lists no handovers for the president. The Playbook badge and the "Experience | Handoff" switch
 * still show the president's open handover steps, and a next officer still gets their own card. The hidden card itself keeps its
 * unit tests (src/test/handoverHomeLeadCard.test.tsx) for when it is switched back on.
 */
test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
})

test("Alex's home lists no handovers, while the Playbook badge and the switch still count his five steps", async ({ page }) => {
  await page.goto("/#/")
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Reminders")
  await closeRail(page)
  await expect(page.getByTestId("rq-summary")).toBeVisible()
  await page.waitForLoadState("networkidle")
  await expect(page.getByTestId("handover-lead-card")).toHaveCount(0)
  await expect(page.getByTestId("handover-home-card")).toHaveCount(0)
  await expect(page.getByTestId("nav-handover-steps").first()).toHaveText(/5/)
  await page.goto("/#/playbook")
  await expect(page.getByTestId("playbook-switch").getByRole("link", { name: "Handoff, 5 for you" })).toBeVisible()
})

test("a next officer still gets their own card on the home, and nobody gets the lead card", async ({ page }) => {
  await openRolePage(page, "r-fin", "Treasurer")
  await nameNext(page, { name: "Taylor Example" })
  const taylor = await incomingIdOf(page, "r-fin")
  await page.goto("/#/")
  await expect(page.getByTestId("handover-lead-card")).toHaveCount(0)
  await viewAs(page, taylor)
  await page.goto("/#/")
  await expect(page.getByTestId("handover-home-card")).toContainText("You are taking over Treasurer")
  await expect(page.getByTestId("handover-lead-card")).toHaveCount(0)
})
