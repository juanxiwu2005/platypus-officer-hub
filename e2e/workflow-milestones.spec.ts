import { expect, test, type Page } from "@playwright/test"
import { waitOn } from "./taskHelpers"
import AxeBuilder from "@axe-core/playwright"
import type { DemoState, StepTemplate, WorkflowMilestoneGraph, WorkflowTemplate } from "../src/data/types"
import { getWorkflowTemplates } from "../src/data/workflowTemplates"
import { expandRunWorkflow, noOverflow } from "./helpers"
import { openMenu, waitForDraftSave } from "./workflowLegacyHelpers"

const ID = "milestone-browser-fixture"
const read = (page: Page): Promise<DemoState> => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!))
let errors: string[] = []
test.beforeEach(async ({ page }) => {
  errors = []
  page.on("pageerror", error => errors.push(error.message))
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline milestone workflow acceptance" } }))
})
test.afterEach(() => expect(errors).toEqual([]))
async function closeRail(page: Page) {
  await page.getByRole("button", { name: "Hide side panel", exact: true }).evaluateAll(buttons => buttons.forEach(button => (button as HTMLButtonElement).click()))
}
async function open(page: Page, id?: string) {
  await page.goto("/#/settings")
  await closeRail(page)
  await page.getByRole("button", { name: "Event workflows", exact: true }).click()
  if (id) await page.getByRole("combobox", { name: "Saved workflow", exact: true }).selectOption(id)
  return page.getByTestId("workflow-builder")
}
async function current(page: Page) {
  const id = await page.getByRole("combobox", { name: "Saved workflow", exact: true }).inputValue()
  return getWorkflowTemplates(await read(page)).find(template => template.id === id)!
}
async function save(page: Page) {
  await closeRail(page)
  await waitForDraftSave(page)
  return (await current(page)).draft!
}
async function publish(page: Page, count = 1) {
  await save(page)
  await page.getByRole("button", { name: "Save version", exact: true }).click()
  await expect.poll(async () => (await current(page)).versions.length).toBe(count)
  return await current(page)
}

/** A saved fictional draft supplies all three intervals, without bypassing any edit or publish operation under test. */
async function fixture(page: Page) {
  await page.goto("/#/settings")
  const state = await read(page), team = state.org.workflowPresetTeamIds!.operations!, otherTeam = state.org.workflowPresetTeamIds!.marketing!
  const role = state.roles.find(role => role.holderId === state.viewerId)!
  const steps: StepTemplate[] = ["prepare", "shared", "between", "after"].map((key, index) => ({ key, title: ["Prepare venue", "Shared full check", "Between-day update", "Archive results"][index], fn: role.fn, ownerRoleId: role.id, phase: key === "after" ? "close" : "prepare", estDays: 1, tier: "light", dependsOn: [], why: `Fictional ${key} instructions.`, source: "Fictional browser fixture", custom: true, anchor: { kind: "target", days: 3, unit: "calendar", label: "Authored target" } }))
  const graph: WorkflowMilestoneGraph = {
    version: 1, start: { title: "Start", details: "Start together." }, done: { title: "Done", details: "Keep the records." },
    eventDays: [{ id: "__event__", title: "Day 1", offsetDays: 0, details: "Opening program." }, { id: "__event2__", title: "Day 2", offsetDays: 1, details: "Closing program." }],
    spine: ["__start__", "shared", "__event__", "__event2__", "__end__"],
    teamBranches: [{ id: "before-day", teamId: team, fromId: "__start__", toId: "shared", stepIds: ["prepare"] }, { id: "between-days", teamId: team, fromId: "__event__", toId: "__event2__", stepIds: ["between"] }, { id: "after-days", teamId: team, fromId: "__event2__", toId: "__end__", stepIds: ["after"] }],
    taskAnchors: { prepare: { eventDayId: "__event__", offsetDays: -3 }, shared: { eventDayId: "__event__", offsetDays: -1 }, between: { eventDayId: "__event2__", offsetDays: -1 }, after: { eventDayId: "__event2__", offsetDays: 2 } },
  }
  const template: WorkflowTemplate = { id: ID, updatedOn: state.today, versions: [], draft: { name: "Two-day fixture", kind: "custom", teamExecution: "dependencies", steps, milestoneGraph: graph, teamMap: { version: 1, workflowId: ID, stepTeams: Object.fromEntries(steps.map(step => [step.key, team])) }, baseVersion: 0 } }
  await page.evaluate(({ state, template }) => {
    state.org.workflowTemplates = [...(state.org.workflowTemplates ?? []).filter(item => item.id !== template.id), template]
    localStorage.setItem("platypus.v1.demo", JSON.stringify(state))
  }, { state, template })
  await page.reload()
  const builder = await open(page, ID)
  await expect(builder.getByRole("button", { name: "Edit deadline group Day 2", exact: true })).toBeVisible()
  return { builder, before: state, team, otherTeam }
}

