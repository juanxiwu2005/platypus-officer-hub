import { expect, test } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail } from "./helpers"
import { openWorkflow, openWorkflowStep, savedWorkflow, savedWorkflowStep } from "./workflowLegacyHelpers"

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { message: "Offline workflow role check" } }))
})

// The workflow editor explicitly separates team, owner and conditions. A template names no person (Juanxi 2026-12-12): every
// Platypus preset task follows its team lead, keeping its team, business branch and prerequisites.
test("a preset task follows its team lead and keeps the chosen team, business branch and prerequisites", async ({ page }) => {
  await openWorkflow(page)
  const before = (await savedWorkflowStep(page, "contentCreation"))!
  const team = (await savedWorkflow(page)).teamMap!.stepTeams.contentCreation
  expect(team).toBeTruthy()
  expect(before).toMatchObject({ teamDefaultOwner: true })
  expect(before.ownerRoleId ?? null).toBeNull()
  let panel = await openWorkflowStep(page, "contentCreation")
  await expect(panel.getByText(/^Fixed template rule/)).toBeVisible()
  await expect(panel.getByRole("combobox", { name: "Who does it", exact: true })).toHaveCount(0)
  await expect(panel.getByRole("button", { name: "Use team lead", exact: true })).toHaveCount(0)
  await expect(panel).toContainText("Owner: picked when you create an event. The team lead is suggested.")
  await page.reload(); await page.getByRole("button", { name: "Event workflows", exact: true }).click()
  panel = await openWorkflowStep(page, "contentCreation")
  await expect(panel).toContainText("Owner: picked when you create an event. The team lead is suggested.")
  const after = (await savedWorkflowStep(page, "contentCreation"))!
  expect({ placement: after.placement, cond: after.cond, dependsOn: after.dependsOn }).toEqual({ placement: before.placement, cond: before.cond, dependsOn: before.dependsOn })
  expect((await savedWorkflow(page)).teamMap!.stepTeams.contentCreation).toBe(team)
})

test("changing the condition under Advanced updates the saved category and marker", async ({ page }, info) => {
  await page.emulateMedia({ colorScheme: "dark" })
  await openWorkflow(page)
  const key = "speakerPacket"
  const panel = await openWorkflowStep(page, key)
  await expect(panel.locator("input, select, textarea").nth(0)).toHaveAccessibleName("Task name")
  await expect(panel.locator("details.wfb-advanced").getByRole("group", { name: "When this task applies" })).toBeVisible()
  await panel.getByRole("button", { name: "Always", exact: true }).click()
  await expect.poll(async () => (await savedWorkflowStep(page, key))?.stepKind).toBe("core")
  await closeRail(page)
  await expect(page.getByTestId(`workflow-task-${key}`)).not.toHaveClass(/\bis-conditional\b/)
  await page.reload(); await page.getByRole("button", { name: "Event workflows", exact: true }).click()
  const restored = await openWorkflowStep(page, key)
  await expect(restored.getByRole("button", { name: "Always", exact: true })).toHaveAttribute("aria-pressed", "true")
  expect(await restored.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true)
  const a11y = await new AxeBuilder({ page }).include('[data-testid="workflow-builder-details"]').withTags(["wcag2a", "wcag2aa"]).analyze()
  expect(a11y.violations).toEqual([])
  await page.screenshot({ path: info.outputPath("workflow-condition.png") })
  await restored.getByRole("button", { name: "Only if …", exact: true }).click()
  await restored.getByRole("combobox", { name: "Only if", exact: true }).selectOption({ label: "Speaker and partner checklist" })
  await expect.poll(async () => (await savedWorkflowStep(page, key))?.stepKind).toBe("situation")
})


test("adding to a team never copies the condition of another task in that team", async ({ page }) => {
  await openWorkflow(page)
  const initial = await savedWorkflow(page)
  const original = await savedWorkflowStep(page, "speakerPacket")
  await page.getByRole("button", { name: "Add task for Operations, T−14", exact: true }).click()
  await expect(page.getByLabel("Task name", { exact: true })).toHaveValue("New task")
  await expect.poll(async () => (await savedWorkflow(page)).steps.length).toBe(initial.steps.length + 1)
  const fresh = (await savedWorkflow(page)).steps.find(item => !initial.steps.some(step => step.key === item.key))!
  expect(fresh.stepKind).toBe("core")
  expect(fresh.cond).toBeUndefined()
  expect(fresh.customCond).toBeUndefined()
  expect(fresh.dependsOn).toEqual([])
  expect(await savedWorkflowStep(page, "speakerPacket")).toEqual(original)
})
