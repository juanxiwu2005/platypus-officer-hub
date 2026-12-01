import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, noOverflow, viewAs } from "./helpers"
import { incomingIdOf, nameNext, openRolePage } from "./handoffHelpers"

/**
 * Where Handoff lives, option C (docs/feedback-fix/HANDOFF_PLACEMENT_CONTRACT.md §3), on desktop and phone: Playbook's
 * "Experience | Handoff" switch on /playbook and /handoff, the Playbook navigation item reopening the half last chosen in this
 * tab, and its count of the viewer's handover steps. All people are the fictional v2 demo; nothing calls the AI.
 */
test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false } }))
})

const sections = (page: Page) => page.getByRole("navigation", { name: "Sections", exact: true })
const playbookItem = (page: Page) => sections(page).getByRole("link", { name: /^Playbook/ })
const badge = (page: Page) => playbookItem(page).getByTestId("nav-handover-steps")
const pbSwitch = (page: Page) => page.getByRole("navigation", { name: "Playbook", exact: true })
const h1 = (page: Page) => page.getByRole("heading", { level: 1 })
/** Serious and critical issues on the page, scanned from the top (nothing under the sticky top bar). */
async function serious(page: Page) {
  await page.evaluate(() => scrollTo(0, 0))
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()
  return violations.filter(v => v.impact === "serious" || v.impact === "critical").map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).slice(0, 3).join(" ; ")}`)
}

test("the president switches Playbook to Handoff, and the Playbook item then reopens Handoff", async ({ page }) => {
  const errors: string[] = []
  page.on("pageerror", e => errors.push(e.message))
  await page.goto("/#/playbook")
  await expect(h1(page)).toHaveText("Playbook")
  await closeRail(page)

  // The badge: the president names the next officer for all five roles.
  await expect(badge(page)).toBeVisible()
  await expect(playbookItem(page)).toHaveAccessibleName(/^Playbook\s*5 handover steps for you$/)
  expect(await badge(page).evaluate(el => el.firstChild?.textContent)).toBe("5")
  await expect(playbookItem(page)).toHaveAttribute("aria-current", "page")

  const experience = pbSwitch(page).getByRole("link", { name: "Experience", exact: true })
  const handoff = pbSwitch(page).getByRole("link", { name: "Handoff, 5 for you", exact: true })
  await expect(experience).toHaveAttribute("aria-current", "page")
  await expect(handoff).toHaveText("Handoff · 5")
  await expect(page.getByTestId("pb-handoff-link")).toHaveCount(0)
  const before = await pbSwitch(page).boundingBox()

  await handoff.click()
  await expect(page).toHaveURL(/#\/handoff$/)
  await expect(h1(page)).toHaveText("Handoff")
  await expect(page.getByTestId("role-handbooks")).toBeVisible()
  await expect(page.getByTestId("hand-row-r-fin")).toBeVisible()
  await expect(pbSwitch(page).getByRole("link", { name: "Handoff, 5 for you", exact: true })).toHaveAttribute("aria-current", "page")
  await expect(pbSwitch(page).getByRole("link", { name: "Experience", exact: true })).not.toHaveAttribute("aria-current")
  await closeRail(page)
  await expect(playbookItem(page)).toHaveAttribute("aria-current", "page")
  // The heading keeps the longer word's width, so the switch does not move between the two halves.
  const after = await pbSwitch(page).boundingBox()
  expect(after && before && Math.abs(after.x - before.x)).toBeLessThanOrEqual(1)

  // Elsewhere, the Playbook item reopens Handoff, the half last chosen in this tab, also after a reload.
  await sections(page).getByRole("link", { name: "Team", exact: true }).click()
  await expect(h1(page)).toHaveText("Team")
  await expect(playbookItem(page)).toHaveAttribute("href", "#/handoff")
  await page.reload()
  await closeRail(page)
  await playbookItem(page).click()
  await expect(page).toHaveURL(/#\/handoff$/)
  await expect(h1(page)).toHaveText("Handoff")
  await expect(page.getByTestId("role-handbooks")).toBeVisible()

  // A role's own page has no switch; its "All handovers" link stays, and Playbook stays current.
  await page.getByTestId("hand-row-r-events").getByRole("link", { name: /Events lead/ }).click()
  await expect(h1(page)).toHaveText("Events lead handover")
  await closeRail(page)
  await expect(page.getByTestId("playbook-switch")).toHaveCount(0)
  await expect(page.getByRole("link", { name: "All handovers" }).first()).toBeVisible()
  await expect(playbookItem(page)).toHaveAttribute("aria-current", "page")

  // Back to Experience with the switch: the item follows.
  await page.goto("/#/handoff")
  await closeRail(page)
  await pbSwitch(page).getByRole("link", { name: "Experience", exact: true }).click()
  await expect(h1(page)).toHaveText("Playbook")
  await sections(page).getByRole("link", { name: "Team", exact: true }).click()
  await expect(playbookItem(page)).toHaveAttribute("href", "#/playbook")
  expect(errors).toEqual([])
})

test("an officer with nothing to do sees no badge and no count", async ({ page }) => {
  await page.goto("/#/playbook")
  await closeRail(page)
  await expect(badge(page)).toBeVisible()
  // Maya hands over Treasurer: naming her successor is the president's step, not hers.
  await viewAs(page, "maya")
  await closeRail(page)
  await expect(badge(page)).toHaveCount(0)
  await expect(playbookItem(page)).toHaveAccessibleName("Playbook")
  await expect(pbSwitch(page).getByRole("link", { name: "Handoff", exact: true })).toHaveText("Handoff")
  await expect(pbSwitch(page).getByRole("link", { name: /for you/ })).toHaveCount(0)
})

test("the switch fits a 320px screen with no sideways scroll, and both halves pass axe", async ({ page }, info) => {
  for (const [path, heading] of [["/playbook", "Playbook"], ["/handoff", "Handoff"]] as const) {
    await page.goto(`/#${path}`)
    await expect(h1(page)).toHaveText(heading)
    await closeRail(page)
    await expect(pbSwitch(page)).toBeVisible()
    expect(await serious(page), `${path} axe`).toEqual([])
    // Touch targets: 44px tall under a finger (the phone project has a coarse pointer).
    if (info.project.name === "mobile") for (const link of await pbSwitch(page).getByRole("link").all()) expect((await link.boundingBox())!.height, path).toBeGreaterThanOrEqual(44)
  }
  await page.setViewportSize({ width: 320, height: 720 })
  for (const [path, heading] of [["/playbook", "Playbook"], ["/handoff", "Handoff"]] as const) {
    await page.goto(`/#${path}`)
    await expect(h1(page)).toHaveText(heading)
    await closeRail(page)
    await expect(pbSwitch(page)).toBeVisible()
    expect(await noOverflow(page), path).toBeLessThanOrEqual(1)
    // The whole switch is on screen.
    const box = (await pbSwitch(page).boundingBox())!
    expect(box.x, path).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width, path).toBeLessThanOrEqual(320)
  }
})

test("a new next officer who sees only their role reaches Experience from the Playbook item", async ({ page }) => {
  // Alex names a new person, Taylor Example, for Treasurer; Taylor sees only that role, so /handoff sends them on to its page.
  await openRolePage(page, "r-fin", "Treasurer")
  await nameNext(page, { name: "Taylor Example" })
  const taylor = await incomingIdOf(page, "r-fin")
  await page.goto("/#/")
  await viewAs(page, taylor)
  await closeRail(page)
  const card = page.getByTestId("handover-home-card")
  await card.getByRole("link", { name: "Continue your Treasurer handover" }).click()
  await expect(h1(page)).toHaveText("Treasurer handover")
  await closeRail(page)
  await sections(page).getByRole("link", { name: "Team", exact: true }).click()
  await expect(h1(page)).toHaveText("Team")
  await closeRail(page)
  await expect(playbookItem(page)).toHaveAttribute("href", "#/playbook")
  await playbookItem(page).click()
  await expect(page).toHaveURL(/#\/playbook$/)
  await expect(h1(page)).toHaveText("Playbook")
  await expect(pbSwitch(page).getByRole("link", { name: "Experience", exact: true })).toHaveAttribute("aria-current", "page")
})
