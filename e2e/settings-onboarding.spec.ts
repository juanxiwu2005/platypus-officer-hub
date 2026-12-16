import { expect, test, type Locator, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, noOverflow, openAsk, viewAs } from "./helpers"
import type { DemoState, OnboardingChecklist } from "../src/data/types"
import { whenGroups } from "../src/components/settings/onboarding/edit"

const read = (page: Page): Promise<DemoState> => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!))
const checklist = async (page: Page): Promise<OnboardingChecklist | undefined> => (await read(page)).org.onboardingChecklist
const titlesIn = (c: OnboardingChecklist | undefined) => c?.modules.flatMap(m => m.items.map(i => i.title)) ?? []
const byDeadline = (c: OnboardingChecklist | undefined, when: string) => whenGroups(c ?? null).find(g => g.when === when)?.rows.map(r => r.item.title)
const nav = (page: Page) => page.getByRole("navigation", { name: "Settings sections" })
const list = (page: Page) => page.getByTestId("onboarding-list")
const group = (page: Page, when: string) => page.locator(`[data-testid="onboarding-group"][data-when="${when}"]`)
const status = (page: Page) => page.getByTestId("onboarding-status")
const undo = (page: Page) => status(page).getByRole("button", { name: "Undo", exact: true })
const item = (page: Page, title: string) => page.getByRole("textbox", { name: `Item: ${title}`, exact: true })
const move = (page: Page, title: string) => page.getByRole("button", { name: `Move ${title}`, exact: true })
const row = (page: Page, title: string) => list(page).getByTestId("onboarding-item").filter({ has: item(page, title) })
const checkbox = (page: Page, title: string) => page.getByRole("checkbox", { name: `Preview: ${title}`, exact: true })

