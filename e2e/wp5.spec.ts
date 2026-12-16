import { expect, test } from "@playwright/test"
import { ask, changeEventDate, closeRail, demoClock, noOverflow, resetDemo, viewAs } from "./helpers"
import { firstEmailRecipient, openEmail } from "./reminderHelpers"
import { confirmHandover, incomingIdOf, meet, nameNext, openRolePage, openStep, setLearning } from "./handoffHelpers"

test.beforeEach(async ({ page }) => { await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: true, provider: "mock", model: "mock" } })) })

test("forecast risk reads as plain text on the home page; the numbers stay out of the page", async ({ page }) => {
  await page.goto("/#/")
  // S2: a loaded or fresh demo is already on the current reminder plan; the "Enable updated reminders" card never shows.
  await expect(page.getByTestId("reminder-plan-status")).toHaveCount(0)
  // FB-8: the risk list is gone; the reminder centre marks forecast-red tasks on each person's task lines. R-S0 W2 (contract §3,
  // confirmed by Juanxi): the mark is the words "At risk" after the title, with no red mark and no hover card. The hover-card
  // behavior itself is covered on Team's workload meter (e2e/feel.spec.ts, e2e/dx-12-sheet.spec.ts).
  // Traffic-light board (2026-12-02): the task lines are in a person's email, opened from its tile.
  const risk = await openEmail(page, await firstEmailRecipient(page))
  const mark = risk.getByTestId("rq-at-risk").first()
  await expect(mark).toHaveText("· At risk")
  await expect(risk.getByTestId("forecast")).toHaveCount(0)
  await expect(risk.locator(".hover-card")).toHaveCount(0)
  await expect(risk).not.toContainText("simulated runs")
  await expect(risk).not.toContainText("personalBufferDays")
})

test("rules: categories as tabs, sources one click away, sourced answers and refusals in the Ask panel", async ({ page }) => {
  await page.route("**/api/ask", r => { const q = r.request().postDataJSON().question; return r.fulfill({ json: { inScope: !q.includes("tax"), citations: q.includes("tax") ? [] : ["R06"], answer: "Invented 2099-01-01", model: "mock", provider: "mock" } }) })
  await page.goto("/#/rules")
  await expect(page.getByRole("button", { name: "Marketing", exact: true })).toBeVisible()
  await expect(page.getByRole("link", { name: "Open source: ASU Event Registry" })).toHaveAttribute("href", /eventreg\.asu\.edu/)
  await expect(page.getByRole("button", { name: "Ask Platypus about ASU Event Registry", exact: true })).toBeVisible()
  await ask(page, "What do outside caterers need?")
  const answer = page.getByTestId("rule-answer").last()
  // The rule-book answer names its source; the ID stays only in the link's data hook.
  await expect(answer).toContainText("[Student Organization Handbook 2025–26]")
  await expect(answer.getByRole("link", { name: "Student Organization Handbook 2025–26 ↗", exact: true })).toHaveAttribute("data-source-id", "R06")
  await expect(answer).not.toContainText(/\bR\d{2}\b|ASU-R-/)
  await expect(answer).not.toContainText("2099")
  await expect(answer).toContainText("2026-10-23")
  await answer.getByRole("button", { name: "This is wrong" }).click()
  await ask(page, "Which tax form should we file?")
  await expect(page.getByTestId("rule-answer").last()).toContainText("will not guess")
  await page.goto("/#/settings")
  await page.getByRole("button", { name: "Playbook", exact: true }).click()   // the former Admin tab's list sits under Playbook
  await expect(page.getByRole("heading", { name: "Reported answers" })).toBeVisible()
  await expect(page.getByText("Needs review", { exact: true })).toBeVisible()
  expect(await noOverflow(page)).toBeLessThanOrEqual(1)
})

test("rules shows source records with the stable hidden archive key", async ({ page }) => {
  await page.goto("/#/rules")
  const buttons = page.getByRole("button", { name: /^Ask Platypus about / })
  await expect(buttons.first()).toBeVisible()
  const names = await buttons.evaluateAll(elements => elements.map(element => element.getAttribute("aria-label")))
  expect(names.length).toBeGreaterThan(1)
  expect(new Set(names).size).toBe(names.length)
  const source = page.locator('[data-policy-id="ASU-R-010"]')
  await expect(source).toHaveAttribute("data-source-file", "PLAN_E01_ASU_Event_Registry_2026-10-29.txt")
  await expect(source).toContainText("ASU Event Registry")
})

