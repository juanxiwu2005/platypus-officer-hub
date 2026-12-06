import { expect, test, type Page } from "@playwright/test"
import type { DemoState, WorkflowTemplate } from "../src/data/types"
import { closeRail, noOverflow } from "./helpers"
import { centerInCanvas, dragInput } from "./workflowDrag"
import { openMenu, pasteTasks, readWorkflowState, waitForDraftSave } from "./workflowLegacyHelpers"

const titles = ["Collect supplies", "Confirm the room", "Print check-in signs"]
const saved = async (page: Page) => ((await readWorkflowState(page)) as DemoState).org.workflowTemplates!.at(-1) as WorkflowTemplate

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
async function blank(page: Page) {
  const builder = await open(page)
  await openMenu(page, "Workflow actions", "New workflow")
  await page.getByLabel("Workflow name", { exact: true }).fill("Small community event")
  await pasteTasks(page, titles, "workflow-operations", "T−7")
  await waitForDraftSave(page)
  return builder
}

for (const view of ["Milestones", "Lanes"]) {
  test(`${view}: pointer and touch open a gap and save only the display rank`, async ({ page, isMobile }) => {
    const builder = await blank(page)
    const before = (await saved(page)).draft!
    const [first, second, third] = before.steps
    if (view === "Lanes") await builder.getByRole("button", { name: "Lanes", exact: true }).click()
    const moving = builder.getByTestId(`workflow-task-${third.key}`)
    const target = builder.getByTestId(`workflow-task-${first.key}`)
    const source = view === "Lanes" ? moving.locator("i") : isMobile ? builder.getByTestId(`workflow-task-handle-${third.key}`) : moving
    if (view === "Lanes") {
      await builder.getByRole("region", { name: "Workflow deadlines and team lanes" }).scrollIntoViewIfNeeded()
      await centerInCanvas(moving)
    } else await moving.evaluate(node => node.scrollIntoView({ block: "center" }))
    const rect = (await source.boundingBox())!
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2
    const input = await dragInput(page, isMobile)
    await input.down(x, y)
    await input.move(x + 8, y + 8)
    const targetRect = (await (view === "Lanes" ? target.locator("i") : target).boundingBox())!
    const endX = targetRect.x + targetRect.width / 2, endY = targetRect.y + (view === "Lanes" ? -5 : 4)
    await input.move(endX, endY)
    if (!isMobile) await input.move(endX + 1, endY)
    const shifted = view === "Lanes" ? target : target.locator("..")
    const shift = view === "Lanes" ? "--wfx-shift-y" : "--wfdv-shift"
    await expect.poll(() => shifted.evaluate((node, name) => (node as HTMLElement).style.getPropertyValue(name), shift)).not.toBe("0px")
    await input.up()
    const order = [third.key, first.key, second.key]
    await expect.poll(async () => (await saved(page)).draft?.milestoneGraph?.taskDisplayOrder).toEqual(order)
    const after = (await saved(page)).draft!
    expect(after.steps).toEqual(before.steps)
    expect(after.teamMap).toEqual(before.teamMap)
    expect(after.milestoneGraph?.taskAnchors).toEqual(before.milestoneGraph?.taskAnchors)
    expect(after.milestoneGraph?.teamBranches).toEqual(before.milestoneGraph?.teamBranches)
    expect(await noOverflow(page)).toBeLessThanOrEqual(1)

    await page.reload()
    await page.getByRole("button", { name: "Event workflows", exact: true }).click()
    await page.getByRole("combobox", { name: "Saved workflow" }).selectOption((await saved(page)).id)
    await expect(builder.locator('button[data-testid^="workflow-task-"]')).toHaveCount(3)
    expect(await builder.locator('button[data-testid^="workflow-task-"]').evaluateAll(items => items.map(item => item.getAttribute("data-testid")))).toEqual(order.map(key => `workflow-task-${key}`))
  })
}

test("changing work effort leaves its date and placement intact", async ({ page }) => {
  const builder = await blank(page)
  const first = (await saved(page)).draft!.steps[0]
  const anchor = (await saved(page)).draft!.milestoneGraph!.taskAnchors[first.key]
  await builder.getByTestId(`workflow-task-${first.key}`).click()
  await page.getByLabel("Days of work", { exact: true }).fill("3")
  await page.getByLabel("Days of work", { exact: true }).blur()
  await waitForDraftSave(page)
  const after = (await saved(page)).draft!
  expect(after.steps.find(item => item.key === first.key)?.estDays).toBe(3)
  expect(after.milestoneGraph!.taskAnchors[first.key]).toEqual(anchor)
  expect(after.steps.find(item => item.key === first.key)?.dependsOn).toEqual(first.dependsOn)
})
