import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail } from "./helpers"

// The feature tour: a short animated introduction to every feature. It opens on `?tour=1` and from "Take the tour" in the
// side navigation; it never opens by itself in an automated browser, so the other specs are not covered by a dialog.
const SLIDES = ["welcome", "reminders", "events", "tasks", "team", "playbook", "handoff", "ask", "settings", "done"]

const tour = (page: Page) => page.getByTestId("feature-tour")
const slide = (page: Page) => page.getByTestId("tour-slide")

async function openWithLink(page: Page) {
  await page.goto("/#/?tour=1")
  await expect(tour(page)).toBeVisible()
  await expect(slide(page)).toHaveAttribute("data-slide", "welcome")
}

/** "Take the tour" at the end of the side navigation; on a phone the navigation is a scrolling row, so bring it into view. */
async function replayButton(page: Page) {
  await closeRail(page)
  const button = page.getByTestId("tour-replay")
  await button.scrollIntoViewIfNeeded()
  await expect(button).toBeVisible()
  return button
}

test("a ?tour=1 link opens the tour, Next walks all ten slides in order and Get started closes it", async ({ page }) => {
  await page.goto("/#/?tour=1")
  const dialog = tour(page)
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAttribute("role", "dialog")
  await expect(dialog).toHaveAttribute("aria-modal", "true")
  const next = page.getByTestId("tour-next")
  for (const [i, id] of SLIDES.entries()) {
    await expect(slide(page)).toHaveAttribute("data-slide", id)
    await expect(page.getByTestId("tour-progress")).toHaveText(`${i + 1} of ${SLIDES.length}`)
    await expect(page.getByTestId("tour-art")).toBeAttached()
    if (i < SLIDES.length - 1) {
      await expect(next).toHaveText("Next")
      await next.click()
    }
  }
  await expect(next).toHaveText("Get started")
  await expect(page.getByTestId("tour-skip")).toHaveCount(0)
  await next.click()
  await expect(dialog).toHaveCount(0)
  await expect(page).not.toHaveURL(/tour=1/)
  expect(await page.evaluate(() => window.localStorage.getItem("platypus.v1.tour.seen"))).toBe("1")
})

test("a plain visit in an automated browser does not open the tour", async ({ page }) => {
  await page.goto("/#/")
  await page.evaluate(() => window.localStorage.clear())
  await page.reload()
  await expect(page.locator("main h1")).toBeVisible()
  // Give a late effect time to open it, then check it never did.
  await page.waitForTimeout(500)
  await expect(tour(page)).toHaveCount(0)
  await expect(page.getByTestId("tour-replay")).toBeAttached()
})

test("Take the tour in the side navigation replays it from the first slide", async ({ page }) => {
  await page.goto("/#/")
  await expect(page.locator("main h1")).toBeVisible()
  const replay = await replayButton(page)
  await expect(replay).toContainText("Take the tour")
  await replay.click()
  const dialog = tour(page)
  await expect(dialog).toBeVisible()
  await expect(slide(page)).toHaveAttribute("data-slide", "welcome")
  await expect(page.getByTestId("tour-back")).toBeDisabled()
  await page.getByTestId("tour-next").click()
  await expect(slide(page)).toHaveAttribute("data-slide", "reminders")
  await page.getByTestId("tour-skip").click()
  await expect(dialog).toHaveCount(0)
  // A second replay starts again at the beginning, not where it was left.
  await (await replayButton(page)).click()
  await expect(dialog).toBeVisible()
  await expect(slide(page)).toHaveAttribute("data-slide", "welcome")
})

test("Escape closes the tour and focus goes back to Take the tour", async ({ page }) => {
  await page.goto("/#/")
  await expect(page.locator("main h1")).toBeVisible()
  const replay = await replayButton(page)
  await replay.click()
  const dialog = tour(page)
  await expect(dialog).toBeVisible()
  // Focus moves into the dialog when it opens.
  expect(await page.evaluate(() => !!document.activeElement?.closest("[data-testid=feature-tour]"))).toBe(true)
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId("tour-replay")).toBeFocused()
})

test("ArrowRight and ArrowLeft move between slides", async ({ page }) => {
  await page.goto("/#/?tour=1")
  await expect(tour(page)).toBeVisible()
  await expect(slide(page)).toHaveAttribute("data-slide", "welcome")
  await page.keyboard.press("ArrowRight")
  await expect(slide(page)).toHaveAttribute("data-slide", "reminders")
  await page.keyboard.press("ArrowRight")
  await expect(slide(page)).toHaveAttribute("data-slide", "events")
  await page.keyboard.press("ArrowLeft")
  await expect(slide(page)).toHaveAttribute("data-slide", "reminders")
  await expect(page.getByTestId("tour-progress")).toHaveText("2 of 10")
})

test("the open tour has no serious accessibility violations", async ({ page }) => {
  await page.goto("/#/?tour=1")
  await expect(tour(page)).toBeVisible()
  const scan = async () => (await new AxeBuilder({ page })
    .include("[data-testid=feature-tour]")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze()).violations
    .filter(v => v.impact === "serious" || v.impact === "critical")
    .map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).slice(0, 3).join(" ; ")}`)
  expect(await scan()).toEqual([])
  // A slide with a page link and the last slide have other buttons; scan them too.
  await page.getByTestId("tour-dot-team").click()
  await expect(slide(page)).toHaveAttribute("data-slide", "team")
  await expect(page.getByTestId("tour-open-page")).toBeVisible()
  expect(await scan()).toEqual([])
  await page.getByTestId("tour-dot-done").click()
  await expect(slide(page)).toHaveAttribute("data-slide", "done")
  expect(await scan()).toEqual([])
})

test("Open this page on the Team slide closes the tour and opens Team", async ({ page }) => {
  await openWithLink(page)
  await page.getByTestId("tour-dot-team").click()
  await page.getByTestId("tour-open-page").click()
  await expect(tour(page)).toHaveCount(0)
  await expect(page).toHaveURL(/#\/team$/)
  await expect(page.getByRole("heading", { level: 1, name: "Team" })).toBeVisible()
})
