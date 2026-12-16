import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, viewAs } from "./helpers"
import { incomingIdOf, keepLinksOffline, nameNext, openRolePage, stepOf } from "./handoffHelpers"
import { fmtShort } from "../src/lib/dates"

// S8: hover cards cannot be hovered on a phone, so a tap opens the same card as a sheet at the bottom of the screen.
const phoneOnly = (info: { project: { name: string } }) => test.skip(info.project.name !== "mobile", "touch behaviour is tested on the phone project")
const scan = async (page: Page) => (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations.map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).slice(0, 3).join(" ; ")}`)

test.beforeEach(async ({ page }) => {
  await page.route("**/api/health", r => r.fulfill({ json: { ok: true, configured: false, provider: null, model: null } }))
})

test("Events funding on a phone: each of the six stages opens when tapped, and a tap elsewhere closes it", async ({ page }, info) => {
  phoneOnly(info)
  await page.goto("/#/events?event=e-night&view=budget")
  await closeRail(page)
  await page.getByRole("button", { name: "Funding application", exact: true }).tap()
  const card = page.getByRole("region", { name: "Funding for Networking Night" })
  const dots = card.getByRole("list", { name: "Networking Night funding stages" }).locator("button.chain-btn")
  await expect(dots).toHaveCount(6)
  const stages = ["Budget request", "Budget approved", "Purchase request", "Purchase approved", "Ordered or reimbursed", "Attendance submitted"]
  for (let index = 0; index < stages.length; index++) {
    await dots.nth(index).tap()
    const sheet = card.locator(".hover-card").nth(index)
    await expect(sheet).toBeVisible()
    await expect(sheet).toContainText(stages[index])
    await expect(dots.nth(index)).toHaveAttribute("aria-expanded", "true")
    const box = await sheet.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width)
    await card.getByRole("heading", { name: "Networking Night", exact: true }).tap()
    await expect(sheet).toBeHidden()
  }
  expect(await scan(page)).toEqual([])
})

// The first-week list and its source cards left the handover (2026-11-29, five steps). On the role page each reading shows why to
// read it in the row itself, so a phone needs no card: one tap marks a document read, and a done step reopens when its head is tapped.
test("Handoff on a phone: the next officer taps 'I read this', and a done step reopens when tapped", async ({ page }, info) => {
  phoneOnly(info)
  await openRolePage(page, "r-fin", "Treasurer")
  await nameNext(page, { name: "Taylor Example" })
  await viewAs(page, await incomingIdOf(page, "r-fin"))
  const read = stepOf(page, "read")
  const first = read.getByRole("button", { name: /^I read this: /, pressed: false }).first()
  const box = await first.boundingBox()
  expect(box!.height).toBeGreaterThanOrEqual(44)
  // Open first (2026-11-30): the toggle waits for its link; a tap on the link opens it (the new tab is closed, offline).
  await expect(first).toBeDisabled()
  await keepLinksOffline(page)
  const tab = page.context().waitForEvent("page")
  await read.getByTestId("reading-list").locator("li").first().getByRole("link").tap()
  await (await tab).close()
  await first.tap()
  await expect(read.getByTestId("learn-read-count")).toHaveText("1 of 6 read")
  await expect(read.getByRole("button", { name: /^I read this: /, pressed: true })).toHaveCount(1)
  const name = stepOf(page, "name").getByRole("button", { name: /^Step 1: / })
  await expect(name).toHaveAttribute("aria-expanded", "false")
  await name.tap()
  await expect(name).toHaveAttribute("aria-expanded", "true")
  await expect(stepOf(page, "name")).toContainText("Next officer: Taylor Example.")
  expect(await scan(page)).toEqual([])
})

test("Events flow steps open the shared task details with deadlines and rule sources", async ({ page }, info) => {
  await page.goto("/#/events")
  await closeRail(page)
  const node = page.getByTestId("flow-node-purchaseRequest")
  if (info.project.name === "mobile") await node.tap()
  else await node.click()
  const panel = page.getByTestId("task-detail")
  await expect(panel).toBeVisible()
  await expect(panel.getByRole("heading", { name: "Submit the purchase request" })).toBeVisible()
  // The shared task details show one Due; the ASU deadline stays in the saved rule-engine output and is not a second date on the panel.
  // The rule source is the official platform the step is filed on, linked from the details.
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!).nodes.find((n: { stepKey?: string; eventId?: string }) => n.stepKey === "purchaseRequest" && n.eventId === "e-night") as { clubDeadline: string; officialDeadline: string })
  await expect(panel.getByTestId("task-due")).toContainText(`Due ${fmtShort(saved.clubDeadline)}`)
  expect(saved.officialDeadline > saved.clubDeadline).toBe(true)
  await expect(panel.locator(".td-head")).not.toContainText(/Start by|Club deadline|ASU/)
  const sources = panel.getByRole("navigation", { name: "External task links" })
  await expect(sources.getByRole("link").first()).toBeVisible()
  await expect(sources.getByRole("link").first()).toHaveAttribute("href", /^https:/)
})

test("navigation: the second group has a title on wide screens and stays hidden on a phone", async ({ page }, info) => {
  await page.goto("/#/")
  const label = page.locator("nav.sidenav .group")
  await expect(label).toHaveText("Reference")
  if (info.project.name === "mobile") await expect(label).toBeHidden()
  else await expect(label).toBeVisible()
})

test("navigation: Tasks counts open work separately from unread private updates", async ({ page }) => {
  await page.goto("/#/")
  await closeRail(page)
  const count = page.getByTestId("nav-open-tasks")
  const initial = await count.innerText()
  // The sample club's week leaves the president two unread updates (a help request and an unclaimed task).
  await expect(page.getByTestId("bell")).toHaveAccessibleName("Private updates, 2 unread")
  await page.evaluate(() => {
    const raw = JSON.parse(localStorage.getItem("platypus.v1.demo")!)
    const viewer = raw.viewerId
    raw.notifications = [0, 1, 2].map(i => ({ id: `n-test-${i}`, recipientId: viewer, nodeId: raw.nodes[0].id, kind: "info", text: "Test update", createdOn: raw.today, read: false }))
    localStorage.setItem("platypus.v1.demo", JSON.stringify(raw))
  })
  await page.reload()
  await closeRail(page)
  await expect(count).toHaveText(initial)
  await expect(page.getByRole("link", { name: /^Plan/ })).toContainText("open tasks")   // FB-8: the count moved from Tasks to Plan
  await expect(page.getByTestId("bell")).toHaveAccessibleName("Private updates, 3 unread")
  expect(await scan(page)).toEqual([])
})
