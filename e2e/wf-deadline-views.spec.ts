import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { deadlineGroupOf, withDefaultDeadlineGroups, type DeadlineGroup } from "../src/engine/deadlineGroups"
import { createDisplayMilestoneGraph } from "../src/engine/workflowMilestones"
import type { WorkflowTemplateContent } from "../src/data/types"
import { ask, closeRail, noOverflow } from "./helpers"
import { centerInCanvas, dragInput } from "./workflowDrag"
import { openMenu, readWorkflowState, savedWorkflow, waitForDraftSave } from "./workflowLegacyHelpers"

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline deadline views" } }))
})

async function openGroupedWorkflow(page: Page) {
  await page.goto("/#/settings")
  await closeRail(page)
  await page.getByRole("button", { name: "Event workflows", exact: true }).click()
  const builder = page.getByTestId("workflow-builder")
  await expect(builder.getByRole("button", { name: "Use deadline groups" })).toHaveCount(0)
  await expect(builder.getByRole("button", { name: "Milestones", exact: true })).toHaveAttribute("aria-pressed", "true")
  await waitForDraftSave(page)
  return builder
}

const loaded = async (page: Page) => {
  const definition = await savedWorkflow(page) as WorkflowTemplateContent
  return { ...definition, milestoneGraph: withDefaultDeadlineGroups(definition.milestoneGraph ?? createDisplayMilestoneGraph(definition.steps, definition.teamMap?.stepTeams ?? {})) }
}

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
  await builder.getByRole("button", { name: "Add task for Club leadership, Event day", exact: true }).click()
  await expect(page.getByTestId("workflow-builder-details").getByRole("textbox", { name: "Task name" })).toHaveValue("New task")
  await closeRail(page)
  await waitForDraftSave(page)
  const added = (await loaded(page)).steps.find(step => !before.steps.some(item => item.key === step.key))!
  const destination = builder.getByRole("button", { name: "Edit deadline group T+7", exact: true })
  const source = builder.getByTestId(isMobile ? `workflow-task-handle-${added.key}` : `workflow-task-${added.key}`)
  await source.evaluate(node => node.scrollIntoView({ block: "center" }))
  const sourceBox = (await source.boundingBox())!
  const x = sourceBox.x + sourceBox.width / 2, y = sourceBox.y + sourceBox.height / 2
  const input = await dragInput(page, isMobile)
  await input.down(x, y)
  await input.move(x + 8, y + 8)
  await destination.evaluate(node => node.scrollIntoView({ block: "center" }))
  const destinationBox = (await destination.boundingBox())!
  const endX = destinationBox.x + destinationBox.width / 2, endY = destinationBox.y + destinationBox.height / 2
  await input.move(endX, endY)
  if (!isMobile) await input.move(endX + 1, endY)
  await expect(builder.getByTestId(`wfdv-ms-group-${later.id}`)).toHaveClass(/is-drop/)
  await input.up()
  await waitForDraftSave(page)
  const after = await loaded(page)
  expect(deadlineGroupOf(after.milestoneGraph!, added.key)?.id).toBe(later.id)
  expect(after.teamMap!.stepTeams[added.key]).toBe("workflow-leadership")
})

test("per-team Add and keyboard reorder persist across views and Undo preserves deadlines and ownership", async ({ page }) => {
  const builder = await openGroupedWorkflow(page)
  const add = () => builder.getByRole("button", { name: "Add task for Marketing, Event day", exact: true })
  const initial = await loaded(page), initialKeys = new Set(initial.steps.map(step => step.key))
  for (const title of ["First event update", "Second event update"]) {
    await add().click()
    const details = page.getByTestId("workflow-builder-details")
    await expect(details.getByRole("textbox", { name: "Task name" })).toHaveValue("New task")
    await details.getByRole("textbox", { name: "Task name" }).fill(title)
    await closeRail(page)
    await waitForDraftSave(page)
  }
  const baseline = await loaded(page)
  const added = baseline.steps.filter(step => !initialKeys.has(step.key))
  expect(added).toHaveLength(2)
  expect(added.every(step => step.teamDefaultOwner && step.dependsOn?.length === 0 && baseline.teamMap?.stepTeams[step.key] === "workflow-marketing")).toBe(true)
  expect(added.map(step => deadlineGroupOf(baseline.milestoneGraph, step.key)?.label)).toEqual(["Event day", "Event day"])
  const [first, second] = added
  const secondItem = builder.getByTestId(`workflow-task-${second.key}`)
  await secondItem.press("Alt+ArrowUp")
  await expect.poll(async () => {
    const order = (await loaded(page)).milestoneGraph.taskDisplayOrder ?? []
    return order.filter(key => key === first.key || key === second.key)
  }).toEqual([second.key, first.key])
  await builder.getByRole("button", { name: "Lanes", exact: true }).click()
  const laneCell = builder.getByTestId(`workflow-lane-cell-workflow-marketing-${deadlineGroupOf(baseline.milestoneGraph, first.key)!.id}`)
  const keys = [`workflow-task-${second.key}`, `workflow-task-${first.key}`]
  expect(await laneCell.locator("[data-testid^='workflow-task-']").evaluateAll(items => items.map(item => item.getAttribute("data-testid"))).then(ids => ids.filter(id => id && keys.includes(id)))).toEqual(keys)
  const ordered = await loaded(page)
  expect(ordered.steps).toEqual(baseline.steps)
  expect(ordered.teamMap).toEqual(baseline.teamMap)
  expect(ordered.milestoneGraph.taskAnchors).toEqual(baseline.milestoneGraph.taskAnchors)
  await builder.getByRole("button", { name: "Undo edit", exact: true }).click()
  await expect.poll(async () => (await loaded(page)).milestoneGraph.taskDisplayOrder).toEqual(baseline.milestoneGraph.taskDisplayOrder)
})

