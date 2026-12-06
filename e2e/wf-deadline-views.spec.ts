import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { deadlineGroupOf, type DeadlineGroup } from "../src/engine/deadlineGroups"
import type { WorkflowTemplateContent } from "../src/data/types"
import { closeRail, noOverflow } from "./helpers"
import { centerInCanvas, dragInput } from "./workflowDrag"
import { savedWorkflow, waitForDraftSave } from "./workflowLegacyHelpers"

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline deadline views" } }))
})

async function openGroupedWorkflow(page: Page) {
  await page.goto("/#/settings")
  await closeRail(page)
  await page.getByRole("button", { name: "Event workflows", exact: true }).click()
  const builder = page.getByTestId("workflow-builder")
  await builder.getByRole("button", { name: "Use deadline groups" }).click()
  await expect(builder.getByRole("button", { name: "Milestones", exact: true })).toHaveAttribute("aria-pressed", "true")
  await waitForDraftSave(page)
  return builder
}

const loaded = async (page: Page) => await savedWorkflow(page) as WorkflowTemplateContent

test("Milestones and Lanes preserve selection and show the real time order, with a shared filter", async ({ page }) => {
  const builder = await openGroupedWorkflow(page)
  const task = builder.getByTestId("workflow-task-budget")
  await task.click()
  const details = page.getByTestId("workflow-builder-details")
  await expect(details.getByRole("textbox", { name: "Task name" })).toHaveValue("Build the budget")
  await expect(details.getByRole("combobox", { name: "Waits for" })).toHaveCount(0)
  await closeRail(page)
  await builder.getByRole("button", { name: "Lanes", exact: true }).click()
  await expect(task).toHaveAttribute("aria-pressed", "true")
  await expect(builder.getByRole("button", { name: "Compact", exact: true })).toHaveCount(0)
  await expect(builder.getByRole("button", { name: "Detailed", exact: true })).toHaveCount(0)
  await expect(builder.getByRole("checkbox", { name: "Show dependencies" })).toHaveCount(0)
  const stations = await builder.locator('[data-testid^="workflow-deadline-station-"]').allTextContents()
  expect(stations).toEqual(["60 days before", "30 days before", "14 days before", "7 days before", "Event day", "7 days after"])
  const filter = builder.getByRole("group", { name: "Team filter" })
  const teamMenu = builder.locator(".wfdv-filter summary")
  if (await teamMenu.count()) await teamMenu.click()
  await filter.getByRole("button", { name: "Marketing", exact: true }).click()
  const finance = filter.getByRole("button", { name: "Finance", exact: true })
  await finance.click()
  await expect(filter.getByRole("button", { pressed: true })).toHaveCount(2)
  if (await teamMenu.count()) {
    await finance.press("Escape")
    await expect(teamMenu).toBeFocused()
  }
  const canvas = builder.getByRole("region", { name: "Workflow deadlines and team lanes" })
  await expect(canvas.getByRole("group", { name: "Marketing", exact: true })).toBeVisible()
  await expect(canvas.getByRole("group", { name: "Finance", exact: true })).toBeVisible()
  await expect(canvas.getByRole("group", { name: "Operations", exact: true })).toHaveCount(0)
  await builder.getByRole("button", { name: "Milestones", exact: true }).click()
  if (await teamMenu.count()) await teamMenu.click()
  await expect(filter.getByRole("button", { pressed: true })).toHaveCount(2)
  expect(await noOverflow(page)).toBeLessThanOrEqual(1)
})