async function createEvent(page: Page, template: WorkflowTemplate, name: string, version = 1) {
  await page.goto("/#/events")
  await closeRail(page)
  await page.getByTestId("new-event").click()
  const form = page.getByTestId("plan-form").last()
  await form.getByLabel("Event name", { exact: true }).fill(name)
  await form.getByLabel("Date", { exact: true }).fill("2027-04-16")
  await form.getByRole("combobox", { name: "Workflow template", exact: true }).selectOption({ label: `${template.versions.find(item => item.version === version)!.name} · v${version}` })
  // Events design A v2 (2026-12-02): the form in Details creates the event itself.
  await form.getByRole("button", { name: "Create event" }).click()
  await expect.poll(async () => (await read(page)).events.some(event => event.name === name)).toBe(true)
  await closeRail(page)
  return (await read(page)).events.find(event => event.name === name)!
}

test("the three fixed days accept tasks and shortening confirms the moved deadline", async ({ page }) => {
  const builder = await open(page)
  await openMenu(page, "Workflow actions", "New workflow")
  await page.getByLabel("Workflow name", { exact: true }).fill("Three event dates")
  const duration = builder.getByRole("group", { name: "Usually lasts", exact: true })
  expect(await duration.getByRole("button").allTextContents()).toEqual(["1 day", "2 days", "3 days"])
  await duration.getByRole("button", { name: "3 days", exact: true }).click()
  await builder.getByRole("button", { name: "Edit deadline group Day 3", exact: true }).click()
  const details = page.getByTestId("workflow-builder-details")
  await expect(details).toContainText("fixed date")
  await expect(details.getByRole("button", { name: "Delete group" })).toHaveCount(0)
  await closeRail(page)
  await builder.getByRole("button", { name: "Add task for Operations, Day 3", exact: true }).click()
  await expect(page.getByLabel("Task name", { exact: true })).toHaveValue("New task")
  await page.getByLabel("Task name", { exact: true }).fill("Close the registration desk")
  const long = await save(page)
  const key = long.steps[0].key
  expect(long.milestoneGraph!.eventDays.map(day => day.offsetDays)).toEqual([0, 1, 2])
  expect(long.milestoneGraph!.taskAnchors[key].eventDayId).toBe("__event3__")
  await builder.getByRole("button", { name: "Lanes", exact: true }).click()
  await expect(builder.getByTestId("workflow-deadline-station-__event3__")).toBeVisible()
  await duration.getByRole("button", { name: "2 days", exact: true }).click()
  const confirm = page.getByRole("dialog", { name: "Change event length" })
  await expect(confirm).toContainText("1 task deadline moves")
  await confirm.getByRole("button", { name: "Cancel" }).click()
  await expect(builder.getByTestId("workflow-deadline-station-__event3__")).toBeVisible()
  await duration.getByRole("button", { name: "2 days", exact: true }).click()
  await confirm.getByRole("button", { name: "Change length" }).click()
  expect((await save(page)).milestoneGraph!.taskAnchors[key].eventDayId).toBe("__event2__")
  await builder.getByRole("button", { name: "Undo edit", exact: true }).click()
  expect((await save(page)).milestoneGraph).toEqual(long.milestoneGraph)
})

test("opening a legacy template displays fixed days without writing its exact dates, routes or dependencies", async ({ page }) => {
  const { builder } = await fixture(page)
  const before = await current(page)
  await expect(builder.getByTestId("workflow-task-between")).toBeVisible()
  await expect(builder.getByRole("button", { name: "Edit deadline group Day 2", exact: true })).toBeVisible()
  await builder.getByRole("button", { name: "Lanes", exact: true }).click()
  await expect(builder.getByTestId("workflow-deadline-station-__event2__")).toBeVisible()
  expect(await current(page)).toEqual(before)
  await page.reload()
  await open(page, ID)
  expect(await current(page)).toEqual(before)
})