test("Events funding checks the application and preserves manual progress until Reset", async ({ page }) => {
  await page.route("**/api/preflight", r => r.fulfill({ json: { source: "checked rules" } }))
  await page.goto("/#/events?event=e-night&view=budget")
  await closeRail(page)
  await expect(page.getByTestId("event-budget")).toBeVisible()
  await page.getByRole("button", { name: "Funding application", exact: true }).click()
  const card = page.getByRole("region", { name: "Funding for Networking Night" })
  const advance = card.getByRole("button", { name: "Confirm current step complete" })
  await expect(advance).toBeDisabled()
  for (const name of ["Catering", "Event supplies"]) {
    await closeRail(page)
    await page.getByRole("button", { name: "Edit " + name, exact: true }).click()
    const editor = page.getByTestId("budget-line-detail")
    await editor.getByRole("combobox", { name: "Status", exact: true }).selectOption("budget_request")
    await editor.getByRole("button", { name: "Save changes" }).click()
    await page.getByRole("button", { name: "Funding application", exact: true }).click()
    if (name === "Catering") await expect(advance).toBeDisabled()
  }
  await expect(advance).toBeEnabled()
  await advance.click()
  await card.getByLabel("Spend-by date · confirmed by you").fill("2026-11-05")
  await expect(card).toContainText("within 14 days")
  await card.getByText("Pre-submission check · USG Spending Guidelines · USG Funding Rules").click()
  await card.getByLabel("Public purpose", { exact: true }).fill("Fictional educational event")
  await card.getByLabel("Invoice addressed to").fill("ASU")
  await card.getByLabel("Event flyer attached").check()
  await card.getByLabel("Request amount ($)", { exact: true }).fill("1000")
  await card.getByLabel("Total meal cost ($)").fill("750")
  await card.getByRole("button", { name: "Check before submitting" }).click()
  await expect(card.getByTestId("preflight-result")).toContainText("$999")
  await expect(card.getByTestId("preflight-result")).toContainText("[USG Funding Rules]")
  await expect(card.getByTestId("preflight-result")).not.toContainText("R12")
  await card.getByLabel("Request amount ($)", { exact: true }).fill("999")
  await card.getByLabel("Business Meals Form attached").check()
  await card.getByLabel("Attendance list attached").check()
  await card.getByRole("button", { name: "Check before submitting" }).click()
  await expect(card.getByTestId("preflight-result")).toContainText("Checklist complete")
  await card.getByLabel("Spent so far ($)").fill("500")
  await page.reload()
  await closeRail(page)
  await page.getByRole("button", { name: "Funding application", exact: true }).click()
  await expect(page.getByLabel("Spent so far ($)")).toHaveValue("500")
  await expect(card.getByRole("button", { name: "Budget approved: current", exact: true })).toBeVisible()
  await expect(card.getByLabel("Spend-by date · confirmed by you")).toHaveValue("2026-11-05")
  expect(await noOverflow(page)).toBeLessThanOrEqual(1)
  await card.getByText("Pre-submission check · USG Spending Guidelines · USG Funding Rules").click()
  await expect(card.getByLabel("Public purpose", { exact: true })).toHaveValue("Fictional educational event")
  await expect(card.getByLabel("Request amount ($)", { exact: true })).toHaveValue("999")
  await page.getByTestId("tab-ask").click()
  await ask(page, "What's missing in this request?")
  await expect(page.getByText(/the checklist is complete. The office still reviews it./)).toBeVisible()
  await closeRail(page)
  await page.getByRole("button", { name: "Funding application", exact: true }).click()
  await card.getByText("Pre-submission check · USG Spending Guidelines · USG Funding Rules").click()
  await card.getByLabel("Public purpose", { exact: true }).fill("Unsaved fictional purpose")
  await resetDemo(page)
  await expect(card).toHaveCount(0)
  await page.getByRole("button", { name: "Funding application", exact: true }).click()
  await expect(page.getByLabel("Spent so far ($)")).toHaveValue("0")
  await card.getByText("Pre-submission check · USG Spending Guidelines · USG Funding Rules").click()
  await expect(card.getByLabel("Public purpose", { exact: true })).toHaveValue("")
  await expect(card.getByTestId("preflight-result")).toHaveCount(0)
})

