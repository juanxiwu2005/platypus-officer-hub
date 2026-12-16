import { expect, test } from "@playwright/test"
import { closeRail } from "./helpers"

// Settings › Permissions (Settings redesign, DECISIONS §5): a matrix of rights by role. It replaced the "Who can create events" radios,
// whose own layout check lived here. Rows stay about 36 px tall and every checkbox keeps a target of at least 32 px (§5b).
test("Permissions: module labels, centered role controls, and a compact reset", async ({ page }) => {
  await page.goto("/#/settings?tab=permissions")
  await closeRail(page)
  const permissions = page.getByTestId("permissions-settings")
  await expect(permissions.getByTestId("permissions-reset")).toHaveCount(0)
  const row = permissions.getByTestId("capability-events")
  await expect(row.getByRole("rowheader")).toContainText(/^Events/)
  const headers = permissions.getByRole("columnheader")
  for (const role of ["Treasurer", "Events lead", "Marketing lead", "Secretary"]) {
    const target = (await row.locator("label.pm-cell").filter({ has: page.getByRole("checkbox", { name: new RegExp(`^${role}: Events`) }) }).boundingBox())!
    expect(target.width).toBeGreaterThanOrEqual(32)
    expect(target.height).toBeGreaterThanOrEqual(32)
    const header = (await headers.filter({ hasText: role }).boundingBox())!
    expect(Math.abs(target.x + target.width / 2 - header.x - header.width / 2)).toBeLessThanOrEqual(1)
  }
  await permissions.getByRole("checkbox", { name: /^Treasurer: Events/ }).check()
  await expect(permissions.getByTestId("permissions-reset")).toBeVisible()
  await permissions.getByTestId("permissions-reset").click()
  await expect(permissions.getByTestId("permissions-reset")).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("permissions-matrix.png"), fullPage: true })
})

test("the Playbook tips switch works from the keyboard and can be undone", async ({ page }) => {
  await page.goto("/#/settings?tab=permissions")
  await closeRail(page)
  const playbook = page.getByTestId("permissions-settings")
  const tips = playbook.getByRole("switch", { name: "Officers can edit their own tips" })
  await expect(tips).toBeChecked()
  await tips.press("Space")
  await expect(tips).not.toBeChecked()
  await playbook.getByRole("button", { name: "Undo" }).click()
  await expect(tips).toBeChecked()
})
