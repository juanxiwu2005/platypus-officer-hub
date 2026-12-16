import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, noOverflow } from "./helpers"
import { menuTrigger, openMenu } from "./workflowLegacyHelpers"

// Settings → Workflow layout: one lane per team, readable labels and compact template controls.
let errors: string[] = []
test.beforeEach(async ({ page }) => {
  errors = []
  page.on("pageerror", error => errors.push(error.message))
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline workflow layout acceptance" } }))
})
test.afterEach(() => expect(errors).toEqual([]))

async function open(page: Page) {
  await page.goto("/#/settings")
  await closeRail(page)
  await page.getByRole("button", { name: "Event workflows", exact: true }).click()
  const builder = page.getByTestId("workflow-builder")
  await expect(builder.getByRole("button", { name: "Milestones", exact: true })).toBeVisible()
  await expect(page.getByRole("combobox", { name: "Saved workflow", exact: true }).locator("option:checked")).toHaveText(/^General event( · Draft)?$/)
  return builder
}
test("Lanes has one row per team, full chronological stations and no legacy phase strip", async ({ page }) => {
  const builder = await open(page)
  await builder.getByRole("button", { name: "Lanes", exact: true }).click()
  const region = builder.getByRole("region", { name: "Workflow deadlines and team lanes" })
  await expect(region.getByRole("group")).toHaveCount(4)
  await expect(region.locator('[data-testid^="workflow-deadline-station-"]')).toHaveCount(6)
  await expect(builder.getByRole("button", { name: "Select steps" })).toHaveCount(0)
  await builder.getByRole("button", { name: "Fit", exact: true }).click()
  await expect(region.getByRole("button", { name: "Edit deadline group 60 days before" })).toBeVisible()
  expect(await noOverflow(page)).toBeLessThanOrEqual(1)
})

test("task labels wrap at word boundaries or existing hyphens", async ({ page }) => {
  const builder = await open(page)
  await builder.getByRole("button", { name: "Lanes", exact: true }).click()
  const labels = builder.locator(".wfx-task strong")
  expect(await labels.count()).toBeGreaterThan(30)
  // Use one consistently narrow label so macOS and Linux both catch emergency breaks inside long words.
  const longLabel = labels.filter({ hasText: "Confirm payment or reimbursement" })
  await expect(longLabel).toHaveCount(1)
  await longLabel.evaluate(element => {
    const label = element as HTMLElement
    label.style.fontFamily = "monospace"
    label.style.maxInlineSize = "8ch"
  })
  const broken = await labels.evaluateAll(elements => elements.flatMap(element => {
    const text = element.firstChild
    if (!text || text.nodeType !== Node.TEXT_NODE) return []
    const value = text.textContent ?? ""
    const words: string[] = []
    for (const match of value.matchAll(/[^\s-]+/g)) {
      const range = document.createRange()
      range.setStart(text, match.index!); range.setEnd(text, match.index! + match[0].length)
      // A line clamp can report the same box twice; a real break puts the word on two different lines.
      const lines = new Set([...range.getClientRects()].filter(rect => rect.width > 0).map(rect => Math.round(rect.top)))
      if (lines.size > 1) words.push(`${value} → ${match[0]}`)
    }
    return words
  }))
  expect(broken).toEqual([])
})

test("the header groups saved workflows and Workflow actions closes with Escape back to its button", async ({ page }) => {
  await open(page)
  await openMenu(page, "Workflow actions", "New workflow")
  await expect(page.getByLabel("Workflow name", { exact: true })).toHaveValue("Untitled workflow")
  const picker = page.getByRole("combobox", { name: "Saved workflow", exact: true })
  expect(await picker.locator("optgroup").evaluateAll(groups => groups.map(group => group.getAttribute("label")))).toEqual(["Platypus preset", "Your organization"])
  await expect(picker.locator('optgroup[label="Platypus preset"] option')).toHaveText([
    /^General event( · Draft)?$/,
    /^Social or general meeting \(ASU detailed\)( · Draft)?$/,
    /^Showcase or gala \(ASU detailed\)( · Draft)?$/,
    /^Competition or hackathon \(ASU detailed\)( · Draft)?$/,
    /^Trip, retreat or conference travel \(ASU detailed\)( · Draft)?$/,
  ])
  await expect(picker.locator('optgroup[label="Your organization"] option')).toContainText(["Untitled workflow · Draft"])
  await expect(page.getByTestId("workflow-settings").getByRole("button", { name: "Save draft", exact: true })).toHaveCount(0)
  const more = menuTrigger(page, "Workflow actions")
  await more.click()
  await expect(more).toHaveAttribute("aria-expanded", "true")
  const menu = page.getByTestId("workflow-settings").getByRole("menu")
  await expect(menu.getByRole("menuitem")).toHaveText([
    "New workflow",
    "Use preset: Social or general meeting",
    "Use preset: Showcase or gala",
    "Use preset: Competition or hackathon",
    "Use preset: Trip, retreat or conference travel",
    "Duplicate workflow",
    "Use by default",
    "Manage versions",
    "Delete workflow",
  ])
  await expect(menu.getByRole("menuitem").first()).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(menu).toHaveCount(0)
  await expect(more).toBeFocused()
  await expect(more).toHaveAttribute("aria-expanded", "false")
})

test("the Workflow tab has no page-level sideways scroll or serious axe issues with a task open", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" })
  const builder = await open(page)
  await builder.getByTestId("workflow-task-budget").click()
  await expect(page.getByTestId("workflow-builder-details")).toBeVisible()
  expect(await noOverflow(page)).toBeLessThanOrEqual(1)
  const axe = await new AxeBuilder({ page }).include('[data-testid="workflow-builder-details"]').withTags(["wcag2a", "wcag2aa"]).analyze()
  expect(axe.violations.filter(item => ["serious", "critical"].includes(item.impact ?? ""))).toEqual([])
})
