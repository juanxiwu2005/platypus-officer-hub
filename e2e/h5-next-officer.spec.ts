import { expect, test, type Page } from "@playwright/test"
import { applySchedule } from "../src/engine/schedule"
import { seedDemo } from "../src/data/seed"
import { seasonRecord } from "../src/data/handoff"
import { noOverflow } from "./helpers"

/**
 * H5 W2 (docs/feedback-fix/HANDOFF_FIVE_STEP_CONTRACT.md §5): the next officer's way back into their handover from the Reminders
 * home and from Rules → Study. Fictional seed: Jordan is named the next Treasurer and has read two of the six documents.
 * Runs on desktop and phone (Pixel 7); the narrow check sets 320 px.
 */
const nextTreasurer = () => {
  const s = seedDemo()
  const fin = s.roles.find(r => r.id === "r-fin")!
  return applySchedule({ ...s, viewerId: "jordan", handoff: null, handoffRoles: [{ ...seasonRecord(fin), incomingId: "jordan" }], learning: { jordan: { read: ["handbook", "funding"], known: [] } } })
}
async function seed(page: Page, state = nextTreasurer()) {
  await page.addInitScript(value => { if (!sessionStorage.getItem("h5-seeded")) { localStorage.setItem("platypus.v1.demo", JSON.stringify(value)); sessionStorage.setItem("h5-seeded", "1") } }, state)
}
const clearOf = async (page: Page, testId: string) => {
  const fab = page.locator(".ask-fab")
  if (!(await fab.isVisible())) return true
  const [a, b] = [await page.getByTestId(testId).boundingBox(), await fab.boundingBox()]
  return !a || !b || a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
}

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { message: "Offline next-officer check" } }))
})

test("the next officer's home shows their handover card, linking to the role page", async ({ page }) => {
  await seed(page)
  await page.goto("/#/")
  const card = page.getByTestId("handover-home-card")
  await expect(card).toBeVisible()
  await expect(card).toContainText("You are taking over Treasurer")
  await expect(card).toContainText("Step 2 of 5")
  const go = card.getByRole("link", { name: "Continue your Treasurer handover" })
  await expect(go).toHaveAttribute("href", "#/handoff/r-fin")
  const box = await go.boundingBox()
  if (test.info().project.name === "mobile") expect(box!.height).toBeGreaterThanOrEqual(44)
  expect(await clearOf(page, "handover-home-card")).toBe(true)
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(card).toBeVisible()
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
})

test("the card stays readable in dark mode", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" })
  await seed(page)
  await page.goto("/#/")
  const card = page.getByTestId("handover-home-card")
  await expect(card).toBeVisible()
  const [fg, bg] = await card.locator("b").evaluate(el => [getComputedStyle(el).color, getComputedStyle(el.closest(".card")!).backgroundColor])
  expect(fg).not.toBe(bg)
  // Dark surface, light ink.
  const lum = (c: string) => { const [r, g, b] = c.match(/\d+/g)!.map(Number); return (r + g + b) / 3 }
  expect(lum(fg)).toBeGreaterThan(lum(bg) + 100)
})

// Since HP W2 (HANDOFF_PLACEMENT_CONTRACT.md §4) the president, who leads every handover, gets the lead card from the same chunk,
// so "nobody else" is checked with the outgoing Treasurer (Maya) and an officer outside the handover (Sam); the president is
// checked to get no next-officer card.
for (const viewerId of ["maya", "sam"]) test(`nobody else gets the card, nor downloads it (${viewerId})`, async ({ page }) => {
  const scripts: string[] = []
  page.on("request", r => { if (/\.js(?:\?|$)/.test(r.url())) scripts.push(r.url()) })
  await seed(page, { ...nextTreasurer(), viewerId })
  await page.goto("/#/")
  // An officer who cannot send reminders sees their own reminders instead of the president's reminder centre.
  await expect(page.getByTestId("your-reminders")).toBeAttached()
  await page.waitForLoadState("networkidle")
  await expect(page.getByTestId("handover-home-card")).toHaveCount(0)
  await expect(page.getByTestId("handover-lead-card")).toHaveCount(0)
  expect(scripts.filter(u => /HandoverHomeCard/.test(u))).toEqual([])
})

test("the president gets no next-officer card", async ({ page }) => {
  await seed(page, { ...nextTreasurer(), viewerId: "alex" })
  await page.goto("/#/")
  await expect(page.getByRole("heading", { level: 1, name: "Reminders" })).toBeVisible()
  await page.waitForLoadState("networkidle")
  await expect(page.getByTestId("handover-home-card")).toHaveCount(0)
  // Only Treasurer's handover has started, and its open step is the next officer's: nothing is the president's to do either.
  await expect(page.getByTestId("handover-lead-card")).toHaveCount(0)
})

test("Rules → Study links the next officer back to their handover, with the same progress", async ({ page }) => {
  await seed(page)
  await page.goto("/#/rules?view=study")
  const line = page.getByTestId("study-handover-link")
  await expect(line).toBeVisible()
  await expect(line).toContainText("Your handover: step 2 of 5")
  await expect(line.getByRole("link", { name: "Open your handover" })).toHaveAttribute("href", "#/handoff/r-fin")
  await expect(page.getByTestId("study-reading-count")).toHaveText("2/6 read")
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  await page.setViewportSize({ width: 320, height: 640 })
  await expect(line).toBeVisible()
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
})
