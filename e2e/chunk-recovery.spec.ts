import { expect, test } from "@playwright/test"

/**
 * A page's code file that does not download (a new deploy, an old cached page, an expired preview sign-in, a dropped
 * connection) must not strand the person on the error page: the app loads the page fresh by itself, at most twice a minute,
 * and after that explains that the saved demo is fine (src/lib/chunkReload.ts). Juanxi hit "Importing a module script
 * failed." on /playbook on preview 21 (2026-11-30).
 */
const PLAYBOOK = /\/assets\/Playbook-[^/]+\.js$/

test("one failed download of a page's code: the app loads the page fresh by itself and the page opens", async ({ page }) => {
  let failed = 0
  await page.route(PLAYBOOK, route => failed++ === 0 ? route.abort("failed") : route.continue())
  await page.goto("/#/playbook")
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
  await expect(page.getByTestId("app-error")).toHaveCount(0)
  expect(failed).toBeGreaterThanOrEqual(2)
  // The fresh-load marker is removed from the address again; the page's route stays.
  await expect.poll(() => new URL(page.url()).search).toBe("")
  expect(new URL(page.url()).hash).toBe("#/playbook")
})

test("a file that never downloads: two fresh loads, then a page that says the saved demo is fine, with no loop", async ({ page }) => {
  let loads = 0
  page.on("request", r => { if (r.resourceType() === "document") loads++ })
  await page.route(PLAYBOOK, route => route.abort("failed"))
  await page.goto("/#/playbook")
  const error = page.getByTestId("app-error")
  await expect(error).toBeVisible()
  await expect(error).toContainText("Platypus could not load this page")
  await expect(error).toContainText(/saved demo is fine/i)
  await expect(page.getByTestId("error-reset")).toHaveCount(0)
  // The first load and two fresh loads of the page; nothing after that.
  const settled = loads
  await page.waitForTimeout(1500)
  expect(loads).toBe(settled)
  expect(settled).toBe(3)
  expect(new URL(page.url()).search).toBe("")
  await expect(page.getByRole("button", { name: "Load the latest version" })).toBeVisible()
})
