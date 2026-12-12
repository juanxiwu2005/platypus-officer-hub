import { expect, test } from "@playwright/test"
import { closeRail } from "./helpers"

// Juanxi 2026-12-12: the "Next up" list under the event's flow is gone. The chart already marks at-risk tasks, and
// reminders go out automatically, so a second list with Remind buttons only repeated it.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: false, provider: null, model: null } }))
  await page.goto("/#/events?event=e-night")
  await closeRail(page)
})

test("the event page shows no Next up list or Remind buttons under the flow", async ({ page }) => {
  await expect(page.getByTestId("view-flow")).toHaveAttribute("aria-pressed", "true")
  await expect(page.getByTestId("next-up")).toHaveCount(0)
  await expect(page.getByRole("button", { name: /^Remind / })).toHaveCount(0)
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
