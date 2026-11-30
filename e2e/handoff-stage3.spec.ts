import { expect, test } from "@playwright/test"
import { openMore, viewAs } from "./helpers"
import { savedDemo } from "./demo-contract"
import { expectStep, handOver, incomingIdOf, nameNext, openRolePage, openStep } from "./handoffHelpers"

// Handoff stage 3 (docs/HANDOFF_EXECUTION_PLAN.md §5), on the five-step role page (2026-11-29): the next officer exists before the
// handover (B3). The first-week list left the flow (contract decision 3). The sample club's roles are already in a handoff (P3-A).
test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
})

test("the next officer is named first: they can be viewed as, see their own steps, and cannot confirm the handover", async ({ page }) => {
  await openRolePage(page, "r-fin", "Treasurer")
  await nameNext(page, { name: "Taylor Example" })
  await expect(page.getByLabel("Who takes over?")).toHaveCount(0)
  const taylor = await incomingIdOf(page, "r-fin")

  // Taylor shows in View as, marked incoming; on their page step 2 is theirs and step 5 has no button for them.
  await openMore(page)
  const options = await page.getByTestId("view-as").locator("option").allTextContents()
  expect(options).toContain("Taylor Example · incoming Treasurer")
  await viewAs(page, taylor)
  await openRolePage(page, "r-fin", "Treasurer")
  await expectStep(page, "read", "mine")
  await expect(page.getByRole("button", { name: "Confirm the handover", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Change next officer" })).toHaveCount(0)

  // Settings still save with someone waiting.
  await viewAs(page, "alex")
  await page.goto("/#/settings")
  const settings = page.getByTestId("club-settings")
  await settings.getByLabel("Club name", { exact: true }).fill("Desert Founders Stage Three")
  await expect(settings.getByRole("status")).toContainText("Saved")
})

test("the handover makes the named person the officer, with one active term and no waiting mark", async ({ page }) => {
  const taylor = await handOver(page, "r-fin", { name: "Taylor Example" })
  await expect(page.getByTestId("handed-over")).toContainText("Handed over to Taylor Example")
  const s = await savedDemo(page)
  expect(s.roles.find(r => r.id === "r-fin")!.holderId).toBe(taylor)
  expect(s.people.find(p => p.id === taylor)!.incomingFor).toBeUndefined()
  expect(s.roleTerms.filter(t => t.personId === taylor && t.roleId === "r-fin" && t.status === "active")).toHaveLength(1)
  await openMore(page) // the former officer is out of the View as list
  expect(await page.getByTestId("view-as").locator("option").allTextContents()).not.toContain("Maya Chen · Treasurer")
})

test("changing the next officer removes the unused person", async ({ page }) => {
  await openRolePage(page, "r-fin", "Treasurer")
  await nameNext(page, { name: "Taylor Example" })
  const step = await openStep(page, "name")
  await step.getByRole("button", { name: "Change next officer" }).click()
  await expect(step.getByLabel("Who takes over?")).toBeVisible()
  await expectStep(page, "name", "mine")
  await openMore(page)
  expect(await page.getByTestId("view-as").locator("option").allTextContents()).not.toContain("Taylor Example · incoming Treasurer")
})

test("a club saved before role terms existed opens as it was, with nothing lost and no restore notice", async ({ page }) => {
  await page.goto("/#/handoff")
  await expect(page.getByTestId("role-handbooks")).toBeVisible()
  const before = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("platypus.v1.demo")!)
    const people = s.people.length, tasks = s.nodes.length, roles = s.roles.length
    delete s.roleTerms; s.schemaVersion = s.schemaVersion - 1
    localStorage.setItem("platypus.v1.demo", JSON.stringify(s))
    return { people, tasks, roles }
  })
  await page.reload()
  await expect(page.getByTestId("storage-banner")).toHaveCount(0)
  await expect(page.getByTestId("role-handbooks")).toBeVisible()
  // The page saves on change only; name someone so the state is written back, then read it.
  await openRolePage(page, "r-fin", "Treasurer")
  await nameNext(page, { name: "Taylor Example" })
  const after = await savedDemo(page)
  expect(after.people.length).toBe(before.people + 1) // only the person just named
  expect(after.nodes.length).toBe(before.tasks)
  expect(after.roles.length).toBe(before.roles)
  expect(after.roleTerms.filter(t => t.status === "active")).toHaveLength(before.roles)
})
