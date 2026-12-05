import { expect, test } from "@playwright/test"
import { savedDemo } from "./demo-contract"
import { confirmHandover, expectStep, incomingIdOf, meet, nameNext, openRolePage, openStep, rewriteDemo, setLearning } from "./handoffHelpers"

// Handoff stage 2 (docs/HANDOFF_EXECUTION_PLAN.md §4), on the five-step role page (2026-11-29,
// docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md §4). The sample club's roles are already in a handoff (P3-A).
test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
})

type Node = { id: string; title: string; ownerId: string | null; status: string }

test("a club member takes the role over: the old role is open, the person is not duplicated, and tasks move without a claim", async ({ page }) => {
  await openRolePage(page, "r-fin", "Treasurer")
  const before = (await savedDemo(page)).nodes.filter((n: Node) => n.ownerId === "maya" && n.status !== "done") as Node[]
  expect(before.length).toBeGreaterThan(0)
  const step = await openStep(page, "name")
  await step.getByLabel("Who takes over?").selectOption({ label: "Sam Okafor · Marketing lead" })
  await expect(step).toContainText("Marketing lead will be open until someone takes it.")
  await expect(step.getByLabel("Their name")).toHaveCount(0)
  await step.getByRole("button", { name: "Name", exact: true }).click()
  await expectStep(page, "name", "done")
  expect(await incomingIdOf(page, "r-fin")).toBe("sam")
  await setLearning(page, "sam")
  await meet(page, "alex", "sam")
  // Step 5 lists the tasks that will move.
  await expect(await openStep(page, "handover")).toContainText(before[0].title)
  await confirmHandover(page)
  await expect(page.locator("main")).toContainText("Handed over to Sam Okafor")

  const state = await savedDemo(page)
  expect(state.people.filter((p: { name: string }) => p.name === "Sam Okafor")).toHaveLength(1)
  expect(state.roles.find((r: { id: string }) => r.id === "r-fin")!.holderId).toBe("sam")
  expect(state.roles.find((r: { id: string }) => r.id === "r-mkt")!.holderId).toBeNull()
  // Decision 8 (supersedes D-2a): every open task is Sam's; Not claimed became To do, every other status stayed.
  for (const old of before) {
    const now = state.nodes.find((n: Node) => n.id === old.id)! as Node
    expect(now.ownerId, old.id).toBe("sam")
    expect(now.status, old.id).toBe(old.status === "unclaimed" ? "accepted" : old.status)
  }
  expect(state.nodes.filter((n: Node) => n.ownerId === "sam" && n.status === "unclaimed")).toHaveLength(0)
  await page.goto("/#/settings?tab=club")
  const settings = page.getByTestId("club-settings")
  await settings.getByLabel("Club name", { exact: true }).fill("Desert Founders Stage Two")
  await expect(settings.getByRole("status")).toContainText("Saved")
})

// Leaving a role open is a separate lead action with no step gates (contract §4): "Leave the role open", then "Leave it open".
test("a role can be left open, and then handed to someone later", async ({ page }) => {
  await openRolePage(page, "r-fin", "Treasurer")
  const step = await openStep(page, "name")
  await step.getByRole("button", { name: "Leave the role open", exact: true }).click()
  await expect(step).toContainText("Treasurer will have no officer, and its open tasks will have no owner.")
  await step.getByRole("button", { name: "Leave it open", exact: true }).click()
  await expect(page.getByTestId("handed-over")).toHaveText(/^Left open/)
  expect((await savedDemo(page)).roles.find((r: { id: string }) => r.id === "r-fin")!.holderId).toBeNull()
  // Later the president names someone on step 1; that opens a new round. A role nobody holds cannot be "left open" again.
  const again = await openStep(page, "name")
  await expect(again.getByLabel("Who takes over?")).toBeVisible()
  await expect(again.getByRole("button", { name: "Leave the role open" })).toHaveCount(0)
  await nameNext(page, { name: "Riley Example" })
  await expectStep(page, "read", "waiting")
  await expect(page.getByTestId("handed-over")).toHaveCount(0)
  const record = (await savedDemo(page)).handoffRoles.find((r: { roleId: string }) => r.roleId === "r-fin")!
  expect(record.completed).toBe(false)
})

test("one role can be handed over without a club-wide season: naming creates that role's record and no other", async ({ page }) => {
  await page.goto("/#/handoff")
  await rewriteDemo(page, s => ({ ...s, handoff: null, handoffRoles: [] }))
  await expect(page.getByRole("button", { name: "Start handoff season" })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Save dates" })).toHaveCount(0)
  await openRolePage(page, "r-fin", "Treasurer")
  await expectStep(page, "name", "mine")
  await expect(page.getByRole("button", { name: "Start this role's handoff" })).toHaveCount(0)
  await nameNext(page, { name: "Incoming Treasurer (example)" })
  await expect(page.getByLabel("Role handoff starts")).toHaveCount(0)
  const roles = (await savedDemo(page)).handoffRoles.map((r: { roleId: string }) => r.roleId)
  expect(roles).toEqual(["r-fin"])
  await expectStep(page, "read", "waiting")
})
