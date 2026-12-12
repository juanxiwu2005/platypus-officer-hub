import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, noOverflow, viewAs } from "./helpers"
import { savedDemo } from "./demo-contract"
import type { DemoState } from "../src/data/types"

// Settings overhaul ③B (Juanxi, 2026-12-02): every current officer reads club Settings; sections they cannot change say who manages them.
// My preferences shows only what applies: an incoming officer reads it with one note and is never told "Saved".
const serious = async (page: Page, include: string) => (await new AxeBuilder({ page }).include(include).withTags(["wcag2a", "wcag2aa"]).analyze()).violations
  .filter(v => v.impact === "serious" || v.impact === "critical").map(v => v.id)
async function rewrite(page: Page, fn: (s: DemoState) => DemoState) {
  const s = fn(await savedDemo(page))
  await page.evaluate(next => localStorage.setItem("platypus.v1.demo", JSON.stringify(next)), s)
  await page.reload()
}
// A next officer named for the Treasurer handoff who has not taken the role yet (as in fb-05-create.spec.ts).
const withIncoming = (s: DemoState): DemoState => ({ ...s, handoffRoles: s.handoffRoles.map(h => h.roleId === "r-fin" ? { ...h, incomingId: "riley" } : h), people: [...s.people, { ...s.people.find(p => p.id === "maya")!, id: "riley", name: "Riley Example", email: "riley.example@example.org", incomingFor: "r-fin" }] })
const nav = (page: Page) => page.getByRole("navigation", { name: "Settings sections" })

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline role views" } }))
})

test("switching from the president to a regular officer keeps the mounted chart interactive and read-only", async ({ page }) => {
  await page.goto("/#/settings?tab=people")
  await closeRail(page)
  const people = page.getByTestId("people-settings")
  const treasurer = people.getByRole("button", { name: "Treasurer, Maya Chen", exact: true })
  await expect(treasurer).toBeVisible()
  await expect(people.getByTestId("invite-officers")).toBeVisible()
  await viewAs(page, "sam")
  await closeRail(page)
  await expect(people.getByTestId("settings-read-only")).toHaveText("Managed by Alex Rivera (President).")
  await expect(people.getByRole("button", { name: "+ Role" })).toHaveCount(0)
  await expect(people.getByTestId("invite-officers")).toHaveCount(0)
  // The chart can still be explored: the role opens in Details as text, with no field to change.
  await treasurer.click()
  const inspector = page.getByTestId("rail").getByTestId("roles-inspector")
  await expect(inspector.getByRole("heading", { level: 3 })).toHaveText("Treasurer")
  await expect(inspector).toContainText("maya.chen@example.org")
  await expect(inspector.getByRole("textbox")).toHaveCount(0)
  await expect(inspector.getByRole("combobox")).toHaveCount(0)
  // On a phone Details is a sheet over the page: close it to get back to the chart.
  await page.keyboard.press("Escape")
  await expect(inspector).toHaveCount(0)
  await expect(people.getByRole("button", { name: "Edit roles" })).toHaveCount(0)
  const directory = people.getByTestId("officer-directory")
  await expect(directory.getByRole("row").filter({ hasText: "Treasurer" })).toContainText("Finance")
  expect(await noOverflow(page)).toBeLessThanOrEqual(1)
  expect(await serious(page, "[data-testid='people-settings']")).toEqual([])
  // Permissions is read-only too; its table still links to where each right is set.
  await nav(page).getByRole("button", { name: "Permissions", exact: true }).click()
  const permissions = page.getByTestId("permissions-settings")
  await expect(permissions.getByTestId("settings-read-only")).toHaveText("Only the president (Alex Rivera) can change permissions.")
  await expect(permissions.getByRole("checkbox", { name: /^Treasurer: Events/ })).toBeDisabled()
  await expect(permissions.getByTestId("capability-club").getByRole("link", { name: "People & teams" })).toBeVisible()
  await nav(page).getByRole("button", { name: "People & teams", exact: true }).click()
  await viewAs(page, "alex")
  await closeRail(page)
  await expect(people.getByTestId("settings-read-only")).toHaveCount(0)
  await expect(people.getByTestId("invite-officers")).toBeVisible()
  await treasurer.click()
  await expect(inspector.getByRole("textbox", { name: "Title" })).toBeEditable()
})

test("an incoming officer's My preferences is read-only with one note and never says Saved", async ({ page }) => {
  await page.goto("/#/settings")
  await rewrite(page, withIncoming)
  await viewAs(page, "riley")
  await closeRail(page)
  await nav(page).getByRole("button", { name: "My preferences", exact: true }).click()
  const mine = page.getByTestId("my-settings")
  await expect(mine.getByTestId("my-read-only")).toHaveText("You can change these after your handover.")
  await expect(mine.getByTestId("role-card")).toContainText("Incoming Treasurer · from")
  await expect(mine.getByLabel("Fictional name", { exact: true })).toBeDisabled()
  await expect(mine.getByTestId("calendar-sync")).toHaveCount(0)
  await expect(mine.getByRole("group", { name: "Schedule", exact: true })).toHaveCount(0)
  await expect(mine.getByRole("group", { name: "Reminder email", exact: true })).toHaveCount(0)
  await page.waitForTimeout(700)   // longer than the save pause: nothing may claim a save
  await expect(mine.getByText("Saved", { exact: false })).toHaveCount(0)
  await expect(mine.getByTestId("export-data")).toBeEnabled()
  expect((await savedDemo(page)).people.find(p => p.id === "riley")!.name).toBe("Riley Example")
  expect(await serious(page, "[data-testid='my-settings']")).toEqual([])
})
