import { expect, test } from "@playwright/test"
import { changeEventDate, closeRail, noOverflow, resetDemo, viewAs } from "./helpers"
import { savedTask } from "./taskHelpers"
import { fmtLong, fmtShort } from "../src/lib/dates"

test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: false, provider: null, model: null } }))
  await page.goto("/#/events?event=e-night")
  await closeRail(page)
  await page.getByTestId("view-flow").click()
})

for (const version of [17, 18, 19]) test(`Spring Speaker Night's event plan is Done for fresh and saved v${version} demos`, async ({ page }) => {
  await page.goto("/#/events?event=e-speaker")
  await expect(page.getByTestId("flow-node-plan")).toHaveClass(/done/)
  await expect(page.getByTestId("flow-node-backup")).not.toHaveClass(/done/)
  await page.evaluate((savedVersion) => {
    const saved = JSON.parse(localStorage.getItem("platypus.v1.demo")!)
    saved.schemaVersion = savedVersion
    saved.org.mission = "Keep my saved club notes"
    const plan = saved.nodes.find((node: { id: string }) => node.id === "e-speaker:plan")
    plan.status = "accepted"
    delete plan.completedOn
    localStorage.setItem("platypus.v1.demo", JSON.stringify(saved))
  }, version)
  await page.reload()
  await expect(page.getByTestId("flow-node-plan")).toHaveClass(/done/)
  await expect(page.getByTestId("flow-node-backup")).not.toHaveClass(/done/)
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).org.mission)).toBe("Keep my saved club notes")
  await page.reload()
  await expect(page.getByTestId("flow-node-plan")).toHaveClass(/done/)
})

test("the flow chart opens the shared task detail with one Due and retains its official deadline", async ({ page }) => {
  const chart = page.getByTestId("flow-chart")
  await expect(chart).toBeVisible()
  await expect(chart.locator("button.m-dot")).toHaveCount(38)
  await expect(chart).toContainText("Event day")
  await expect(chart).not.toContainText("Today")
  await expect(chart).not.toContainText(/weeks out/)
  await expect(chart.locator(".m-start .m-dot.station")).toHaveClass(/done/)
  await page.getByTestId("flow-node-purchaseRequest").click()
  const panel = page.getByTestId("task-detail")
  await expect(panel.getByRole("heading", { name: "Submit the purchase request", exact: true })).toBeVisible()
  // The shared detail shows one Due. The official limit remains in the rule data. FB-6: the calibrated window
  // opens 30 days before the Mar 25 event and is due with Budget Approval, 18 days before (Sun Mar 7 → Fri Mar 5); ASU (R09) Thu Mar 11.
  const saved = await savedTask(page, "e-night:purchaseRequest")
  expect([saved.latestStart, saved.clubDeadline, saved.officialDeadline]).toEqual(["2027-02-23", "2027-03-05", "2027-03-11"])
  await expect(panel.getByTestId("task-due").locator("strong")).toHaveText(fmtShort(saved.clubDeadline!))
  await expect(panel.locator(".td-head")).not.toContainText(/Start by|Club deadline|ASU/)
  await expect(panel.getByRole("navigation", { name: "External task links" }).getByRole("link").first()).toHaveAttribute("href", /^https:/)
  expect((await savedTask(page, "e-night:purchaseRequest")).officialDeadline).toBe(saved.officialDeadline)
  await page.keyboard.press("Escape")
  await expect(panel).toHaveCount(0)
})

test("a pointer hovers a step; touch opens its details with the same Due", async ({ page }, info) => {
  const node = page.getByTestId("flow-node-purchaseRequest")
  const saved = await savedTask(page, "e-night:purchaseRequest")
  if (info.project.name === "desktop") {
    await node.hover()
    const card = node.locator("xpath=..").locator(".m-card")
    await expect(card).toBeVisible()
    await expect(card).toContainText("Submit the purchase request")
    await expect(card).toContainText(`Due ${fmtShort(saved.clubDeadline!)}`)
    await expect(card).not.toContainText("ASU deadline")
  } else {
    await node.tap()
    await expect(page.getByTestId("task-detail").getByTestId("task-due").locator("strong")).toHaveText(fmtShort(saved.clubDeadline!))
  }
})

