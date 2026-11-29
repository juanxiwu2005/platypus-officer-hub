import { expect, test, type Page } from "@playwright/test"
import { openRole, step } from "./handoffHelpers"

// Handoff stage 6 (docs/HANDOFF_EXECUTION_PLAN.md §8): former titles and a new role's starter questions, in the role dossier (step 2).
// Moving work and closing a role moved to Settings → Roles & teams on 2026-11-29; e2e/settings-role-changes.spec.ts tests them there.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
})

async function addRole(page: Page, title: string) {
  await page.goto("/#/settings")
  await page.getByRole("button", { name: "Roles & teams", exact: true }).click()
  const settings = page.getByTestId("club-settings")
  await settings.getByRole("button", { name: "Contact list", exact: true }).click()
  await settings.getByRole("button", { name: "Edit roles", exact: true }).click()
  await settings.getByRole("button", { name: "Add role", exact: true }).click()
  await settings.getByLabel("Role title", { exact: true }).last().fill(title)
  await expect(settings.getByRole("status")).toContainText("Saved")
}

test("a renamed role shows its former title in the dossier", async ({ page }) => {
  await page.goto("/#/settings")
  await page.getByRole("button", { name: "Roles & teams", exact: true }).click()
  const settings = page.getByTestId("club-settings")
  await settings.getByRole("button", { name: "Contact list", exact: true }).click()
  await settings.getByRole("button", { name: "Edit roles", exact: true }).click()
  await settings.getByLabel("Role title", { exact: true }).nth(1).fill("Finance Chair")
  await expect(settings.getByRole("status")).toContainText("Saved")
  const role = await openRole(page, "Finance Chair")
  await step(role, 2)
  await expect(role.getByTestId("former-names")).toContainText("Formerly Treasurer (until ")
})

test("a new role asks the president three questions, and the answers become part of its dossier", async ({ page }) => {
  await addRole(page, "Outreach Chair")
  const role = await openRole(page, "Outreach Chair")
  await step(role, 2)
  const starter = role.getByTestId("starter-questions")
  await expect(starter).toContainText("A new role: three questions")
  await starter.getByLabel("Why does the club need this role?").fill("Speakers bring new members.")
  await starter.getByLabel("What does success look like by the end of the semester?").focus() // leaving the box saves it
  await expect(role.getByTestId("dossier-lessons")).toContainText("Why does the club need this role? Speakers bring new members.")
})
