import { enableUpdatedReminders, openBand } from "./reminderHelpers"
import { expect, test } from "@playwright/test"

// DX-03: pressing a button shrinks it at once and it springs back on release. Reduce Motion keeps the colour change only.
test.skip(({ isMobile }) => isMobile, "needs a mouse to hold a button down")

async function pressedTransform(page: import("@playwright/test").Page) {
  await page.goto("/#/")
  await page.evaluate(() => window.localStorage.clear())
  await page.reload()
  await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("platypus.v1.demo")!)
    s.org.settings.reminderMode = "review_then_auto"
    localStorage.setItem("platypus.v1.demo", JSON.stringify(s))
  })
  await page.reload()
  await enableUpdatedReminders(page)   // S2: a loaded or fresh demo is already on the current reminder plan; this only checks it
  await expect(page.getByTestId("reminder-plan-status")).toHaveCount(0)
  // Traffic-light board (2026-12-02): a task's Details in the rail; its Next button stays in place while it is pressed.
  await openBand(page, "red")
  await page.getByTestId("band-red").getByTestId("rq-tile").first().click()
  const button = page.getByTestId("board-next")
  await expect(button).toBeVisible()
  await button.hover()
  const idle = await button.evaluate(el => getComputedStyle(el).transform)
  await page.mouse.down()
  await page.waitForTimeout(250)
  const down = await button.evaluate(el => getComputedStyle(el).transform)
  await page.mouse.up()
  await page.waitForTimeout(250)
  const after = await button.evaluate(el => getComputedStyle(el).transform)
  return { idle, down, after }
}

test.describe("with motion", () => {
  test.use({ reducedMotion: "no-preference" })
  test("a pressed button shrinks and returns", async ({ page }) => {
    const { idle, down, after } = await pressedTransform(page)
    expect(idle).toBe("none")
    expect(down).toMatch(/^matrix\(0\.97, 0, 0, 0\.97/)
    expect(after).toBe("none")
  })
  test("the side navigation changes background only, it does not move", async ({ page }) => {
    await page.goto("/#/")
    const link = page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Team", exact: true })
    await link.hover()
    await page.mouse.down()
    await page.waitForTimeout(250)
    expect(await link.evaluate(el => getComputedStyle(el).transform)).toBe("none")
    await page.mouse.up()
  })
})

test.describe("with Reduce Motion", () => {
  test.use({ reducedMotion: "reduce" })
  test("a pressed button does not shrink", async ({ page }) => {
    const { down } = await pressedTransform(page)
    expect(down).toBe("none")
  })
})