test("moving an upstream due date later reschedules its dependants and flags the rule break in red", async ({ page }) => {
  await changeEventDate(page, "2026-11-19")
  await page.goto("/#/tasks")
  await page.getByLabel("Task scope").selectOption("team")
  // FB-6: a link between calibrated steps means finish order, so Purchase Request moves to Budget Approval's new date. Thu Nov 5 is
  // after the R09 deadline (Wed Nov 4), so the rule break is red. S3: the table is read-only; Task Details' Edit changes Due.
  await page.getByTestId("my-tasks").getByRole("button", { name: /Get budget approval$/ }).click()
  await page.getByTestId("task-detail").getByRole("button", { name: "Edit", exact: true }).click()
  await page.getByRole("dialog", { name: "Edit task" }).getByTestId("due-input").fill("2026-11-05")
  await page.getByRole("dialog", { name: "Edit task" }).getByRole("button", { name: "Save changes", exact: true }).click()
  await expect(page.getByRole("dialog", { name: "Edit task" })).toHaveCount(0)
  await page.goto("/#/events?event=e-night")
  await page.getByTestId("flow-node-purchaseRequest").click()
  const panel = page.getByTestId("task-detail")
  const moved = await savedTask(page, "e-night:purchaseRequest")
  expect(moved.clubDeadline).toBe("2026-11-05")
  await expect(panel.getByTestId("task-due").locator("strong")).toHaveText(fmtShort(moved.clubDeadline!))
  await closeRail(page)
  await expect(page.getByTestId("flow-node-purchaseRequest")).toHaveClass(/has-error/)
  await expect(page.getByTestId("event-issues")).toContainText("cannot finish in time")
  await resetDemo(page)
  await expect(page.getByTestId("flow-node-purchaseRequest")).not.toHaveClass(/has-error/)
})

test("only officers who may create events can change the event date, in Details with Edit", async ({ page }) => {
  const head = page.locator("section.event-head")
  const savedDate = () => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).events.find((e: { id: string }) => e.id === "e-night").date)
  // The date at the top is plain text for everyone, so a stray tap cannot move the event (Juanxi 2026-12-02).
  await expect(head.locator("input[type=date]")).toHaveCount(0)
  // The president moves the event with Edit in its Details.
  await changeEventDate(page, "2026-12-03")
  expect(await savedDate()).toBe("2026-12-03")
  await expect(head.getByTestId("event-date-text")).toHaveText(fmtLong("2026-12-03"))
  await expect(head.getByTestId("event-date-text")).toHaveAttribute("datetime", "2026-12-03")
  // A treasurer (not a lead, default "leads" setting) can edit the Event Details but not the date.
  await viewAs(page, "maya")
  await closeRail(page)
  await page.getByTestId("event-details-open").click()
  const details = page.getByTestId("event-detail")
  await details.getByTestId("event-edit").click()
  await expect(details.getByTestId("event-edit-date")).toBeDisabled()
  await expect(details.getByTestId("event-edit-details")).toBeEnabled()
  await details.getByTestId("event-discard").click()
  expect(await savedDate()).toBe("2026-12-03")
})

test("changing the event date recomputes the plan and warnings in the Flow", async ({ page }) => {
  await changeEventDate(page, "2026-12-09")
  await expect(page.getByTestId("event-issues")).toContainText("Student Organization Handbook 2025–26")
  await expect(page.getByTestId("event-issues")).not.toContainText("R13")
  await changeEventDate(page, "2026-12-03")
  await page.getByTestId("flow-node-purchaseRequest").click()
  const replanned = await savedTask(page, "e-night:purchaseRequest")
  const detail = page.getByTestId("task-detail")
  await expect(detail.getByTestId("task-due").locator("strong")).toHaveText(fmtShort(replanned.clubDeadline!))
  expect(replanned.officialDeadline).not.toBeNull()
  await closeRail(page)
  // The List view is gone (S3): the flow dot carries the same rule-engine Due and opens the same details.
  const dot = page.getByTestId("flow-node-purchaseRequest")
  await expect(dot).toHaveAttribute("aria-label", new RegExp(`Due ${fmtShort(replanned.clubDeadline!)}\\.`))
  await dot.click()
  await expect(page.getByTestId("task-detail").getByTestId("task-due").locator("strong")).toHaveText(fmtShort(replanned.clubDeadline!))
})

test("the flow opens every step of the event", async ({ page }) => {
  await closeRail(page)
  const steps = page.getByTestId("flow-chart").locator("button.m-dot")
  const count = await steps.count()
  expect(count).toBeGreaterThan(5)
  for (let index = 0; index < count; index++) {
    const title = (await steps.nth(index).getAttribute("aria-label"))!.split(". ")[0]
    await steps.nth(index).click()
    // The details take focus once they are ready for keys; pressing Escape before that would race their first render.
    const heading = page.getByTestId("task-detail").getByRole("heading", { name: title, exact: true })
    await expect(heading).toBeVisible()
    await expect(heading).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(page.getByTestId("task-detail")).toHaveCount(0)
  }
})

