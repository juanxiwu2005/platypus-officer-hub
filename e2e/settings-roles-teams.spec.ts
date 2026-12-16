import { expect, test, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { closeRail, noOverflow } from "./helpers"
import type { DemoState } from "../src/data/types"

// Settings › People & teams (concept C, docs/feedback-fix/ROLES_TEAMS_CONCEPTS_2026-11-19.md): org chart + workflow team areas; the picked role or team opens in the side panel's Details (Juanxi, 2026-12-02).
// Settings redesign (DECISIONS §4, 2026-12-05): teams are edited here, on the Chart (team chips and areas, the team menu on each role
// card, the team editor in Details); Settings › Workflow only links here.
const read = (page: Page): Promise<DemoState> => page.evaluate(() => JSON.parse(localStorage.getItem("platypus.v1.demo")!))
const serious = async (page: Page, include?: string) => (await (include ? new AxeBuilder({ page }).include(include) : new AxeBuilder({ page })).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze()).violations
  .filter(v => v.impact === "serious" || v.impact === "critical").map(v => `${v.id}: ${v.nodes.map(n => n.target.join(" ")).slice(0, 3).join(" ; ")}`)
const nav = (page: Page) => page.getByRole("navigation", { name: "Settings sections" })

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", route => route.fulfill({ status: 503, json: { configured: false, message: "Offline roles and teams" } }))
  await page.goto("/#/settings")
  await nav(page).getByRole("button", { name: "People & teams", exact: true }).click()
  await expect(page.getByTestId("org-chart")).toBeVisible()
})

const inspector = (page: Page) => page.getByTestId("roles-inspector")
const zone = (page: Page, label: string) => page.getByRole("button", { name: `${label}, edit team`, exact: true })

test("the chart shows each team name without step counts; a card's team menu moves a role, with Undo", async ({ page }) => {
  for (const label of ["Club leadership", "Operations", "Marketing", "Finance"]) await expect(zone(page, label)).toBeVisible()
  await expect(page.getByTestId("team-zone")).toHaveCount(4)
  await expect(page.getByTestId("team-chip")).toHaveCount(4)
  // No second editor beside the chart: nothing is open until a role is picked, and then it opens in the side panel's Details.
  await expect(inspector(page)).toHaveCount(0)
  if (test.info().project.name !== "mobile") { // on a phone the side panel is closed until something opens in it
    await page.getByTestId("tab-details").click() // the side panel opens on Ask
    await expect(page.getByTestId("detail-empty")).toBeVisible()
  }
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  expect(await serious(page)).toEqual([])

  await page.getByRole("button", { name: "Treasurer, Maya Chen", exact: true }).click()
  await expect(page.getByTestId("rail").getByTestId("roles-inspector")).toBeVisible()
  await expect(inspector(page).getByRole("heading", { level: 3 })).toHaveText("Treasurer")
  await expect(inspector(page).getByLabel("Team", { exact: true })).toHaveValue("workflow-finance")
  await expect(inspector(page).getByTestId("role-team")).not.toContainText("steps")
  // On a phone Details is a sheet over the chart: close it before picking the next role.
  await page.keyboard.press("Escape")
  await expect(inspector(page)).toHaveCount(0)

  // Secretary moves to Marketing from the team menu on its card: the chart's areas follow. Workflow templates name no person.
  await page.getByRole("button", { name: "Team for Secretary: Operations", exact: true }).click()
  const menu = page.getByRole("menu", { name: "Team for Secretary" })
  await expect(menu.getByRole("menuitemradio", { name: "Operations" })).toBeFocused()
  expect(await serious(page, "[data-testid='team-menu']")).toEqual([])
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  await expect(menu).toHaveCount(0)
  await expect.poll(async () => (await read(page)).org.workflowRoleTeams!["r-sec"]).toBe("workflow-marketing")
  const marketing = page.locator('[data-testid="team-zone"][data-team-id="workflow-marketing"]')
  const secretary = page.getByTestId("role-card-r-sec")
  const [z, card] = [(await marketing.boundingBox())!, (await secretary.boundingBox())!]
  expect(card.x).toBeGreaterThanOrEqual(z.x); expect(card.x + card.width).toBeLessThanOrEqual(z.x + z.width + 0.5)
  await nav(page).getByRole("button", { name: "Event workflows", exact: true }).click()
  await expect(page.getByTestId("workflow-teams-note")).toContainText("Teams are edited in People & teams.")
  await page.getByTestId("workflow-task-contentCreation").click()
  await expect(page.getByTestId("workflow-builder-details")).toBeVisible()
  // Workflow templates name no person (Juanxi 2026-12-12): the owner is picked when an event is created.
  await expect(page.getByLabel("Who does it")).toHaveCount(0)
  await closeRail(page)
  await page.getByTestId("workflow-teams-note").getByRole("button", { name: "Edit teams" }).click()
  await expect(page.getByTestId("org-chart")).toBeVisible()
  await page.getByRole("button", { name: "Team for Secretary: Marketing", exact: true }).click()
  await page.getByRole("menu", { name: "Team for Secretary" }).getByRole("menuitemradio", { name: "Operations" }).click()
  await expect.poll(async () => (await read(page)).org.workflowRoleTeams!["r-sec"]).toBe("workflow-operations")
  await page.getByTestId("role-move-status").getByRole("button", { name: "Undo" }).click()
  await expect.poll(async () => (await read(page)).org.workflowRoleTeams!["r-sec"]).toBe("workflow-marketing")
  expect(await serious(page)).toEqual([])
})

