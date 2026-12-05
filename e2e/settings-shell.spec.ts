import { expect, test, type Page } from "@playwright/test"
import { closeRail } from "./helpers"

// Settings overhaul ⑥B (docs/feedback-fix/SETTINGS_OVERHAUL_PLAN.md, "Tabs"): the open tab lives in ?tab=, old links open the tab
// that now holds their content, leaving a tab saves what was still waiting, and on a phone the open tab is always in view.
// Settings redesign (DECISIONS.md §2, 2026-12-05): three groups of tabs with renamed labels; Settings opens on Start here.
// Fictional seed club only.
test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline Settings shell check" } }))
})

const nav = (page: Page) => page.getByRole("navigation", { name: "Settings sections" })
const current = (page: Page) => nav(page).locator('[aria-current="page"]')
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!) as { org: { name: string } })

test("the open tab is kept in ?tab= and survives a reload", async ({ page }) => {
  await page.goto("/#/settings")
  await closeRail(page)
  await expect(current(page)).toHaveText("Start here")
  await expect(page.getByTestId("start-here")).toBeVisible()
  await expect(page).toHaveURL(/#\/settings$/)
  await nav(page).getByRole("button", { name: "Reminders", exact: true }).click()
  await expect(page).toHaveURL(/#\/settings\?tab=reminders$/)
  await expect(page.getByTestId("reminder-settings")).toBeVisible()
  await nav(page).getByRole("button", { name: "Playbook", exact: true }).click()
  await expect(page).toHaveURL(/#\/settings\?tab=playbook$/)
  await page.reload()
  await expect(current(page)).toHaveText("Playbook")
  await expect(page.getByTestId("playbook-settings")).toBeVisible()
})

test("old links open the tab that now holds their content", async ({ page }) => {
  for (const [link, tab, shown] of [["roles", "People & teams", null], ["admin", "Playbook", "playbook-settings"], ["links", "Club profile", "club-settings"], ["tasks", "Start here", "start-here"]] as const) {
    await page.goto(`/#/settings?tab=${link}`)
    await expect(current(page), link).toHaveText(tab)
    if (shown) await expect(page.getByTestId(shown)).toBeVisible()
  }
  // The reminder centre's "Choose how reminders go out" opens Reminders with the choice in view.
  await page.goto("/#/settings?reminders=1")
  await expect(current(page)).toHaveText("Reminders")
  await expect(page.getByTestId("settings-reminder-mode")).toBeInViewport()
})

test("an edit still waiting to save is saved when the officer switches tab at once, and is there after a reload", async ({ page }) => {
  await page.goto("/#/settings?tab=club")
  await closeRail(page)
  const name = page.getByTestId("club-settings").getByLabel("Club name", { exact: true })
  await expect(name).toBeVisible()
  const started = Date.now()
  await name.fill("Fictional Quick Switch Club")
  await nav(page).getByRole("button", { name: "Permissions", exact: true }).click()
  // Well inside the 500 ms autosave wait: what saved it was leaving the tab.
  expect(Date.now() - started).toBeLessThan(300)
  await expect.poll(async () => (await saved(page)).org.name).toBe("Fictional Quick Switch Club")
  await page.reload()
  await nav(page).getByRole("button", { name: "Club profile", exact: true }).click()
  await expect(page.getByTestId("club-settings").getByLabel("Club name", { exact: true })).toHaveValue("Fictional Quick Switch Club")
})

test("on a 390px phone the section row scrolls, keeps the open tab in view and works from the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/#/settings?tab=me")
  await closeRail(page)
  const row = nav(page)
  await expect(current(page)).toHaveText("My preferences")
  const inView = async () => {
    const r = (await row.boundingBox())!, b = (await current(page).boundingBox())!
    return b.x >= r.x - 1 && b.x + b.width <= r.x + r.width + 1
  }
  await expect.poll(inView).toBe(true)
  // The row is one line that scrolls sideways; the page itself does not.
  expect(await row.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true)
  await expect(row).toHaveClass(/fade-start/)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0)
  // Each tab, chosen from the keyboard, becomes the open one and scrolls into view.
  for (const label of ["Club profile", "Onboarding & handover", "Reminders"]) {
    const button = row.getByRole("button", { name: label, exact: true })
    await button.focus()
    await page.keyboard.press("Enter")
    await expect(button).toHaveAttribute("aria-current", "page")
    await expect.poll(inView, label).toBe(true)
  }
  await expect(page.getByTestId("reminder-settings")).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("settings-phone-row.png") })
})
