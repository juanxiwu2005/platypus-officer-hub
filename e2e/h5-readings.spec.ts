import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, noOverflow, viewAs } from "./helpers"
import { savedDemo } from "./demo-contract"
import { expectStep, incomingIdOf, keepLinksOffline, nameNext, openReading, openRolePage, openStep, readAll, stepOf } from "./handoffHelpers"
import { READING_IDS } from "../src/data/learning/readings"
import type { DemoState } from "../src/data/types"

/**
 * H5 readings (Juanxi 2026-11-30): in the handover's step 2 a document's "I read this" opens only after its link was opened, and a
 * lead edits the reading list in Settings → People & teams → New officers → Handover readings (add the club's own link, edit, reorder, remove,
 * restore the school documents, Undo). Links open new tabs that are closed at once; outside hosts are aborted, so the run stays
 * offline. Fictional seed club only; desktop and phone.
 */
test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline readings test" } }))
  await keepLinksOffline(page)
})

const readings = (page: Page) => page.getByTestId("handover-readings")
const savedList = async (page: Page) => (await savedDemo(page) as DemoState).org.handoverReadings?.map(r => r.id)
/** New officers (DECISIONS §8b, 2026-12-05): the readings sit unfolded above the checklist, marked as required before step 2. */
const openOfficers = async (page: Page) => {
  await page.goto("/#/settings?tab=people&view=officers")
  await closeRail(page)
  await expect(readings(page).getByRole("heading", { name: "Handover readings" })).toBeVisible()
  await expect(readings(page).getByTestId("handover-readings-required")).toHaveText("Required before handover step 2")
}
/** Serious issues in the editor, scanned from the top of the page (a row scrolled under the sticky top bar would count as hidden). */
async function serious(page: Page) {
  await page.evaluate(() => scrollTo(0, 0))
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="handover-readings"]').withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()
  return violations.filter(v => v.impact === "serious" || v.impact === "critical").map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).slice(0, 3).join(" ; ")}`)
}

test("I read this is disabled with 'Open it first' until the link is opened, and the opened mark is saved", async ({ page }) => {
  await openRolePage(page, "r-fin", "Treasurer")
  await nameNext(page, { name: "Taylor Example" })
  const taylor = await incomingIdOf(page, "r-fin")
  await viewAs(page, taylor)
  await closeRail(page)
  const step = await openStep(page, "read")
  const first = step.getByTestId("reading-list").locator("li").first()
  const button = first.getByRole("button", { name: /^I read this: / })
  await expect(button).toBeDisabled()
  await expect(first.getByText("Open it first")).toBeVisible()
  // The hint is the button's description, for a screen reader too.
  await expect(button).toHaveAccessibleDescription("Open it first")
  await expect(step.getByText("Open it first")).toHaveCount(READING_IDS.length)
  await openReading(page, first.getByRole("link"), "enter")
  await expect(button).toBeEnabled()
  await expect(first.getByText("Open it first")).toHaveCount(0)
  await expect.poll(async () => (await savedDemo(page) as DemoState).learning?.[taylor]?.opened).toEqual([READING_IDS[0]])
  await button.click()
  await expect(button).toHaveAttribute("aria-pressed", "true")
  await expect(step.getByTestId("learn-read-count")).toHaveText(`1 of ${READING_IDS.length} read`)
  // Saved: after a reload the second one still waits for its link, the first stays read.
  await page.reload()
  await closeRail(page)
  const again = await openStep(page, "read")
  await expect(again.getByRole("button", { name: /^I read this: /, pressed: true })).toHaveCount(1)
  await expect(again.getByTestId("reading-list").locator("li").nth(1).getByRole("button")).toBeDisabled()
  await readAll(page)
  await expectStep(page, "cards", "mine")
})

test("a lead edits the handover readings in Settings, and the next officer's step 2 follows the club's list", async ({ page }, info) => {
  test.setTimeout(90_000)
  // The old ?tab=onboarding link still lands here.
  await page.goto("/#/settings?tab=onboarding")
  await closeRail(page)
  await expect(page.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "People & teams", exact: true })).toHaveAttribute("aria-current", "page")
  await expect(page.getByRole("group", { name: "Roles view" }).getByRole("button", { name: "New officers" })).toHaveAttribute("aria-pressed", "true")
  await openOfficers(page)
  // Open from the start, with no toggle: every school document shows.
  await expect(readings(page).getByRole("button", { name: "Handover readings" })).toHaveCount(0)
  await expect(readings(page).getByTestId("handover-reading-row")).toHaveCount(READING_IDS.length)
  expect(await serious(page)).toEqual([])

  // Add the club's own handoff document.
  await readings(page).getByRole("button", { name: "Add a link" }).click()
  await expect(readings(page).getByLabel("Title", { exact: true })).toBeFocused()
  await readings(page).getByLabel("Title", { exact: true }).fill("Platypus Club handoff document")
  await readings(page).getByLabel("Link", { exact: true }).fill("http://example.org/handoff")
  await readings(page).getByRole("button", { name: "Add", exact: true }).click()
  await expect(readings(page).getByRole("alert")).toHaveText("Use a full link that starts with https://.")
  await readings(page).getByLabel("Link", { exact: true }).fill("https://example.org/handoff")
  await readings(page).getByLabel("Why read it (optional)").fill("What last year's officers wrote down.")
  await readings(page).getByLabel("Why read it (optional)").press("Enter")
  await expect.poll(() => savedList(page)).toEqual([...READING_IDS, "club-1"])
  const club = readings(page).getByTestId("handover-reading-row").last()
  await expect(club).toContainText("Club")
  await expect(club.getByRole("button", { name: "Edit: Platypus Club handoff document" })).toBeFocused()

  // Move it up by keyboard: focus stays on its Move up button.
  const up = club.getByRole("button", { name: "Move up: Platypus Club handoff document" })
  await up.focus()
  await page.keyboard.press("Enter")
  await page.keyboard.press("Enter")
  await expect.poll(() => savedList(page)).toEqual([...READING_IDS.slice(0, 4), "club-1", ...READING_IDS.slice(4)])
  await expect(readings(page).getByRole("button", { name: "Move up: Platypus Club handoff document" })).toBeFocused()

  // Remove one school document, then Undo it.
  await readings(page).getByRole("button", { name: /^Remove: Outdoor Events/ }).click()
  await expect.poll(() => savedList(page)).not.toContain("outdoor")
  await readings(page).getByTestId("handover-readings-status").getByRole("button", { name: "Undo" }).click()
  await expect.poll(() => savedList(page)).toContain("outdoor")
  await readings(page).getByRole("button", { name: /^Remove: Outdoor Events/ }).click()
  await expect.poll(() => savedList(page)).toEqual(["handbook", "eventGuidelines", "funding", "reservations", "club-1", "foodSafety"])
  // The editor never scrolls the page sideways (on a phone above all), and has no serious accessibility issue with a form open.
  expect(await noOverflow(page), info.project.name).toBeLessThanOrEqual(1)
  await readings(page).getByRole("button", { name: "Edit: Platypus Club handoff document" }).click()
  expect(await serious(page)).toEqual([])
  await readings(page).getByLabel("Title", { exact: true }).press("Escape")
  await expect(readings(page).getByTestId("handover-reading-form")).toHaveCount(0)

  // The next officer's step 2 shows the club's list: five school documents and the club's link.
  await openRolePage(page, "r-fin", "Treasurer")
  await nameNext(page, { name: "Taylor Example" })
  await viewAs(page, await incomingIdOf(page, "r-fin"))
  await closeRail(page)
  const step = await openStep(page, "read")
  await expect(step.getByTestId("learn-read-count")).toHaveText("0 of 6 read")
  await expect(step.getByRole("link", { name: "Platypus Club handoff document (opens in a new tab)" })).toHaveAttribute("href", "https://example.org/handoff")
  await expect(step).toContainText("What last year's officers wrote down.")
  await expect(step.getByRole("link", { name: /^Outdoor Events/ })).toHaveCount(0)
  await readAll(page)
  await expect(stepOf(page, "read")).toHaveAttribute("data-tone", "done")

  // Restore the school documents as the president: six readings again, and the handover's step 2 is open again for Taylor.
  await viewAs(page, "alex")
  await openOfficers(page)
  await expect(readings(page).getByTestId("handover-reading-row")).toHaveCount(READING_IDS.length)
  await expect(readings(page).getByTestId("handover-reading-row").filter({ hasText: "Platypus Club handoff document" })).toHaveCount(1)
  await readings(page).getByRole("button", { name: "Restore the school documents" }).click()
  await expect.poll(() => savedList(page)).toBeUndefined()
  await expect(readings(page).getByTestId("handover-reading-row")).toHaveCount(READING_IDS.length)
  await openRolePage(page, "r-fin", "Treasurer")
  await expectStep(page, "read", "waiting")
  await expect(stepOf(page, "read")).toContainText("5 of 6 read")
})