async function serious(page: Page) {
  const { violations } = await new AxeBuilder({ page }).include('[data-testid="onboarding-settings"]')
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()
  return violations.filter(v => v.impact === "serious" || v.impact === "critical").map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).slice(0, 3).join(" ; ")}`)
}

const meeting = (page: Page) => page.getByRole("button", { name: /One-on-one with the president/ })
const documents = (page: Page) => page.getByRole("button", { name: /Read the documents/ })

async function open(page: Page, showChecklist = true) {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline onboarding checklist" } }))
  await page.goto("/#/settings")
  await closeRail(page)
  await nav(page).getByRole("button", { name: "Onboarding", exact: true }).click()
  await expect(page.getByTestId("onboarding-tab")).toBeVisible()
  if (showChecklist) await meeting(page).click()
}

async function startStarter(page: Page) {
  await page.getByRole("button", { name: "Use the Platypus starter", exact: true }).click()
  await expect.poll(async () => titlesIn(await checklist(page)).length).toBe(21)
}

/** Drag to the upper half of a target row, using real touch events on the phone project. */
async function dragBefore(page: Page, handle: Locator, target: Locator, isMobile: boolean) {
  await handle.scrollIntoViewIfNeeded()
  await target.scrollIntoViewIfNeeded()
  const [from, to] = [await handle.boundingBox(), await target.boundingBox()]
  expect(from && to).toBeTruthy()
  const x = Math.round(from!.x + from!.width / 2), start = Math.round(from!.y + from!.height / 2)
  const end = Math.round(to!.y + to!.height / 4)
  if (!isMobile) {
    await page.mouse.move(x, start)
    await page.mouse.down()
    await page.mouse.move(x, end, { steps: 8 })
    await page.mouse.up()
    return
  }
  const client = await page.context().newCDPSession(page)
  await client.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: start }] })
  for (let n = 1; n <= 8; n++) {
    const y = Math.round(start + (end - start) * n / 8)
    await client.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y }] })
  }
  await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
  await client.detach()
}

test("Onboarding puts the editors inside collapsed steps 2 and 4, and both old Settings links still work", async ({ page }) => {
  await page.goto("/#/settings?tab=people&view=officers")
  await closeRail(page)
  await expect(page).toHaveURL(/#\/settings\?tab=onboarding$/)
  await expect(nav(page).getByRole("button", { name: "Onboarding", exact: true })).toHaveAttribute("aria-current", "page")
  const readings = page.getByTestId("onboarding-step-read").getByTestId("handover-readings")
  const checklistBlock = page.getByTestId("onboarding-step-meet").getByTestId("onboarding-settings")
  await expect(readings).toBeHidden()
  await expect(checklistBlock).toBeHidden()
  await documents(page).press("Enter")
  await expect(readings.getByTestId("handover-reading-row").first()).toBeVisible()
  await expect(readings.getByTestId("handover-readings-required")).toHaveText("Required before handover step 2")
  await readings.getByRole("button", { name: "Add a link" }).click()
  await readings.getByLabel("Title", { exact: true }).fill("Fictional committee notes")
  await documents(page).click()
  await expect(readings).toBeHidden()
  await documents(page).click()
  await expect(readings.getByLabel("Title", { exact: true })).toHaveValue("Fictional committee notes")
  await documents(page).click()
  await meeting(page).click()
  await expect(checklistBlock.getByTestId("onboarding-affects")).toHaveText("Shows on: Handover step 4 · Handoffs board")
  await page.goto("/#/settings?tab=people&view=list")
  await expect(page).toHaveURL(/#\/settings\?tab=people$/)
  await expect(page.getByTestId("org-chart")).toBeVisible()
})

test("the list groups all items by deadline, and its preview checkmarks affect neither data nor Undo", async ({ page }) => {
  await open(page)
  await startStarter(page)
  await expect(page.getByTestId("onboarding-group").locator("h4")).toHaveText(["Day 1", "Day 3", "Week 1", "Week 2", "Month 1", "No deadline"])
  expect(await Promise.all(["day1", "day3", "week1", "week2", "month1", "none"].map(w => group(page, w).getByTestId("onboarding-item").count()))).toEqual([1, 3, 4, 12, 1, 0])
  await expect(row(page, "Complete anti-hazing training").locator('[data-source-id="ASU-R-004"]')).toHaveText("ASU rule")
  await page.reload()
  await closeRail(page)
  await meeting(page).click()
  await expect(status(page)).toBeEmpty()
  const before = await checklist(page)
  const box = checkbox(page, "Join the officer group chat")
  await box.check()
  await expect(box).toBeChecked()
  await expect(status(page)).toBeEmpty()
  expect(await checklist(page)).toEqual(before)
  await page.reload()
  await meeting(page).click()
  await expect(box).not.toBeChecked()
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  expect(await serious(page)).toEqual([])
})

test("dragging, keyboard movement and a deadline change all share the saved order and Undo", async ({ page }, info) => {
  await open(page)
  await startStarter(page)
  const first = "Join the officer group chat", title = "Meet your buddy"
  await dragBefore(page, move(page, title), row(page, first), info.project.name === "mobile")
  await expect.poll(async () => byDeadline(await checklist(page), "day3")?.[0]).toBe(title)
  await expect(move(page, title)).toBeFocused()
  await move(page, title).press("ArrowUp")
  await expect.poll(async () => byDeadline(await checklist(page), "day1")?.at(-1)).toBe(title)
  await undo(page).click()
  await expect.poll(async () => byDeadline(await checklist(page), "day3")?.[0]).toBe(title)
  await page.getByRole("combobox", { name: `Deadline for ${title}` }).selectOption("week1")
  await expect.poll(async () => byDeadline(await checklist(page), "week1")?.at(-1)).toBe(title)
  await expect(status(page)).toContainText("Moved “Meet your buddy” · Week 1")
})

test("adding and typing save; inline deletion leaves the list still and Undo restores the original row", async ({ page }) => {
  await open(page)
  await startStarter(page)
  await group(page, "week1").getByRole("button", { name: "Add item to Week 1", exact: true }).click()
  const add = page.getByRole("textbox", { name: "New item for Week 1" })
  await add.fill("Shadow a general meeting")
  await add.press("Enter")
  await expect(add).toBeFocused()
  await add.press("Escape")
  await item(page, "Shadow a general meeting").fill("Shadow a committee meeting")
  await expect.poll(async () => byDeadline(await checklist(page), "week1")?.at(-1)).toBe("Shadow a committee meeting")
  await item(page, "Read the constitution").fill("Read the club constitution")
  await page.reload()
  await closeRail(page)
  await meeting(page).click()
  await expect(item(page, "Read the club constitution")).toBeVisible()
  await expect(status(page)).toBeEmpty()
  const top = () => list(page).evaluate(el => (el as HTMLElement).offsetTop)
  const y = await top()
  const name = "Day 30 review"
  const deleteButton = page.getByRole("button", { name: `Delete ${name}`, exact: true })
  await deleteButton.click()
  const confirm = page.getByRole("group", { name: `Delete “${name}”?` })
  await expect(confirm.getByRole("button", { name: "Cancel" })).toBeFocused()
  await expect.poll(async () => titlesIn(await checklist(page))).toContain(name)
  await confirm.getByRole("button", { name: "Cancel" }).press("Escape")
  await expect(deleteButton).toBeFocused()
  await deleteButton.click()
  await confirm.getByRole("button", { name: "Delete", exact: true }).click()
  await expect(status(page)).toContainText(`Deleted “${name}”`)
  expect(await top()).toBe(y)
  await expect.poll(async () => titlesIn(await checklist(page))).not.toContain(name)
  await undo(page).click()
  await expect.poll(async () => titlesIn(await checklist(page))).toContain(name)
  expect(await top()).toBe(y)
  expect(await serious(page)).toEqual([])
})

test("switching to an officer saves pending text, leaves the readers' preview usable and hides editor controls", async ({ page }) => {
  await open(page)
  await startStarter(page)
  await item(page, "Read the constitution").fill("Read the constitution twice")
  await viewAs(page, "maya")
  await expect.poll(async () => titlesIn(await checklist(page))).toContain("Read the constitution twice")
  await expect(page.getByTestId("new-officers-read-only")).toHaveText("Managed by Alex Rivera (President).")
  await documents(page).click()
  await expect(page.getByTestId("handover-reading-row").first().getByRole("button", { name: /^Edit: / })).toBeDisabled()
  const before = await checklist(page)
  await checkbox(page, "Meet your buddy").check()
  expect(await checklist(page)).toEqual(before)
  await expect(list(page).getByRole("button")).toHaveCount(0)
  await expect(list(page).getByRole("textbox")).toHaveCount(0)
})

test("long items stay inside the list in dark mode with the rail open", async ({ page }, info) => {
  if (info.project.name === "desktop") await page.setViewportSize({ width: 1440, height: 900 })
  await page.emulateMedia({ colorScheme: "dark" })
  await open(page)
  await startStarter(page)
  if (info.project.name === "desktop") await openAsk(page)
  const field = item(page, "Meet your buddy")
  const long = "Learn the room booking requirements, talk with the next program officer and write down questions for your one-on-one"
  await field.fill(long)
  await field.press("Enter")
  await expect(item(page, long)).toHaveValue(long)
  expect(await item(page, long).evaluate(el => el.scrollHeight <= el.clientHeight + 2)).toBe(true)
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  expect(await serious(page)).toEqual([])
})

test("the five handover steps include read-only previews and the real Playbook Handoff link", async ({ page }) => {
  await open(page, false)
  const sequence = page.getByRole("list", { name: "Handover steps" })
  await expect(sequence.locator(":scope > li")).toHaveCount(5)
  await expect(sequence.getByRole("button")).toHaveText([
    /Name the next officer/, /Read the documents/, /Flip the rule cards/, /One-on-one with the president/, /Confirm the handover/,
  ])
  await viewAs(page, "maya")
  const before = await read(page)
  const rules = sequence.getByRole("button", { name: /Flip the rule cards/ })
  await rules.press("Enter")
  await expect(rules).toHaveAttribute("aria-expanded", "true")
  await expect(sequence.getByRole("link", { name: "Open Rules study" })).toHaveAttribute("href", "#/rules?view=study")
  await sequence.locator("summary").click()
  await expect(sequence.getByText(/Register every year through Sun Devil Central/)).toBeVisible()
  const last = sequence.getByRole("button", { name: /Confirm the handover/ })
  await last.click()
  await expect(last).toHaveAttribute("aria-expanded", "true")
  expect((await read(page)).handoffRoles).toEqual(before.handoffRoles)
  expect((await read(page)).learning).toEqual(before.learning)
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  await sequence.getByRole("link", { name: "Open Handoff" }).click()
  await expect(page).toHaveURL(/#\/handoff$/)
  await expect(page.getByTestId("role-handbooks")).toBeVisible()
})
