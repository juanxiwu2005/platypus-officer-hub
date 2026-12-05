import { expect, test, type Locator, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, noOverflow, viewAs } from "./helpers"
import { savedDemo } from "./demo-contract"
import { confirmHandover, expectStep, incomingIdOf, meet, nameNext, openRolePage, openStep, setLearning, stepOf } from "./handoffHelpers"
import { getsItem, itemsForRole } from "../src/lib/checklist"
import type { DemoState, HandoverChecklistItem } from "../src/data/types"

/**
 * The club checklist inside the handover (option A, Juanxi 2026-11-30; docs/feedback-fix/HANDOVER_CHECKLIST_CONTRACT.md §4), end to
 * end on desktop and phone: the president loads the Platypus starter in Settings → People & teams → New officers and names a next officer for
 * Treasurer; the role's items are copied into the handover and show in step 4 as "Go through these together"; the president and
 * the next officer each tick items; the board shows "Club n/m"; step 5 reminds but never blocks; after the handover the list is its
 * own section and still tickable; the outgoing officer never sees a checkbox. Fictional seed club only; no AI call.
 */
const ROLE = "r-fin"
test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline handover checklist" } }))
})

const serious = async (page: Page) => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations
  .filter(v => v.impact === "serious" || v.impact === "critical").map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).slice(0, 3).join(" ; ")}`)
const record = async (page: Page) => (await savedDemo(page)).handoffRoles.find(r => r.roleId === ROLE)
const listOf = async (page: Page): Promise<HandoverChecklistItem[]> => (await record(page))?.checklist ?? []

/** Settings → People & teams → New officers, as the president: start from the Platypus starter and wait until it is saved. Returns Treasurer's titles. */
async function loadStarter(page: Page): Promise<string[]> {
  await page.goto("/#/settings?tab=people&view=officers")
  await closeRail(page)
  await page.getByRole("button", { name: "Use the Platypus starter", exact: true }).click()
  await expect.poll(async () => (await savedDemo(page)).org.onboardingChecklist?.modules.length ?? 0).toBeGreaterThan(0)
  const s: DemoState = await savedDemo(page)
  const titles = itemsForRole(s.org.onboardingChecklist!, ROLE).map(x => x.item.title)
  expect(titles.length).toBeGreaterThan(3)
  return titles
}
/** The checklist block, which lives in step 4 (open, done, and after the handover). */
const block = (page: Page) => stepOf(page, "meet").getByTestId("club-checklist")

/** `upper` ends above where `lower` starts (document order on screen, both visible). */
async function expectAbove(upper: Locator, lower: Locator) {
  const [a, b] = [await upper.boundingBox(), await lower.boundingBox()]
  expect(a && b, "both are on screen").toBeTruthy()
  expect(a!.y + a!.height).toBeLessThanOrEqual(b!.y)
}

/** The row's checkbox, title and when label sit on one line, left to right. */
async function expectOneLine(row: Locator) {
  const [box, title, when] = await Promise.all([row.getByRole("checkbox"), row.locator(".hc-title"), row.locator(".hc-when")].map(l => l.boundingBox()))
  expect(box && title && when, "checkbox, title and when label are on screen").toBeTruthy()
  for (const x of [title!, when!]) expect(Math.abs((x.y + x.height / 2) - (box!.y + box!.height / 2))).toBeLessThan(box!.height)
  expect(box!.x + box!.width).toBeLessThanOrEqual(title!.x)
  expect(title!.x + title!.width).toBeLessThanOrEqual(when!.x)
}

async function noSidewaysScroll(page: Page) {
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  const size = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: size.height })
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  await page.setViewportSize(size)
}

test("the club checklist from Settings → New officers, through step 4, the board, step 5 and after the handover", async ({ page }) => {
  test.setTimeout(150_000)
  await page.goto("/#/handoff")
  const titles = await loadStarter(page)
  const total = titles.length

  // Naming copies the role's items into the handover (none ticked).
  await openRolePage(page, ROLE, "Treasurer")
  await nameNext(page, { name: "Taylor Example" })
  const taylor = await incomingIdOf(page, ROLE)
  await expect.poll(async () => (await listOf(page)).map(i => i.title)).toEqual(titles)
  expect((await listOf(page)).every(i => !i.doneOn)).toBe(true)

  // Steps 2–3 from saved progress; step 4 is next. The president sees the list (the talk's outline) between the planned day and
  // "We talked", and ticks the first item.
  await setLearning(page, taylor)
  await closeRail(page)
  await expectStep(page, "meet", "mine")
  const step4 = await openStep(page, "meet")
  const talked = step4.getByRole("button", { name: "We talked", exact: true })
  await expect(talked).toBeVisible()
  await expect(block(page).getByRole("heading", { name: "Go through these together" })).toBeVisible()
  await expect(block(page).getByTestId("club-checklist-count")).toHaveText(`0 of ${total}`)
  await expect(block(page).getByRole("checkbox")).toHaveCount(total)
  await expectAbove(step4.getByTestId("meet-status"), block(page))
  await expectAbove(step4.getByLabel("Plan a day (optional)"), block(page))
  await expectAbove(block(page), talked)
  // Each row is one line: the checkbox, its title and its when label side by side (inside the lead's form, a form-field label
  // rule once stacked them).
  await expectOneLine(block(page).locator(".hc-item").first())
  expect(await serious(page)).toEqual([])
  await noSidewaysScroll(page)
  await block(page).getByRole("checkbox", { name: titles[0], exact: true }).check()
  await expect(block(page).getByTestId("club-checklist-count")).toHaveText(`1 of ${total}`)
  const today = (await savedDemo(page)).today
  await expect.poll(async () => (await listOf(page))[0]).toMatchObject({ doneOn: today, doneBy: "alex" })

  // The outgoing officer sees no checkbox and no list.
  await viewAs(page, "maya")
  await expect(page.getByTestId("outgoing-note")).toBeVisible()
  await expect(page.getByRole("checkbox")).toHaveCount(0)
  await expect(page.getByTestId("club-checklist")).toHaveCount(0)

  // The next officer sees the president's tick between their status line and Confirm, and ticks the second item.
  await viewAs(page, taylor)
  const theirs = await openStep(page, "meet")
  await expect(theirs.getByTestId("learn-meet-confirm")).toBeVisible()
  await expectAbove(theirs.getByTestId("learn-meet-state"), block(page))
  await expectAbove(block(page), theirs.getByTestId("learn-meet-confirm"))
  await expect(block(page).getByRole("checkbox", { name: titles[0], exact: true })).toBeChecked()
  await block(page).getByRole("checkbox", { name: titles[1], exact: true }).check()
  await expect(block(page).getByTestId("club-checklist-count")).toHaveText(`2 of ${total}`)
  await expect.poll(async () => (await listOf(page))[1]).toMatchObject({ doneOn: today, doneBy: taylor })

  // The board: "Club 2/n" on Treasurer's row for the president.
  await viewAs(page, "alex")
  await page.goto("/#/handoff")
  // The board keeps the role page's scroll position; start from the top so no row sits under the sticky top bar.
  await page.evaluate(() => window.scrollTo(0, 0))
  await closeRail(page)
  const count = page.getByTestId(`hand-row-${ROLE}`).getByTestId("hand-club")
  await expect(count).toHaveText(`Club 2/${total}`)
  await expect(page.getByRole("img", { name: `2 of ${total} club items ticked` })).toBeVisible()
  await expect(page.getByTestId("hand-club")).toHaveCount(1)
  expect(await serious(page)).toEqual([])
  await noSidewaysScroll(page)

  // Step 4 done: the list stays in step 4 (reopen it), with no separate section. Step 5 reminds that items are open.
  await openRolePage(page, ROLE, "Treasurer")
  await meet(page, "alex", taylor)
  await openStep(page, "meet")
  await expect(block(page).getByTestId("club-checklist-count")).toHaveText(`2 of ${total}`)
  await expect(page.getByTestId("club-checklist-section")).toHaveCount(0)
  const step5 = await openStep(page, "handover")
  await expect(step5.getByTestId("club-checklist-open")).toHaveText(`${total - 2} club items are not ticked yet.`)
  await expect(step5.getByRole("button", { name: "Confirm the handover", exact: true })).toBeEnabled()
  await expect(step5.getByTestId("handover-blockers")).toHaveCount(0)
  await confirmHandover(page)
  await expect(page.getByTestId("handed-over")).toContainText("Handed over to Taylor Example")

  // After the handover both still tick, in step 4.
  await openStep(page, "meet")
  await expect(block(page).getByTestId("club-checklist-count")).toHaveText(`2 of ${total}`)
  await block(page).getByRole("checkbox", { name: titles[2], exact: true }).check()
  await expect(block(page).getByTestId("club-checklist-count")).toHaveText(`3 of ${total}`)
  await viewAs(page, taylor)
  await openRolePage(page, ROLE, "Treasurer")
  await openStep(page, "meet")
  await block(page).getByRole("checkbox", { name: titles[3], exact: true }).check()
  await block(page).getByRole("checkbox", { name: titles[0], exact: true }).uncheck()
  await expect(block(page).getByTestId("club-checklist-count")).toHaveText(`3 of ${total}`)
  await expect.poll(async () => (await listOf(page)).map(i => !!i.doneOn).slice(0, 4)).toEqual([false, true, true, true])
  expect(await serious(page)).toEqual([])
  await noSidewaysScroll(page)

  // The board keeps the count after the handover while items are open.
  await viewAs(page, "alex")
  await page.goto("/#/handoff")
  await expect(page.getByTestId(`hand-row-${ROLE}`).getByTestId("hand-club")).toHaveText(`Club 3/${total}`)
})

test("a handover named before the template: step 4 shows the role's template items live, and the first tick saves them", async ({ page }) => {
  test.setTimeout(90_000)
  await openRolePage(page, ROLE, "Treasurer")
  await nameNext(page, { name: "Taylor Example" })
  const taylor = await incomingIdOf(page, ROLE)
  expect((await record(page))?.checklist).toBeUndefined()

  // No template yet: one line pointing to Settings → New officers; the next officer sees nothing.
  await setLearning(page, taylor)
  await closeRail(page)
  const step4 = await openStep(page, "meet")
  const line = step4.getByTestId("club-checklist-setup")
  await expect(line).toHaveText("Set up a club checklist in Settings → New officers.")
  await viewAs(page, taylor)
  await openStep(page, "meet")
  await expect(page.getByTestId("club-checklist-setup")).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Add the club checklist" })).toHaveCount(0)

  // The link opens People & teams on the New officers view; after the starter, the president adds the list to the handover.
  await viewAs(page, "alex")
  await openStep(page, "meet")
  await stepOf(page, "meet").getByRole("link", { name: "Settings → New officers" }).click()
  await expect(page).toHaveURL(/#\/settings\?tab=people&view=officers/)
  await expect(page.getByTestId("new-officers")).toBeVisible()
  const titles = await loadStarter(page)
  await openRolePage(page, ROLE, "Treasurer")
  await openStep(page, "meet")
  await expect(block(page).getByTestId("club-checklist-count")).toHaveText(`0 of ${titles.length}`)
  await expect(page.getByRole("button", { name: "Add the club checklist" })).toHaveCount(0)
  expect((await record(page))?.checklist).toBeUndefined()
  await block(page).getByRole("checkbox", { name: titles[0], exact: true }).check()
  await expect(block(page).getByTestId("club-checklist-count")).toHaveText(`1 of ${titles.length}`)
  await expect.poll(async () => (await listOf(page)).map(i => i.title)).toEqual(titles)
  // The next officer sees the same list in their step 4.
  await viewAs(page, taylor)
  await openStep(page, "meet")
  await expect(block(page).getByTestId("club-checklist-count")).toHaveText(`1 of ${titles.length}`)
})

test("New officers never changes an open handover's copy silently: Update Taylor's copy too does it, with Undo (DECISIONS §11.18)", async ({ page }) => {
  await page.goto("/#/handoff")
  const titles = await loadStarter(page)
  await openRolePage(page, ROLE, "Treasurer")
  await nameNext(page, { name: "Taylor Example" })
  await expect.poll(async () => (await listOf(page)).map(i => i.title)).toEqual(titles)

  await page.goto("/#/settings?tab=people&view=officers")
  await closeRail(page)
  const note = page.getByTestId("onboarding-copy-note")
  await expect(note).toHaveCount(1)
  await expect(note).toHaveText("Taylor Example's handover (Treasurer) already has its own copy. Changes here apply to the next person you name.")
  const update = note.getByRole("button", { name: "Update Taylor's copy too", exact: true })
  await expect(update).toHaveCount(0)

  // Give Treasurer one more item: the template changes, the handover's copy does not.
  const s: DemoState = await savedDemo(page)
  const missing = s.org.onboardingChecklist!.modules.flatMap(m => m.items).find(i => !getsItem(i, ROLE))!
  // On a phone the matrix shows one role at a time (DECISIONS §8a): pick Treasurer first.
  if (test.info().project.name === "mobile") await page.getByTestId("onboarding-role-pick").selectOption(ROLE)
  await page.getByRole("checkbox", { name: `Treasurer gets ${missing.title}`, exact: true }).check()
  await expect(note).toContainText("1 change not in that copy.")
  expect((await listOf(page)).map(i => i.title)).toEqual(titles)

  await update.click()
  await expect.poll(async () => (await listOf(page)).map(i => i.title)).toContain(missing.title)
  await expect(page.getByTestId("onboarding-status")).toContainText(`Taylor Example's handover now has ${titles.length + 1} items`)
  await expect(update).toHaveCount(0)
  await page.getByTestId("onboarding-status").getByRole("button", { name: "Undo", exact: true }).click()
  await expect.poll(async () => (await listOf(page)).map(i => i.title)).toEqual(titles)
  await expect(update).toBeVisible()
})
