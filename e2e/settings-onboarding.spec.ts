import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, noOverflow, openDemoMenu, viewAs } from "./helpers"
import type { DemoState, OnboardingChecklist } from "../src/data/types"
import { countForRole } from "../src/lib/checklist"

/*
 * Settings › People & teams › New officers (DECISIONS §2d, §8a, §8b; REVIEW §8, 2026-12-05). The role × item matrix is the one
 * editor: a sticky Item column and a sticky header of role names with team dots, rows grouped by When, real checkboxes, a role
 * header that ticks or clears its column and an "All roles" box that does the same for a row, each with Undo; items are added at the
 * bottom of their group, renamed inline and deleted with Undo. On a phone one role shows at a time, picked from a list. Handover
 * readings sit unfolded above it. Fictional seed club only.
 *
 * The template v1 and v2 tests (modules, drag and drop, Paste a list, the Everyone column, the totals row) left with those features.
 */
const read = (page: Page): Promise<DemoState> => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!))
const checklist = async (page: Page): Promise<OnboardingChecklist | undefined> => (await read(page)).org.onboardingChecklist
const itemOf = (c: OnboardingChecklist | undefined, title: string) => c?.modules.flatMap(m => m.items).find(i => i.title === title)
const titlesIn = (c: OnboardingChecklist | undefined) => c?.modules.flatMap(m => m.items.map(i => i.title)) ?? []
// The frame is scrolled back to its top-left corner first: rows under the frozen header or Item column are partly covered by design,
// which axe would report as small targets.
const serious = async (page: Page) => {
  await page.getByTestId("onboarding-frame").evaluateAll(els => { els.forEach(el => el.scrollTo(0, 0)); scrollTo(0, 0) })
  return (await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations
  .filter(v => v.impact === "serious" || v.impact === "critical").map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).slice(0, 3).join(" ; ")}`)
}

const nav = (page: Page) => page.getByRole("navigation", { name: "Settings sections" })
const views = (page: Page) => page.getByRole("group", { name: "Roles view" })
const matrix = (page: Page) => page.getByTestId("onboarding-matrix")
const group = (page: Page, when: string) => page.locator(`[data-testid="onboarding-group"][data-when="${when}"]`)
/** The item row whose title is exactly `title`. */
const row = (page: Page, title: string) => page.getByTestId("onboarding-item").filter({ has: page.locator(".ck-ttl", { hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) })
const box = (page: Page, role: string, title: string) => row(page, title).getByRole("checkbox", { name: `${role} gets ${title}`, exact: true })
const header = (page: Page, roleId: string) => matrix(page).locator(`[data-testid="onboarding-role"][data-role-id="${roleId}"]`)
const status = (page: Page) => page.getByTestId("onboarding-status")
const undo = (page: Page) => status(page).getByRole("button", { name: "Undo", exact: true })
const roleOrder = (page: Page) => matrix(page).getByTestId("onboarding-role").evaluateAll(els => els.map(e => e.getAttribute("data-role-id")))

async function open(page: Page) {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline onboarding checklist" } }))
  await page.goto("/#/settings")
  await closeRail(page)
  await nav(page).getByRole("button", { name: "People & teams", exact: true }).click()
  await views(page).getByRole("button", { name: "New officers", exact: true }).click()
  await expect(page.getByTestId("onboarding-settings")).toBeVisible()
}
async function startStarter(page: Page) {
  await page.getByRole("button", { name: "Use the Platypus starter", exact: true }).click()
  await expect(matrix(page)).toBeVisible()
  await expect.poll(async () => titlesIn(await checklist(page)).length).toBe(21)
}

test("New officers is the third view of People & teams; the old Onboarding tab is gone and its link opens this view", async ({ page }) => {
  await page.goto("/#/settings?tab=onboarding")
  await closeRail(page)
  await expect(nav(page).getByRole("button", { name: "Onboarding & handover", exact: true })).toHaveCount(0)
  await expect(nav(page).getByRole("button", { name: "People & teams", exact: true })).toHaveAttribute("aria-current", "page")
  await expect(views(page).getByRole("button")).toHaveText(["Chart", "Contact list", "New officers"])
  await expect(views(page).getByRole("button", { name: "New officers", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(page).toHaveURL(/#\/settings\?tab=people&view=officers$/)
  // Readings first, unfolded and marked as required; then the checklist with its one "Shows on" line; no live preview.
  const readings = page.getByTestId("handover-readings"), checklistBlock = page.getByTestId("onboarding-settings")
  await expect(readings.getByTestId("handover-readings-required")).toHaveText("Required before handover step 2")
  await expect(readings.getByTestId("handover-reading-row").first()).toBeVisible()
  expect((await readings.boundingBox())!.y).toBeLessThan((await checklistBlock.boundingBox())!.y)
  await expect(page.getByTestId("onboarding-affects")).toHaveText("Shows on: Handover step 4 · Handoffs board")
  await expect(page.getByText("What new presidents see")).toHaveCount(0)
  // The chart's add buttons belong to the Chart only.
  await expect(page.getByRole("button", { name: "+ Role", exact: true })).toHaveCount(0)
  await views(page).getByRole("button", { name: "Chart", exact: true }).click()
  await expect(page).toHaveURL(/#\/settings\?tab=people$/)
  await expect(page.getByTestId("org-chart")).toBeVisible()
})

test("the starter shows as a matrix: rows grouped by When, team-ordered role headers with dots, real checkboxes, and no tags or modules", async ({ page }, info) => {
  await open(page)
  await startStarter(page)
  await expect(page.getByTestId("onboarding-group").locator(".ck-gh")).toHaveText([/^Day 1/, /^Day 3/, /^Week 1/, /^Week 2/, /^Month 1/, /^No deadline/])
  expect(await Promise.all(["day1", "day3", "week1", "week2", "month1", "none"].map(w => group(page, w).getByTestId("onboarding-item").count()))).toEqual([1, 3, 4, 12, 1, 0])
  // Team by team, as People & teams orders them, each with its team's tone.
  expect(await roleOrder(page)).toEqual(["r-pres", "r-events", "r-sec", "r-mkt", "r-fin"])
  expect(await matrix(page).locator(".ck-tdot").evaluateAll(els => els.map(e => [...e.classList].find(c => c.startsWith("wfx-tone-"))))).toEqual(["wfx-tone-0", "wfx-tone-1", "wfx-tone-1", "wfx-tone-2", "wfx-tone-3"])
  const saved = (await checklist(page))!
  await expect(header(page, "r-fin")).toContainText(`${countForRole(saved, "r-fin")} items`)
  // No "All roles / Only this role" tags, no module rows, no grips, no Paste a list.
  await expect(matrix(page).getByText(/Only this role/)).toHaveCount(0)
  await expect(page.getByTestId("onboarding-module")).toHaveCount(0)
  // (The handover readings above keep their own Move up and Move down buttons.)
  await expect(page.getByTestId("onboarding-settings").getByRole("button", { name: /^Move / })).toHaveCount(0)
  await expect(page.getByRole("button", { name: "Paste a list", exact: true })).toHaveCount(0)
  // The ASU rule chip stays.
  await expect(row(page, "Complete anti-hazing training").locator('[data-source-id="ASU-R-004"]')).toHaveText("ASU rule")
  // Cells are checkboxes with targets of at least 32 px.
  // President is the first column, the one a phone shows first.
  const cell = box(page, "President", "Join the officer group chat")
  await expect(cell).toBeChecked()
  const target = (await cell.locator("xpath=..").boundingBox())!
  expect(Math.min(target.width, target.height)).toBeGreaterThanOrEqual(32)
  await cell.uncheck()
  await expect.poll(async () => itemOf(await checklist(page), "Join the officer group chat")?.hiddenFor).toEqual(["r-pres"])
  // A phone shows one role at a time, so the All roles column is only on wider screens.
  if (info.project.name !== "mobile") await expect(row(page, "Join the officer group chat").getByRole("checkbox", { name: "All roles get Join the officer group chat", exact: true })).not.toBeChecked()
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  expect(await serious(page)).toEqual([])
})

test("a role header ticks or clears its whole column, an item's All roles box its whole row, and Undo takes each back", async ({ page }) => {
  await open(page)
  await startStarter(page)
  const before = (await checklist(page))!
  // A phone shows one role at a time: pick Secretary first.
  if (test.info().project.name === "mobile") await page.getByTestId("onboarding-role-pick").selectOption("r-sec")
  const sec = header(page, "r-sec").getByRole("button")
  await expect(sec).toHaveAccessibleName(/^Secretary \d+ items? of 21, Operations\. Tick the whole column$/)
  await sec.click()
  await expect(status(page)).toContainText("Secretary gets every item now")
  await expect.poll(async () => countForRole((await checklist(page))!, "r-sec")).toBe(21)
  await expect(sec).toHaveAccessibleName(/Clear the whole column$/)
  await sec.click()
  await expect(status(page)).toContainText("Secretary gets no items now")
  await expect.poll(async () => countForRole((await checklist(page))!, "r-sec")).toBe(0)
  await undo(page).click()
  await expect.poll(async () => countForRole((await checklist(page))!, "r-sec")).toBe(21)
  await undo(page).click()
  await expect.poll(async () => countForRole((await checklist(page))!, "r-sec")).toBe(countForRole(before, "r-sec"))
  // A partly ticked row is mixed; its box gives the item to every role, then to none. A phone has no All roles column.
  if (test.info().project.name === "mobile") return
  const all = row(page, "Complete Officer Training").getByRole("checkbox", { name: "All roles get Complete Officer Training", exact: true })
  expect(await all.evaluate(el => (el as HTMLInputElement).indeterminate)).toBe(true)
  await all.check()
  await expect(status(page)).toContainText("Every role gets “Complete Officer Training” now")
  await expect.poll(async () => itemOf(await checklist(page), "Complete Officer Training")?.everyone).toBe(true)
  await all.uncheck()
  await expect(status(page)).toContainText("No role gets “Complete Officer Training” now")
  await expect.poll(async () => { const i = itemOf(await checklist(page), "Complete Officer Training"); return i && { everyone: i.everyone, roleIds: i.roleIds } }).toEqual({ everyone: false, roleIds: [] })
  await undo(page).click()
  await expect.poll(async () => itemOf(await checklist(page), "Complete Officer Training")?.everyone).toBe(true)
})

test("items are added at the bottom of their group, renamed and moved to another When inline, and deleted with Undo", async ({ page }) => {
  await open(page)
  await startStarter(page)
  // Add: the field opens in place, Enter adds and keeps it open for the next one, Escape closes it.
  await group(page, "week1").getByRole("button", { name: "Add item to Week 1", exact: true }).click()
  const field = page.getByRole("textbox", { name: "New item for Week 1", exact: true })
  await expect(field).toBeFocused()
  await field.fill("Shadow a general meeting")
  await field.press("Enter")
  await expect(field).toBeFocused()
  await expect(status(page)).toContainText("Added “Shadow a general meeting” for every role")
  await expect(group(page, "week1").getByTestId("onboarding-item").last()).toContainText("Shadow a general meeting")
  await field.press("Escape")
  await expect(group(page, "week1").getByRole("button", { name: "Add item to Week 1", exact: true })).toBeFocused()
  await expect.poll(async () => itemOf(await checklist(page), "Shadow a general meeting")?.everyone).toBe(true)
  // An empty group takes items too.
  await group(page, "none").getByRole("button", { name: "Add item to No deadline", exact: true }).click()
  await page.getByRole("textbox", { name: "New item for No deadline", exact: true }).fill("Write a note to next year's officer")
  await page.getByRole("textbox", { name: "New item for No deadline", exact: true }).press("Enter")
  await expect(group(page, "none").getByTestId("onboarding-item")).toHaveCount(1)
  // Rename and move to another When in one go.
  await row(page, "Read the constitution").getByRole("button", { name: "Edit Read the constitution", exact: true }).click()
  await page.getByRole("textbox", { name: "Item title", exact: true }).fill("Read the club constitution")
  await page.getByRole("combobox", { name: "When for Read the constitution", exact: true }).selectOption("day1")
  await page.getByRole("textbox", { name: "Item title", exact: true }).press("Enter")
  await expect(group(page, "day1").getByTestId("onboarding-item").filter({ hasText: "Read the club constitution" })).toHaveCount(1)
  await expect(status(page)).toContainText("Moved “Read the club constitution” to Day 1")
  await expect.poll(async () => itemOf(await checklist(page), "Read the club constitution")?.when).toBe("day1")
  // Escape cancels a rename.
  await row(page, "Meet your buddy").getByRole("button", { name: "Edit Meet your buddy", exact: true }).click()
  await page.getByRole("textbox", { name: "Item title", exact: true }).fill("Not this")
  await page.getByRole("textbox", { name: "Item title", exact: true }).press("Escape")
  await expect(row(page, "Meet your buddy")).toHaveCount(1)
  expect(titlesIn(await checklist(page))).not.toContain("Not this")
  // Delete: focus moves on, Undo brings it back.
  await row(page, "Day 30 review").getByRole("button", { name: "Delete Day 30 review", exact: true }).click()
  await expect(status(page)).toContainText("Deleted “Day 30 review”")
  await expect(group(page, "month1").getByRole("button", { name: "Add item to Month 1", exact: true })).toBeFocused()
  await expect.poll(async () => titlesIn(await checklist(page))).not.toContain("Day 30 review")
  await undo(page).click()
  await expect.poll(async () => titlesIn(await checklist(page))).toContain("Day 30 review")
  expect(await serious(page)).toEqual([])
})

test("the checklist survives a reload, and an open rename is saved when the page reloads right after it", async ({ page }) => {
  await open(page)
  await startStarter(page)
  await box(page, "President", "Hand over account access").uncheck()
  await row(page, "Read the constitution").getByRole("button", { name: "Edit Read the constitution", exact: true }).click()
  await page.getByRole("textbox", { name: "Item title", exact: true }).fill("Read the constitution twice")
  await page.reload()
  await closeRail(page)
  expect(titlesIn(await checklist(page))).toContain("Read the constitution twice")
  await expect(page.getByTestId("new-officers")).toBeVisible()
  await expect(box(page, "President", "Hand over account access")).not.toBeChecked()
  await expect(page.getByTestId("onboarding-item")).toHaveCount(21)
})

test("an open rename is saved before View as switches to an officer who cannot edit the checklist", async ({ page }) => {
  await open(page)
  await startStarter(page)
  await row(page, "Read the constitution").getByRole("button", { name: "Edit Read the constitution", exact: true }).click()
  await page.getByRole("textbox", { name: "Item title", exact: true }).fill("Read the constitution twice")
  await viewAs(page, "maya")
  await page.waitForTimeout(800)
  expect(titlesIn(await checklist(page))).toContain("Read the constitution twice")
})

// Whoever could change the checklist before (onboarding.edit) still can; every other officer reads it.
test("a regular officer reads New officers: who manages it, the readings and the matrix, and nothing to change", async ({ page }) => {
  await open(page)
  await startStarter(page)
  await viewAs(page, "maya")
  await page.goto("/#/settings?tab=people&view=officers")
  await closeRail(page)
  const view = page.getByTestId("new-officers")
  await expect(view.getByTestId("new-officers-read-only")).toHaveText("Managed by Alex Rivera (President).")
  await expect(page.getByTestId("handover-reading-row").first().getByRole("button", { name: /^Edit: / })).toBeDisabled()
  await expect(box(page, "President", "Join the officer group chat")).toBeDisabled()   // President shows first on a phone too
  await expect(header(page, "r-fin").getByRole("button")).toHaveCount(0)
  await expect(page.getByRole("button", { name: /^Add item to / })).toHaveCount(0)
  await expect(page.getByRole("button", { name: /^Delete / })).toHaveCount(0)
  await expect(page.getByTestId("onboarding-group")).toHaveCount(5)   // only groups with items
})

test("dark mode has no serious accessibility issues, with a rename open", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "dark" })
  await open(page)
  expect(await serious(page)).toEqual([])
  await startStarter(page)
  await row(page, "Meet your buddy").getByRole("button", { name: "Edit Meet your buddy", exact: true }).click()
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  expect(await serious(page)).toEqual([])
})

// The Ask side panel stays docked at this width, so the matrix may scroll sideways inside its frame (its Item column stays put);
// the page itself never does.
test("at 1440px role names are not cut, rows are zebra-striped, and only the frame scrolls sideways", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "a desktop width")
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page)
  await startStarter(page)
  const cut = await matrix(page).locator(".ck-rh-name").evaluateAll(els => els.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent))
  expect(cut).toEqual([])
  const rows = group(page, "week2").getByTestId("onboarding-item")
  await expect(rows.nth(0)).not.toHaveClass(/is-z/)
  await expect(rows.nth(1)).toHaveClass(/is-z/)
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
})

test("the header stays frozen while scrolling down to the last item, and focused rows are never hidden under it", async ({ page }) => {
  await open(page)
  await startStarter(page)
  // Scroll whatever holds the page (the window, or the main column on a computer) until the frame sits under the top bar, then
  // scroll only the frame itself down to the last item. scrollIntoView would also move the page and push the header above the bar.
  await page.getByTestId("onboarding-frame").evaluate(async wrap => {
    const bar = document.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0
    let holder = wrap.parentElement
    while (holder && !(holder.scrollHeight > holder.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(holder).overflowY))) holder = holder.parentElement
    ;(holder ?? document.scrollingElement!).scrollBy(0, wrap.getBoundingClientRect().top - bar - 8)
    wrap.scrollTop = wrap.scrollHeight
    await new Promise(r => setTimeout(r, 50))
  })
  await expect(row(page, "Day 30 review")).toBeInViewport()
  // Measured on a header cell: the cells are what stick, and a table section's own box stays where the table put it.
  const seen = await matrix(page).locator("thead th.ck-it").evaluate(cell => {
    const thead = cell.closest("thead")!, r = cell.getBoundingClientRect(), bar = document.querySelector(".topbar")?.getBoundingClientRect().bottom ?? 0
    const hit = document.elementFromPoint(r.left + 30, r.top + r.height / 2)
    return { onTop: !!hit && thead.contains(hit), belowBar: r.top >= bar - 1, inViewport: r.top >= 0 && r.bottom <= innerHeight }
  })
  expect(seen).toEqual({ onTop: true, belowBar: true, inViewport: true })
  // The first group is under the header now, not beside it.
  const [head, first] = [(await matrix(page).locator("thead th.ck-it").boundingBox())!, (await group(page, "day1").locator(".ck-group").boundingBox())!]
  expect(first.y).toBeLessThan(head.y)
  const hidden = await page.getByTestId("onboarding-frame").evaluate(async wrap => {
    const head = wrap.querySelector("thead th.ck-it")!
    wrap.scrollTop = wrap.scrollHeight
    await new Promise(r => setTimeout(r, 50))
    const out: string[] = []
    for (const f of [...wrap.querySelectorAll<HTMLButtonElement>("button.ck-ttl")].reverse()) {
      f.focus()
      await new Promise(r => setTimeout(r, 0))
      const fr = f.getBoundingClientRect(), hr = head.getBoundingClientRect()
      if (fr.top < hr.bottom - 1) out.push(`${f.textContent}: ${Math.round(hr.bottom - fr.top)}px`)
    }
    return out
  })
  expect(hidden).toEqual([])
})

test("on a phone one role shows at a time, picked from a list, and nothing scrolls sideways", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "a phone width")
  await open(page)
  await startStarter(page)
  const pick = page.getByTestId("onboarding-role-pick")
  await expect(pick).toBeVisible()
  await expect(pick.locator("option")).toHaveText([/^President \(\d+ items\)$/, /^Events lead/, /^Secretary/, /^Marketing lead/, /^Treasurer/])
  const shown = () => matrix(page).getByTestId("onboarding-role").evaluateAll(els => els.filter(e => (e as HTMLElement).offsetParent !== null).map(e => e.getAttribute("data-role-id")))
  expect(await shown()).toEqual(["r-pres"])
  await pick.selectOption("r-fin")
  expect(await shown()).toEqual(["r-fin"])
  await expect(box(page, "Treasurer", "Get added as a bank co-signer")).toBeVisible()
  await expect(box(page, "President", "Get added as a bank co-signer")).toBeHidden()
  await box(page, "Treasurer", "Get added as a bank co-signer").uncheck()
  await expect.poll(async () => countForRole((await checklist(page))!, "r-fin")).toBe(14)
  const frame = page.getByTestId("onboarding-frame")
  expect(await frame.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  const size = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: size.height })
  expect(await frame.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  await page.setViewportSize(size)
  // The last rows scroll clear of the floating Ask button.
  const fab = (await page.locator(".ask-fab").boundingBox())!
  const lastRow = await frame.evaluate(wrap => {
    scrollBy(0, wrap.getBoundingClientRect().bottom - innerHeight)
    wrap.scrollTop = 1e6
    const rows = wrap.querySelectorAll("tbody tr")
    return rows[rows.length - 1].getBoundingClientRect().bottom
  })
  expect(lastRow).toBeLessThanOrEqual(fab.y)
  expect(await serious(page)).toEqual([])
})

// Teams are edited on the Chart (DECISIONS §4); the matrix only shows them.
test("renaming a team or moving a role on the Chart changes the matrix's column order and team names", async ({ page }) => {
  await open(page)
  await startStarter(page)
  await views(page).getByRole("button", { name: "Chart", exact: true }).click()
  await page.locator('[data-testid="team-chip"][data-team-id="workflow-finance"]').click()
  await page.getByTestId("roles-inspector").getByLabel("Name", { exact: true }).fill("Money")
  await expect.poll(async () => (await read(page)).org.workflowTeams!.find(t => t.id === "workflow-finance")!.name).toBe("Money")
  if (test.info().project.name === "mobile") await page.keyboard.press("Escape") // Details is a sheet over the chart on a phone
  await page.getByRole("button", { name: "Team for Secretary: Operations", exact: true }).click()
  await page.getByRole("menu", { name: "Team for Secretary" }).getByRole("menuitemradio", { name: "Marketing" }).click()
  await expect.poll(async () => (await read(page)).org.workflowRoleTeams!["r-sec"]).toBe("workflow-marketing")
  await views(page).getByRole("button", { name: "New officers", exact: true }).click()
  await expect(matrix(page)).toBeVisible()
  expect(await roleOrder(page)).toEqual(["r-pres", "r-events", "r-mkt", "r-sec", "r-fin"])
  if (test.info().project.name === "mobile") await page.getByTestId("onboarding-role-pick").selectOption("r-fin")   // one role at a time on a phone
  await expect(header(page, "r-fin").getByRole("button")).toHaveAccessibleName(/^Treasurer \d+ items? of \d+, Money\. /)
  // The checklist stores role ids only: the move changed no item.
  expect(JSON.stringify(await checklist(page))).not.toContain("workflow-")
})

test("Reset demo drops the checklist and the Undo history of the old one", async ({ page }) => {
  await open(page)
  await startStarter(page)
  await box(page, "President", "Meet your buddy").uncheck()
  await expect.poll(async () => itemOf(await checklist(page), "Meet your buddy")?.hiddenFor).toEqual(["r-pres"])
  await openDemoMenu(page)
  await page.getByTestId("reset-demo").click()
  await expect(page.getByTestId("reset-demo-confirm")).toBeVisible()
  await page.evaluate(() => (document.querySelector("[data-testid=reset-demo-confirm]") as HTMLButtonElement).click())
  await expect(page.getByTestId("onboarding-empty")).toBeVisible()
  await page.waitForTimeout(800)
  expect((await checklist(page)) ?? null).toBeNull()
  await expect(undo(page)).toHaveCount(0)
})

test("a damaged saved checklist never breaks Settings: what can be read shows, the rest says it could not be read", async ({ page }) => {
  const errors: string[] = []
  page.on("pageerror", e => errors.push(e.message))
  await open(page)
  const seed = async (value: unknown) => {
    await page.evaluate(v => { const s = JSON.parse(localStorage.getItem("platypus.v1.demo")!); s.org.onboardingChecklist = v; localStorage.setItem("platypus.v1.demo", JSON.stringify(s)) }, value)
    await page.reload()
    await closeRail(page)
    await expect(page.getByTestId("new-officers")).toBeVisible()
  }
  // A module without its items list (and a template v1 "who"): no rows, and no crash.
  await seed({ version: 1, updatedOn: "", modules: [{ id: "a", title: "Damaged module", when: "none", who: "new" }] })
  await expect(page.getByTestId("onboarding-item")).toHaveCount(0)
  // Not a checklist at all: the empty state, one line saying so, and the starter still works over it.
  await seed({ version: 7, modules: "nope" })
  await expect(page.getByTestId("onboarding-empty")).toContainText("The saved checklist could not be read.")
  await startStarter(page)
  await expect(page.getByTestId("onboarding-empty")).toHaveCount(0)
  expect(errors).toEqual([])
})
