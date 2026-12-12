import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, noOverflow } from "./helpers"
import { openMenu, readWorkflowState, waitForDraftSave } from "./workflowLegacyHelpers"

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false } }))
})

async function open(page: Page) {
  await page.goto("/#/settings")
  await closeRail(page)
  await page.getByRole("button", { name: "Event workflows", exact: true }).click()
  const builder = page.getByTestId("workflow-builder")
  await expect(builder.getByRole("button", { name: "Milestones", exact: true })).toHaveAttribute("aria-pressed", "true")
  return builder
}

test("a blank workflow starts with date groups and offers an empty cell for each actual team", async ({ page }) => {
  const builder = await open(page)
  await openMenu(page, "Workflow actions", "New workflow")
  await page.getByLabel("Workflow name", { exact: true }).fill("Opening ceremony")
  await expect(builder.getByTestId("wfdv-milestone").getByText("No tasks yet", { exact: true })).toHaveCount(6)
  await builder.getByRole("button", { name: "Add task for Marketing, Event day", exact: true }).click()
  await expect(page.getByLabel("Task name", { exact: true })).toHaveValue("New task")
  await expect(page.getByRole("combobox", { name: "Who does it", exact: true })).toHaveCount(0)
  await expect(page.getByTestId("workflow-builder-details")).toContainText("Owner: picked when you create an event. The team lead is suggested.")
  await closeRail(page)
  await waitForDraftSave(page)
  const { draft } = (await readWorkflowState(page)).org.workflowTemplates.at(-1)
  expect(draft.steps).toHaveLength(1)
  const [task] = draft.steps
  expect(draft.teamMap.stepTeams[task.key]).toBe("workflow-marketing")
  expect(draft.milestoneGraph.taskAnchors[task.key].offsetDays).toBe(0)
  expect(task.dependsOn).toEqual([])
  await builder.getByRole("button", { name: "Undo edit", exact: true }).click()
  await expect(builder.locator('button[data-testid^="workflow-task-"]')).toHaveCount(0)
})

test("a second event date is fixed and repeated Full checks remain independent tasks", async ({ page }) => {
  const builder = await open(page)
  await openMenu(page, "Workflow actions", "New workflow")
  await builder.getByRole("button", { name: "2 days", exact: true }).click()
  await expect(builder.getByRole("button", { name: "Edit deadline group Day 2", exact: true })).toBeVisible()
  for (let index = 0; index < 2; index++) {
    await openMenu(page, "Add", "Full check")
    await expect(page.getByLabel("Task name", { exact: true })).toHaveValue("Full check")
    await closeRail(page)
  }
  await waitForDraftSave(page)
  const { draft } = (await readWorkflowState(page)).org.workflowTemplates.at(-1)
  expect(draft.steps).toHaveLength(2)
  expect(draft.milestoneGraph.eventDays.map((day: { offsetDays: number }) => day.offsetDays)).toEqual([0, 1])
  expect(new Set(draft.steps.map((step: { key: string }) => step.key)).size).toBe(2)
  expect(draft.steps.every((step: { key: string; dependsOn: string[] }) => !["__start__", "__event__", "__event2__", "__end__", "finalcheck"].includes(step.key) && step.dependsOn.length === 0)).toBe(true)
})

test("the dense preset has accessible dates and tasks in both themes without widening the page", async ({ page }, info) => {
  const builder = await open(page)
  const before = await readWorkflowState(page)
  await expect(builder.locator('button[data-testid^="workflow-task-"]')).toHaveCount(46)
  await builder.getByRole("button", { name: "Lanes", exact: true }).click()
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme })
    await expect(builder.getByRole("button", { name: "Edit Build the budget", exact: true })).toBeVisible()
    expect(await noOverflow(page)).toBeLessThanOrEqual(1)
    const axe = await new AxeBuilder({ page }).include("[data-testid='workflow-builder']").withTags(["wcag2a", "wcag2aa"]).analyze()
    expect(axe.violations.filter(item => ["serious", "critical"].includes(item.impact ?? ""))).toEqual([])
    await page.screenshot({ path: info.outputPath(`workflow-groups-${colorScheme}.png`) })
  }
  const after = await readWorkflowState(page)
  expect(after.nodes).toEqual(before.nodes)
  expect(after.org.workflowTemplates).toEqual(before.org.workflowTemplates)
})