test("reporting branches stay straight and clear of long zone labels", async ({ page }) => {
  const state = await read(page)
  const advisor = { ...state.roles[0], id: "r-adv-example", displayName: "Faculty liaison", holderId: null, fn: "advisor" as const }
  const longName = "Finance, procurement, accounting and administrative planning"
  state.org.workflowTeams = state.org.workflowTeams!.map(team => team.id === "workflow-finance" ? { ...team, name: longName } : team)
  state.roles = state.roles.map(role => role.id === "r-fin" ? { ...role, displayName: "WWWWWWWWWWWWWWWWWWWWW" } : role)
  state.roles.push({ ...advisor, reportsToId: null }, { ...advisor, id: "r-adv-explicit", displayName: "Faculty committee member", reportsToId: "r-fin" })
  await page.evaluate(next => localStorage.setItem("platypus.v1.demo", JSON.stringify(next)), state)
  await page.reload()
  const chart = page.getByTestId("org-chart")
  await expect(chart.locator('path[data-from="r-pres"][data-kind="trunk"]')).toHaveCount(1)
  await expect(chart.locator('path[data-from="r-pres"][data-kind="advisory"]')).toHaveCount(1)
  await expect(chart.locator('path[data-from="r-fin"][data-kind="branch"]')).toHaveCount(1)
  const geometry = () => chart.evaluate(element => {
    const canvas = element.querySelector(".rt-canvas")!.getBoundingClientRect()
    const label = element.querySelector('[data-team-id="workflow-finance"] .rt-pill')!.getBoundingClientRect()
    const finance = element.querySelector('[data-testid="role-card-r-fin"]')!
    const card = finance.getBoundingClientRect()
    const button = finance.querySelector(".rt-card-main")!.getBoundingClientRect()
    const content = finance.querySelector(".rt-card-content")!.getBoundingClientRect()
    const endpoints = [...element.querySelectorAll<SVGPathElement>('path[data-kind="branch"]')].map(path => ({
      head: path.getPointAtLength(0), tail: path.getPointAtLength(path.getTotalLength()),
    }))
    const branch = endpoints.find(({ tail }) => Math.abs(canvas.top + tail.y - card.top) <= 1 && canvas.left + tail.x > card.left && canvas.left + tail.x < card.right)
    return {
      clear: !!branch && branch.head.x === branch.tail.x && label.right < canvas.left + branch.tail.x,
      fits: content.top >= button.top && content.bottom <= button.bottom,
    }
  })
  await expect.poll(geometry).toEqual({ clear: true, fits: true })
  await page.setViewportSize({ width: 380, height: 800 })
  const scroller = chart.getByRole("group", { name: /Organization chart/ })
  await scroller.evaluate(element => { element.scrollLeft = element.scrollWidth })
  await expect.poll(geometry).toEqual({ clear: true, fits: true })
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
})

test("+ Team adds a team that is renamed, recoloured and given a lead in Details", async ({ page }) => {
  await page.getByRole("button", { name: "+ Team", exact: true }).click()
  await expect.poll(async () => (await read(page)).org.workflowTeams!.map(t => t.name)).toEqual(["Club leadership", "Operations", "Marketing", "Finance", "New team"])
  await inspector(page).getByLabel("Name", { exact: true }).fill("Outreach")
  await expect.poll(async () => (await read(page)).org.workflowTeams!.at(-1)!.name).toBe("Outreach")
  await inspector(page).getByRole("button", { name: "Red", exact: true }).click()
  await expect.poll(async () => (await read(page)).org.workflowTeams!.at(-1)!.tone).toBe(5)
  if (page.viewportSize()!.width < 1200) {
    await inspector(page).getByLabel("Add a role", { exact: true }).selectOption({ label: "Secretary (now Operations)" })
  } else {
    await expect(inspector(page).getByLabel("Add a role", { exact: true })).toBeHidden()
    await closeRail(page)
    await page.getByRole("button", { name: "Team for Secretary: Operations", exact: true }).click()
    await page.getByRole("menuitemradio", { name: "Outreach" }).click()
    await page.getByRole("button", { name: "Outreach, 1 role, edit team" }).click()
  }
  await inspector(page).getByLabel("Team lead", { exact: true }).selectOption("r-sec")
  await expect.poll(async () => (await read(page)).org.workflowTeams!.at(-1)!.leadRoleId).toBe("r-sec")
  await expect(page.getByRole("button", { name: "Secretary, Priya Nair · Team lead", exact: true })).toBeVisible()
  expect(await serious(page, "[data-testid='roles-inspector']")).toEqual([])
})

