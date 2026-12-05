import { expect, test } from "@playwright/test"

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline deadline views" } }))
})

test("Detailed view keeps every task card inside its own cell, even when all cells are expanded", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/#/settings")
  await page.getByRole("button", { name: "Event workflows", exact: true }).click()
  await page.getByRole("button", { name: "Use deadline groups" }).click()
  await page.getByRole("button", { name: "Detailed", exact: true }).click()
  await page.getByRole("button", { name: "Expand all" }).click()
  const overlaps = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll(".wfdv-card")].map(card => ({ title: card.getAttribute("title"), cell: card.closest("td"), box: card.getBoundingClientRect() }))
    const found: string[] = []
    for (const { title, cell, box } of boxes) {
      const outer = cell!.getBoundingClientRect()
      if (box.left < outer.left - 1 || box.right > outer.right + 1) found.push(`${title} leaves its cell`)
    }
    return found
  })
  expect(overlaps).toEqual([])
  // A card that sits next to a long title can still be opened.
  await page.getByRole("button", { name: /^Build the budget\b/ }).first().click()
  await expect(page.getByRole("textbox", { name: "Task name" })).toHaveValue("Build the budget")
})
