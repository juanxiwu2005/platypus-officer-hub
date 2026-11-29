import { expect, test } from "@playwright/test"
import { openMore, viewAs } from "./helpers"
import { expectStep, handOver, nameNext, openRoleFromBoard, openRolePage, setLearning, incomingIdOf } from "./handoffHelpers"

// Handoff stage 1 (docs/HANDOFF_EXECUTION_PLAN.md §3), on the five-step role page (2026-11-29,
// docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md). The sample club's roles are already in a handoff (P3-A).
// DRAFTED BY W4 BEFORE INTEGRATION: these tests pass only once W1 (reducer), W2 (learn steps) and W3 (role page) are merged.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
  // No step calls the AI; a handbook draft request would be a regression.
  await page.route("**/api/handbook/draft", r => r.fulfill({ status: 500, json: { error: "not_expected" } }))
})

test("after a role handover, Settings still save and the former officer leaves the View as list", async ({ page }) => {
  const drafts: string[] = []
  page.on("request", r => { if (r.url().includes("/api/handbook/draft")) drafts.push(r.url()) })
  await handOver(page, "r-fin", { name: "Incoming Treasurer (example)" })
  await expect(page.locator("main")).toContainText("Handed over to Incoming Treasurer (example)")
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
  expect(drafts).toEqual([])
})

test("a role added in Settings during the season is on the board, and its page opens on step 1 with the rest locked", async ({ page }) => {
  await page.goto("/#/settings")
  await page.getByRole("button", { name: "Roles & teams", exact: true }).click()
  const settings = page.getByTestId("club-settings")
  await settings.getByRole("button", { name: "Contact list", exact: true }).click()
  await settings.getByRole("button", { name: "Edit roles", exact: true }).click()
  await settings.getByRole("button", { name: "Add role", exact: true }).click()
  await settings.getByLabel("Role title", { exact: true }).last().fill("Events Chair")
  await expect(settings.getByRole("status")).toContainText("Saved")
  await openRoleFromBoard(page, "Events Chair")
  await expectStep(page, "name", "mine")
  for (const id of ["read", "cards", "meet", "handover"] as const) await expectStep(page, id, "locked")
})

test("the outgoing officer sees one line, nothing to do, and a link to leave tips in Playbook", async ({ page }) => {
  await openRolePage(page, "r-fin", "Treasurer")
  await nameNext(page, { name: "Taylor Example" })
  const taylor = await incomingIdOf(page, "r-fin")
  await setLearning(page, taylor, { cards: 0 }) // read 6 of 6; on step 3
  await viewAs(page, "maya")
  await expect(page.locator("main")).toContainText("Taylor is on step 3 of 5. Nothing for you to do.")
  for (const id of ["name", "read", "cards", "meet", "handover"] as const) await expect(page.getByTestId(`handover-step-${id}`)).not.toHaveAttribute("data-state", "mine")
  await page.getByRole("link", { name: "Leave tips in Playbook" }).click()
  await expect(page).toHaveURL(/#\/playbook/)
})