test("chooses a confirmed default in Events and Ask, then recovers a deleted workflow", async ({ page }) => {
  await openGroupedWorkflow(page)
  await openMenu(page, "Workflow actions", "New workflow")
  await page.getByLabel("Workflow name", { exact: true }).fill("Neighborhood workshop")
  await page.getByRole("button", { name: "Add task for Operations, Event day", exact: true }).click()
  await expect(page.getByLabel("Task name", { exact: true })).toHaveValue("New task")
  await page.getByLabel("Task name", { exact: true }).fill("Book the room")
  await closeRail(page)
  await page.getByRole("button", { name: "Save version", exact: true }).click()
  await expect(page.getByTestId("workflow-template-editor").getByText(/Version 1 saved/)).toBeVisible()
  await openMenu(page, "Workflow actions", "Use by default")
  const setDefault = page.getByRole("dialog", { name: "Use as default workflow?" })
  await expect(setDefault).toBeVisible()
  await setDefault.getByRole("button", { name: "Cancel" }).click()
  expect((await readWorkflowState(page)).org.defaultWorkflowTemplateId).not.toBeTruthy()
  await openMenu(page, "Workflow actions", "Use by default")
  await setDefault.getByRole("button", { name: "Set default" }).click()
  await expect(page.getByText("Default workflow saved")).toBeVisible()
  const templateId = (await readWorkflowState(page)).org.defaultWorkflowTemplateId

  await page.goto("/#/events")
  await closeRail(page)
  await page.getByTestId("new-event").click()
  const eventPicker = page.getByTestId("plan-form").getByLabel("Workflow template", { exact: true })
  await expect(eventPicker).toHaveValue(`${templateId}@1`)
  await page.goto("/#/")
  await ask(page, "Plan an event about March 3 for networking night with 50 people")
  await expect(page.getByTestId("plan-form").last().getByLabel("Workflow template", { exact: true })).toHaveValue(`${templateId}@1`)

  await openGroupedWorkflow(page)
  await openMenu(page, "Workflow actions", "Delete workflow")
  const remove = page.getByRole("dialog", { name: "Delete workflow?" })
  await expect(remove.getByRole("button", { name: "Delete workflow" })).toBeDisabled()
  await remove.getByLabel("Replacement default").selectOption("standard-event")
  await remove.getByRole("button", { name: "Delete workflow" }).click()
  await expect(page.getByRole("combobox", { name: "Saved workflow" })).toHaveValue("standard-event")
  await expect(page.getByRole("combobox", { name: "Saved workflow" }).getByRole("option", { name: "Neighborhood workshop" })).toHaveCount(0)
  await openMenu(page, "Workflow actions", "Manage versions")
  const versions = page.getByRole("dialog", { name: "Manage versions" })
  await expect(versions.getByRole("heading", { name: "Manage versions" })).toBeFocused()
  await versions.getByText("Deleted workflows (1)", { exact: true }).click()
  await versions.getByRole("button", { name: "Restore Neighborhood workshop", exact: true }).click()
  await expect(page.getByRole("combobox", { name: "Saved workflow" })).toHaveValue(templateId)
  await openMenu(page, "Workflow actions", "Manage versions")
  await versions.getByRole("button", { name: "Preview version 1", exact: true }).click()
  await expect(versions.getByRole("region", { name: "Preview version 1" }).getByText("Book the room")).toBeVisible()
  await versions.getByRole("button", { name: "Close versions", exact: true }).click()
  await expect(versions).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Workflow actions", exact: true })).toBeFocused()
})
