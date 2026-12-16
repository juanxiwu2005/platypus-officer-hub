import { expect, test } from "@playwright/test"
import { closeRail, noOverflow } from "./helpers"

test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: false, provider: null, model: null } }))
  await page.goto("/#/events?event=e-night")
  await closeRail(page)
})

test("the Plan workflow shows risk without a duplicate Next up strip", async ({ page }, info) => {
  const legend = page.getByLabel("Legend")
  await expect(legend).toContainText("At risk")
  await expect(legend).toContainText("Red date")
  await expect(legend).not.toContainText("Conditional step")
  await expect(page.getByTestId("next-up")).toHaveCount(0)
  if (info.project.name === "mobile") expect(await noOverflow(page)).toBeLessThanOrEqual(1)
})

test("changing the event keeps the Details panel closed until it is asked for", async ({ page }, info) => {
  if (info.project.name === "mobile") await page.getByLabel("Choose an event", { exact: true }).selectOption("e-speaker")
  else await page.getByRole("navigation", { name: "Events", exact: true }).getByRole("button", { name: "Spring Speaker Night", exact: true }).click()
  await expect(page.getByRole("heading", { level: 2, name: "Spring Speaker Night", exact: true })).toBeVisible()
  await expect(page.getByRole("region", { name: "Event details" })).toHaveCount(0)
  await expect(page.locator(".event-head .tag")).toHaveCount(0)   // no "workflow · vN" tag in the head
  await page.getByTestId("event-details-open").click()
  await expect(page.getByRole("region", { name: "Event details" }).getByRole("heading", { name: "Spring Speaker Night" })).toBeVisible()
})