test("Ask reviews an allocation without changing either event's requested total", async ({ page }) => {
  await page.route("**/api/chat", async route => {
    expect(route.request().postDataJSON().data.funding).toEqual(expect.arrayContaining([
      expect.objectContaining({ eventId: "e-night", requested: 2000, allocated: 2000 }),
      expect.objectContaining({ eventId: "e-speaker", requested: 500, allocated: null }),
    ]))
    await route.fulfill({ json: { cards: [{ kind: "changes", ops: [{ op: "set_funding_amount", eventId: "e-night", amount: 1800 }] }], source: "ai", model: "mock" } })
  })
  await page.goto("/#/events?event=e-night&view=budget")
  await ask(page, "Allocate 1800 dollars to Networking Night")
  const review = page.getByTestId("change-set")
  await expect(review).toContainText("$2,000.00 → $1,800.00 allocated")
  await review.getByRole("button", { name: "Apply 1 change", exact: true }).click()
  await expect(review.getByText("Applied", { exact: true })).toBeVisible()
  await closeRail(page)
  const budget = page.getByTestId("event-budget")
  await expect(budget.locator("tfoot")).toContainText("$2,000.00")
  await budget.getByRole("button", { name: "Funding application", exact: true }).click()
  await expect(page.getByRole("region", { name: "Funding for Networking Night" })).toContainText("$1,800.00 allocated")
  await page.goto("/#/events?event=e-speaker&view=budget")
  await expect(page.getByRole("region", { name: "Funding for Networking Night" })).toHaveCount(0)
  await expect(budget.locator("tfoot")).toContainText("$500.00")
  await expect(budget.getByRole("button", { name: "Start funding application", exact: true })).toBeVisible()
})

test("a new event funding application starts in Events and remains available after reload", async ({ page }) => {
  await page.goto("/#/events?event=e-speaker&view=budget")
  await closeRail(page)
  await page.getByRole("button", { name: "Start funding application", exact: true }).click()
  const funding = page.getByRole("region", { name: "Funding for Spring Speaker Night" })
  await expect(funding).toBeVisible()
  await expect(funding.getByRole("button", { name: "Budget request: not started", exact: true })).toBeVisible()
  await expect(funding.getByRole("button", { name: "Confirm current step complete" })).toBeDisabled()
  await funding.getByLabel("Allocated amount ($)").fill("500")
  await page.reload()
  await closeRail(page)
  await page.getByRole("button", { name: "Funding application", exact: true }).click()
  await expect(funding.getByLabel("Allocated amount ($)")).toHaveValue("500")
})

test("Plan B appears when the funding decision date is reached without approval", async ({ page }) => {
  await page.goto("/#/events?event=e-night")
  await closeRail(page)
  await changeEventDate(page, "2026-11-19")
  await page.getByTestId("view-budget").click()
  await demoClock(page, 10)
  await demoClock(page, 3)
  await closeRail(page)
  await page.getByRole("button", { name: "Funding application", exact: true }).click()
  await expect(page.getByRole("heading", { name: "Funding is still unapproved · review Plan B" })).toBeVisible()
  await expect(page.getByText("No-food version", { exact: true })).toBeVisible()
})

// The five-step handover (2026-11-29) replaced the handbook sign-off: only the president confirms, and only once every earlier step
test("only the president confirms a handover, only after every earlier step, and no step calls the AI", async ({ page }) => {
  const ai: string[] = []
  page.on("request", r => { if (/\/api\/(chat|handbook)/.test(r.url())) ai.push(r.url()) })
  await openRolePage(page, "r-fin", "Treasurer") // the sample roles are already in a handoff (P3-A)
  await nameNext(page, { name: "Taylor Example" })
  const taylor = await incomingIdOf(page, "r-fin")
  // Read and cards done; the one-on-one not yet: the button is disabled and says why.
  await setLearning(page, taylor)
  const step = await openStep(page, "handover")
  await expect(step.getByRole("button", { name: "Confirm the handover", exact: true })).toBeDisabled()
  await expect(step).toContainText("The one-on-one is not marked as done yet.")
  await meet(page, "alex", taylor)
  // The outgoing officer and the next officer cannot confirm it.
  for (const viewer of ["maya", taylor]) {
    await viewAs(page, viewer)
    await expect(page.getByRole("button", { name: "Confirm the handover", exact: true })).toHaveCount(0)
  }
  await viewAs(page, "alex")
  await confirmHandover(page)
  await expect(page.locator("main")).toContainText("Handed over to Taylor Example")
  await page.reload()
  await openRolePage(page, "r-fin", "Treasurer")
  await expect(page.locator("main")).toContainText("Handed over to Taylor Example")
  expect(await noOverflow(page)).toBeLessThanOrEqual(1)
  expect(ai).toEqual([])
})
