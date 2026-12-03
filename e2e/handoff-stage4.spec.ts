import { expect, test } from "@playwright/test"
import { openRolePage } from "./handoffHelpers"

// Handoff stage 4 (docs/HANDOFF_EXECUTION_PLAN.md §6): the role dossier. Since the five-step handover (2026-11-29) it is "About this
// role" on the role page. The handover risk marks and the AI handbook draft left the flow (contract §5 and decision 2); their record
// logic keeps its unit tests (src/test/handoffStage4.test.ts).
test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
})

test("the board shows no risk marks", async ({ page }) => {
  await page.goto("/#/handoff")
  await expect(page.getByTestId("role-handbooks")).toBeVisible()
  await expect(page.getByTestId("role-handbooks").locator("[aria-label^='Handover risk']")).toHaveCount(0)
})

test("the dossier shows four blocks from the club's records, and every row opens its record", async ({ page }) => {
  await openRolePage(page, "r-fin", "Treasurer")
  const dossier = page.getByTestId("role-dossier")
  await dossier.getByText("About this role", { exact: true }).click()
  for (const block of ["calendar", "inFlight", "people", "lessons"]) await expect(dossier.getByTestId(`dossier-${block}`)).toBeVisible()
  await expect(dossier.getByTestId("dossier-calendar")).toContainText("Deadline: Chase the USG reimbursement")
  await expect(dossier.getByTestId("dossier-calendar")).toContainText("Standing step in every event")
  await expect(dossier.getByTestId("dossier-people")).toContainText("Jamie Ortiz")
  await dossier.getByTestId("dossier-calendar").getByRole("link", { name: /Chase the USG reimbursement/ }).click()
  await expect(page).toHaveURL(/#\/tasks\?node=t-usg/)
})