test("on phones a flow tooltip keeps the next task in place", async ({ page, isMobile }) => {
  test.skip(!isMobile, "Checks touch input in the vertical flow.")
  const chart = page.getByTestId("flow-chart")
  const invoice = chart.getByTestId("flow-node-invoice")
  await expect(invoice).toBeVisible()
  const scrollWidth = await chart.evaluate(el => el.scrollWidth)
  const tooltip = chart.getByRole("tooltip")

  await invoice.hover()
  await expect(tooltip).toContainText("Collect invoices")
  expect(await chart.evaluate(el => el.scrollWidth)).toBe(scrollWidth)

  await invoice.focus()
  await page.mouse.move(0, 0)
  await expect(tooltip).toBeVisible()
  expect(await chart.evaluate(el => el.scrollWidth)).toBe(scrollWidth)

  await chart.getByTestId("flow-node-attendance").tap()
  await expect(page.getByTestId("task-detail").getByRole("heading", { name: "Submit attendance", exact: true })).toBeFocused()
})

test("the budget keeps its item column visible while scrolling and uses an accounting double rule", async ({ page }) => {
  await page.getByTestId("view-budget").click()
  const budget = page.getByTestId("event-budget")
  const wrap = budget.getByTestId("event-budget-scroll")
  const table = wrap.locator("table")
  await expect(table).toHaveClass(/event-budget-table/)
  await expect(budget.locator("input, select, textarea")).toHaveCount(0)
  const item = table.locator("tbody td").first()
  await expect(item).toHaveCSS("position", "sticky")
  await expect(table.locator("tfoot th").first()).toHaveCSS("border-top-style", "double")
  await wrap.evaluate(el => { el.scrollLeft = el.scrollWidth })
  const edit = item.getByRole("button", { name: "Edit Catering", exact: true })
  const [cell, frame] = await Promise.all([edit.boundingBox(), wrap.boundingBox()])
  expect(cell!.x).toBeGreaterThanOrEqual(frame!.x)
  expect(cell!.x + cell!.width).toBeLessThanOrEqual(frame!.x + frame!.width)
  await edit.press("Enter")
  const editor = page.getByTestId("budget-line-detail")
  await expect(editor.getByLabel("Item", { exact: true })).toBeFocused()
  await editor.getByLabel("Item", { exact: true }).fill("Catering delivery")
  await expect(item).toHaveText("Catering")
  await editor.getByRole("button", { name: "Save changes" }).click()
  await expect(editor).toHaveCount(0)
  await expect(item.getByRole("button", { name: "Edit Catering delivery", exact: true })).toBeFocused()
  expect(await noOverflow(page)).toBeLessThanOrEqual(1)
})

test("event and budget edits persist after reload and Reset demo restores both", async ({ page }) => {
  await changeEventDate(page, "2026-12-03")
  await page.getByTestId("view-budget").click()
  const budget = page.getByTestId("event-budget")
  const editor = page.getByTestId("budget-line-detail")
  await budget.getByRole("button", { name: "Edit Catering", exact: true }).click()
  await editor.getByLabel("Quantity", { exact: true }).fill("35")
  await editor.getByRole("combobox", { name: "Status", exact: true }).selectOption("purchase_approval")
  await editor.getByRole("button", { name: "Save changes" }).click()
  await budget.getByRole("button", { name: "Edit Event supplies", exact: true }).click()
  await editor.getByRole("combobox", { name: "Status", exact: true }).selectOption("purchase_approval")
  await editor.getByRole("button", { name: "Save changes" }).click()
  await expect(budget.locator("tfoot")).toContainText("$2,200.00")
  await budget.getByRole("button", { name: "Funding application", exact: true }).click()
  const funding = page.getByRole("region", { name: "Funding for Networking Night" })
  await expect(funding).toContainText("$2,200.00 requested")
  await expect(funding).toContainText("$2,000.00 allocated")
  await expect(funding.getByRole("button", { name: "Purchase approved: current", exact: true })).toBeVisible()
  await closeRail(page)
  await page.getByTestId("view-flow").click()
  await expect(page.getByTestId("flow-node-purchaseRequest")).toHaveClass(/done/)
  await page.reload()
  await expect(page.getByTestId("event-date-text")).toHaveAttribute("datetime", "2026-12-03")
  await expect(page.getByTestId("flow-node-purchaseRequest")).toHaveClass(/done/)
  await page.getByTestId("view-budget").click()
  await budget.getByRole("button", { name: "Edit Catering", exact: true }).click()
  await expect(editor.getByLabel("Quantity", { exact: true })).toHaveValue("35")
  await expect(editor.getByRole("combobox", { name: "Status", exact: true })).toHaveValue("purchase_approval")
  await editor.getByRole("button", { name: "Cancel", exact: true }).click()
  await resetDemo(page)
  await expect(page.getByTestId("event-date-text")).toHaveAttribute("datetime", "2027-03-25")
  await budget.getByRole("button", { name: "Edit Catering", exact: true }).click()
  await expect(editor.getByLabel("Quantity", { exact: true })).toHaveValue("30")
  await expect(editor.getByRole("combobox", { name: "Status", exact: true })).toHaveValue("food_exception_permit")
})

