import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, noOverflow } from "./helpers"
import type { DemoState } from "../src/data/types"

// Settings › People & roles (concept C, docs/feedback-fix/ROLES_TEAMS_CONCEPTS_2026-11-19.md): org chart + workflow team areas; the picked role or team opens in the side panel's Details (Juanxi, 2026-12-02).
// Settings overhaul (2026-12-02): teams are shown here and edited only in Settings › Workflow › Teams.
const read = (page: Page): Promise<DemoState> => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!))
const serious = async (page: Page, include?: string) => (await (include ? new AxeBuilder({ page }).include(include) : new AxeBuilder({ page })).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations
  .filter(v => v.impact === "serious" || v.impact === "critical").map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).slice(0, 3).join(" ; ")}`)
const nav = (page: Page) => page.getByRole("navigation", { name: "Settings sections" })

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline roles and teams" } }))
  await page.goto("/#/settings")
  await nav(page).getByRole("button", { name: "People & teams", exact: true }).click()
  await expect(page.getByTestId("org-chart")).toBeVisible()
})

const inspector = (page: Page) => page.getByTestId("roles-inspector")
const zone = (page: Page, label: string) => page.getByRole("button", { name: `${label}, show team`, exact: true })
const teams = (page: Page) => page.getByTestId("workflow-teams")
const openWorkflow = async (page: Page) => { await nav(page).getByRole("button", { name: "Event workflows", exact: true }).click(); await expect(teams(page)).toBeVisible() }

test("the chart shows the preset teams as areas with their step counts; a role's team is text with a way to Workflow", async ({ page }) => {
  for (const label of ["Club leadership · 1 step", "Operations · 25 steps", "Marketing · 8 steps", "Finance · 12 steps"]) await expect(zone(page, label)).toBeVisible()
  await expect(page.getByTestId("team-zone")).toHaveCount(4)
  // No second editor beside the chart: nothing is open until a role is picked, and then it opens in the side panel's Details.
  await expect(inspector(page)).toHaveCount(0)
  if (test.info().project.name !== "mobile") { // on a phone the side panel is closed until something opens in it
    await page.getByTestId("tab-details").click() // the side panel opens on Ask
    await expect(page.getByTestId("detail-empty")).toBeVisible()
  }
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  expect(await serious(page)).toEqual([])

  await page.getByRole("button", { name: "Treasurer, Maya Chen", exact: true }).click()
  await expect(page.getByTestId("rail").getByTestId("roles-inspector")).toBeVisible()
  await expect(inspector(page).getByRole("heading", { level: 3 })).toHaveText("Treasurer")
  await expect(inspector(page).getByLabel("Team", { exact: true })).toHaveCount(0)
  await expect(inspector(page).getByTestId("role-team")).toContainText("Finance · owns 12 steps in General event.")
  // On a phone Details is a sheet over the chart: close it before picking the next role.
  await page.keyboard.press("Escape")
  await expect(inspector(page)).toHaveCount(0)

  // Secretary moves to Marketing in Workflow › Teams: the chart's areas follow, and the Workflow canvas roster for Marketing lists Priya.
  await page.getByRole("button", { name: "Secretary, Priya Nair", exact: true }).click()
  await expect(inspector(page).getByRole("heading", { level: 3 })).toHaveText("Secretary")
  await inspector(page).getByRole("button", { name: "Change in Workflow" }).click()
  await expect(nav(page).getByRole("button", { name: "Event workflows", exact: true })).toHaveAttribute("aria-current", "page")
  await teams(page).getByLabel("Team for Secretary", { exact: true }).selectOption({ label: "Marketing" })
  await expect(teams(page).getByRole("status")).toContainText("Saved")
  expect((await read(page)).org.workflowRoleTeams!["r-sec"]).toBe("workflow-marketing")
  await page.getByRole("button", { name: /^Marketing · \d+ steps?, edit branch$/ }).first().click()
  await expect(page.locator(".wfb-roster").first()).toContainText("Priya · Secretary")
  await closeRail(page)
  await nav(page).getByRole("button", { name: "People & teams", exact: true }).click()
  const marketing = page.locator('[data-testid="team-zone"][data-team-id="workflow-marketing"]')
  const secretary = page.getByRole("button", { name: "Secretary, Priya Nair", exact: true })
  const [z, card] = [(await marketing.boundingBox())!, (await secretary.boundingBox())!]
  expect(card.x).toBeGreaterThanOrEqual(z.x); expect(card.x + card.width).toBeLessThanOrEqual(z.x + z.width + 0.5)
  expect(await serious(page)).toEqual([])
})

test("Undo after a team change in Workflow restores the role's previous team", async ({ page }) => {
  await openWorkflow(page)
  await teams(page).getByLabel("Team for Secretary", { exact: true }).selectOption({ label: "Marketing" })
  await teams(page).getByRole("status").getByRole("button", { name: "Undo" }).click()
  await expect.poll(async () => (await read(page)).org.workflowRoleTeams!["r-sec"]).toBe("workflow-operations")
  await expect(teams(page).getByRole("status")).toHaveCount(0)
  await nav(page).getByRole("button", { name: "People & teams", exact: true }).click()
  await expect(zone(page, "Operations · 25 steps")).toBeVisible()
})

test("+ Team in Workflow adds a team that can be renamed and deleted; a used team cannot be deleted", async ({ page }) => {
  await openWorkflow(page)
  const row = (id: string) => teams(page).locator(`[data-testid="workflow-team"][data-team-id="${id}"]`)
  await expect(row("workflow-finance").getByRole("button", { name: "Delete Finance" })).toBeDisabled()
  await expect(row("workflow-finance")).toContainText("Roles are in this team. Move them to another team first.")

  await teams(page).getByRole("button", { name: "+ Team", exact: true }).click()
  await expect.poll(async () => (await read(page)).org.workflowTeams!.map(t => t.name)).toEqual(["Club leadership", "Operations", "Marketing", "Finance", "New team"])
  const added = (await read(page)).org.workflowTeams!.at(-1)!.id
  await row(added).getByLabel("Team name", { exact: true }).fill("Outreach")
  await expect.poll(async () => (await read(page)).org.workflowTeams!.at(-1)!.name).toBe("Outreach")
  await expect(row(added)).toContainText("No roles yet")
  await row(added).getByRole("button", { name: "Delete Outreach" }).click()
  await expect.poll(async () => (await read(page)).org.workflowTeams!.map(t => t.name)).toEqual(["Club leadership", "Operations", "Marketing", "Finance"])
  // The Teams panel only: the Workflow canvas above it is checked by the workflow specs.
  expect(await serious(page, "[data-testid='workflow-teams']")).toEqual([])
})

test("the contact list shows each role's team, and Escape closes the role's Details", async ({ page }) => {
  const marketing = page.getByRole("button", { name: "Marketing lead, Sam Okafor", exact: true })
  await marketing.click()
  await expect(inspector(page).getByRole("heading", { level: 3 })).toHaveText("Marketing lead")
  await expect(marketing).toHaveAttribute("aria-pressed", "true")
  await inspector(page).getByLabel("Duties", { exact: true }).focus()
  await page.keyboard.press("Escape")
  await expect(inspector(page)).toHaveCount(0)
  await expect(marketing).toHaveAttribute("aria-pressed", "false")

  await page.getByRole("button", { name: "Contact list", exact: true }).click()
  await expect(page.getByRole("columnheader", { name: "Team", exact: true })).toBeVisible()
  await expect(page.getByRole("row").filter({ hasText: "Treasurer" })).toContainText("Finance")
  await expect(page.getByRole("button", { name: "Copy all emails" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Show duties for Secretary" })).toBeVisible()
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  expect(await serious(page)).toEqual([])
})

test("with the side panel open at 1440px the chart keeps the section's width and a picked role opens in Details", async ({ page }) => {
  test.skip(test.info().project.name === "mobile", "A desktop width")
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.getByTestId("rail")).toBeVisible()
  await page.getByRole("button", { name: "Treasurer, Maya Chen", exact: true }).click()
  await expect(page.getByTestId("rail").getByTestId("roles-inspector")).toBeVisible()
  const chart = (await page.getByTestId("org-chart").boundingBox())!, section = (await page.getByTestId("people-settings").boundingBox())!
  expect(chart.width).toBeGreaterThanOrEqual(section.width * 0.8)
})