test("saved two-day workflows open actual Plan tasks while day stations remain fixed, read-only dates", async ({ page }) => {
  const { before } = await fixture(page)
  const template = await publish(page)
  const event = await createEvent(page, template, "Milestone execution")
  let state = await read(page)
  const tasks = state.nodes.filter(node => node.eventId === event.id)
  expect(tasks).toHaveLength(4)
  expect(Object.fromEntries(tasks.map(node => [node.stepKey, node.clubDeadline]))).toEqual({ prepare: "2027-04-13", shared: "2027-04-15", between: "2027-04-16", after: "2027-04-19" })
  expect(tasks.some(node => ["__start__", "__end__", "__event__", "__event2__"].includes(node.stepKey ?? ""))).toBe(false)
  await expect(page.getByTestId("milestone-execution-chart")).toBeVisible()
  await expandRunWorkflow(page)
  await expect(page.getByTestId("deadline-execution-view").locator("[data-testid^='flow-node-']")).toHaveCount(4)
  await expect(page.getByTestId("flow-event-day-2")).toContainText("Apr 17")
  await page.getByTestId("flow-event-day-2").click()
  const station = page.getByTestId("execution-milestone-details")
  await expect(station).toContainText("fixed date")
  await expect(station.getByRole("button", { name: /submit|mark done/i })).toHaveCount(0)   // a station is not a task (S3 removed the sentence)
  await expect(station.getByRole("combobox", { name: "Task status", exact: true })).toHaveCount(0)
  await closeRail(page)
  const shared = tasks.find(node => node.stepKey === "shared")!
  await page.getByTestId("flow-node-shared").click()
  const detail = page.getByTestId("task-detail")
  await expect(detail.getByRole("heading", { name: "Shared full check", exact: true })).toBeVisible()
  await waitOn(detail, "Someone outside the club", "The venue has to confirm the full check")
  await closeRail(page)
  state = await read(page)
  expect(state.nodes.find(node => node.id === shared.id)?.status).toBe("waiting")
  await expect(page.getByTestId("flow-event-day-2")).toContainText("Apr 17")
  await page.reload(); await closeRail(page)
  await expandRunWorkflow(page)
  await page.getByTestId("flow-node-shared").scrollIntoViewIfNeeded()
  await expect(page.getByTestId("flow-node-shared")).toBeInViewport()
  await expect(page.getByTestId("flow-event-day-2")).toContainText("Apr 17")
  const reminders = before.reminderRuntime?.deliveries ?? []
  expect((state.reminderRuntime?.deliveries ?? []).filter(delivery => reminders.some(old => old.id === delivery.id))).toEqual(reminders)
  expect(state.nodes.filter(node => before.nodes.some(old => old.id === node.id))).toEqual(before.nodes)
  expect(state.events.filter(item => before.events.some(old => old.id === item.id))).toEqual(before.events)
})

test("one/two-day authoring and actual execution remain accessible in both themes and on narrow screens", async ({ page }, info) => {
  const { builder } = await fixture(page)
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme })
    const day = builder.getByRole("button", { name: "Edit deadline group Day 1", exact: true })
    await day.focus()
    await day.press("Enter")
    await expect(page.getByTestId("workflow-builder-details")).toContainText("fixed date")
    await closeRail(page)
    expect(await noOverflow(page)).toBeLessThanOrEqual(1)
    const axe = await new AxeBuilder({ page }).include("[data-testid='workflow-template-editor']").withTags(["wcag2a", "wcag2aa"]).analyze()
    expect(axe.violations.filter(issue => ["serious", "critical"].includes(issue.impact ?? ""))).toEqual([])
    await page.screenshot({ path: info.outputPath(`milestone-editor-${colorScheme}.png`), fullPage: false })
    await builder.getByTestId("wfdv-milestone").screenshot({ path: info.outputPath(`milestone-editor-${colorScheme}-groups.png`) })
  }
  const template = await publish(page)
  await createEvent(page, template, "Readable two-day execution")
  const tones = await page.locator("[data-testid^='execution-block-']").evaluateAll(blocks => blocks.map(block => [...block.classList].find(name => name.startsWith("wfx-tone-"))))
  expect(new Set(tones).size).toBe(1)
  const axe = await new AxeBuilder({ page }).include("[data-testid='milestone-execution-chart']").withTags(["wcag2a", "wcag2aa"]).analyze()
  expect(axe.violations.filter(issue => ["serious", "critical"].includes(issue.impact ?? ""))).toEqual([])
  expect(await noOverflow(page)).toBeLessThanOrEqual(1)
  await page.getByTestId("deadline-execution-view").scrollIntoViewIfNeeded()
  await page.getByTestId("deadline-execution-view").screenshot({ path: info.outputPath("milestone-plan-dark-canvas.png") })
  await page.screenshot({ path: info.outputPath("milestone-plan-dark.png"), fullPage: false })
})