test("budget inputs stay in Details, where a refused line item can be retried and deleted", async ({ page }) => {
  await page.getByTestId("view-budget").click()
  const budget = page.getByTestId("event-budget")
  const editor = page.getByTestId("budget-line-detail")
  const add = budget.getByTestId("budget-line-add")
  const rows = budget.locator("tbody tr")
  await expect(rows).toHaveCount(2)

  await add.click()
  await editor.getByLabel("Item", { exact: true }).fill("Discard this draft")
  await editor.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(rows).toHaveCount(2)
  await expect(add).toBeFocused()

  await add.click()
  await editor.getByLabel("Item", { exact: true }).fill("Fictional printing")
  await editor.getByRole("combobox", { name: "Category", exact: true }).selectOption("speaker")
  await editor.getByLabel("Quantity", { exact: true }).fill("12")
  await editor.getByLabel("Unit price ($)", { exact: true }).fill("3.25")
  for (const label of ["Quantity", "Unit price ($)"]) {
    const field = await editor.getByLabel(label, { exact: true }).boundingBox()
    expect(field!.width).toBeGreaterThanOrEqual(100)
  }
  await editor.getByRole("combobox", { name: "Funding source", exact: true }).selectOption("sponsor")
  await editor.getByRole("combobox", { name: "Status", exact: true }).selectOption("quote_gather")
  await expect(editor).toContainText("$39.00")
  await expect(budget.locator("input, select, textarea")).toHaveCount(0)
  await page.evaluate(() => {
    const original = Storage.prototype.setItem
    const fail = function (this: Storage, key: string, value: string) {
      if (key !== "platypus.v1.demo") { original.call(this, key, value); return }
      throw new DOMException("Fictional audit storage refusal", "QuotaExceededError")
    }
    Storage.prototype.setItem = fail
    window.addEventListener("restore-audit-storage", () => { Storage.prototype.setItem = original }, { once: true })
  })
  const save = editor.getByRole("button", { name: "Add item", exact: true })
  await save.click()
  await expect(editor.getByRole("alert")).toContainText("Saving failed")
  await expect(rows).toHaveCount(2)
  await expect(editor.getByLabel("Quantity", { exact: true })).toHaveValue("12")
  await page.evaluate(() => window.dispatchEvent(new Event("restore-audit-storage")))
  await save.click()
  await expect(editor).toHaveCount(0)
  await expect(rows).toHaveCount(3)
  const row = rows.filter({ hasText: "Fictional printing" })
  await expect(row.getByRole("cell")).toHaveText(["Fictional printing", "Speaker", "12", "$3.25", "$39.00", "Sponsor", "Quote Gather"])
  await page.reload()
  await row.getByRole("button", { name: "Edit Fictional printing" }).click()
  await editor.getByRole("button", { name: "Delete line item", exact: true }).click()
  await editor.getByRole("button", { name: "Keep item", exact: true }).click()
  await expect(rows).toHaveCount(3)
  await editor.getByRole("button", { name: "Delete line item", exact: true }).click()
  await editor.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(rows).toHaveCount(2)
  await expect(add).toBeFocused()
})

test("every step in the second event opens", async ({ page }, info) => {
  if (info.project.name === "mobile") await page.getByLabel("Choose an event", { exact: true }).selectOption("e-speaker")
  else await page.getByRole("navigation", { name: "Events", exact: true }).getByRole("button", { name: "Spring Speaker Night", exact: true }).click()
  await closeRail(page)
  const steps = page.getByTestId("flow-chart").locator('[data-testid^="flow-node-"]')
  await expect(page.getByTestId("flow-chart").locator('[aria-label^="Collect speaker details."]')).toHaveCount(1)
  for (let index = 0; index < await steps.count(); index++) {
    const title = (await steps.nth(index).getAttribute("aria-label"))!.split(". ")[0]
    await steps.nth(index).click()
    // The details take focus once they are ready for keys; pressing Escape before that would race their first render.
    const heading = page.getByTestId("task-detail").getByRole("heading", { name: title, exact: true })
    await expect(heading).toBeVisible()
    await expect(heading).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(page.getByTestId("task-detail")).toHaveCount(0)
  }
})

test("keyboard Enter and Space open a flow node; Escape returns focus", async ({ page }) => {
  const node = page.getByTestId("flow-node-purchaseRequest")
  for (const key of ["Enter", "Space"]) {
    await node.focus()
    await page.keyboard.press(key)
    await expect(page.getByTestId("task-detail").getByRole("heading", { name: "Submit the purchase request", exact: true })).toBeFocused()
    await page.keyboard.press("Escape")
    await expect(page.getByTestId("task-detail")).toHaveCount(0)
    await expect(node).toBeFocused()
  }
})
