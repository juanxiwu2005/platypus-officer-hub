import { expect, test, type Page } from "@playwright/test"
import { closeRail, noOverflow } from "./helpers"
import { chartTitles, continueSetup, finishSetup, openConstitution, savedSetupDraft, setupToStart, setupToTeam } from "./setupHelpers"

import { insertedKey, openAdvanced, openWorkflow, openWorkflowStep, readWorkflowState, savedWorkflow, savedWorkflowStep } from "./workflowLegacyHelpers"
import { uploadTestConstitution } from "./constitutionFixture"

test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
  await page.route("**/api/command", r => r.fulfill({ status: 503, json: { message: "Local demo" } }))
})

test("setup uses the standard workflow and never requests planning-material AI", async ({ page }) => {
  let workflowCalls = 0
  await page.route("**/api/setup/workflow", r => { workflowCalls++; return r.fulfill({ status: 500, json: {} }) })
  await setupToTeam(page)
  await expect(page.getByLabel("Planning notes (how your club runs events)")).toHaveCount(0)
  await expect(page.getByLabel("Fictional planning files", { exact: true })).toHaveCount(0)
  await finishSetup(page)
  const settings = await openWorkflow(page)
  await expect(settings.getByTestId("workflow-builder")).toBeVisible()
  expect(workflowCalls).toBe(0)
})

test("Settings workflow preserves school dependencies, Undo, manual owners, versions and persistence", async ({ page }) => {
  const settings = await openWorkflow(page)
  let panel = await openWorkflowStep(page, "budget")
  await panel.getByLabel("Task name", { exact: true }).fill("Club budget")
  await panel.getByLabel("Days of work").fill("4")
  await panel.getByLabel("Who does it").selectOption("r-fin")
  await expect.poll(async () => (await savedWorkflowStep(page, "budget"))?.estDays).toBe(4)
  const keys = (await savedWorkflow(page)).steps.map(step => step.key)
  await closeRail(page)
  await settings.getByRole("button", { name: "Add task for Finance, T−30", exact: true }).click()
  const added = await insertedKey(page, keys)
  await openAdvanced(page.getByTestId("workflow-builder-details"))
  await expect(page.getByTestId("workflow-builder-details").getByLabel("Who does it")).toHaveValue("__team_default__")
  await closeRail(page)
  await settings.getByRole("button", { name: "Undo edit", exact: true }).click()
  await expect.poll(async () => !!(await savedWorkflowStep(page, added))).toBe(false)
  panel = await openWorkflowStep(page, "purchaseRequest")
  await expect(panel).toContainText("Locked by a school rule.")
  await expect(panel.getByRole("button", { name: "Delete task", exact: true })).toBeDisabled()
  // Dependency controls are hidden. The school prerequisite still survives editing and saving the template.
  await expect(panel.getByText("Waits for", { exact: true })).toHaveCount(0)
  await expect(panel.getByRole("button", { name: "Connect on canvas", exact: true })).toHaveCount(0)
  await closeRail(page)
  expect((await savedWorkflowStep(page, "purchaseRequest"))?.dependsOn).toContain("budgetApproval")
  await settings.getByRole("button", { name: "Save version", exact: true }).click()
  await expect(settings.getByRole("status").filter({ hasText: "Version 2 saved" })).toBeVisible()
  const saved = await readWorkflowState(page)
  const standard = saved.org.workflowTemplates.find((item: { id: string }) => item.id === "standard-event")
  expect(standard.versions[0].steps.find((step: { key: string }) => step.key === "budget").title).not.toBe("Club budget")
  expect(standard.versions[1].steps.find((step: { key: string }) => step.key === "budget").title).toBe("Club budget")
  expect(standard.versions[1].steps.find((step: { key: string }) => step.key === "purchaseRequest").dependsOn).toContain("budgetApproval")
  await page.reload()
  await page.getByRole("button", { name: "Event workflows", exact: true }).click()
  panel = await openWorkflowStep(page, "budget")
  await expect(panel.getByLabel("Task name", { exact: true })).toHaveValue("Club budget")
  await expect(panel.getByLabel("Days of work")).toHaveValue("4")
  await expect(panel.getByLabel("Who does it")).toHaveValue("r-fin")
  await closeRail(page)
  expect(await noOverflow(page)).toBeLessThanOrEqual(1)
})

test("a signed-out constitution request is not retried, and reload retains the shared draft", async ({ page }) => {
  const bodies: Record<string, unknown>[] = []
  await page.route("**/api/setup/constitution", r => { bodies.push(r.request().postDataJSON()); return r.fulfill({ status: 401, contentType: "text/html", body: "<html><title>Login Redirect</title></html>" }) })
  await setupToStart(page)                                                         // the reading opens on Start (ob-7)
  await openConstitution(page)
  await uploadTestConstitution(page)
  await expect(page.getByRole("button", { name: "Try AI again", exact: true })).toBeVisible()
  expect(bodies).toHaveLength(1)
  expect(JSON.stringify(bodies)).not.toMatch(/personalBuffer|busyWeeks|dataUrl|careerGoal|phone|9999000|@example\.org/)
  await continueSetup(page); await continueSetup(page)                             // Start, Work groups
  await page.locator(".ob7-card").nth(1).click()
  await page.getByRole("complementary", { name: "Selected role" }).getByLabel("Role", { exact: true }).fill("Fictional restored role")
  await expect.poll(async () => (await savedSetupDraft(page) as { club: { roles?: { displayName: string }[] } } | null)?.club.roles?.some(r => r.displayName === "Fictional restored role")).toBe(true)
  await page.reload()
  await expect.poll(() => chartTitles(page)).toContain("Fictional restored role")
  await page.getByRole("button", { name: "Back", exact: true }).click()
  await page.getByRole("button", { name: "Back", exact: true }).click()
  await expect(page.getByTestId("constitution-chip")).toBeVisible()
  expect(bodies).toHaveLength(1)
  await page.getByRole("button", { name: "Exit", exact: true }).click()
  await page.goto("/#/setup")
  await expect(page.getByLabel("Club name")).toHaveValue("")
})
