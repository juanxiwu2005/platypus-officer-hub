import { expect, test } from "@playwright/test"
import { closeRail } from "./helpers"

// Settings › Permissions (Settings redesign, DECISIONS §5): a matrix of rights by role. It replaced the "Who can create events" radios,
// whose own layout check lived here. Rows stay about 36 px tall and every checkbox keeps a target of at least 32 px (§5b).
test("Permissions: compact rows, 32 px targets, and one line for changes from recommended", async ({ page }) => {
  await page.goto("/#/settings?tab=permissions")
  await closeRail(page)
  const permissions = page.getByTestId("permissions-settings")
  await expect(permissions.getByTestId("permissions-diff")).toHaveText("Matches recommended")
  const row = permissions.getByTestId("capability-events.create")
  // On a phone the rule column has a fixed width, so a long rule name wraps onto a second or third line.
  const phone = (page.viewportSize()?.width ?? 1280) <= 560
  expect((await row.boundingBox())!.height).toBeLessThanOrEqual(phone ? 80 : 44)
  for (const role of ["Treasurer", "Events lead", "Marketing lead", "Secretary"]) {
    const target = (await row.locator("label.pm-cell").filter({ has: page.getByLabel(`${role}: Create, change, cancel and delete events`) }).boundingBox())!
    expect(target.width).toBeGreaterThanOrEqual(32)
    expect(target.height).toBeGreaterThanOrEqual(32)
  }
  await permissions.getByLabel("Treasurer: Create, change, cancel and delete events").check()
  await expect(permissions.getByTestId("permissions-diff")).toContainText("1 change from recommended")
  await permissions.getByTestId("permissions-reset").click()
  await expect(permissions.getByTestId("permissions-diff")).toHaveText("Matches recommended")
  await page.screenshot({ path: test.info().outputPath("permissions-matrix.png"), fullPage: true })
})