test("a lane task can move between teams and dates by pointer or touch and Undo from Milestones", async ({ page, isMobile }) => {
  const builder = await openGroupedWorkflow(page)
  const before = await loaded(page), sourceKey = "budget", graph = before.milestoneGraph!
  const last = [...graph.deadlineGroups!].sort((a: DeadlineGroup, b: DeadlineGroup) => b.offsetDays - a.offsetDays)[0]
  const sourceGroup = deadlineGroupOf(graph, sourceKey)!
  expect(sourceGroup.id).not.toBe(last.id)
  const destinationTeam = "workflow-marketing"
  await builder.getByRole("button", { name: "Lanes", exact: true }).click()
  const canvas = builder.getByRole("region", { name: "Workflow deadlines and team lanes" })
  await canvas.evaluate(node => node.scrollIntoView({ block: "center" }))
  const source = builder.getByTestId(`workflow-task-${sourceKey}`)
  await centerInCanvas(source)
  const dot = (await source.locator("i").boundingBox())!
  const x = dot.x + dot.width / 2, y = dot.y + dot.height / 2
  const input = await dragInput(page, isMobile)
  await input.down(x, y)
  await input.move(x + 9, y + 8)
  await expect(source).toHaveClass(/is-dragging/)
  const destination = builder.getByTestId(`workflow-lane-cell-${destinationTeam}-${last.id}`)
  await centerInCanvas(destination)
  const box = (await destination.boundingBox())!
  await input.move(box.x + box.width / 2, box.y + box.height / 2)
  await expect(destination).toHaveClass(/is-drop-target/)
  await input.up()
  await waitForDraftSave(page)
  const after = await loaded(page)
  expect(after.teamMap!.stepTeams[sourceKey]).toBe(destinationTeam)
  expect(after.milestoneGraph!.taskAnchors[sourceKey].offsetDays).toBe(last.offsetDays)
  expect(after.steps.map(step => step.dependsOn)).toEqual(before.steps.map(step => step.dependsOn))
  const axe = await new AxeBuilder({ page }).include("[data-testid='deadline-workflow-views']").withTags(["wcag2a", "wcag2aa"]).analyze()
  expect(axe.violations.filter(item => ["serious", "critical"].includes(item.impact ?? ""))).toEqual([])
  await builder.getByRole("button", { name: "Milestones", exact: true }).click()
  await builder.getByRole("button", { name: "Undo edit", exact: true }).click()
  await waitForDraftSave(page)
  const reverted = await loaded(page)
  expect(reverted.teamMap).toEqual(before.teamMap)
  expect(reverted.milestoneGraph).toEqual(before.milestoneGraph)
})

test("a Milestones task moves to another date from its card or its touch handle", async ({ page, isMobile }) => {
  const builder = await openGroupedWorkflow(page)
  const before = await loaded(page)
  const later = before.milestoneGraph!.deadlineGroups!.find(group => group.offsetDays === 7)!
  await builder.getByRole("button", { name: "+ Task at Event day", exact: true }).click()
  await expect(page.getByTestId("workflow-builder-details").getByRole("textbox", { name: "Task name" })).toHaveValue("New task")
  await closeRail(page)
  await waitForDraftSave(page)
  const added = (await loaded(page)).steps.find(step => !before.steps.some(item => item.key === step.key))!
  const destination = builder.getByRole("button", { name: "Edit deadline group T+7", exact: true })
  if (isMobile) {
    const handle = builder.getByTestId(`workflow-task-handle-${added.key}`)
    await handle.evaluate(node => node.scrollIntoView({ block: "center" }))
    const handleBox = (await handle.boundingBox())!
    const x = handleBox.x + handleBox.width / 2, y = handleBox.y + handleBox.height / 2
    const input = await dragInput(page, true)
    await input.down(x, y)
    await input.move(x + 8, y + 8)
    await destination.evaluate(node => node.scrollIntoView({ block: "center" }))
    const destinationBox = (await destination.boundingBox())!
    await input.move(destinationBox.x + destinationBox.width / 2, destinationBox.y + destinationBox.height / 2)
    await expect(builder.getByTestId(`wfdv-ms-group-${later.id}`)).toHaveClass(/is-drop/)
    await input.up()
  } else {
    await builder.getByTestId(`workflow-task-${added.key}`).dragTo(destination)
  }
  await waitForDraftSave(page)
  const after = await loaded(page)
  expect(deadlineGroupOf(after.milestoneGraph!, added.key)?.id).toBe(later.id)
  expect(after.teamMap!.stepTeams[added.key]).toBe("workflow-leadership")
})
