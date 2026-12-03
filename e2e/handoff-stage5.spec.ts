import { expect, test } from "@playwright/test"
import { viewAs } from "./helpers"
import { savedDemo } from "./demo-contract"
import { confirmHandover, expectStep, incomingIdOf, nameNext, openRolePage, openStep, readAll, setLearning } from "./handoffHelpers"

// The five steps in their fixed order (Juanxi 2026-11-29, docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md §1 and §5): the president
// names the next officer, the next officer reads the six documents and flips the 75 rule cards, both confirm the one-on-one, and the
// president confirms the handover. A step opens only when every earlier step is done. This replaces the stage 5 story of questions,
// read-back, shadow task and check-ins, which left the flow (their saved data still loads).
test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
})

test("five steps in order: name, read, cards, one-on-one, handover", async ({ page }) => {
  test.setTimeout(90_000) // one long story
  const ai: string[] = []
  page.on("request", r => { if (/\/api\/(chat|handbook)/.test(r.url())) ai.push(r.url()) })

  // 1. The president names the next officer; everything after waits for them.
  await openRolePage(page, "r-fin", "Treasurer")
  await expectStep(page, "name", "mine")
  for (const id of ["read", "cards", "meet", "handover"] as const) await expectStep(page, id, "locked")
  await nameNext(page, { name: "Taylor Example" })
  const taylor = await incomingIdOf(page, "r-fin")
  await expectStep(page, "read", "waiting")
  await expect(page.locator("main")).toContainText("Maya Chen")
  await expect(page.locator("main")).toContainText("Taylor Example")

  // 2. Taylor reads the six documents on the page; the cards stay locked until then.
  await viewAs(page, taylor)
  await expectStep(page, "read", "mine")
  await expectStep(page, "cards", "locked")
  await readAll(page)
  await expectStep(page, "cards", "mine")

  // 3. The cards: one "Know it" on the page counts, then the rest of the 75 come from saved progress.
  const cards = await openStep(page, "cards")
  await expect(cards.getByTestId("learn-cards-count")).toHaveText("0 of 75 cards known")
  await cards.getByTestId("chapter-c1").click()
  const deck = page.getByTestId("card-deck")
  await deck.getByTestId("deck-card").click()
  await deck.getByRole("button", { name: "Know it", exact: true }).click()
  await deck.getByRole("button", { name: "Close", exact: true }).first().click()
  await expect(cards.getByTestId("learn-cards-count")).toHaveText("1 of 75 cards known")
  // The president cannot mark the one-on-one before the cards are done.
  await viewAs(page, "alex")
  await expectStep(page, "meet", "locked")
  await expect(page.getByRole("button", { name: "We talked", exact: true })).toHaveCount(0)
  await setLearning(page, taylor)
  await expectStep(page, "cards", "done")

  // 4. The president plans the day (optional) and marks "We talked"; Taylor confirms.
  const meeting = await openStep(page, "meet")
  const today = (await savedDemo(page)).today
  await meeting.getByLabel("Plan a day (optional)").fill(today)
  await meeting.getByRole("button", { name: "Plan", exact: true }).click()
  await expect(meeting).toContainText("Planned for")
  await meeting.getByRole("button", { name: "We talked", exact: true }).click()
  await expectStep(page, "meet", "waiting")
  await expectStep(page, "handover", "locked")
  await viewAs(page, taylor)
  await (await openStep(page, "meet")).getByRole("button", { name: "Confirm", exact: true }).click()
  await expectStep(page, "meet", "done")
  const record = (await savedDemo(page)).handoffRoles.find(r => r.roleId === "r-fin")!
  expect(record.meeting).toEqual({ on: today, presidentOn: today, incomingOn: today })

  // 5. Only the president confirms the handover. Afterwards both see it handed over, and Taylor's page stays on step 5, done.
  await expectStep(page, "handover", "waiting")
  await viewAs(page, "alex")
  await expectStep(page, "handover", "mine")
  await confirmHandover(page)
  await expect(page.locator("main")).toContainText("Handed over to Taylor Example on")
  await viewAs(page, taylor)
  await openRolePage(page, "r-fin", "Treasurer")
  await expectStep(page, "handover", "done")
  await expect(await openStep(page, "handover")).toBeVisible()

  // The activity record keeps the new step facts, IDs only; no step called the AI.
  const steps = (await savedDemo(page)).activity!.filter(a => a.kind === "handoff.step" && a.facts?.roleId === "r-fin").map(a => a.facts!.step)
  expect(steps).toEqual(expect.arrayContaining(["named", "met", "completed"]))
  expect(ai).toEqual([])
})