test("deleting a preset team asks where its roles and steps go, saves a workflow version, and Undo brings it back", async ({ page }) => {
  await zone(page, "Finance").click()
  await inspector(page).getByRole("button", { name: "Delete team", exact: true }).click()
  const dialog = page.getByRole("dialog", { name: "Delete Finance?" })
  await expect(dialog).toContainText("Events already made keep their own copy.")
  expect(await serious(page, "[data-testid='delete-team-dialog']")).toEqual([])
  await dialog.getByLabel("1 role moves to").selectOption({ label: "Operations" })
  // General event has 12 Finance steps; the four "(ASU detailed)" preset workflows add 28.
  await dialog.getByLabel("40 steps in 5 workflows move to").selectOption({ label: "Club leadership" })
  await dialog.getByRole("button", { name: "Delete team", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect.poll(async () => (await read(page)).org.workflowTeams!.map(t => t.name)).toEqual(["Club leadership", "Operations", "Marketing"])
  await expect(zone(page, "Club leadership")).toBeVisible()
  await page.getByTestId("team-deleted").getByRole("button", { name: "Undo" }).click()
  await expect.poll(async () => (await read(page)).org.workflowTeams!.map(t => t.name)).toEqual(["Club leadership", "Operations", "Marketing", "Finance"])
  await expect(zone(page, "Finance")).toBeVisible()
})

test("the chart and the officer directory open the same role Details", async ({ page }) => {
  const marketing = page.getByRole("button", { name: "Marketing lead, Sam Okafor", exact: true })
  await marketing.click()
  await expect(inspector(page).getByRole("heading", { level: 3 })).toHaveText("Marketing lead")
  await expect(marketing).toHaveAttribute("aria-pressed", "true")
  await inspector(page).getByLabel("Duties", { exact: true }).focus()
  await page.keyboard.press("Escape")
  await expect(inspector(page)).toHaveCount(0)
  await expect(marketing).toHaveAttribute("aria-pressed", "false")

  const directory = page.getByTestId("officer-directory")
  const treasurer = directory.getByRole("row").filter({ hasText: "Treasurer" })
  await expect(directory.getByRole("columnheader", { name: "Team", exact: true })).toHaveCount(1)
  await expect(treasurer).toContainText("Finance")
  await expect(directory.getByRole("button", { name: "Copy all emails" })).toBeVisible()
  // Clicking the officer cell also opens the row's Details.
  await treasurer.getByRole("cell").filter({ hasText: "Maya Chen" }).click({ force: true })
  await expect(inspector(page).getByRole("heading", { level: 3 })).toHaveText("Treasurer")
  if (test.info().project.name === "mobile") await page.keyboard.press("Escape")
  expect(await noOverflow(page)).toBeLessThanOrEqual(0)
  expect(await serious(page)).toEqual([])
})

test("with the side panel open at 1440px the chart keeps the section's width and a picked role opens in Details", async ({ page }) => {
  test.skip(test.info().project.name === "mobile", "A desktop width")
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.getByTestId("rail")).toBeVisible()
  await page.getByRole("button", { name: "Treasurer, Maya Chen", exact: true }).click()
  await expect(page.getByTestId("rail").getByTestId("roles-inspector")).toBeVisible()
  const chart = (await page.getByTestId("org-chart").boundingBox())!, section = (await page.getByTestId("people-settings").boundingBox())!
  expect(chart.width).toBeGreaterThanOrEqual(section.width * 0.8)
})

test("drags a role to an empty team, then Undo restores its previous team", async ({ page, context }, info) => {
  await page.getByRole("button", { name: "+ Team", exact: true }).click()
  const teamId = (await read(page)).org.workflowTeams!.at(-1)!.id
  await page.keyboard.press("Escape")
  await expect(inspector(page)).toHaveCount(0)
  const role = page.getByRole("button", { name: "Secretary, Priya Nair", exact: true })
  const target = page.getByRole("button", { name: "New team, 0 roles, edit team" })
  await page.getByTestId("org-chart").scrollIntoViewIfNeeded()
  await role.scrollIntoViewIfNeeded()
  const center = async (locator: typeof role) => {
    const box = (await locator.boundingBox())!
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  const start = await center(role), end = await center(target)
  if (info.project.name === "mobile") {
    const session = await context.newCDPSession(page)
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [start] })
    await expect(page.getByTestId("role-drag-preview")).toBeVisible()
    await session.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [end] })
    await expect(target).toHaveClass(/is-drop-target/)
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
    await session.detach()
  } else {
    await page.mouse.move(start.x, start.y)
    await page.mouse.down()
    await page.mouse.move(end.x, end.y, { steps: 8 })
    await expect(target).toHaveClass(/is-drop-target/)
    await page.mouse.up()
  }
  await expect.poll(async () => (await read(page)).org.workflowRoleTeams!["r-sec"]).toBe(teamId)
  await expect(page.getByTestId("roles-inspector")).toHaveCount(0)
  const status = page.getByTestId("role-move-status")
  await expect(status).toContainText("Moved Secretary to New team.")
  await status.getByRole("button", { name: "Undo" }).click()
  await expect.poll(async () => (await read(page)).org.workflowRoleTeams!["r-sec"]).toBe("workflow-operations")
})
