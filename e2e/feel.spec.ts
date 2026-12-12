import { expect, test } from "@playwright/test"
import { closeRail } from "./helpers"

// S3 (2026-10-27): hover cards answer at once, cards with buttons can be used, and form fields get a
// quiet focus style while keyboard focus stays visible everywhere.
test.beforeEach(async ({ page }) => {
  await page.goto("/#/")
  await page.evaluate(() => window.localStorage.clear())
  await page.reload()
})

test("hover cards and flow-chart cards start showing with no delay", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "hover needs a pointer")
  const delay = (el: Element) => getComputedStyle(el).transitionDelay
  // R-S0 W2: the reminder centre shows risk as text (no hover card). Team's Workload card is hidden since 2026-12-12, so the
  // card checked here is a Team cheer row's (the same Hover component); the demo viewer has cheers in the v2 seed.
  await page.goto("/#/team")
  await closeRail(page)
  const dot = page.getByTestId("your-cheers").locator(".hover").first()
  await dot.getByTestId("cheer-row-who").hover()
  const card = dot.locator(".hover-card")
  expect(await card.evaluate(delay)).toBe("0s, 0s")
  await expect(card).toBeVisible()
  await page.goto("/#/events")
  await closeRail(page)
  await page.getByTestId("view-flow").click()
  const node = page.getByTestId("flow-node-purchaseRequest")
  await node.hover()
  const mCard = node.locator("xpath=..").locator(".m-card")
  expect(await mCard.evaluate(delay)).toBe("0s, 0s")
  await expect(mCard).toBeVisible()
})

// "A button inside a hover card can be clicked (Team contributions)" was removed with Cheers R1 (2026-11-26): the Contributions
// board, the only hover card with buttons, is not rendered until it returns for the president. Its coverage moved to
// src/test/teamContributions.test.tsx (a hover-card button opens that task in the side panel) and to e2e/cheers.spec.ts
// ("a Team cheer row's hover card stays open when the pointer moves into it": the same Hover component and CSS rule).

test("form fields get a quiet focus style; keyboard focus on buttons keeps its ring", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "the Ask box is in the side panel on desktop")
  const field = page.locator("#ask-input")
  await field.click()
  const style = await field.evaluate(el => { const s = getComputedStyle(el); return { outline: s.outlineColor, shadow: s.boxShadow, border: s.borderTopColor } })
  expect(style.outline).toBe("rgba(0, 0, 0, 0)")
  expect(style.shadow).not.toBe("none")
  const accent = await page.evaluate(() => { const p = document.createElement("i"); p.style.color = "var(--accent)"; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c })
  expect(style.border).toBe(accent)
  await page.keyboard.press("Shift+Tab")
  const ring = await page.evaluate(() => { const s = getComputedStyle(document.activeElement!); return `${s.outlineStyle} ${s.outlineWidth}` })
  expect(ring).toBe("solid 2px")
})
