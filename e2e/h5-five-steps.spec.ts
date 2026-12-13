import { expect, test, type Page } from "@playwright/test"
import { closeRail, viewAs } from "./helpers"
import { savedDemo } from "./demo-contract"
import { confirmHandover, expectStep, incomingIdOf, nameNext, openRolePage, openStep, readAll, REQUIRED_CARD_IDS, rewriteDemo, setLearning, stepOf } from "./handoffHelpers"
import type { DemoState } from "../src/data/types"

/**
 * H5: the five-step handover end to end, as each person in it, on desktop and phone (docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md).
 * The president names a new person; the next officer finds the handover on their home page, reads the six documents, and knows the
 * 75 required rule cards (74 from saved progress to keep it fast, the last one flipped in the deck); the president plans a day and
 * marks "We talked"; the next officer confirms; the president confirms the handover. No step calls the AI.
 */
test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
})

type Task = { id: string; ownerId: string | null; status: string }
const outgoingNote = (page: Page) => page.getByTestId("outgoing-note")

test("the whole handover, as the president, the next officer and the outgoing officer", async ({ page }) => {
  test.setTimeout(120_000)
  const ai: string[] = []
  page.on("request", r => { if (/\/api\/(chat|handbook)/.test(r.url())) ai.push(r.url()) })

  // 1. The president names a new person. The outgoing officer is told there is nothing for her to do.
  // One of Maya's open tasks is assigned to her but Not claimed yet, so the move from Not claimed to To do is seen.
  await page.goto("/#/handoff")
  await rewriteDemo(page, (s: DemoState) => {
    const id = s.nodes.find(n => n.ownerId === "maya" && n.status !== "done")!.id
    return { ...s, nodes: s.nodes.map(n => n.id === id ? { ...n, status: "unclaimed" as const, acceptedOn: null } : n) }
  })
  await openRolePage(page, "r-fin", "Treasurer")
  const before = ((await savedDemo(page)).nodes as Task[]).filter(n => n.ownerId === "maya" && n.status !== "done")
  expect(before.some(n => n.status === "unclaimed")).toBe(true)
  await nameNext(page, { name: "Taylor Example" })
  const taylor = await incomingIdOf(page, "r-fin")
  await viewAs(page, "maya")
  await expect(outgoingNote(page)).toContainText("Taylor is on step 2 of 5.")
  await expect(page.getByRole("button", { name: "We talked" })).toHaveCount(0)

  // 2. The next officer finds the handover on their home page and reads the six documents.
  await viewAs(page, taylor)
  await page.goto("/#/")
  const card = page.getByTestId("handover-home-card")
  await expect(card).toContainText("You are taking over Treasurer · Step 2 of 5")
  await card.getByRole("link", { name: "Continue your Treasurer handover" }).click()
  await expect(page).toHaveURL(/#\/handoff\/r-fin$/)
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Treasurer handover")
  await closeRail(page)
  await expectStep(page, "read", "mine")
  await readAll(page)

  // 3. The cards: 74 from saved progress, the last one flipped and known in the deck.
  await setLearning(page, taylor, { cards: REQUIRED_CARD_IDS.length - 1 })
  await closeRail(page)
  const cards = await openStep(page, "cards")
  await expect(cards.getByTestId("learn-cards-count")).toHaveText("74 of 75 cards known")
  await cards.getByTestId(`chapter-${REQUIRED_CARD_IDS[REQUIRED_CARD_IDS.length - 1].slice(0, 2)}`).click()
  const deck = page.getByTestId("card-deck")
  await deck.getByTestId("deck-card").click()
  await deck.getByRole("button", { name: "Know it", exact: true }).click()
  // The 75th card finishes step 3: the page moves on to the one-on-one, and the deck closes with the step.
  await expectStep(page, "cards", "done")
  await expect(deck).toHaveCount(0)
  expect((await savedDemo(page)).learning![taylor].known).toHaveLength(REQUIRED_CARD_IDS.length)
  await expectStep(page, "meet", "waiting") // the president marks it first
  await expect(page.getByTestId("learn-meet-confirm")).toBeDisabled()

  // 4. The president plans a day and marks "We talked"; the next officer confirms.
  await viewAs(page, "alex")
  await expectStep(page, "meet", "mine")
  const meet = await openStep(page, "meet")
  const today = (await savedDemo(page)).today
  await meet.getByLabel("Plan a day (optional)").fill(today)
  await meet.getByRole("button", { name: "Plan", exact: true }).click()
  await expect(meet).toContainText("Planned for")
  await meet.getByRole("button", { name: "We talked", exact: true }).click()
  await expectStep(page, "meet", "waiting")
  await viewAs(page, "maya")
  await expect(outgoingNote(page)).toContainText("Taylor is on step 4 of 5.")
  await viewAs(page, taylor)
  await (await openStep(page, "meet")).getByRole("button", { name: "Confirm", exact: true }).click()
  await expectStep(page, "meet", "done")
  await expectStep(page, "handover", "waiting")
  await expect(page.getByRole("button", { name: "Confirm the handover", exact: true })).toHaveCount(0)

  // 5. The president sees what moves and confirms the handover.
  await viewAs(page, "alex")
  const step5 = await openStep(page, "handover")
  // The count of every moving task, the first five by name, then "and N more" (H5 review, finding 10).
  await expect(step5.getByText(`${before.length} open tasks move from Maya to Taylor`)).toBeVisible()
  await expect(step5.getByTestId("tasks-that-move").locator("li")).toHaveCount(Math.min(5, before.length))
  if (before.length > 5) await expect(step5.getByTestId("tasks-that-move-more")).toHaveText(`and ${before.length - 5} more`)
  await step5.getByRole("button", { name: "Confirm the handover", exact: true }).click()
  await expectStep(page, "handover", "done")
  await expect(page.getByTestId("handed-over")).toContainText("Handed over to Taylor Example on")

  // The tasks are Taylor's at once: Not claimed became To do, every other status stayed.
  const after = await savedDemo(page)
  for (const old of before) {
    const now = (after.nodes as Task[]).find(n => n.id === old.id)!
    expect(now.ownerId, old.id).toBe(taylor)
    expect(now.status, old.id).toBe(old.status === "unclaimed" ? "accepted" : old.status)
  }
  expect(after.roles.find(r => r.id === "r-fin")!.holderId).toBe(taylor)
  expect(after.people.find(p => p.id === "maya")!.leftOn).toBe(today)

  // Taylor's page shows every step done and stays on step 5; the home card is gone; the board says it was handed over.
  await viewAs(page, taylor)
  await openRolePage(page, "r-fin", "Treasurer")
  for (const id of ["name", "read", "cards", "meet", "handover"] as const) await expectStep(page, id, "done")
  await expect(stepOf(page, "handover").getByRole("button", { name: /^Step 5: / })).toHaveAttribute("aria-expanded", "true")
  await expect(page.getByTestId("handed-over")).toContainText("Handed over to Taylor Example")
  await page.goto("/#/")
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  await expect(page.getByTestId("handover-home-card")).toHaveCount(0)
  await viewAs(page, "alex")
  await page.goto("/#/handoff")
  await expect(page.getByTestId("hand-row-r-fin").getByTestId("handoff-next")).toHaveText("Handed over")
  expect(ai).toEqual([])
})

/** The sample club with Vera Example as vice president (the sample has none). */
async function withVicePresident(page: Page) {
  await page.goto("/#/handoff")
  await rewriteDemo(page, (s: DemoState) => {
    const jordan = s.people.find(p => p.id === "jordan")!
    return { ...s, roles: [...s.roles, { id: "r-vp", displayName: "Vice President", fn: "vice_president", holderId: "vera", reportsToId: "r-pres" }], people: [...s.people, { ...jordan, id: "vera", name: "Vera Example", email: "vera.example@example.org", roleId: "r-vp" }] }
  })
}

test("the vice president cannot act on another role's handover", async ({ page }) => {
  await withVicePresident(page)
  await viewAs(page, "vera")
  await openRolePage(page, "r-fin", "Treasurer")
  await expectStep(page, "name", "waiting")
  const name = await openStep(page, "name")
  await expect(name).toContainText("Waiting on Alex to name the next officer.")
  await expect(name.getByRole("button", { name: "Name", exact: true })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Leave the role open" })).toHaveCount(0)
  // The board offers her no action on it either.
  await page.goto("/#/handoff")
  await expect(page.getByTestId("hand-row-r-fin").getByRole("link", { name: "Name…" })).toHaveCount(0)
})

test("only the president runs the President role's handover, even with a vice president (2026-12-12)", async ({ page }) => {
  test.setTimeout(90_000)
  await withVicePresident(page)
  // The vice president no longer acts for the President role: only the president may name, plan, mark and confirm it.
  await viewAs(page, "vera")
  await openRolePage(page, "r-pres", "President")
  await expectStep(page, "name", "waiting")
  await expect((await openStep(page, "name")).getByRole("button", { name: "Name", exact: true })).toHaveCount(0)
  await viewAs(page, "alex")
  await openRolePage(page, "r-pres", "President")
  await expectStep(page, "name", "mine")
  await nameNext(page, { name: "Pat Example" })
  const pat = await incomingIdOf(page, "r-pres")
  await setLearning(page, pat)
  await closeRail(page)
  await (await openStep(page, "meet")).getByRole("button", { name: "We talked", exact: true }).click()
  await viewAs(page, pat)
  await (await openStep(page, "meet")).getByRole("button", { name: "Confirm", exact: true }).click()
  await expectStep(page, "meet", "done")
  // Steps 1–4 are done. The President role no longer waits for the other roles (Juanxi 2026-11-30): the president confirms it now.
  await viewAs(page, "alex")
  await expectStep(page, "handover", "mine")
  const step5 = await openStep(page, "handover")
  await expect(step5.getByTestId("handover-blockers")).toHaveCount(0)
  await expect(step5).not.toContainText("Waiting on other roles")
  await confirmHandover(page)
  await expect.poll(async () => (await savedDemo(page)).roles.find(r => r.id === "r-pres")!.holderId).toBe(pat)
  expect((await savedDemo(page)).handoffRoles.filter(h => h.roleId !== "r-pres").every(h => !h.completed)).toBe(true)
})

test("the board stays readable beside the open side panel: the line never collapses to one letter per row", async ({ page, isMobile }) => {
  test.skip(isMobile, "the side panel is docked only on a wide screen")
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/#/handoff")
  const line = page.getByTestId("hand-row-r-fin").getByTestId("handoff-next")
  await expect(line).toBeVisible()
  const box = (await line.boundingBox())!
  expect(box.width).toBeGreaterThan(100)
  // One or two lines of text, not a column of single letters.
  expect(box.height).toBeLessThan(60)
})
