import { expect, test } from "@playwright/test"

// DX-05: the three risk states have three different shapes (not only three colours), in light and dark. No page draws the risk
// marks since the Handoff board's left with the six-step flow (2026-11-29): src/test/riskShapes.test.tsx checks the shapes, and this
// spec checks the app's own CSS on one mark placed on a page (the markup of RISK_SHAPE.red in src/components/ui/index.tsx).
const RED_MARK = '<span class="risk red" data-testid="probe-risk"><i aria-hidden="true"><svg viewBox="0 0 14 14"><rect x=".5" y=".5" width="13" height="13" rx="3.5" fill="currentColor"></rect><path class="glyph" d="M4.7 4.7l4.6 4.6M9.3 4.7l-4.6 4.6"></path></svg></i></span>'

test.describe("dark appearance", () => {
  test.use({ colorScheme: "dark" })
  test("the mark inside the shape stays visible", async ({ page }) => {
    await page.goto("/#/")
    await expect(page.locator("main")).toBeVisible()
    await page.evaluate(html => document.body.insertAdjacentHTML("beforeend", html), RED_MARK)
    const first = page.getByTestId("probe-risk").locator(".glyph")
    await expect(first).toBeAttached()
    const stroke = await first.evaluate(el => getComputedStyle(el).stroke)
    const fill = await page.getByTestId("probe-risk").locator("i").evaluate(el => getComputedStyle(el).color)
    expect(stroke).not.toBe(fill)
  })
})
