import { expect, type Page } from "@playwright/test"
import type { ReminderMode, ReminderRule } from "../src/data/types"
import { closeRail } from "./helpers"
import { savedDemo } from "./demo-contract"

/**
 * The four older reminders (latest start, 3 days before due, due, 3 days overdue), saved as a club's own rules so they are not read
 * as the old default. Since Juanxi 2026-12-12 a club gets "created / latest start / due"; the seed's Speaker Night tasks are assigned
 * on the demo day, so under that default every owner gets a long "new task" email. The specs that test drafting, editing and
 * recording emails on the seed club keep the small plan these rules give: Maya 1 task, Jordan 3, Priya 1.
 */
export const OLDER_REMINDER_RULES: ReminderRule[] = [
  { id: "start-day", anchor: "latest_start", days: 0 },
  { id: "three-before", anchor: "before_due", days: 3 },
  { id: "due-day", anchor: "due", days: 0 },
  { id: "three-after", anchor: "overdue", days: 3 },
]

/**
 * Opens the reminder centre on the current reminder plan. Since S2 (2026-11-22) every loaded, reset or imported demo is upgraded
 * automatically, so this only checks that: the "Enable updated reminders" card must not appear. The name is kept for older specs.
 * `mode` saves another sending choice first (the sample club starts on "review_then_auto"), the way Settings would store it.
 * `rules` saves the club's reminders the same way: the four older reminders unless a spec passes null to keep the club's default.
 */
export async function enableUpdatedReminders(page: Page, mode?: ReminderMode, rules: ReminderRule[] | null = OLDER_REMINDER_RULES) {
  await page.goto("/#/")
  if (mode || rules) {
    await savedDemo(page)
    await page.evaluate(({ mode, rules }) => {
      const s = JSON.parse(localStorage.getItem("platypus.v1.demo")!)
      if (mode) s.org.settings.reminderMode = mode
      if (rules) s.org.settings.reminderRules = rules
      localStorage.setItem("platypus.v1.demo", JSON.stringify(s))
    }, { mode, rules })
    await page.reload()
  }
  await expect(page.getByTestId("reminder-centre")).toBeVisible()
  await closeRail(page)
  await expect.poll(async () => (await savedDemo(page)).reminderRuntime?.version).toBe(2)
  await expect(page.getByTestId("reminder-plan-status")).toHaveCount(0)
}

/**
 * R-S0 (2026-11-27): in the review modes a person's open email is an editable draft whose task links show as
 * `[Open task: <title>]` tokens. The real links are the task entries saved when that email was prepared, one per task in
 * the row's order, written the way the email writes them (taskAccessUrl: event, node, access). Tests that check the
 * address the app wrote read it from the recorded email or the Gmail draft instead.
 */
export async function draftTaskLinks(page: Page, recipientId: string): Promise<string[]> {
  const row = page.locator(`[data-testid="rq-person"][data-recipient="${recipientId}"]`)
  await expect(row.getByTestId("rq-draft-body")).toBeVisible()
  const nodes = await row.getByTestId("rq-person-task").evaluateAll(list => list.map(li => (li as HTMLElement).dataset.node!))
  const origin = new URL(page.url()).origin
  let links: string[] = []
  await expect.poll(async () => {
    const state = await savedDemo(page)
    links = nodes.map(nodeId => {
      const grant = [...(state.taskAccessGrants ?? [])].reverse().find(g => g.nodeId === nodeId && g.issuedOn === state.today)
      const eventId = state.events.find(e => e.id === state.nodes.find(n => n.id === nodeId)?.eventId)?.id
      const params = new URLSearchParams({ ...(eventId ? { event: eventId } : {}), node: nodeId, access: grant ? `${grant.id}.${grant.signature}` : "" })
      return grant ? `${origin}/#/events?${params}` : ""
    })
    return links.every(Boolean)
  }).toBe(true)
  return links
}

/** The open draft's body as the box shows it (task links as tokens). */
export const draftBody = (page: Page, recipientId: string) =>
  page.locator(`[data-testid="rq-person"][data-recipient="${recipientId}"]`).getByTestId("rq-draft-body")

/**
 * Traffic-light board (Juanxi approved z1 v4, 2026-12-02). The home page shows three lights, each collapsed until pressed;
 * a tile opens its Details in the right rail. These open a light, a person's email or a task.
 */
export async function openBand(page: Page, band: "red" | "amber" | "green") {
  await closeRail(page)   // on a phone the side panel covers the board
  if (band !== "red") await showAllLights(page)
  const toggle = page.getByTestId(`band-toggle-${band}`)
  if (await toggle.getAttribute("aria-expanded") === "false") await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
}
/** Day to day only "Needs you now" shows (Juanxi 2026-12-12); this unfolds the other two lights. */
export async function showAllLights(page: Page) {
  const more = page.getByTestId("tb-show-all")
  if (await more.getAttribute("aria-expanded") === "false") await more.click()
  await expect(more).toHaveAttribute("aria-expanded", "true")
}
/** Presses a person's email tile (red when it waits for you, else green) and returns that email in Details. */
export async function openEmail(page: Page, recipientId: string) {
  const tile = (band: string) => page.getByTestId(`band-${band}`).locator(`[data-testid="rq-tile"][data-recipient="${recipientId}"]`)
  let band: "red" | "green" = "red"
  await openBand(page, "red")
  if (!await tile("red").count()) { band = "green"; await openBand(page, "green") }
  await closeRail(page)
  await tile(band).first().click()
  const row = page.getByTestId("board-detail").locator(`[data-testid="rq-person"][data-recipient="${recipientId}"]`)
  await expect(row).toBeVisible()
  return row
}
/** The recipient of the first email tile in the red light. */
export async function firstEmailRecipient(page: Page) {
  await openBand(page, "red")
  return (await page.getByTestId("band-red").locator('[data-testid="rq-tile"][data-kind="mail"]').first().getAttribute("data-recipient"))!
}
/** Presses a task's tile (red or amber) and returns its Details. */
export async function openTaskTile(page: Page, nodeId: string) {
  await closeRail(page)
  const tile = page.locator(`[data-testid="rq-tile"][data-node="${nodeId}"]`)
  if (!await tile.count()) { await openBand(page, "red"); if (!await tile.count()) await openBand(page, "amber") }
  await tile.first().click()
  const detail = page.locator(`[data-testid="board-detail"][data-item$=":${nodeId}"]`)
  await expect(detail).toBeVisible()
  return detail
}
/** Opens the email that holds a task: its owner's email (one email per person). */
export async function openEmailFor(page: Page, nodeId: string) {
  const owner = (await savedDemo(page)).nodes.find(n => n.id === nodeId)?.ownerId
  if (!owner) throw new Error(`${nodeId} has no owner`)
  const row = await openEmail(page, owner)
  await expect(row.locator(`[data-testid="rq-person-task"][data-node="${nodeId}"]`)).toHaveCount(1)
  return row
}
