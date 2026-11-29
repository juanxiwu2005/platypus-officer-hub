import { expect, test, type Page } from "@playwright/test"
import { openMore, viewAs } from "./helpers"
import { nameNext, openRole, step, treasurerApproved } from "./handoffHelpers"

// Handoff stage 1 (docs/HANDOFF_EXECUTION_PLAN.md §3). The sample club's handoff season is already open (P3-A).
test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
  await page.route("**/api/handbook/draft", r => r.fulfill({ json: { entries: [{ sourceId: "interview:r-fin:1" }], model: "mock", provider: "mock", source: "ai" } }))
})

/** Treasurer: Alex names the next officer, drafts, Maya confirms, Alex approves and finishes. Leaves the viewer on Alex (the president). */
async function handOverTreasurer(page: Page) {
  const role = await openRole(page, "Treasurer")
  await nameNext(role, "Incoming Treasurer (example)")
  await treasurerApproved(page, role)
  await role.getByRole("button", { name: "Finish role handoff" }).click()
  await expect(role).toContainText("Handed to Incoming Treasurer (example)")
}

test("after a role handoff, Settings still save and the former officer leaves the View as list", async ({ page }) => {
  await handOverTreasurer(page)
  await openMore(page)
  const options = await page.getByTestId("view-as").locator("option").allTextContents()
  expect(options.some(o => o.startsWith("Incoming Treasurer (example)"))).toBe(true)
  expect(options.some(o => o.startsWith("Maya"))).toBe(false)
  await page.keyboard.press("Escape")

  await page.goto("/#/settings")
  const settings = page.getByTestId("club-settings")
  await settings.getByLabel("Club name", { exact: true }).fill("Desert Founders Renamed")
  await expect(settings.getByRole("status")).toContainText("Saved")
  await page.reload()
  await expect(page.getByTestId("club-settings").getByLabel("Club name", { exact: true })).toHaveValue("Desert Founders Renamed")
})

test("a role added in Settings during the season gets its own handbook card", async ({ page }) => {
  await page.goto("/#/settings")
  await page.getByRole("button", { name: "Roles & teams", exact: true }).click()
  const settings = page.getByTestId("club-settings")
  await settings.getByRole("button", { name: "Contact list", exact: true }).click()
  await settings.getByRole("button", { name: "Edit roles", exact: true }).click()
  await settings.getByRole("button", { name: "Add role", exact: true }).click()
  await settings.getByLabel("Role title", { exact: true }).last().fill("Events Chair")
  await expect(settings.getByRole("status")).toContainText("Saved")
  // A role added while the sample roles are in a handoff joins it: its panel opens on step 1, and step 2 can draft at once.
  const role = await openRole(page, "Events Chair")
  await expect(role.getByRole("button", { name: /^Step 1: / })).toHaveAttribute("aria-current", "step")
  await step(role, 2)
  await expect(role.getByRole("button", { name: "Start this role's handoff" })).toHaveCount(0)
  await expect(role.getByRole("button", { name: "Draft role handbook" })).toBeVisible()
})

test("a new interview box is empty with a hint, not prefilled", async ({ page }) => {
  await page.goto("/#/handoff")
  await page.getByTestId("role-handbooks").waitFor()
  // A handoff the president starts from scratch: clear the sample handoff first.
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem("platypus.v1.demo")!); s.handoff = null; s.handoffRoles = []; localStorage.setItem("platypus.v1.demo", JSON.stringify(s)) })
  await page.reload()
  const role = await openRole(page, "Treasurer", false)
  await step(role, 2)
  await role.getByRole("button", { name: "Start this role's handoff" }).click()
  await viewAs(page, "maya") // the outgoing officer fills the gaps
  const box = role.getByLabel("Outgoing interview")
  await expect(box).toHaveValue("")
  await expect(box).toHaveAttribute("placeholder", "One point per line")
  await expect(box).toHaveAccessibleDescription("Fictional only — never paste real transcripts or participant details.")
  await expect(role.getByTestId("interview-fictional")).toBeVisible()
})
