import { expect, type Locator, type Page } from "@playwright/test"
import type { StepTemplate, WorkflowBranch } from "../src/data/types"
import { getWorkflowTemplates } from "../src/data/workflowTemplates"
import { closeRail } from "./helpers"

export const readWorkflowState = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!))
export async function savedWorkflow(page: Page): Promise<{ steps: StepTemplate[]; branches?: WorkflowBranch[]; teamMap?: { stepTeams: Record<string, string> } }> {
  const state = await readWorkflowState(page)
  const template = getWorkflowTemplates(state).find(item => item.id === "standard-event")
  return template?.draft ?? template?.versions.at(-1) ?? state.org.eventWorkflow
}
export const savedWorkflowStep = async (page: Page, key: string) => (await savedWorkflow(page))?.steps.find(step => step.key === key)

/** Settings now authors templates with explicit teams; actual-event metro gestures stay tested in Plan. */
export async function openWorkflow(page: Page) {
  await page.goto("/#/settings")
  await closeRail(page)
  await page.getByRole("button", { name: "Event workflows", exact: true }).click()
  await expect(page.getByTestId("workflow-builder")).toBeVisible()
  expect((await readWorkflowState(page)).org.workflowTeams?.length).toBeGreaterThan(0)
  await openMenu(page, "Versions", "Apply role teams")
  await expect.poll(async () => Object.keys((await savedWorkflow(page))?.teamMap?.stepTeams ?? {}).length).toBeGreaterThan(0)
  await waitForDraftSave(page)
  return page.getByTestId("workflow-settings")
}
/** Drafts save themselves 500 ms after an edit (there is no Save draft button). Waits until no save is pending. */
export async function waitForDraftSave(page: Page) {
  const status = page.getByTestId("workflow-template-editor").locator(".wfl-autosave")
  await expect(status).not.toHaveText("Saving draft…")
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(status).not.toHaveText("Saving draft…")
}
/** Task Details keeps the less common fields (Step type, Team branch, Details, Connect, insert, delete) under Advanced. */
export async function openAdvanced(panel: Locator) {
  const section = panel.locator("details.wfb-advanced")
  await expect(section).toBeVisible()
  if (!(await section.evaluate(element => (element as HTMLDetailsElement).open))) await section.locator("summary").click()
  await expect.poll(() => section.evaluate(element => (element as HTMLDetailsElement).open)).toBe(true)
}
export async function openWorkflowStep(page: Page, key: string) {
  await closeRail(page)
  await page.getByTestId(`workflow-task-${key}`).click()
  const panel = page.getByTestId("workflow-builder-details")
  await openAdvanced(panel)
  return panel
}
export async function insertedKey(page: Page, before: string[]) {
  await expect.poll(async () => (await savedWorkflow(page)).steps.filter(step => !before.includes(step.key)).length).toBe(1)
  return (await savedWorkflow(page)).steps.find(step => !before.includes(step.key))!.key
}

export const menuTrigger = (page: Page, trigger: string) => page.getByTestId("workflow-settings").getByRole("button", { name: trigger, exact: true }).and(page.locator("[aria-haspopup=menu]"))
/** Header and toolbar actions live in disclosure menus ("New workflow", "Versions", "Add"); items are role="menuitem". */
export async function openMenu(page: Page, trigger: string, item: string) {
  const settings = page.getByTestId("workflow-settings")
  await menuTrigger(page, trigger).click()
  await settings.getByRole("menu").getByRole("menuitem", { name: item, exact: true }).click()
}
/** Each lane has a team pill ("<Team> · N steps, edit branch") with a stable testid. */
export const branchPill = (page: Page, branchId: string) => page.getByTestId(`workflow-branch-pill-${branchId}`)
export async function openBranch(page: Page, branchId: string) {
  await branchPill(page, branchId).click()
  return page.getByTestId("workflow-builder-details")
}
/** The canvas no longer has a team select: open the branch and choose its team in Details. */
export async function setBranchTeam(page: Page, branchId: string, teamId: string) {
  const details = await openBranch(page, branchId)
  await details.getByRole("combobox", { name: "Team", exact: true }).selectOption(teamId)
  return details
}
/** The selected value of a branch's Details "Team" select. */
export async function branchTeamValue(page: Page, branchId: string) {
  const details = await openBranch(page, branchId)
  return details.getByRole("combobox", { name: "Team", exact: true })
}
/**
 * "Paste tasks" (REVIEW §4, Dec 5 2026) replaced Quick entry: one task per line, one team and one deadline. It adds no
 * Waits for links, and each task's owner is the team's default (§6a: its lead, else its first role).
 */
export async function pasteTasks(page: Page, titles: readonly string[], teamId: string, deadline?: string) {
  await page.getByTestId("workflow-builder").getByRole("button", { name: "Paste tasks", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Paste tasks", exact: true })
  await dialog.getByRole("combobox", { name: "Team", exact: true }).selectOption(teamId)
  if (deadline) await dialog.getByRole("combobox", { name: "Deadline", exact: true }).selectOption({ label: deadline })
  await dialog.getByLabel("One task per line", { exact: true }).fill(titles.join("\n"))
  await dialog.getByRole("button", { name: "Add tasks", exact: true }).click()
  await expect(dialog).toHaveCount(0)
}
