import { expect, test } from "@playwright/test"
import { ask, closeRail, viewAs } from "./helpers"
import { incomingIdOf, nameNext, openRolePage } from "./handoffHelpers"

// Handoff stage 7 (docs/HANDOFF_EXECUTION_PLAN.md §8). Juanxi (Q3): the product's question record is the study log; nothing new is
// recorded. Since the five-step handover (2026-11-29) no handoff screen reads the log (src/test/handoffStage7.test.ts): what the next
// officer asks stays out of the club's data, the role page and anything sent for the handover.
test("what the next officer asks in Ask is not saved with the club and not shown on the role page", async ({ page }) => {
  test.setTimeout(90_000)
  const handoverCalls: string[] = []
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } }))
  page.on("request", r => { if (/\/api\/handbook/.test(r.url())) handoverCalls.push(r.url()) })
  await openRolePage(page, "r-fin", "Treasurer")
  await nameNext(page, { name: "Taylor Example" })
  const taylor = await incomingIdOf(page, "r-fin")

  await viewAs(page, taylor)
  await ask(page, "Quokkas zeppelin xylophone?")
  await expect(page.locator(".ask-list")).toContainText("zeppelin")
  await closeRail(page) // on a phone the Ask panel covers the page

  for (const who of ["alex", taylor]) {
    await viewAs(page, who)
    await openRolePage(page, "r-fin", "Treasurer")
    await expect(page.locator("main")).not.toContainText("zeppelin")
  }
  const saved = await page.evaluate(() => localStorage.getItem("platypus.v1.demo") ?? "")
  expect(saved).not.toContain("zeppelin")
  expect(handoverCalls).toEqual([])
})
