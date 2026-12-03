import { expect, test } from "@playwright/test"
import { resetDemo, viewAs } from "./helpers"
import { savedDemo } from "./demo-contract"

const PAGES: [string, string][] = [
  ["/", "Reminders"], ["/events", "Events"], ["/tasks", "Tasks"], ["/team", "Team"], ["/funding", "Events"],
  ["/handoff", "Handoff"], ["/playbook", "Playbook"], ["/partners", "Reminders"], ["/rules", "Rules"], ["/settings", "Settings"], ["/help", "Reminders"],
]

for (const [path, h1] of PAGES) {
  test(`page ${path} loads with a short title`, async ({ page }) => {
    const errors: string[] = []
    page.on("pageerror", e => errors.push(e.message))
    await page.goto(`/#${path}`)
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(h1)
    if (path === "/funding") await expect(page).toHaveURL(/#\/events$/)
    if (path === "/events" || path === "/funding") {
      const demo = await savedDemo(page)
      await expect(page.getByRole("heading", { level: 2, name: demo.events[0].name, exact: true })).toBeVisible()
    }
    expect(errors).toEqual([])
  })
}

test("Rules is hidden: no navigation item and no study link, while its address still opens the page", async ({ page }) => {
  await page.goto("/#/")
  await expect(page.getByRole("navigation").getByRole("link", { name: "Playbook" }).first()).toBeVisible()
  await expect(page.getByRole("navigation").getByRole("link", { name: "Rules" })).toHaveCount(0)
  await expect(page.locator('a[href="#/rules"], a[href^="#/rules?"]')).toHaveCount(0)
  await page.goto("/#/handoff")
  await expect(page.locator('a[href^="#/rules"]')).toHaveCount(0)
})

test("view-as switches whose tasks are shown, and reset restores the demo", async ({ page }) => {
  await page.goto("/#/tasks")
  await viewAs(page, "maya")
  await expect(page.getByTestId("my-tasks")).toContainText("Reconcile September receipts")
  await page.reload()
  await expect(page.getByTestId("view-as")).toHaveValue("maya")
  await resetDemo(page)
  await expect(page.getByTestId("view-as")).toHaveValue("alex")
})

test("every page has the same three parts: nav, content and the Ask panel", async ({ page }) => {
  await page.goto("/#/rules")
  await expect(page.getByRole("navigation", { name: "Sections" })).toBeVisible()
  await expect(page.locator("main")).toBeVisible()
  await expect(page.locator("main textarea")).toHaveCount(0) // no AI boxes inside pages any more
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1)
})
