import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail } from "./helpers"
import { openAdvanced, openMenu, readWorkflowState, savedWorkflow } from "./workflowLegacyHelpers"
import { centerInCanvas, dragInput } from "./workflowDrag"
import { getWorkflowTemplates } from "../src/data/workflowTemplates"

// The default groups keep workflows editable and the original preset recoverable.
let errors: string[] = []
test.beforeEach(async ({ page }) => {
  errors = []
  page.on("pageerror", error => errors.push(error.message))
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline workflow main-line acceptance" } }))
})
test.afterEach(() => expect(errors).toEqual([]))

async function open(page: Page) {
  await page.goto("/#/settings")
  await closeRail(page)
  await page.getByRole("button", { name: "Event workflows", exact: true }).click()
  const builder = page.getByTestId("workflow-builder")
  await expect(builder.getByRole("button", { name: "Milestones", exact: true })).toBeVisible()
  return builder
}
const preset = async (page: Page) => getWorkflowTemplates(await readWorkflowState(page)).find(item => item.id === "standard-event")!
test("the preset can lose Check-in, save a version, restore the original preset and discard back to the saved version", async ({ page }) => {
  const builder = await open(page)
  const settings = page.getByTestId("workflow-settings")
  await builder.getByTestId("workflow-task-checkin").click()
  const details = page.getByTestId("workflow-builder-details")
  await openAdvanced(details)
  await expect(details).toContainText("Restore Platypus preset brings it back.")
  // Delete task sits on the first level and asks first (Juanxi 2026-12-12).
  await details.getByRole("button", { name: "Delete task", exact: true }).click()
  await page.getByRole("dialog", { name: "Delete this task?" }).getByRole("button", { name: "Delete", exact: true }).click()
  await expect(builder.getByTestId("workflow-task-checkin")).toHaveCount(0)
  await closeRail(page)
  await settings.getByRole("button", { name: "Save version", exact: true }).click()
  await expect(settings.getByRole("status").filter({ hasText: "Version 2 saved" })).toBeVisible()
  expect((await preset(page)).versions.at(-1)!.steps.some(step => step.key === "checkin")).toBe(false)

  await openMenu(page, "Workflow actions", "Manage versions")
  const manager = page.getByRole("dialog", { name: "Manage versions" })
  await expect(manager.getByRole("heading", { name: "Manage versions" })).toBeFocused()
  const restoreAction = manager.getByRole("button", { name: "Restore Platypus preset", exact: true })
  await restoreAction.click()
  const restore = page.getByRole("dialog", { name: "Restore preset" })
  await expect(restore).toContainText("Restore the original Platypus preset? This replaces the current draft. Saved versions and activities are not changed. Save version to keep it.")
  await expect(restore.getByRole("button", { name: "Cancel", exact: true })).toBeFocused()
  const axe = await new AxeBuilder({ page }).include("[role='dialog']").withTags(["wcag2a", "wcag2aa"]).analyze()
  expect(axe.violations.filter(item => ["serious", "critical"].includes(item.impact ?? ""))).toEqual([])
  await page.keyboard.press("Escape")
  await expect(restore).toHaveCount(0)
  await expect(restoreAction).toBeFocused()
  await restoreAction.click()
  await restore.getByRole("button", { name: "Restore preset", exact: true }).click()
  await expect(settings.getByRole("status").filter({ hasText: "Original preset restored" })).toBeVisible()
  await expect(builder.getByTestId("workflow-task-checkin")).toBeVisible()
  await expect(builder.getByRole("button", { name: "Undo edit", exact: true })).toBeDisabled()
  await expect.poll(async () => (await preset(page)).draft?.steps.some(step => step.key === "checkin")).toBe(true)
  expect((await preset(page)).versions).toHaveLength(2)

  await manager.getByRole("button", { name: "Discard draft", exact: true }).click()
  const discard = page.getByRole("dialog", { name: "Discard draft" })
  await expect(discard).toContainText("Discard this draft? The editor goes back to Version 2. Saved versions and activities are not changed.")
  await discard.getByRole("button", { name: "Discard draft", exact: true }).click()
  await expect(settings.getByRole("status").filter({ hasText: "Draft discarded" })).toBeVisible()
  await expect(builder.getByTestId("workflow-task-checkin")).toHaveCount(0)
  // Autosave must not write a draft back.
  await page.waitForTimeout(900)
  expect((await preset(page)).draft).toBeUndefined()
  await expect(settings.getByRole("list", { name: "Template status" })).not.toContainText("Draft")
  await expect(manager.getByRole("button", { name: "Discard draft", exact: true })).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(manager).toHaveCount(0)
  await expect(settings.getByRole("button", { name: "Workflow actions", exact: true })).toBeFocused()
})

test("dropping outside any deadline cell keeps the workflow intact", async ({ page, isMobile }) => {
  const builder = await open(page)
  await builder.getByRole("button", { name: "Lanes", exact: true }).click()
  const before = await savedWorkflow(page)
  const laneRegion = builder.getByRole("region", { name: "Workflow deadlines and team lanes", exact: true })
  await laneRegion.evaluate(node => node.scrollIntoView({ block: "center" }))
  const task = builder.getByTestId("workflow-task-budget")
  await centerInCanvas(task)
  const dot = (await task.locator("i").boundingBox())!
  const x = dot.x + dot.width / 2, y = dot.y + dot.height / 2
  const input = await dragInput(page, isMobile)
  await input.down(x, y)
  await input.move(x + 9, y + 9)
  await expect(task).toHaveClass(/is-dragging/)
  const region = (await laneRegion.boundingBox())!
  await input.move(region.x + 18, region.y + 8)
  await input.up()
  await expect(builder.getByTestId("workflow-drop-note")).toHaveText("Drop a task in a team and deadline cell.")
  await expect(builder.getByRole("button", { name: "Undo edit", exact: true })).toBeDisabled()
  expect(await savedWorkflow(page)).toEqual(before)
})
